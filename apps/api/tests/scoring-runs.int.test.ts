/**
 * Scoring over the API when a batch can't finish in one request (#256):
 * the time limit, the retry that goes on in the same run, and a run whose
 * process is gone. Skips unless DATABASE_URL is set (never skips on CI).
 */
import { createMockModel, type LanguageModel } from "@candidlens/core";
import { auth, createDb, type Database, scoringRuns } from "@candidlens/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { deleteOrgCompletely } from "./helpers.js";

const DATABASE_URL = process.env["DATABASE_URL"] ?? "";
const available = DATABASE_URL.length > 0;
const allowSkip = !process.env["CI"];
const STAMP = Date.now();
const KEYS = ["c1", "c2", "c3", "c4", "c5"];
const PEOPLE = 6;

interface Summary {
  runId: string;
  total: number;
  scored: number;
  failed: number;
  stopped?: string;
}

let db: Database;
/** Stops a batch after 700 ms, with a model that takes 250 ms each time. */
let app: ReturnType<typeof createApp>;
let headers: Record<string, string> = {};
let orgId = "";
let jobId = "";

const call = (path: string, method = "GET", body?: unknown) =>
  app.request(path, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
async function summaryOf(res: Response): Promise<Summary> {
  expect(res.status).toBe(200);
  return ((await res.json()) as { summary: Summary }).summary;
}
const runs = async () =>
  (
    (await (await call(`/api/jobs/${jobId}/runs`)).json()) as {
      runs: Array<{ id: string; status: string; failures: unknown[] | null }>;
    }
  ).runs;

beforeAll(async () => {
  if (!available) return;
  db = createDb(DATABASE_URL);
  const mock = createMockModel({
    args: {
      criteria: KEYS.map((key) => ({
        key,
        score: 3,
        confidence: 0.9,
        rationale: "Solid.",
        quote: "SKILLS",
      })),
    },
  }).model as unknown as { doGenerate: (p: unknown) => Promise<unknown> };
  const slow = {
    ...mock,
    async doGenerate(params: unknown) {
      await new Promise((r) => setTimeout(r, 250));
      return mock.doGenerate(params);
    },
  } as unknown as LanguageModel;
  app = createApp({ db, llm: slow, scoring: { timeLimitMs: 700, staleAfterMs: 60_000 } });

  const signUp = await auth.api.signUpEmail({
    body: {
      name: "Runs Tester",
      email: `runs-${STAMP}@example.com`,
      password: "Str0ng-Passw0rd!123",
    },
    returnHeaders: true,
  });
  const cookie = signUp.headers.get("set-cookie")?.split(";")[0] ?? "";
  const org = await auth.api.createOrganization({
    body: { name: "Runs Org", slug: `runs-${STAMP}` },
    headers: new Headers({ cookie }),
  });
  orgId = org.id;
  await auth.api.setActiveOrganization({
    body: { organizationId: orgId },
    headers: new Headers({ cookie }),
  });
  headers = { cookie, "content-type": "application/json" };
  const created = await call("/api/jobs", "POST", { title: "Engineer", description: "Builds." });
  jobId = ((await created.json()) as { job: { id: string } }).job.id;
  const rubric = {
    version: 1,
    key: "runs-eng",
    title: "Engineer",
    criteria: KEYS.map((key) => ({
      key,
      title: key,
      weight: 1,
      scale: [0, 1, 2, 3, 4, 5].map((n) => ({ label: String(n), description: `level ${n}` })),
      doNotUse: [],
    })),
    exclusions: [],
  };
  expect((await call(`/api/jobs/${jobId}/rubrics`, "POST", { rubric })).status).toBe(201);
  for (let i = 0; i < PEOPLE; i++) {
    const form = new FormData();
    form.append(
      "file",
      new File([`PERSON ${i}\np${i}@example.com\n\nSKILLS\nTypeScript`], `p${i}.txt`),
    );
    const up = await app.request(`/api/jobs/${jobId}/candidates`, {
      method: "POST",
      headers: { cookie },
      body: form,
    });
    expect(up.status).toBe(201);
  }
});

afterAll(async () => {
  if (available && orgId !== "") await deleteOrgCompletely(db, orgId);
});

describe.skipIf(!available && allowSkip)("scoring runs", () => {
  it("stops in time and goes on in the same run until everyone is scored", async () => {
    let summary = await summaryOf(await call(`/api/jobs/${jobId}/score`, "POST"));
    const { runId } = summary;
    expect(summary).toMatchObject({ total: PEOPLE, stopped: "time_limit" });
    expect(summary.scored).toBeGreaterThan(0);
    expect((await runs())[0]).toMatchObject({ id: runId, status: "completed" });

    for (let i = 0; summary.stopped === "time_limit" && i < PEOPLE; i++) {
      summary = await summaryOf(
        await call(`/api/jobs/${jobId}/runs/${runId}/retry-failed`, "POST"),
      );
      expect(summary.runId).toBe(runId);
    }
    expect(summary).toMatchObject({ failed: 0 });
    expect(await runs()).toMatchObject([{ id: runId, status: "completed", failures: [] }]);

    // Everything that reads one run sees everyone, not just the last round.
    const detail = await call(`/api/jobs/${jobId}/runs/${runId}`);
    expect(((await detail.json()) as { candidates: unknown[] }).candidates).toHaveLength(PEOPLE);
    const review = await call(`/api/jobs/${jobId}/review`);
    expect(((await review.json()) as { review: unknown[] }).review).toHaveLength(PEOPLE);
    const link = await call(`/api/jobs/${jobId}/share`, "POST", { title: "Report" });
    const { token } = ((await link.json()) as { link: { token: string } }).link;
    const report = await app.request(`/api/share/${token}`);
    expect(
      ((await report.json()) as { report: { candidates: unknown[] } }).report.candidates,
    ).toHaveLength(PEOPLE);

    const nothing = await call(`/api/jobs/${jobId}/runs/${runId}/retry-failed`, "POST");
    expect(nothing.status).toBe(400);
    expect(await nothing.json()).toMatchObject({ error: "nothing_to_retry" });
  });

  it("closes a run whose process is gone, and won't retry one that is going", async () => {
    const start = async (startedAt: Date) => {
      const [row] = await db
        .insert(scoringRuns)
        .values({
          jobId,
          rubricVersion: 1,
          modelId: "m",
          promptHash: "p",
          seed: 0,
          status: "running",
          startedAt,
        })
        .returning({ id: scoringRuns.id });
      return row?.id ?? "";
    };
    const going = await start(new Date());
    const busy = await call(`/api/jobs/${jobId}/runs/${going}/retry-failed`, "POST");
    expect(busy.status).toBe(409);
    expect(await busy.json()).toMatchObject({ error: "run_in_progress" });

    // Older than every candidate on the job, so it had nobody to score.
    const gone = await start(new Date(Date.now() - 2 * 60 * 60_000));
    const list = await runs();
    expect(list.find((r) => r.id === gone)?.status).toBe("failed");
    expect(list.find((r) => r.id === going)?.status).toBe("running");
    await db.delete(scoringRuns).where(eq(scoringRuns.id, going));
  });
});
