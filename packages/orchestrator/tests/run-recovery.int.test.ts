/**
 * Runs that don't go to plan (#256): a database error while a candidate is
 * saved, a batch that has to stop, a process that is gone, and the retry
 * that finishes the run. Skips unless DATABASE_URL is set.
 */
import { createMockModel, type LanguageModel } from "@candidlens/core";
import {
  auditLog,
  candidates,
  createDb,
  type Database,
  documents,
  evidence,
  jobs,
  organization,
  rubrics,
  scores,
  scoringRuns,
} from "@candidlens/db";
import { and, eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  appendAudit,
  closeInterruptedRuns,
  purgeOrg,
  RunInProgressError,
  runBatch,
} from "../src/index.js";

const DATABASE_URL = process.env["DATABASE_URL"] ?? "";
const available = DATABASE_URL.length > 0;
const allowSkip = !process.env["CI"];

const ORG_ID = `org-run-recovery-${Date.now()}`;
const KEYS = ["c1", "c2", "c3", "c4", "c5"];
const CRITERIA = KEYS.map((key) => ({
  key,
  title: key,
  weight: 1,
  scale: [0, 1, 2, 3, 4, 5].map((n) => ({ label: String(n), description: `level ${n}` })),
  doNotUse: [],
}));
const payload = (version: number) => ({
  version,
  key: "recovery",
  title: "Recovery",
  criteria: CRITERIA,
  exclusions: [],
});
const ANSWER = {
  criteria: KEYS.map((key) => ({
    key,
    score: 3,
    confidence: 0.9,
    rationale: "Solid.",
    quote: "SKILLS",
  })),
};

let db: Database;
let jobId = "";
let ids: string[] = [];

/** A model that answers after `ms`, or never, whatever its signal says. */
function slowModel(ms: number | "never") {
  const mock = createMockModel({ args: ANSWER });
  const inner = mock.model as unknown as { doGenerate: (p: unknown) => Promise<unknown> };
  const model = {
    ...inner,
    async doGenerate(params: unknown) {
      const answer = await inner.doGenerate(params);
      await new Promise((r) => (ms === "never" ? undefined : setTimeout(r, ms)));
      return answer;
    },
  } as unknown as LanguageModel;
  return { model, calls: mock.calls };
}

const input = () => ({ jobId, orgId: ORG_ID });
const getRun = async (id: string) =>
  (await db.select().from(scoringRuns).where(eq(scoringRuns.id, id)))[0];
async function scoredIn(runId: string): Promise<string[]> {
  const rows = await db
    .selectDistinct({ id: scores.candidateId })
    .from(scores)
    .where(eq(scores.runId, runId));
  return rows.map((r) => r.id).sort();
}

beforeAll(async () => {
  if (!available) return;
  db = createDb(DATABASE_URL);
  await db.insert(organization).values({
    id: ORG_ID,
    name: "Run Recovery",
    slug: ORG_ID,
    createdAt: new Date(),
  });
  // Saving fails for one candidate's document while its flag says so.
  await db.execute(sql`create table if not exists run_recovery_fail (document_id uuid, n int)`);
  await db.execute(sql`
    create or replace function run_recovery_fail() returns trigger language plpgsql as $$
    begin
      if exists (select 1 from run_recovery_fail where document_id = new.document_id and n = 0) then
        raise exception 'disk full';
      end if;
      return new;
    end $$`);
  await db.execute(sql`create or replace trigger run_recovery_fail before insert on evidence
    for each row execute function run_recovery_fail()`);
});

// A job of its own for each test: five candidates, one rubric.
beforeEach(async () => {
  if (!available) return;
  const [job] = await db
    .insert(jobs)
    .values({ orgId: ORG_ID, title: "Job", description: "Work.", status: "open" })
    .returning({ id: jobs.id });
  jobId = job?.id ?? "";
  await db.insert(rubrics).values({ jobId, version: 1, criteria: CRITERIA, payload: payload(1) });
  ids = [];
  for (let i = 0; i < 5; i++) {
    const [candidate] = await db
      .insert(candidates)
      .values({ jobId, contentHash: `h-${i}` })
      .returning({ id: candidates.id });
    const candidateId = candidate?.id ?? "";
    ids.push(candidateId);
    await db.insert(documents).values({ candidateId, rawText: `PERSON ${i}\n\nSKILLS\nSQL` });
  }
  ids.sort();
});

afterAll(async () => {
  if (!available) return;
  await db.execute(sql`drop trigger if exists run_recovery_fail on evidence`);
  await db.execute(sql`drop function if exists run_recovery_fail()`);
  await db.execute(sql`drop table if exists run_recovery_fail`);
  await purgeOrg(db, ORG_ID);
  await db.delete(organization).where(eq(organization.id, ORG_ID));
});

describe.skipIf(!available && allowSkip)("runs that don't go to plan", () => {
  it("saves a candidate whole or not at all, and a retry finishes the same run", async () => {
    const [broken = ""] = ids;
    const [doc] = await db.select().from(documents).where(eq(documents.candidateId, broken));
    await db.execute(sql`insert into run_recovery_fail values (${doc?.id}, 0)`);

    const { model, calls } = createMockModel({ args: ANSWER });
    const first = await runBatch(db, model, input());
    expect([first.scored, first.failed]).toEqual([4, 1]);
    // The database failed, not the model: the answer isn't paid for again.
    expect(calls).toHaveLength(5);
    expect(await scoredIn(first.runId)).toEqual(ids.filter((id) => id !== broken));

    // A newer rubric must not change what this run is scored against.
    await db.insert(rubrics).values({ jobId, version: 2, criteria: CRITERIA, payload: payload(2) });
    await db.execute(sql`delete from run_recovery_fail`);
    const retry = await runBatch(db, model, input(), { retryRunId: first.runId });
    expect(retry).toMatchObject({
      runId: first.runId,
      rubricVersion: 1,
      total: 1,
      scored: 1,
      failed: 0,
    });
    expect(await scoredIn(first.runId)).toEqual(ids);
    expect(await getRun(first.runId)).toMatchObject({ status: "completed", failures: [] });
    const spans = await db
      .select({ id: evidence.id })
      .from(evidence)
      .innerJoin(scores, eq(evidence.scoreId, scores.id))
      .where(eq(scores.runId, first.runId));
    expect(spans).toHaveLength(25);
  });

  it("stops at the time limit, closes the run and keeps the rest for a retry", async () => {
    const { model } = slowModel(250);
    const first = await runBatch(db, model, input(), { concurrency: 1, timeLimitMs: 700 });
    expect(first.stopped).toBe("time_limit");
    expect(first.scored).toBeGreaterThan(0);
    expect(first.scored + first.failed).toBe(5);
    expect(first.failed).toBeGreaterThan(0);
    const run = await getRun(first.runId);
    expect(run?.status).toBe("completed");
    expect(run?.finishedAt).toBeInstanceOf(Date);
    expect(run?.failures).toHaveLength(first.failed);
    expect(run?.failures?.[0]?.error).toContain("time limit");

    const rest = await runBatch(db, model, input(), { retryRunId: first.runId });
    expect(rest).toMatchObject({ runId: first.runId, scored: first.failed, failed: 0 });
    expect(rest.stopped).toBeUndefined();
    expect(await scoredIn(first.runId)).toEqual(ids);
  });

  it("does not wait for a model that never answers", async () => {
    const startedAt = Date.now();
    const summary = await runBatch(db, slowModel("never").model, input(), { timeLimitMs: 300 });
    expect(Date.now() - startedAt).toBeLessThan(3_000);
    expect(summary).toMatchObject({ scored: 0, failed: 5, stopped: "time_limit" });
  });

  it("keeps a late answer out of a run that is closed", async () => {
    const summary = await runBatch(db, slowModel(500).model, input(), { timeLimitMs: 200 });
    expect(summary.scored).toBe(0);
    await new Promise((r) => setTimeout(r, 900));
    expect(await scoredIn(summary.runId)).toEqual([]);
  });

  it("closes the run when the server shuts down", async () => {
    const server = new AbortController();
    setTimeout(() => server.abort(), 300);
    const summary = await runBatch(db, slowModel(200).model, input(), {
      concurrency: 1,
      signal: server.signal,
    });
    expect(summary.stopped).toBe("shutdown");
    expect((await getRun(summary.runId))?.failures?.[0]?.error).toContain("server stopped");
  });

  it("refuses to retry a run that is still going", async () => {
    const [run] = await db
      .insert(scoringRuns)
      .values({
        jobId,
        rubricVersion: 1,
        modelId: "m",
        promptHash: "p",
        seed: 0,
        status: "running",
        failures: [{ candidateId: ids[0] ?? "", error: "x" }],
      })
      .returning({ id: scoringRuns.id });
    const { model, calls } = createMockModel({ args: ANSWER });
    await expect(
      runBatch(db, model, input(), { retryRunId: run?.id ?? "" }),
    ).rejects.toBeInstanceOf(RunInProgressError);
    expect(calls).toHaveLength(0);
  });

  describe("a process that is gone", () => {
    const HOUR = 60 * 60_000;
    /** A run left "running" since two hours ago, with `whole` scored and `part` half saved. */
    async function abandon(whole: string[], part: string[], planned?: string[]) {
      const [run] = await db
        .insert(scoringRuns)
        .values({
          jobId,
          rubricVersion: 1,
          modelId: "m",
          promptHash: "p",
          seed: 0,
          status: "running",
          startedAt: new Date(Date.now() - 2 * HOUR),
        })
        .returning({ id: scoringRuns.id });
      const runId = run?.id ?? "";
      const rows = [
        ...whole.flatMap((candidateId) => KEYS.map((key) => ({ candidateId, key }))),
        ...part.flatMap((candidateId) => KEYS.slice(0, 2).map((key) => ({ candidateId, key }))),
      ].map((r) => ({ runId, candidateId: r.candidateId, criterionKey: r.key, score: 3 }));
      if (rows.length > 0) await db.insert(scores).values(rows);
      await db
        .update(candidates)
        .set({ createdAt: new Date(Date.now() - 3 * HOUR) })
        .where(inArray(candidates.id, ids));
      if (planned) {
        await appendAudit(db, {
          orgId: ORG_ID,
          action: "scoring.batch.started",
          payload: { runId, jobId, rubricVersion: 1, candidateIds: planned },
        });
      }
      return runId;
    }
    const close = (staleAfterMs = HOUR) =>
      closeInterruptedRuns(db, { orgId: ORG_ID, jobId, staleAfterMs });

    it("keeps what was scored and leaves the rest to retry", async () => {
      const [a = "", b = "", ...rest] = ids;
      const runId = await abandon([a], [b]);
      expect(await close()).toBe(1);
      const run = await getRun(runId);
      expect(run?.status).toBe("completed");
      expect(run?.failures?.map((f) => f.candidateId).sort()).toEqual([b, ...rest].sort());
      // Half a score must not show up as a result.
      expect(await scoredIn(runId)).toEqual([a]);
      expect(await close()).toBe(0);

      const { model } = createMockModel({ args: ANSWER });
      expect(await runBatch(db, model, input(), { retryRunId: runId })).toMatchObject({
        scored: 4,
        failed: 0,
      });
      expect(await scoredIn(runId)).toEqual(ids);
    });

    it("marks a run without any score as failed", async () => {
      const runId = await abandon([], []);
      await close();
      expect(await getRun(runId)).toMatchObject({ status: "failed" });
      expect((await getRun(runId))?.failures).toHaveLength(5);
    });

    it("counts only the candidates the batch was scoring", async () => {
      const [a = "", b = ""] = ids;
      const runId = await abandon([a], [], [a, b]);
      // The entry was written just now, so the run counts as alive for an hour.
      expect(await close()).toBe(0);
      await new Promise((r) => setTimeout(r, 20));
      expect(await close(10)).toBe(1);
      expect((await getRun(runId))?.failures?.map((f) => f.candidateId)).toEqual([b]);
      const entries = await db
        .select({ action: auditLog.action })
        .from(auditLog)
        .where(and(eq(auditLog.orgId, ORG_ID), sql`${auditLog.payload}->>'runId' = ${runId}`));
      expect(entries.map((e) => e.action)).toContain("scoring.batch.interrupted");
    });
  });
});
