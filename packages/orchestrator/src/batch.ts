/**
 * runBatch: opens the scoring run (or takes a closed one up again), fans
 * out per-candidate work with bounded concurrency and rate-limit-aware
 * retries, and closes the run. Failures are recorded per candidate —
 * persisted on the run row — and never abort the whole batch or vanish
 * silently. A batch that has to stop early closes its run the same way,
 * with the candidates it didn't get to left for a retry.
 */

import { blindView, type LanguageModel, modelIdOf } from "@candidlens/core";
import type { Database } from "@candidlens/db";
import { candidates, documents, jobs, rubrics, scoringRuns } from "@candidlens/db";
import { and, desc, eq, inArray } from "drizzle-orm";
import { appendAuditIn, lockAuditIn } from "./audit.js";
import type { BatchSummary } from "./orchestrator.js";
import { type ScoreOneContext, type ScoreOneInvocation, scoreOneCandidate } from "./run.js";
import { closeRunIn, openRun, reopenRun } from "./run-state.js";
import { noopTraceSink } from "./trace.js";

export interface RunBatchOptions extends ScoreOneContext {
  /** Max candidates scored concurrently. Default 2 (LLM rate limits). */
  concurrency?: number;
  /** Retry attempts per candidate. Default 5, rate-limit aware. */
  attempts?: number;
  /**
   * Finish this run instead of starting one: score the candidates it
   * recorded as failures, against the rubric it began with.
   */
  retryRunId?: string;
  /**
   * Stop after this long and close the run. For hosts that end a request
   * at a fixed time: leave enough of it to close the run.
   */
  timeLimitMs?: number | undefined;
  /** Stop and close the run when this aborts (the server is shutting down). */
  signal?: AbortSignal | undefined;
  /**
   * Progress callback, invoked after each candidate settles. Transport-
   * agnostic: the API layer can bridge this to SSE for live progress.
   */
  onProgress?:
    | ((p: { completed: number; total: number; candidateId: string; ok: boolean }) => void)
    | undefined;
}

const STOPPED_ERRORS = {
  time_limit: "Not scored yet: the run stopped at the server's time limit.",
  shutdown: "Not scored yet: the server stopped during the run.",
} as const;

/** Score candidates on a job against the job's latest rubric version. */
export async function runBatch(
  db: Database,
  model: LanguageModel,
  input: { jobId: string; orgId: string; actorId?: string | undefined },
  opts?: RunBatchOptions,
): Promise<BatchSummary> {
  const concurrency = Math.max(1, opts?.concurrency ?? 2);
  const attempts = Math.max(1, opts?.attempts ?? 5);
  const trace = opts?.trace ?? noopTraceSink;
  const scope = { ...input, actorId: opts?.actorId ?? input.actorId };
  const stopAt =
    opts?.timeLimitMs === undefined ? Number.POSITIVE_INFINITY : Date.now() + opts.timeLimitMs;
  const stop = AbortSignal.any([
    ...(opts?.signal ? [opts.signal] : []),
    ...(opts?.timeLimitMs === undefined ? [] : [AbortSignal.timeout(opts.timeLimitMs)]),
  ]);

  const [job] = await db.select().from(jobs).where(eq(jobs.id, input.jobId)).limit(1);
  if (!job) throw new Error(`job ${input.jobId} not found`);

  let retried: { id: string; rubricVersion: number; candidateIds: string[] } | null = null;
  if (opts?.retryRunId !== undefined) {
    const [run] = await db
      .select()
      .from(scoringRuns)
      .where(and(eq(scoringRuns.id, opts.retryRunId), eq(scoringRuns.jobId, input.jobId)))
      .limit(1);
    if (!run) throw new Error(`scoring run ${opts.retryRunId} not found`);
    retried = {
      id: run.id,
      rubricVersion: run.rubricVersion,
      candidateIds: (run.failures ?? []).map((f) => f.candidateId),
    };
  }

  const [rubricRow] = await db
    .select()
    .from(rubrics)
    .where(
      retried === null
        ? eq(rubrics.jobId, input.jobId)
        : and(eq(rubrics.jobId, input.jobId), eq(rubrics.version, retried.rubricVersion)),
    )
    .orderBy(desc(rubrics.version), desc(rubrics.createdAt))
    .limit(1);
  if (!rubricRow) throw new Error(`no rubric for job ${input.jobId}`);

  const rows = await db
    .select({
      candidateId: candidates.id,
      documentId: documents.id,
      rawText: documents.rawText,
    })
    .from(candidates)
    .innerJoin(documents, eq(documents.candidateId, candidates.id))
    .where(
      retried === null
        ? eq(candidates.jobId, input.jobId)
        : and(eq(candidates.jobId, input.jobId), inArray(candidates.id, retried.candidateIds)),
    );

  // Blind review enforced server-side: when the job's blind setting is
  // on (the default), the LLM is scored on identity-masked text — the
  // name line and contacts are ■-blocks BEFORE the prompt is built, so
  // the stored promptHash/prompt proves the model never saw identity
  // cues. blindView preserves string length, so evidence offsets stay
  // aligned with the unmasked resume the reviewer later sees.
  const blind = job.blindReviewDefault;
  const maskedRows = blind ? rows.map((r) => ({ ...r, rawText: blindView(r.rawText) })) : rows;
  const candidateIds = rows.map((r) => r.candidateId);

  let runId: string;
  if (retried === null) {
    runId = await openRun(db, scope, {
      rubricVersion: rubricRow.version,
      rubricId: rubricRow.id,
      modelId: modelIdOf(model),
      candidateIds,
    });
  } else {
    runId = retried.id;
    await reopenRun(db, scope, { ...retried, candidateIds });
  }

  const ctx: ScoreOneInvocation = {
    db,
    model,
    runOptions: { ...opts?.runOptions, signal: stop },
    actorId: scope.actorId,
    trace,
    attempts,
    stopAt,
  };

  trace.batchStarted({ jobId: input.jobId, orgId: input.orgId, runId, total: rows.length });
  const rubric = { id: rubricRow.id, version: rubricRow.version, payload: rubricRow.payload };

  // A model call that ignores the signal must not hold the batch up.
  const stopped = new Promise<never>((_, reject) => {
    if (stop.aborted) reject(stop.reason);
    else stop.addEventListener("abort", () => reject(stop.reason), { once: true });
  });
  stopped.catch(() => undefined);

  const errors = new Map<string, string>();
  let cursor = 0;
  let settled = 0;

  async function worker(): Promise<void> {
    while (cursor < rows.length && !stop.aborted) {
      const row = maskedRows[cursor];
      cursor += 1;
      if (!row) continue;
      const work = scoreOneCandidate(ctx, {
        runId,
        orgId: input.orgId,
        jobId: input.jobId,
        rubric,
        candidate: { id: row.candidateId, documentId: row.documentId, rawText: row.rawText },
      });
      // Left behind by a stop, it can still fail later, with nobody waiting.
      work.catch(() => undefined);
      let ok = true;
      try {
        await Promise.race([work, stopped]);
      } catch (err) {
        if (stop.aborted) return;
        ok = false;
        errors.set(row.candidateId, err instanceof Error ? err.message : String(err));
      }
      settled += 1;
      opts?.onProgress?.({
        completed: settled,
        total: rows.length,
        candidateId: row.candidateId,
        ok,
      });
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, rows.length) }, () => worker());
  await Promise.all(workers);

  const stoppedBy = stop.aborted ? (opts?.signal?.aborted ? "shutdown" : "time_limit") : undefined;
  // Persisted so the UI can name each failure and offer a retry — a failed
  // candidate must never silently vanish.
  const result = await db.transaction(async (tx) => {
    await lockAuditIn(tx, input.orgId);
    const closed = await closeRunIn(
      tx,
      { id: runId, jobId: input.jobId, rubricVersion: rubricRow.version },
      candidateIds,
      {
        errorFor: (id) => errors.get(id) ?? STOPPED_ERRORS[stoppedBy ?? "shutdown"],
        finishedAt: new Date(),
      },
    );
    if (closed === null) return null;
    await appendAuditIn(tx, {
      orgId: input.orgId,
      actorId: scope.actorId,
      action: "scoring.batch.completed",
      payload: {
        runId,
        jobId: input.jobId,
        rubricVersion: rubricRow.version,
        total: rows.length,
        scored: closed.scored.size,
        failed: closed.failures.length,
        failures: closed.failures,
        ...(retried === null ? {} : { retry: true }),
        ...(stoppedBy === undefined ? {} : { stopped: stoppedBy }),
        // Masking enforced at scoring time is part of the audit story:
        // prove the run was blind (or explicitly not).
        blindReview: blind,
      },
    });
    return closed;
  });
  // Nothing was heard from this batch for so long that the run was closed
  // as interrupted. What it scored until then is on the run.
  if (result === null) throw new Error(`scoring run ${runId} was closed while it was running`);

  const scored = result.scored.size;
  const failed = result.failures.length;
  trace.batchCompleted({ runId, scored, failed, total: rows.length });
  await trace.flush();

  const failureFor = new Map(result.failures.map((f) => [f.candidateId, f.error]));
  return {
    runId,
    jobId: input.jobId,
    rubricVersion: rubricRow.version,
    total: rows.length,
    scored,
    failed,
    ...(stoppedBy === undefined ? {} : { stopped: stoppedBy }),
    results: candidateIds.map((candidateId) => {
      const error = failureFor.get(candidateId);
      return error === undefined ? { candidateId, ok: true } : { candidateId, ok: false, error };
    }),
  };
}
