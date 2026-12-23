/**
 * The provider an organization saves in Settings has to be the one its
 * resumes go to. It was saved and audited, but nothing read it (#254).
 * Skips unless DATABASE_URL is set (never skips on CI).
 */
import { createMockModel, type ProviderConfig } from "@candidlens/core";
import { auth, createDb, type Database, orgSettings, scoringRuns } from "@candidlens/db";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { readLlmEnv } from "../src/env.js";
import { modelFromEnv } from "../src/model.js";
import { deleteOrgCompletely } from "./helpers.js";

const DATABASE_URL = process.env["DATABASE_URL"] ?? "";
const available = DATABASE_URL.length > 0;
const allowSkip = !process.env["CI"];
const STAMP = Date.now();
const KEYS = ["c1", "c2", "c3", "c4", "c5"];
const ENV = {
  CANDIDLENS_LLM_PROVIDER: "google",
  CANDIDLENS_LLM_MODEL: "g-1",
  CANDIDLENS_LLM_API_KEY: "test-only",
  CANDIDLENS_LLM_FALLBACKS: "groq",
  CANDIDLENS_LLM_GROQ_MODEL: "q-1",
  CANDIDLENS_LLM_GROQ_API_KEY: "test-only",
};

interface Org {
  id: string;
  headers: Record<string, string>;
  jobId: string;
}

let db: Database;
let app: ReturnType<typeof createApp>;
let chosen: Org;
let other: Org;
/** Every call each provider received. */
const calls: Record<string, unknown[]> = {};

async function makeOrg(name: string): Promise<Org> {
  const signUp = await auth.api.signUpEmail({
    body: {
      name,
      email: `provider-${name}-${STAMP}@example.com`,
      password: "Str0ng-Passw0rd!123",
    },
    returnHeaders: true,
  });
  const cookie = signUp.headers.get("set-cookie")?.split(";")[0] ?? "";
  const org = await auth.api.createOrganization({
    body: { name: `Provider ${name}`, slug: `provider-${name}-${STAMP}` },
    headers: new Headers({ cookie }),
  });
  await auth.api.setActiveOrganization({
    body: { organizationId: org.id },
    headers: new Headers({ cookie }),
  });
  const headers = { cookie, "content-type": "application/json" };
  const json = async (path: string, body: unknown) =>
    (await app.request(path, { method: "POST", headers, body: JSON.stringify(body) })).json();
  const { job } = (await json("/api/jobs", { title: "Engineer", description: "Builds." })) as {
    job: { id: string };
  };
  await json(`/api/jobs/${job.id}/rubrics`, {
    rubric: {
      version: 1,
      key: "provider-eng",
      title: "Engineer",
      criteria: KEYS.map((key) => ({
        key,
        title: key,
        weight: 1,
        scale: [0, 1, 2, 3, 4, 5].map((n) => ({ label: String(n), description: `level ${n}` })),
        doNotUse: [],
      })),
      exclusions: [],
    },
  });
  const form = new FormData();
  form.append("file", new File([`${name}\n${name}@example.com\n\nSKILLS\nTypeScript`], "r.txt"));
  const up = await app.request(`/api/jobs/${job.id}/candidates`, {
    method: "POST",
    headers: { cookie },
    body: form,
  });
  expect(up.status).toBe(201);
  return { id: org.id, headers, jobId: job.id };
}

const post = (org: Org, path: string, body?: unknown) =>
  app.request(`/api/jobs/${org.jobId}${path}`, {
    method: "POST",
    headers: org.headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const choose = (org: Org, llmProvider: string | null) =>
  app.request("/api/settings/llm", {
    method: "PUT",
    headers: org.headers,
    body: JSON.stringify({ llmProvider }),
  });
/** The providers called since the last check. */
function used(): string[] {
  const ids = Object.keys(calls).filter((id) => (calls[id]?.length ?? 0) > 0);
  for (const id of Object.keys(calls)) calls[id]?.splice(0);
  return ids;
}

beforeAll(async () => {
  if (!available) return;
  db = createDb(DATABASE_URL);
  const llm = readLlmEnv(ENV as unknown as NodeJS.ProcessEnv);
  const resolve = (({ id }: ProviderConfig) => {
    const mock = createMockModel({
      provider: id,
      args: {
        criteria: KEYS.map((key) => ({
          key,
          score: 3,
          confidence: 0.9,
          rationale: "Solid.",
          quote: "SKILLS",
        })),
      },
    });
    const log = calls[id] ?? [];
    calls[id] = log;
    const push = mock.calls.push.bind(mock.calls);
    mock.calls.push = (...items) => {
      log.push(...items);
      return push(...items);
    };
    return mock.model;
  }) as never;
  app = createApp({
    db,
    llm: modelFromEnv(llm, undefined, resolve),
    llmForChoice: (choice) => modelFromEnv(llm, choice, resolve),
  });
  chosen = await makeOrg("chosen");
  other = await makeOrg("other");
});

afterAll(async () => {
  if (!available) return;
  for (const org of [chosen, other]) if (org) await deleteOrgCompletely(db, org.id);
});

describe.skipIf(!available && allowSkip)("organization provider choice", () => {
  // Settings checks a choice against the server's environment.
  beforeEach(() => {
    for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
  });
  afterEach(() => vi.unstubAllEnvs());

  it("uses the server's provider without a choice", async () => {
    expect((await post(chosen, "/score")).status).toBe(200);
    expect(used()).toEqual(["google"]);
  });

  it("sends scoring, retries, rubric drafts and Ask to the chosen provider", async () => {
    expect((await choose(chosen, "groq")).status).toBe(200);

    expect((await post(chosen, "/score")).status).toBe(200);
    expect(used()).toEqual(["groq"]);
    const runs = await db.select().from(scoringRuns).where(eq(scoringRuns.jobId, chosen.jobId));
    const run = runs.find((r) => r.modelId.startsWith("groq"));
    expect(run?.status).toBe("completed");

    const list = await app.request(`/api/jobs/${chosen.jobId}/candidates`, {
      headers: chosen.headers,
    });
    const [candidate] = ((await list.json()) as { candidates: Array<{ id: string }> }).candidates;
    await db
      .update(scoringRuns)
      .set({ failures: [{ candidateId: candidate?.id ?? "", error: "test" }] as never })
      .where(eq(scoringRuns.id, run?.id ?? ""));
    expect((await post(chosen, `/runs/${run?.id}/retry-failed`)).status).toBe(200);
    expect(used()).toEqual(["groq"]);

    // These mocks answer with scores, so the replies are not checked.
    await post(chosen, "/rubrics/derive");
    expect(used()).toEqual(["groq"]);
    await post(chosen, "/ask", { question: "Who knows TypeScript?" });
    expect(used()).toEqual(["groq"]);
  });

  it("leaves other organizations on the server's provider", async () => {
    expect((await post(other, "/score")).status).toBe(200);
    expect(used()).toEqual(["google"]);
  });

  it("goes back to the server's provider on request, or when the choice is gone", async () => {
    expect((await choose(chosen, null)).status).toBe(200);
    expect((await post(chosen, "/score")).status).toBe(200);
    expect(used()).toEqual(["google"]);

    // Saved while the server still had it; removed from the environment since.
    await db
      .update(orgSettings)
      .set({ llmProvider: { llmProvider: "mistral", fallbackOrder: [] } })
      .where(eq(orgSettings.orgId, chosen.id));
    expect((await post(chosen, "/score")).status).toBe(200);
    expect(used()).toEqual(["google"]);
  });
});
