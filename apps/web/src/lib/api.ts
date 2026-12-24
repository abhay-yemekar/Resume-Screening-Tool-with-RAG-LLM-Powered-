"use client";

import { API_URL } from "./env";

export interface ApiError {
  ok: false;
  error: string;
  message?: string;
}

export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, body: ApiError) {
    super(body.message ?? body.error);
    this.status = status;
    this.code = body.error;
  }
}

function _authHeaders(cookieHeader: string | null): HeadersInit {
  return cookieHeader ? { cookie: cookieHeader } : {};
}

/**
 * Call the CandidLens API. In the browser, credentials are sent automatically
 * (same-site cookies). On the server, pass the incoming request's cookie
 * header via the `serverCookie` option so auth round-trips.
 */
export async function apiFetch<T>(
  path: string,
  init: RequestInit & { serverCookie?: string | null } = {},
): Promise<T> {
  const { serverCookie, headers, ...rest } = init;

  // Normalize any HeadersInit shape through Headers, then merge.
  const h = new Headers(headers ?? undefined);
  if (serverCookie) h.set("cookie", serverCookie);

  const finalHeaders: Record<string, string> = {};
  h.forEach((value, key) => {
    finalHeaders[key] = value;
  });

  const res = await fetch(`${API_URL}${path}`, {
    ...rest,
    credentials: "include",
    headers: finalHeaders,
  });

  const body: unknown = await res.json().catch(() => ({ ok: false, error: "bad_response" }));
  if (!res.ok) {
    throw new ApiRequestError(res.status, body as ApiError);
  }
  return body as T;
}

export function serverCookieInit(cookieHeader: string | null): { serverCookie: string | null } {
  return { serverCookie: cookieHeader };
}

// ---------- endpoint helpers ----------

export interface Job {
  id: string;
  orgId: string;
  title: string;
  description: string;
  status: "draft" | "open" | "closed";
  createdAt: string;
}

export interface RubricVersion {
  id: string;
  version: number;
  createdAt: string;
  /** Full rubric JSON (criteria with weights + anchored scales). */
  payload?: Record<string, unknown>;
}

export interface CandidateRow {
  id: string;
  language: string | null;
  sourceFileKey: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  createdAt: string;
  pageCount: number | null;
}

export interface RunRow {
  id: string;
  rubricVersion: number;
  modelId: string;
  status: "pending" | "running" | "completed" | "failed";
  /** Candidates the run could not score: [{ candidateId, error }]. */
  failures: Array<{ candidateId: string; error: string }> | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface EvidenceSpan {
  scoreId: string;
  documentId: string;
  startOffset: number;
  endOffset: number;
  quotedText: string;
}

export interface RunCandidate {
  candidateId: string;
  overall: number;
  /** Uploaded filename ("jane_doe.pdf") — null under blind review. */
  label: string | null;
  criteria: Array<{
    id: string;
    criterionKey: string;
    score: number;
    confidence: number | null;
    rationale: string | null;
    evidence: EvidenceSpan[];
  }>;
}

export interface RunDetail {
  run: RunRow;
  candidates: RunCandidate[];
}

export const listJobs = (init?: RequestInit & { serverCookie?: string | null }) =>
  apiFetch<{ ok: true; jobs: Job[] }>("/api/jobs", { ...init });

export const getJob = (jobId: string, init?: RequestInit & { serverCookie?: string | null }) =>
  apiFetch<{ ok: true; job: Job }>(`/api/jobs/${jobId}`, { ...init });

export const createJob = (
  body: { title: string; description: string },
  init?: RequestInit & { serverCookie?: string | null },
) =>
  apiFetch<{ ok: true; job: Job }>("/api/jobs", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    ...init,
  });

export const updateJob = (
  jobId: string,
  body: { title?: string; description?: string; status?: "draft" | "open" | "closed" },
  init?: RequestInit & { serverCookie?: string | null },
) =>
  apiFetch<{ ok: true; job: Job }>(`/api/jobs/${jobId}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    ...init,
  });

export const deleteJob = (jobId: string, init?: RequestInit & { serverCookie?: string | null }) =>
  apiFetch<{ ok: true; deleted: string }>(`/api/jobs/${jobId}`, {
    method: "DELETE",
    ...init,
  });

export const listRubrics = (jobId: string, init?: RequestInit & { serverCookie?: string | null }) =>
  apiFetch<{ ok: true; rubrics: RubricVersion[] }>(`/api/jobs/${jobId}/rubrics`, { ...init });

export const deriveRubric = (
  jobId: string,
  init?: RequestInit & { serverCookie?: string | null },
) =>
  apiFetch<{ ok: true; rubric: { version: number } }>(`/api/jobs/${jobId}/rubrics/derive`, {
    method: "POST",
    ...init,
  });

// ---------- semantic search & ask ----------

export interface SearchHitRow {
  candidateId: string;
  label: string | null;
  score: number;
}

export interface SearchResponse {
  ok: true;
  mode: string;
  embeddingModel: string | null;
  indexed: number;
  total: number;
  /** The server can embed resumes, so indexing them can succeed. */
  indexingEnabled: boolean;
  hits: SearchHitRow[];
}

export const searchCandidates = (
  jobId: string,
  q: string,
  init?: RequestInit & { serverCookie?: string | null },
) => apiFetch<SearchResponse>(`/api/jobs/${jobId}/search?q=${encodeURIComponent(q)}`, { ...init });

export interface AskCitation {
  chunkId: string;
  candidateId: string;
  label: string | null;
}

export interface AskResponse {
  ok: true;
  answer: string | null;
  message?: string;
  confidence?: "high" | "medium" | "low";
  citations?: AskCitation[];
}

export const askQuestion = (
  jobId: string,
  question: string,
  init?: RequestInit & { serverCookie?: string | null },
) =>
  apiFetch<AskResponse>(`/api/jobs/${jobId}/ask`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ question }),
    ...init,
  });

export const indexJobResumes = (
  jobId: string,
  init?: RequestInit & { serverCookie?: string | null },
) =>
  apiFetch<{ ok: true; indexed: number; total: number }>(`/api/jobs/${jobId}/index`, {
    method: "POST",
    ...init,
  });

/** Server-side pagination + identity search for the candidates table. */
export interface CandidateListParams {
  page?: number | undefined;
  pageSize?: number | undefined;
  /** Search uploaded filename, email, and phone (server-side ILIKE). */
  q?: string | undefined;
}

export const listCandidates = (
  jobId: string,
  params: CandidateListParams = {},
  init?: RequestInit & { serverCookie?: string | null },
) => {
  const search = new URLSearchParams();
  if (params.page && params.page > 1) search.set("page", String(params.page));
  if (params.pageSize && params.pageSize !== 25) search.set("pageSize", String(params.pageSize));
  if (params.q && params.q.trim().length > 0) search.set("q", params.q.trim());
  const qs = search.toString();
  return apiFetch<{
    ok: true;
    candidates: CandidateRow[];
    total: number;
    page: number;
    pageSize: number;
  }>(`/api/jobs/${jobId}/candidates${qs ? `?${qs}` : ""}`, { ...init });
};

// ---------- candidate report (v1.1 — candidate-side transparency) ----------

export interface CandidateReportLinkRow {
  id: string;
  message: string | null;
  revokedAt: string | null;
  createdAt: string;
  readCount: number;
}

export const listReportLinks = (
  jobId: string,
  candidateId: string,
  init?: RequestInit & { serverCookie?: string | null },
) =>
  apiFetch<{ ok: true; links: CandidateReportLinkRow[] }>(
    `/api/jobs/${jobId}/candidates/${candidateId}/report`,
    { ...init },
  );

export const createReportLink = (
  jobId: string,
  candidateId: string,
  body: { message?: string | undefined } = {},
  init?: RequestInit & { serverCookie?: string | null },
) =>
  apiFetch<{ ok: true; link: { id: string; token: string; createdAt: string } }>(
    `/api/jobs/${jobId}/candidates/${candidateId}/report`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      ...init,
    },
  );

export const revokeReportLink = (
  jobId: string,
  candidateId: string,
  linkId: string,
  init?: RequestInit & { serverCookie?: string | null },
) =>
  apiFetch<{ ok: true }>(`/api/jobs/${jobId}/candidates/${candidateId}/report/${linkId}`, {
    method: "DELETE",
    ...init,
  });

export const deleteCandidate = (
  jobId: string,
  candidateId: string,
  init?: RequestInit & { serverCookie?: string | null },
) =>
  apiFetch<{ ok: true; removed: string }>(`/api/jobs/${jobId}/candidates/${candidateId}`, {
    method: "DELETE",
    ...init,
  });

export const listRuns = (jobId: string, init?: RequestInit & { serverCookie?: string | null }) =>
  apiFetch<{ ok: true; runs: RunRow[] }>(`/api/jobs/${jobId}/runs`, { ...init });

export const getRun = (
  jobId: string,
  runId: string,
  init?: RequestInit & { serverCookie?: string | null },
) =>
  apiFetch<{ ok: true; run: RunRow; candidates: RunCandidate[] }>(
    `/api/jobs/${jobId}/runs/${runId}`,
    { ...init },
  );

export const getCandidate = (
  jobId: string,
  candidateId: string,
  opts: { blind?: boolean } & (RequestInit & { serverCookie?: string | null }) = {},
) =>
  apiFetch<{
    ok: true;
    candidate: { id: string; sourceFileKey: string | null };
    documents: Array<{
      id: string;
      kind: string;
      rawText: string;
      pageCount: number | null;
      layoutMeta: {
        kind?: string;
        charCount?: number;
        lowTextDensity?: boolean;
        atsFormat?: {
          verdict: "pass" | "warn" | "fail";
          score: number;
          findings: Array<{ code: string; label: string; detail: string }>;
        };
      } | null;
    }>;
    decisions: Array<{ stage: Stage; reason: string; decidedAt: string }>;
  }>(`/api/jobs/${jobId}/candidates/${candidateId}${opts.blind ? "?blind=1" : ""}`, opts);

export interface SkillGraphResult {
  skills: string[];
  target: string[];
  matched: string[];
  adjacent: string[];
  missing: string[];
}

/** Skill-graph adjacency for a candidate vs the job's target skills (v1.2). */
export const getCandidateSkills = (
  jobId: string,
  candidateId: string,
  init?: RequestInit & { serverCookie?: string | null },
) =>
  apiFetch<{ ok: true } & SkillGraphResult>(
    `/api/jobs/${jobId}/candidates/${candidateId}/skills`,
    init,
  );

export interface AiContentReport {
  level: "low" | "moderate" | "notable" | "insufficient_text";
  score: number | null;
  signals: Array<{ text: string; signal: string }>;
  summary: string;
}

/** Deterministic AI-content suspicion reading for a candidate (v1.2). */
export const getAiContent = (jobId: string, candidateId: string, init?: RequestInit) =>
  apiFetch<{ ok: true; aiContent: AiContentReport }>(
    `/api/jobs/${jobId}/candidates/${candidateId}/ai-content`,
    init,
  );

export const importRubric = (
  jobId: string,
  rubric: unknown,
  init?: RequestInit & { serverCookie?: string | null },
) =>
  apiFetch<{ ok: true; rubric: { version: number } }>(`/api/jobs/${jobId}/rubrics`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ rubric }),
    ...init,
  });

export interface ScoreSummary {
  runId: string;
  total: number;
  scored: number;
  failed: number;
  /** The server stopped before it reached everyone; retry the run to go on. */
  stopped?: "time_limit" | "shutdown";
  results: Array<{ candidateId: string; ok: boolean; error?: string }>;
}

export const kickoffScore = (
  jobId: string,
  init?: RequestInit & { serverCookie?: string | null },
) =>
  apiFetch<{
    ok: true;
    summary: ScoreSummary;
  }>(`/api/jobs/${jobId}/score`, { method: "POST", ...init });

/** Finish a run: score the candidates it failed on or didn't get to. */
export const retryFailed = (
  jobId: string,
  runId: string,
  init?: RequestInit & { serverCookie?: string | null },
) =>
  apiFetch<{
    ok: true;
    summary: ScoreSummary;
  }>(`/api/jobs/${jobId}/runs/${runId}/retry-failed`, { method: "POST", ...init });

export type Stage = "new" | "shortlisted" | "advanced" | "rejected";

export interface ReviewRow {
  candidateId: string;
  overall: number;
  overridden: number;
  criteria: number;
  stage: Stage;
  /** Uploaded filename ("jane_doe.pdf") — null under blind review. */
  label: string | null;
}

export const getReview = (jobId: string, init?: RequestInit & { serverCookie?: string | null }) =>
  apiFetch<{ ok: true; review: ReviewRow[] }>(`/api/jobs/${jobId}/review`, { ...init });

export const postDecision = (
  jobId: string,
  body: { candidateId: string; stage: Stage; reason: string },
  init?: RequestInit & { serverCookie?: string | null },
) =>
  apiFetch<{ ok: true; decision: { id: string } }>(`/api/jobs/${jobId}/decisions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    ...init,
  });

export const overrideScore = (
  jobId: string,
  scoreId: string,
  body: { score: number; reason: string },
  init?: RequestInit & { serverCookie?: string | null },
) =>
  apiFetch<{ ok: true; score: { id: string; score: number } }>(
    `/api/jobs/${jobId}/scores/${scoreId}`,
    {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      ...init,
    },
  );

export interface BiasAuditRow {
  group: string;
  considered: number;
  selected: number;
  selectionRate: number;
  impactRatio: number | null;
  adverseImpact: boolean | null;
  parityDifference: number;
}

export interface BiasAuditReport {
  dimension: string;
  selectedStages: Stage[];
  candidatesConsidered: number;
  withDemographics: number;
  audit: {
    referenceGroup: string;
    referenceRate: number;
    overallRate: number;
    rows: BiasAuditRow[];
    allPass: boolean;
  };
  disclaimer: string;
}

export const runBiasAudit = (
  jobId: string,
  body: { dimension: string },
  init?: RequestInit & { serverCookie?: string | null },
) =>
  apiFetch<{ ok: true } & BiasAuditReport>(`/api/jobs/${jobId}/bias-audit`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    ...init,
  });

/* ---------- Resume Doctor (phase 2) ---------- */

export interface DoctorFinding {
  code: string;
  category: string;
  severity: "fail" | "warn" | "info";
  title: string;
  detail: string;
  startOffset: number | null;
  endOffset: number | null;
  line: number | null;
  penalty: number;
}

export interface DoctorReport {
  score: number;
  band: "excellent" | "good" | "needs_work";
  findings: DoctorFinding[];
  nextSteps: string[];
  aiContent: { level: string; lines: Array<{ text: string; signal: string }> } | null;
}

export interface DoctorHistoryRow {
  id: string;
  textHash: string;
  score: number;
  band: string;
  createdAt: string;
  findingCount: number;
}

/** Run the deterministic doctor on raw resume text and record history. */
export const runDoctor = (text: string, init?: RequestInit & { serverCookie?: string | null }) =>
  apiFetch<{ ok: true; report: DoctorReport; history: DoctorHistoryRow[] }>("/api/doctor", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text }),
    ...init,
  });

/** Give an account that signs in with Google or GitHub its first password. */
export const addPassword = (newPassword: string) =>
  apiFetch<{ ok: true }>("/api/account/password", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ newPassword }),
  });

const jsonPost = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

/** Email a single-use link to `newEmail`; the change applies once it's confirmed. */
export const requestEmailChange = (newEmail: string) =>
  apiFetch<{ ok: true }>("/api/account/email", jsonPost({ newEmail }));

/** The new email waiting for confirmation, if any. */
export const pendingEmailChange = () =>
  apiFetch<{ ok: true; newEmail: string | null }>("/api/account/email/pending");

export const confirmEmailChange = (token: string) =>
  apiFetch<{ ok: true; email: string }>("/api/account/email/confirm", jsonPost({ token }));

export interface DeletionPlan {
  erase: Array<{ id: string; name: string }>;
  leave: Array<{ id: string; name: string }>;
  handOver: Array<{ id: string; name: string }>;
}

/** What deleting the account would do to each organization. */
export const accountDeletionPlan = () =>
  apiFetch<{ ok: true } & DeletionPlan>("/api/account/deletion");

export const deleteAccount = (confirmEmail: string) =>
  apiFetch<{ ok: true }>("/api/account/delete", jsonPost({ confirmEmail }));

/** Run the Doctor on a PDF, DOCX, TXT or MD file; returns the extracted text too. */
export const runDoctorFile = (file: File) => {
  const form = new FormData();
  form.set("file", file);
  return apiFetch<{ ok: true; text: string; report: DoctorReport; history: DoctorHistoryRow[] }>(
    "/api/doctor/file",
    { method: "POST", body: form },
  );
};

/** Score history (optionally narrowed to one text hash). */
export const listDoctorHistory = (
  hash?: string,
  init?: RequestInit & { serverCookie?: string | null },
) =>
  apiFetch<{
    ok: true;
    history: Array<DoctorHistoryRow & { createdBy: string | null }>;
  }>(`/api/doctor${hash ? `?hash=${encodeURIComponent(hash)}` : ""}`, { ...init });

export const deleteDoctorReport = (
  id: string,
  init?: RequestInit & { serverCookie?: string | null },
) =>
  apiFetch<{ ok: true; removed: string }>(`/api/doctor/${id}`, {
    method: "DELETE",
    ...init,
  });

/* ---------- Sharing (Wave 3) ---------- */

export interface ShareLinkRow {
  id: string;
  title: string | null;
  revokedAt: string | null;
  createdAt: string;
  readCount: number;
}

export const listShareLinks = (
  jobId: string,
  init?: RequestInit & { serverCookie?: string | null },
) => apiFetch<{ ok: true; links: ShareLinkRow[] }>(`/api/jobs/${jobId}/share`, { ...init });

export const createShareLink = (
  jobId: string,
  body: { title?: string },
  init?: RequestInit & { serverCookie?: string | null },
) =>
  apiFetch<{ ok: true; link: { id: string; token: string; createdAt: string } }>(
    `/api/jobs/${jobId}/share`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      ...init,
    },
  );

export const revokeShareLink = (
  jobId: string,
  linkId: string,
  init?: RequestInit & { serverCookie?: string | null },
) =>
  apiFetch<{ ok: true }>(`/api/jobs/${jobId}/share/${linkId}`, {
    method: "DELETE",
    ...init,
  });

export interface PublicShareReport {
  jobTitle: string;
  linkTitle: string | null;
  rubricVersion: number;
  modelId: string;
  finishedAt: string | null;
  candidates: Array<{
    candidateId: string;
    label: string | null;
    overall: number;
    criteria: Array<{ criterionKey: string; score: number; rationale: string | null }>;
  }>;
}

export const fetchPublicReport = (token: string) =>
  fetch(`/api/share/${token}`, { headers: { accept: "application/json" } });

/* ---------- Wave 4: interview kits + candidate portal ---------- */

/** Download the printable interview kit (opens in a new tab for print→PDF). */
export const interviewKitHtmlUrl = (jobId: string, runId: string, candidateId: string) =>
  `/api/jobs/${jobId}/runs/${runId}/interview-kit.html?candidate=${candidateId}`;

export interface PortalLinkRow {
  id: string;
  candidateId: string;
  submittedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export const createPortalLink = (
  jobId: string,
  candidateId: string,
  init?: RequestInit & { serverCookie?: string | null },
) =>
  apiFetch<{ ok: true; link: { id: string; token: string; createdAt: string } }>(
    `/api/jobs/${jobId}/portal/${candidateId}`,
    { method: "POST", ...init },
  );

export const revokePortalLink = (
  jobId: string,
  linkId: string,
  init?: RequestInit & { serverCookie?: string | null },
) =>
  apiFetch<{ ok: true }>(`/api/jobs/${jobId}/portal/${linkId}`, {
    method: "DELETE",
    ...init,
  });
