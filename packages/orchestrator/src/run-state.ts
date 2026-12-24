/**
 * Opening and closing a scoring run. A run is "running" only while a batch
 * works on it; whatever ends the batch, closeRunIn() leaves a run whose
 * scores show and whose other candidates can be retried.
 *
 * Every write to a run happens under the organization's audit lock (taken
 * first, as everywhere else: #200), so a batch that is still saving a
 * candidate and whoever closes the run can't interleave.
 */

import { randomUUID } from "node:crypto";
import { auditLog, candidates, type Database, rubrics, scores, scoringRuns } from "@candidlens/db";
import { and, asc, desc, eq, inArray, lt, lte, sql } from "drizzle-orm";
import { appendAuditIn, type DbTransaction, lockAuditIn } from "./audit.js";

/** A candidate the batch could not score, persisted on the run row. */
export interface RunFailure {
  candidateId: string;
  error: string;
}

/** The run is being worked on already, so it can't be retried yet. */
export class RunInProgressError extends Error {
  constructor(runId: string) {
    super(`scoring run ${runId} is still running`);
    this.name = "RunInProgressError";
  }
}

const STARTED = "scoring.batch.started";

interface RunScope {
  orgId: string;
  jobId: string;
  actorId?: string | undefined;
}

/** Start a run. The audit entry names its candidates, in case it is cut off. */
export async function openRun(
  db: Database,
  scope: RunScope,
  run: { rubricVersion: number; rubricId: string; modelId: string; candidateIds: string[] },
): Promise<string> {
  const runId = randomUUID();
  await db.transaction(async (tx) => {
    await appendAuditIn(tx, {
      orgId: scope.orgId,
      actorId: scope.actorId,
      action: STARTED,
      payload: {
        runId,
        jobId: scope.jobId,
        rubricVersion: run.rubricVersion,
        candidateIds: run.candidateIds,
      },
    });
    await tx.insert(scoringRuns).values({
      id: runId,
      jobId: scope.jobId,
      rubricVersion: run.rubricVersion,
      modelId: run.modelId,
      promptHash: `batch:${run.rubricId}`,
      seed: 0,
      status: "running",
    });
  });
  return runId;
}

/** Take up a closed run again, to score the candidates it has left. */
export async function reopenRun(
  db: Database,
  scope: RunScope,
  run: { id: string; rubricVersion: number; candidateIds: string[] },
): Promise<void> {
  await db.transaction(async (tx) => {
    await appendAuditIn(tx, {
      orgId: scope.orgId,
      actorId: scope.actorId,
      action: STARTED,
      payload: {
        runId: run.id,
        jobId: scope.jobId,
        rubricVersion: run.rubricVersion,
        candidateIds: run.candidateIds,
        retry: true,
      },
    });
    const [reopened] = await tx
      .update(scoringRuns)
      .set({ status: "running", failures: null, finishedAt: null })
      .where(and(eq(scoringRuns.id, run.id), inArray(scoringRuns.status, ["completed", "failed"])))
      .returning({ id: scoringRuns.id });
    if (!reopened) throw new RunInProgressError(run.id);
  });
}

/** Of `candidateIds`, the ones with a score for every criterion of the rubric. */
async function fullyScored(
  tx: DbTransaction,
  run: { id: string; jobId: string; rubricVersion: number },
  candidateIds: string[],
): Promise<Set<string>> {
  if (candidateIds.length === 0) return new Set();
  const [rubric] = await tx
    .select({ criteria: rubrics.criteria })
    .from(rubrics)
    .where(and(eq(rubrics.jobId, run.jobId), eq(rubrics.version, run.rubricVersion)))
    .orderBy(desc(rubrics.createdAt))
    .limit(1);
  const needed = Array.isArray(rubric?.criteria) ? Math.max(1, rubric.criteria.length) : 1;
  const rows = await tx
    .select({ candidateId: scores.candidateId, n: sql<number>`count(*)::int` })
    .from(scores)
    .where(and(eq(scores.runId, run.id), inArray(scores.candidateId, candidateIds)))
    .groupBy(scores.candidateId);
  return new Set(rows.filter((r) => r.n >= needed).map((r) => r.candidateId));
}

/**
 * Close a run inside the caller's transaction, which holds the audit lock.
 * The scores in the database decide who was scored. Everyone else becomes
 * a failure to retry, and any part of a score they have is removed, so it
 * can't show as a result. Returns null when the run was closed already.
 */
export async function closeRunIn(
  tx: DbTransaction,
  run: { id: string; jobId: string; rubricVersion: number },
  candidateIds: string[],
  end: {
    /** What to record for a candidate without a score. */
    errorFor: (candidateId: string) => string;
    finishedAt: Date;
    /** Cut off rather than ended: "failed" when it has no score at all. */
    interrupted?: boolean;
  },
): Promise<{ scored: Set<string>; failures: RunFailure[] } | null> {
  const scored = await fullyScored(tx, run, candidateIds);
  const failures = candidateIds
    .filter((id) => !scored.has(id))
    .map((candidateId) => ({ candidateId, error: end.errorFor(candidateId) }));
  const [closed] = await tx
    .update(scoringRuns)
    .set({
      status: end.interrupted && scored.size === 0 ? "failed" : "completed",
      finishedAt: end.finishedAt,
      failures,
    })
    .where(and(eq(scoringRuns.id, run.id), inArray(scoringRuns.status, ["pending", "running"])))
    .returning({ id: scoringRuns.id });
  if (!closed) return null;
  if (failures.length > 0) {
    await tx.delete(scores).where(
      and(
        eq(scores.runId, run.id),
        inArray(
          scores.candidateId,
          failures.map((f) => f.candidateId),
        ),
      ),
    );
  }
  return { scored, failures };
}

/**
 * Close the job's runs that were cut off: still "running", with no
 * candidate finished for `staleAfterMs`. Called when a job's runs are read
 * or scored, because the process that would have closed them is gone.
 */
export async function closeInterruptedRuns(
  db: Database,
  scope: { orgId: string; jobId: string; staleAfterMs: number },
): Promise<number> {
  const cutoff = new Date(Date.now() - scope.staleAfterMs);
  const suspects = await db
    .select()
    .from(scoringRuns)
    .where(
      and(
        eq(scoringRuns.jobId, scope.jobId),
        inArray(scoringRuns.status, ["pending", "running"]),
        lt(scoringRuns.startedAt, cutoff),
      ),
    );
  let closed = 0;
  for (const run of suspects) {
    const done = await db.transaction(async (tx) => {
      await lockAuditIn(tx, scope.orgId);
      const entries = await tx
        .select({
          action: auditLog.action,
          payload: auditLog.payload,
          createdAt: auditLog.createdAt,
        })
        .from(auditLog)
        .where(and(eq(auditLog.orgId, scope.orgId), sql`${auditLog.payload}->>'runId' = ${run.id}`))
        .orderBy(asc(auditLog.seq));
      const lastActivity = entries.at(-1)?.createdAt ?? run.startedAt;
      if (lastActivity >= cutoff) return false;

      const planned = entries
        .filter((e) => e.action === STARTED)
        .flatMap((e) => (e.payload as { candidateIds?: string[] }).candidateIds ?? []);
      // Runs from before the started entry existed: everyone on the job then.
      const present = await tx
        .select({ id: candidates.id })
        .from(candidates)
        .where(
          planned.length > 0
            ? and(eq(candidates.jobId, run.jobId), inArray(candidates.id, planned))
            : and(eq(candidates.jobId, run.jobId), lte(candidates.createdAt, run.startedAt)),
        );
      const result = await closeRunIn(
        tx,
        run,
        present.map((c) => c.id),
        {
          errorFor: () => "Not scored: the run was interrupted.",
          finishedAt: lastActivity,
          interrupted: true,
        },
      );
      if (!result) return false;
      await appendAuditIn(tx, {
        orgId: scope.orgId,
        action: "scoring.batch.interrupted",
        payload: {
          runId: run.id,
          jobId: run.jobId,
          rubricVersion: run.rubricVersion,
          scored: result.scored.size,
          failed: result.failures.length,
        },
      });
      return true;
    });
    if (done) closed += 1;
  }
  return closed;
}
