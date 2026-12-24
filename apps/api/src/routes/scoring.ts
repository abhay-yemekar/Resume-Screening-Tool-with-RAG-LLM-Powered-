import { type Criterion, expandZip, weightedOverall } from "@candidlens/core";
import {
  candidates as candidatesTable,
  evidence,
  rubrics,
  scores,
  scoringRuns,
} from "@candidlens/db";
import {
  appendAudit,
  closeInterruptedRuns,
  RunInProgressError,
  runBatch,
} from "@candidlens/orchestrator";
import { and, desc, eq } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { ROLE_MIN, requireAuth } from "../auth.js";
import { type IngestResult, ingestBytes } from "../ingest.js";
import { labelFromFileKey } from "../labels.js";
import { captureException } from "../observability.js";
import { requireOrgModel } from "../org-model.js";
import { langfuseTraceSink } from "../trace-sink.js";
import type { AppEnv } from "../types.js";
import { loadOrgJob } from "./jobs.js";

/** Serialized rubric payload → criteria array for weighting. */
function criteriaOf(payload: Record<string, unknown>): Criterion[] {
  const c = payload["criteria"];
  return Array.isArray(c) ? (c as Criterion[]) : [];
}

/** Run detail: the run, per-candidate overall + per-criterion scores, evidence.
 * Exported for the public share-report route (token-gated read-only view). */
export async function runDetail(db: AppEnv["Variables"]["db"], runId: string) {
  const [run] = await db.select().from(scoringRuns).where(eq(scoringRuns.id, runId)).limit(1);
  if (!run) return null;

  const [rubricRow] = await db
    .select({ payload: rubrics.payload })
    .from(rubrics)
    .where(and(eq(rubrics.jobId, run.jobId), eq(rubrics.version, run.rubricVersion)))
    .limit(1);
  const criteria = rubricRow ? criteriaOf(rubricRow.payload) : [];

  const scoreRows = await db
    .select({
      id: scores.id,
      candidateId: scores.candidateId,
      criterionKey: scores.criterionKey,
      score: scores.score,
      confidence: scores.confidence,
      rationale: scores.rationale,
      overriddenBy: scores.overriddenBy,
      overrideReason: scores.overrideReason,
    })
    .from(scores)
    .where(eq(scores.runId, runId));

  const evidenceRows = await db
    .select({
      scoreId: evidence.scoreId,
      documentId: evidence.documentId,
      startOffset: evidence.startOffset,
      endOffset: evidence.endOffset,
      quotedText: evidence.quotedText,
    })
    .from(evidence)
    .innerJoin(scores, eq(scores.id, evidence.scoreId))
    .where(eq(scores.runId, runId));

  // Per-candidate overall via the rubric's own weights (0–100).
  // Map evidence rows onto the owning candidate via the score join key.
  const scoreOwner = new Map(scoreRows.map((s) => [s.id, s.candidateId]));
  const byCandidate = new Map<
    string,
    { scores: typeof scoreRows; evidence: typeof evidenceRows }
  >();
  for (const s of scoreRows) {
    let entry = byCandidate.get(s.candidateId);
    if (!entry) {
      entry = { scores: [], evidence: [] };
      byCandidate.set(s.candidateId, entry);
    }
    entry.scores.push(s);
  }
  for (const e of evidenceRows) {
    const owner = scoreOwner.get(e.scoreId);
    if (owner) byCandidate.get(owner)?.evidence.push(e);
  }

  // Uploaded-filename labels for the results UI. Callers pass blind=true to
  // withhold them (they are identity cues).
  const candidateFileRows = await db
    .select({ id: candidatesTable.id, fileKey: candidatesTable.sourceFileKey })
    .from(candidatesTable)
    .where(eq(candidatesTable.jobId, run.jobId));
  const labelByCandidate = new Map<string, string>();
  for (const row of candidateFileRows) {
    const label = labelFromFileKey(row.fileKey);
    if (label) labelByCandidate.set(row.id, label);
  }

  const candidates = [...byCandidate.entries()].map(([candidateId, entry]) => {
    const overall = weightedOverall(
      criteria,
      entry.scores.map((s) => ({
        key: s.criterionKey,
        score: s.score,
        confidence: s.confidence ?? 0,
        rationale: s.rationale ?? "",
      })),
    );
    const evidenceByScore = new Map<string, typeof evidenceRows>();
    for (const e of entry.evidence) {
      const list = evidenceByScore.get(e.scoreId) ?? [];
      list.push(e);
      evidenceByScore.set(e.scoreId, list);
    }
    return {
      candidateId,
      overall,
      label: labelByCandidate.get(candidateId) ?? null,
      criteria: entry.scores.map((s) => ({ ...s, evidence: evidenceByScore.get(s.id) ?? [] })),
    };
  });

  return { run, candidates };
}

/** What stops a batch early on this server. */
function batchLimits(c: Context<AppEnv>) {
  const { timeLimitMs, signal } = c.get("scoring");
  return { timeLimitMs, signal };
}

/**
 * Close the job's runs whose process is gone, before they are read. A
 * problem with that must not keep anyone from the runs themselves.
 */
async function closeCutOffRuns(c: Context<AppEnv>, jobId: string): Promise<void> {
  try {
    await closeInterruptedRuns(c.get("db"), {
      orgId: c.get("auth").orgId,
      jobId,
      staleAfterMs: c.get("scoring").staleAfterMs,
    });
  } catch (err) {
    captureException(err, { scope: "close-interrupted-runs", jobId });
  }
}

const runInProgress = (c: Context<AppEnv>) =>
  c.json(
    {
      ok: false,
      error: "run_in_progress",
      message: "This run is still scoring. Wait for it to finish, then retry.",
    },
    409,
  );

/** Scoring + candidate routes, mounted at /api/jobs/:jobId/... */
export function scoringRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  /** Kick off a scoring batch against the job's latest rubric. */
  routes.post("/score", requireAuth(ROLE_MIN.edit), async (c) => {
    const db = c.get("db");
    const auth = c.get("auth");
    const job = await loadOrgJob(db, c.req.param("jobId"), auth.orgId);
    if (!job) return c.json({ ok: false, error: "not_found" }, 404);
    const model = await requireOrgModel(c);

    // Fail with a typed error before runBatch throws an internal one.
    const [latest] = await db
      .select({ id: rubrics.id })
      .from(rubrics)
      .where(eq(rubrics.jobId, job.id))
      .orderBy(desc(rubrics.version))
      .limit(1);
    if (!latest) {
      return c.json(
        { ok: false, error: "no_rubric", message: "Import or derive a rubric before scoring." },
        409,
      );
    }

    const summary = await runBatch(
      db,
      model,
      { jobId: job.id, orgId: auth.orgId, actorId: auth.userId },
      { trace: langfuseTraceSink(), ...batchLimits(c) },
    );
    return c.json({ ok: true, summary });
  });

  /** Run detail: per-candidate overall, criterion scores + evidence spans. */
  routes.get("/runs/:runId", async (c) => {
    const db = c.get("db");
    const auth = c.get("auth");
    const job = await loadOrgJob(db, c.req.param("jobId"), auth.orgId);
    if (!job) return c.json({ ok: false, error: "not_found" }, 404);

    await closeCutOffRuns(c, job.id);
    const detail = await runDetail(db, c.req.param("runId") ?? "");
    if (!detail || detail.run.jobId !== job.id) {
      return c.json({ ok: false, error: "not_found" }, 404);
    }
    // Blind review: labels are identity cues — withhold them server-side.
    const blind = c.req.query("blind") === "1";
    const candidates = blind
      ? detail.candidates.map((c) => ({ ...c, label: null }))
      : detail.candidates;
    return c.json({ ok: true, run: detail.run, candidates });
  });

  /**
   * Finish a run: score the candidates it failed on or didn't get to, into
   * the same run, so its results stay together and nobody is stranded.
   */
  routes.post("/runs/:runId/retry-failed", requireAuth(ROLE_MIN.edit), async (c) => {
    const db = c.get("db");
    const auth = c.get("auth");
    const job = await loadOrgJob(db, c.req.param("jobId"), auth.orgId);
    if (!job) return c.json({ ok: false, error: "not_found" }, 404);

    await closeCutOffRuns(c, job.id);
    const runId = c.req.param("runId") ?? "";
    const [run] = await db.select().from(scoringRuns).where(eq(scoringRuns.id, runId)).limit(1);
    if (!run || run.jobId !== job.id) return c.json({ ok: false, error: "not_found" }, 404);
    if (run.status === "running" || run.status === "pending") return runInProgress(c);
    if ((run.failures ?? []).length === 0) {
      return c.json(
        { ok: false, error: "nothing_to_retry", message: "No failed candidates on this run." },
        400,
      );
    }

    const model = await requireOrgModel(c);

    try {
      const summary = await runBatch(
        db,
        model,
        { jobId: job.id, orgId: auth.orgId, actorId: auth.userId },
        { trace: langfuseTraceSink(), retryRunId: run.id, ...batchLimits(c) },
      );
      return c.json({ ok: true, summary });
    } catch (err) {
      // Someone else's retry of this run began in the meantime.
      if (err instanceof RunInProgressError) return runInProgress(c);
      throw err;
    }
  });

  /** Run history for the job, newest first. */
  routes.get("/runs", async (c) => {
    const db = c.get("db");
    const auth = c.get("auth");
    const job = await loadOrgJob(db, c.req.param("jobId"), auth.orgId);
    if (!job) return c.json({ ok: false, error: "not_found" }, 404);
    await closeCutOffRuns(c, job.id);
    const rows = await db
      .select()
      .from(scoringRuns)
      .where(eq(scoringRuns.jobId, job.id))
      .orderBy(desc(scoringRuns.startedAt))
      .limit(50); // hard cap (§Day 19)
    return c.json({ ok: true, runs: rows });
  });

  /** Single-file upload: extract → parse → persist as a candidate. */
  routes.post("/candidates", requireAuth(ROLE_MIN.edit), async (c) => {
    const db = c.get("db");
    const auth = c.get("auth");
    const job = await loadOrgJob(db, c.req.param("jobId"), auth.orgId);
    if (!job) return c.json({ ok: false, error: "not_found" }, 404);

    const form = await c.req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return c.json({ ok: false, error: "file_required" }, 400);
    const bytes = new Uint8Array(await file.arrayBuffer());
    let result: Awaited<ReturnType<typeof ingestBytes>>;
    try {
      result = await ingestBytes(
        db,
        { jobId: job.id, filename: file.name, bytes },
        c.get("indexer"),
      );
    } catch (err) {
      // Parse/extract failures (empty file, unsupported format, too little
      // text) are client-input problems — report them as 422 with the
      // parser's message, matching the global ExtractionError mapping.
      const code = (err as { code?: string })?.code;
      if (code === "LOW_INFORMATION" || code === "EMPTY_FILE" || code === "UNSUPPORTED_FORMAT") {
        return c.json(
          {
            ok: false,
            error: "unreadable_document",
            message:
              err instanceof Error && err.message
                ? `${file.name}: ${err.message.toLowerCase()}`
                : `${file.name}: could not read this document`,
          },
          422,
        );
      }
      throw err;
    }
    return c.json({ ok: true, ...result }, result.status === "created" ? 201 : 200);
  });

  /**
   * Remove a candidate. Scores, evidence, documents, decisions and
   * demographics cascade via FK, but the audit trail is append-only:
   * a `candidate.removed` entry records who removed what, when — so
   * the history stays tamper-evident even after deletion.
   */
  routes.delete("/candidates/:candidateId", requireAuth(ROLE_MIN.edit), async (c) => {
    const db = c.get("db");
    const auth = c.get("auth");
    const job = await loadOrgJob(db, c.req.param("jobId"), auth.orgId);
    if (!job) return c.json({ ok: false, error: "not_found" }, 404);

    const candidateId = c.req.param("candidateId");
    const [row] = await db
      .select({ id: candidatesTable.id, fileKey: candidatesTable.sourceFileKey })
      .from(candidatesTable)
      .where(and(eq(candidatesTable.id, candidateId), eq(candidatesTable.jobId, job.id)))
      .limit(1);
    if (!row) return c.json({ ok: false, error: "not_found" }, 404);

    await db.delete(candidatesTable).where(eq(candidatesTable.id, candidateId));
    await appendAudit(db, {
      orgId: auth.orgId,
      actorId: auth.userId,
      action: "candidate.removed",
      payload: { jobId: job.id, candidateId, fileKey: row.fileKey },
    });
    return c.json({ ok: true, removed: candidateId });
  });

  /** ZIP batch upload: safe expansion, then ingest each entry. */
  routes.post("/candidates/zip", requireAuth(ROLE_MIN.edit), async (c) => {
    const db = c.get("db");
    const auth = c.get("auth");
    const job = await loadOrgJob(db, c.req.param("jobId"), auth.orgId);
    if (!job) return c.json({ ok: false, error: "not_found" }, 404);

    const form = await c.req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return c.json({ ok: false, error: "file_required" }, 400);

    let expanded: ReturnType<typeof expandZip>;
    try {
      expanded = expandZip(new Uint8Array(await file.arrayBuffer()));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ ok: false, error: "invalid_zip", message }, 400);
    }

    const ingested: IngestResult[] = [];
    const skipped: Array<{ name: string; reason: string }> = expanded.skipped.map((s) => ({
      name: s.filename,
      reason: s.reason,
    }));
    for (const entry of expanded.entries) {
      try {
        ingested.push(
          await ingestBytes(db, { jobId: job.id, filename: entry.filename, bytes: entry.data }),
        );
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        skipped.push({ name: entry.filename, reason });
      }
    }
    const created = ingested.filter((r) => r.status === "created").length;
    const duplicates = ingested.filter((r) => r.status === "duplicate").length;
    return c.json({ ok: true, created, duplicates, skipped, ingested });
  });

  return routes;
}
