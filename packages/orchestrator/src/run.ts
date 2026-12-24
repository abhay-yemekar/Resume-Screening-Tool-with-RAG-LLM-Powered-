/**
 * Orchestrator part 2: the per-candidate unit of work and the batch
 * fan-out. Split from orchestrator.ts to keep files small.
 */

import {
  type LanguageModel,
  modelIdOf,
  type ScoreRunOptions,
  type ScoreRunResult,
  scoreResume,
} from "@candidlens/core";
import { type Database, evidence, scores, scoringRuns } from "@candidlens/db";
import { and, eq } from "drizzle-orm";
import { appendAuditIn } from "./audit.js";
import { withRetry } from "./retry.js";
import type { TraceSink } from "./trace.js";

/** Shared knobs for batch + single-candidate scoring. */
export interface ScoreOneContext {
  runOptions?: ScoreRunOptions;
  actorId?: string | undefined;
  /** Telemetry sink; omit (or pass noopTraceSink) to disable tracing. */
  trace?: TraceSink | undefined;
}

/** Everything scoreOneCandidate needs, as assembled by runBatch. */
export interface ScoreOneInvocation extends ScoreOneContext {
  db: Database;
  model: LanguageModel;
  runId?: string | undefined;
  jobId?: string | undefined;
  orgId?: string | undefined;
  rubricVersion?: number | undefined;
  /** Attempts at the model call. Default 1. */
  attempts?: number;
  /** When the batch stops (epoch ms): no retry wait goes past it. */
  stopAt?: number;
}

export interface RunRubricRow {
  id: string;
  version: number;
  payload: unknown;
}

interface ScoreOneParams {
  runId: string;
  orgId: string;
  jobId: string;
  rubric: RunRubricRow;
  candidate: { id: string; documentId: string; rawText: string };
}

/**
 * Score one candidate within an existing run: call the engine, then save
 * the score with its evidence and audit entry. Returns the engine's
 * overall score for pool statistics.
 */
export async function scoreOneCandidate(
  ctx: ScoreOneInvocation,
  params: ScoreOneParams,
): Promise<number> {
  const engineResult = await withRetry(() => callEngine(ctx, params), ctx.attempts ?? 1, {
    stopAt: ctx.stopAt,
    signal: ctx.runOptions?.signal,
  });

  // The model has been paid for: retry only the saving.
  await withRetry(() => saveScores(ctx, params, engineResult), 3);
  return engineResult.overall;
}

/** One model call, traced whether it works or not. */
async function callEngine(
  ctx: ScoreOneInvocation,
  params: ScoreOneParams,
): Promise<ScoreRunResult> {
  const { candidate, rubric } = params;
  const startedAt = Date.now();
  let engineResult: ScoreRunResult;
  try {
    engineResult = await scoreResume(
      ctx.model,
      rubric.payload as Parameters<typeof scoreResume>[1],
      candidate.rawText,
      ctx.runOptions,
    );
  } catch (err) {
    ctx.trace?.generation({
      candidateId: candidate.id,
      jobId: params.jobId,
      runId: params.runId,
      rubricVersion: rubric.version,
      modelId: modelIdOf(ctx.model),
      promptHash: "",
      scores: [],
      repaired: false,
      usage: undefined,
      latencyMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }

  ctx.trace?.generation({
    candidateId: candidate.id,
    jobId: params.jobId,
    runId: params.runId,
    rubricVersion: rubric.version,
    modelId: engineResult.modelId,
    promptHash: engineResult.promptHash,
    scores: engineResult.criteria.map((c) => ({
      key: c.key,
      score: c.score,
      confidence: c.confidence,
    })),
    repaired: engineResult.repaired,
    usage: engineResult.usage,
    latencyMs: Date.now() - startedAt,
  });
  return engineResult;
}

/**
 * Save one candidate's scores, evidence and audit entry together, so a
 * failure leaves nothing behind for a retry to trip over. The audit entry
 * goes first: it takes the organization's lock, which every writer takes
 * before its other locks (#200), and which keeps this and the closing of
 * the run apart (run-state.ts).
 */
async function saveScores(
  ctx: ScoreOneInvocation,
  params: ScoreOneParams,
  result: ScoreRunResult,
): Promise<void> {
  const { candidate, rubric, runId } = params;
  await ctx.db.transaction(async (tx) => {
    await appendAuditIn(tx, {
      orgId: params.orgId,
      actorId: ctx.actorId,
      action: "scoring.candidate.completed",
      payload: {
        runId,
        jobId: params.jobId,
        candidateId: candidate.id,
        rubricVersion: rubric.version,
        overall: result.overall,
        promptHash: result.promptHash,
        modelId: result.modelId,
        needsAdjudication: result.needsAdjudication,
      },
    });
    const [run] = await tx
      .select({ status: scoringRuns.status })
      .from(scoringRuns)
      .where(eq(scoringRuns.id, runId));
    if (run?.status !== "running") throw new Error(`scoring run ${runId} is closed`);

    // Runs from before this was one transaction can hold part of a score.
    await tx
      .delete(scores)
      .where(and(eq(scores.runId, runId), eq(scores.candidateId, candidate.id)));
    const saved = await tx
      .insert(scores)
      .values(
        result.criteria.map((c) => ({
          runId,
          candidateId: candidate.id,
          criterionKey: c.key,
          score: c.score,
          confidence: c.confidence,
          rationale: c.rationale,
        })),
      )
      .returning({ id: scores.id, key: scores.criterionKey });
    const scoreIds = new Map(saved.map((row) => [row.key, row.id]));

    // One row per span: a quote that joins separate resume lines is stored
    // as each line, so the evidence view highlights them all.
    const spans = result.criteria.flatMap((c) =>
      c.evidenceSpans.map((span) => ({
        scoreId: scoreIds.get(c.key) ?? "",
        documentId: candidate.documentId,
        startOffset: span.startOffset,
        endOffset: span.endOffset,
        quotedText: span.quotedText,
      })),
    );
    if (spans.length > 0) await tx.insert(evidence).values(spans);
  });
}
