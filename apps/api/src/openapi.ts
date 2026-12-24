/**
 * The public API contract, served at GET /api/openapi.json. Hand-authored
 * (no codegen dependency) and kept honest by tests/openapi.test.ts, which
 * checks it against the routes the app actually serves, each way.
 */

import { API_VERSION } from "./version.js";

/** Every error body: `{ ok: false, error, message? }` (see `app.onError`). */
const errorResponse = {
  description:
    "Error envelope. `error` is a stable machine-readable code (e.g. `unauthorized`, `forbidden`, `not_found`, `invalid_body`, `llm_not_configured`, `internal_error`); `message`, when present, explains it for people.",
  content: {
    "application/json": {
      schema: {
        type: "object",
        required: ["ok", "error"],
        properties: {
          ok: { type: "boolean", const: false },
          error: { type: "string", description: "Stable machine-readable code." },
          message: { type: "string", description: "Human-readable explanation, when given." },
          errorId: {
            type: "string",
            description: "On `internal_error` only: an id to quote when reporting the problem.",
          },
        },
      },
    },
  },
} as const;

const job = {
  type: "object",
  properties: {
    id: { type: "string", format: "uuid" },
    organizationId: { type: "string", format: "uuid" },
    title: { type: "string" },
    description: { type: "string", description: "Full job description text (JD)." },
    status: { type: "string", enum: ["draft", "open", "closed"] },
    createdAt: { type: "string", format: "date-time" },
  },
} as const;

const rubric = {
  type: "object",
  description:
    "Versioned scoring rubric: criteria with six anchored levels each, weights summing to 1. Forkable and importable JSON.",
  properties: {
    id: { type: "string", format: "uuid" },
    jobId: { type: "string", format: "uuid" },
    version: { type: "integer" },
    title: { type: "string" },
    criteria: {
      type: "array",
      items: {
        type: "object",
        properties: {
          key: { type: "string" },
          title: { type: "string" },
          weight: { type: "number" },
          description: { type: "string" },
          levels: {
            type: "array",
            description: "Exactly six anchored levels, 0–5.",
            items: {
              type: "object",
              properties: {
                score: { type: "integer", minimum: 0, maximum: 5 },
                label: { type: "string" },
                anchor: { type: "string" },
              },
            },
          },
        },
      },
    },
    promptHash: { type: "string", description: "Hash of the derivation prompt, for audit." },
  },
} as const;

const candidate = {
  type: "object",
  properties: {
    id: { type: "string", format: "uuid" },
    jobId: { type: "string", format: "uuid" },
    displayName: { type: "string", description: "File label; never parsed from resume identity." },
    contactEmail: { type: "string", nullable: true, description: "Null during blind review." },
    contactPhone: { type: "string", nullable: true, description: "Null during blind review." },
    source: { type: "string", enum: ["upload", "zip"] },
    createdAt: { type: "string", format: "date-time" },
  },
} as const;

const scoreRow = {
  type: "object",
  description: "Per-criterion score with quoted evidence located in the document text.",
  properties: {
    criterionKey: { type: "string" },
    score: { type: "integer", minimum: 0, maximum: 5 },
    rationale: { type: "string" },
    evidence: {
      type: "array",
      items: {
        type: "object",
        properties: {
          quotedText: { type: "string" },
          start: { type: "integer", description: "Char offset into the document text." },
          end: { type: "integer" },
        },
      },
    },
  },
} as const;

const jsonBody = (schema: object) => ({
  required: true,
  content: { "application/json": { schema } },
});

const ok = (schema: object, description = "Success.") => ({
  description,
  content: { "application/json": { schema } },
});

/** OpenAPI 3.1 document describing the entire authenticated surface. */
export const openApiDocument = {
  openapi: "3.1.0",
  info: {
    title: "CandidLens API",
    version: API_VERSION,
    description:
      "Glass-box AI resume screening: LLM scoring against versioned rubrics with evidence spans, hash-chained audit trail, and adverse-impact reporting. Every endpoint is organization-scoped; roles are owner > recruiter > hiring_manager > viewer. Authenticate via the cookie session issued by the better-auth endpoints under `/api/auth`.",
  },
  servers: [{ url: "/", description: "Current host" }],
  tags: [
    { name: "Auth" },
    { name: "Account" },
    { name: "Jobs" },
    { name: "Rubrics" },
    { name: "Candidates" },
    { name: "Scoring" },
    { name: "Review" },
    { name: "Bias audit" },
    { name: "Sharing" },
    { name: "Resume Doctor" },
  ],
  components: {
    securitySchemes: {
      sessionCookie: { type: "apiKey", in: "cookie", name: "better-auth.session_token" },
    },
  },
  security: [{ sessionCookie: [] }],
  paths: {
    "/api/health": {
      get: {
        tags: ["Jobs"],
        summary: "Liveness probe (public).",
        security: [],
        responses: {
          200: ok({
            type: "object",
            properties: {
              ok: { type: "boolean" },
              service: { type: "string" },
              version: { type: "string" },
            },
          }),
        },
      },
    },
    "/api/openapi.json": {
      get: {
        tags: ["Jobs"],
        summary: "This document (public).",
        security: [],
        responses: {
          200: ok({ type: "object", description: "OpenAPI 3.1 description of this API." }),
        },
      },
    },
    "/api/auth/sign-up/email": {
      post: {
        tags: ["Auth"],
        summary: "Create an account (email + password).",
        security: [],
        requestBody: jsonBody({
          type: "object",
          required: ["email", "password", "name"],
          properties: {
            email: { type: "string", format: "email" },
            password: { type: "string", minLength: 8 },
            name: { type: "string" },
          },
        }),
        responses: { 200: ok({ type: "object" }), 403: errorResponse },
      },
    },
    "/api/auth/sign-in/email": {
      post: {
        tags: ["Auth"],
        summary: "Sign in; sets the session cookie used by every other endpoint.",
        security: [],
        requestBody: jsonBody({
          type: "object",
          required: ["email", "password"],
          properties: { email: { type: "string", format: "email" }, password: { type: "string" } },
        }),
        responses: { 200: ok({ type: "object" }), 401: errorResponse },
      },
    },
    "/api/auth/get-session": {
      get: {
        tags: ["Auth"],
        summary: "Current session (user + active organization).",
        responses: { 200: ok({ type: "object" }) },
      },
    },
    "/api/auth/organization/list": {
      get: {
        tags: ["Auth"],
        summary: "Organizations the user belongs to.",
        responses: { 200: ok({ type: "array", items: { type: "object" } }) },
      },
    },
    "/api/auth/organization/create": {
      post: {
        tags: ["Auth"],
        summary: "Create an organization (caller becomes owner).",
        requestBody: jsonBody({
          type: "object",
          required: ["name", "slug"],
          properties: { name: { type: "string" }, slug: { type: "string" } },
        }),
        responses: { 200: ok({ type: "object" }), 400: errorResponse },
      },
    },
    "/api/auth/organization/set-active": {
      post: {
        tags: ["Auth"],
        summary: "Activate an organization; subsequent calls are scoped to it.",
        requestBody: jsonBody({
          type: "object",
          required: ["organizationId"],
          properties: { organizationId: { type: "string", format: "uuid" } },
        }),
        responses: { 200: ok({ type: "object" }) },
      },
    },
    "/api/jobs": {
      get: {
        tags: ["Jobs"],
        summary: "List jobs in the active organization.",
        responses: {
          200: ok({ type: "object", properties: { jobs: { type: "array", items: job } } }),
          401: errorResponse,
        },
      },
      post: {
        tags: ["Jobs"],
        summary: "Create a job. Requires recruiter or owner.",
        requestBody: jsonBody({
          type: "object",
          required: ["title", "description"],
          properties: {
            title: { type: "string" },
            description: { type: "string", description: "The JD text; drives rubric derivation." },
            status: { type: "string", enum: ["draft", "open", "closed"] },
          },
        }),
        responses: { 201: ok({ type: "object", properties: { job } }), 401: errorResponse },
      },
    },
    "/api/jobs/{id}": {
      get: {
        tags: ["Jobs"],
        summary: "Job detail.",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } },
        ],
        responses: { 200: ok({ type: "object", properties: { job } }), 404: errorResponse },
      },
      patch: {
        tags: ["Jobs"],
        summary: "Update title/description/status. Requires recruiter or owner.",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } },
        ],
        requestBody: jsonBody({
          type: "object",
          properties: {
            title: { type: "string" },
            description: { type: "string" },
            status: { type: "string", enum: ["draft", "open", "closed"] },
          },
        }),
        responses: { 200: ok({ type: "object", properties: { job } }) },
      },
      delete: {
        tags: ["Jobs"],
        summary: "Delete a job and its candidates/scores/decisions. Owner-only; audit-logged.",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } },
        ],
        responses: { 200: ok({ type: "object" }), 404: errorResponse },
      },
    },
    "/api/jobs/{jobId}/rubrics": {
      get: {
        tags: ["Rubrics"],
        summary: "All rubric versions for the job.",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
        ],
        responses: {
          200: ok({ type: "object", properties: { rubrics: { type: "array", items: rubric } } }),
        },
      },
      post: {
        tags: ["Rubrics"],
        summary: "Import a rubric JSON (validated; version auto-incremented).",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
        ],
        requestBody: jsonBody({ type: "object", properties: { rubric } }),
        responses: { 201: ok({ type: "object", properties: { rubric } }), 422: errorResponse },
      },
    },
    "/api/jobs/{jobId}/rubrics/{version}": {
      get: {
        tags: ["Rubrics"],
        summary: "One rubric version.",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
          { name: "version", in: "path", required: true, schema: { type: "integer" } },
        ],
        responses: { 200: ok({ type: "object", properties: { rubric } }), 404: errorResponse },
      },
    },
    "/api/jobs/{jobId}/rubrics/derive": {
      post: {
        tags: ["Rubrics"],
        summary:
          "Derive a rubric from the JD with the LLM. Slugged criteria, six anchored levels, weights normalized. Requires LLM configuration.",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
        ],
        requestBody: jsonBody({ type: "object" }),
        responses: {
          201: ok({ type: "object", properties: { rubric } }),
          503: {
            ...errorResponse,
            description: "`llm_not_configured` — no provider key in the environment.",
          },
          502: errorResponse,
        },
      },
    },
    "/api/jobs/{jobId}/candidates": {
      get: {
        tags: ["Candidates"],
        summary: "Candidate list with latest scores (read model).",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
          {
            name: "blind",
            in: "query",
            required: false,
            schema: { type: "string", enum: ["1", "true"] },
            description:
              "Mask identity cues (name/contact/school) while keeping evidence offsets aligned.",
          },
        ],
        responses: {
          200: ok({
            type: "object",
            properties: { candidates: { type: "array", items: candidate } },
          }),
        },
      },
      post: {
        tags: ["Candidates"],
        summary:
          "Upload one resume (multipart `.txt/.md/.pdf`). Text is extracted, hashed, and deduplicated per job.",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
        ],
        requestBody: {
          required: true,
          content: {
            "multipart/form-data": {
              schema: {
                type: "object",
                required: ["file"],
                properties: { file: { type: "string", format: "binary" } },
              },
            },
          },
        },
        responses: {
          201: ok({
            type: "object",
            properties: {
              candidate,
              deduped: {
                type: "boolean",
                description: "True when the content hash already existed.",
              },
            },
          }),
          415: errorResponse,
        },
      },
    },
    "/api/jobs/{jobId}/candidates/zip": {
      post: {
        tags: ["Candidates"],
        summary: "Bulk upload a ZIP of resumes; per-file dedupe, per-file errors reported.",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
        ],
        requestBody: {
          required: true,
          content: {
            "multipart/form-data": {
              schema: {
                type: "object",
                required: ["file"],
                properties: {
                  file: { type: "string", format: "binary", description: "ZIP archive" },
                },
              },
            },
          },
        },
        responses: {
          201: ok({
            type: "object",
            properties: {
              created: { type: "integer" },
              deduped: { type: "integer" },
              failed: { type: "array", items: { type: "object" } },
            },
          }),
        },
      },
    },
    "/api/jobs/{jobId}/candidates/{candidateId}": {
      get: {
        tags: ["Candidates"],
        summary: "Candidate detail: documents, runs, decision history.",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
          {
            name: "candidateId",
            in: "path",
            required: true,
            schema: { type: "string", format: "uuid" },
          },
        ],
        responses: { 200: ok({ type: "object" }), 404: errorResponse },
      },
      delete: {
        tags: ["Candidates"],
        summary: "Remove a candidate and everything stored for them.",
        description:
          "Org members with edit rights (recruiter or above). Scores, evidence, documents, decisions and demographics are deleted with the candidate; the audit trail keeps a `candidate.removed` entry. Returns { removed } with the candidate's id.",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
          {
            name: "candidateId",
            in: "path",
            required: true,
            schema: { type: "string", format: "uuid" },
          },
        ],
        responses: { 200: ok({ type: "object" }), 404: errorResponse },
      },
    },
    "/api/jobs/{jobId}/candidates/{candidateId}/resume": {
      get: {
        tags: ["Candidates"],
        summary: "Serve the original uploaded resume file (inline).",
        description:
          "Returns the stored original bytes with their content type. 404 when nothing was stored (legacy rows) or when blind review is active — the original file carries identity cues.",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
          {
            name: "candidateId",
            in: "path",
            required: true,
            schema: { type: "string", format: "uuid" },
          },
        ],
        responses: {
          200: {
            description: "The original file bytes.",
            content: {
              "application/pdf": { schema: { type: "string", format: "binary" } },
              "text/plain": { schema: { type: "string" } },
            },
          },
          404: errorResponse,
        },
      },
    },
    "/api/jobs/{jobId}/audit-snapshots": {
      get: {
        tags: ["Analytics"],
        summary: "Bias-audit snapshot trend for this job (newest first).",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
        ],
        responses: { 200: ok({ type: "object" }), 404: errorResponse },
      },
      post: {
        tags: ["Analytics"],
        summary: "Take a bias-audit snapshot now (manual trigger).",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
        ],
        requestBody: {
          required: false,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  dimension: {
                    type: "string",
                    enum: ["gender", "race_ethnicity", "age_band", "disability"],
                  },
                },
              },
            },
          },
        },
        responses: { 201: ok({ type: "object" }), 404: errorResponse, 409: errorResponse },
      },
    },
    "/api/cron/audit-snapshots": {
      post: {
        tags: ["Analytics"],
        summary: "Scheduled snapshot of every org job (Bearer CRON_SECRET).",
        description:
          "For Vercel Cron / GitHub Actions schedules / plain cron. Fails closed when CRON_SECRET is unset. Every snapshot is appended to the hash-chained audit log.",
        responses: {
          200: ok({ type: "object" }),
          401: errorResponse,
        },
      },
    },
    "/api/tokens": {
      get: {
        tags: ["Tokens"],
        summary: "List this org's API tokens (metadata only).",
        description: "Owner-only. Never returns raw secrets.",
        responses: { 200: ok({ type: "object" }) },
      },
      post: {
        tags: ["Tokens"],
        summary: "Create an API token for ATS integrations.",
        description:
          "Owner-only. The raw token (hl_…) is returned exactly once; only its SHA-256 hash is stored. Body: { label }.",
        responses: { 201: ok({ type: "object" }) },
      },
    },
    "/api/tokens/{tokenId}": {
      delete: {
        tags: ["Tokens"],
        summary: "Revoke an API token instantly.",
        description: "Owner-only; audited. Existing integrations fail closed on next use.",
        responses: { 200: ok({ type: "object" }) },
      },
    },
    "/api/settings/llm": {
      get: {
        tags: ["Settings"],
        summary: "The organization's model provider choice and the providers this server offers.",
        description:
          "Any org member. Returns { setting: { llmProvider, fallbackOrder }, configured: [{ id, label, model }], providerLabels, migrationsPending } and, when the server's model settings are invalid, llmConfigError. Provider keys are never returned.",
        responses: { 200: ok({ type: "object" }) },
      },
      put: {
        tags: ["Settings"],
        summary: "Choose the organization's model provider and fallback order.",
        description:
          "Owner-only; audited. Scoring, retries, rubric drafts and Ask try the chosen provider first, then the server's others when it is overloaded or rate-limited. Body: { llmProvider, fallbackOrder? }, where llmProvider is a provider id or null for the server default and fallbackOrder, up to 6 distinct ids, replaces the server's fallbacks. A saved provider the server no longer has is skipped. Ids: google, anthropic, groq, openrouter, mistral, cerebras, ollama. 400 `provider_not_configured` when the server has no key for one of them; 503 `migrations_pending` when the settings table does not exist yet.",
        responses: { 200: ok({ type: "object" }), 400: errorResponse, 503: errorResponse },
      },
    },
    "/api/settings/llm/test": {
      post: {
        tags: ["Settings"],
        summary: "Check which configured model providers answer right now.",
        description:
          "Any org member. Sends each configured provider a tiny request and returns { results: [{ id, ok, latencyMs, error }] }.",
        responses: { 200: ok({ type: "object" }) },
      },
    },
    "/api/public/parse": {
      post: {
        tags: ["Integrations"],
        summary: "Public parser: resume text or file → JSON-Resume-compatible profile. Stateless.",
        description:
          "Bearer token (org API token, same credentials as the ATS webhook). Send multipart/form-data with a `file` part (txt/md/pdf/docx) or application/json with a `text` field. Returns the parsed profile, content hash (SHA-256 of extracted text, for caller-side dedupe), language, page count, and layout warnings. Nothing is stored server-side; rate limited per token (default 60 requests/minute, 429 + Retry-After).",
        responses: {
          200: ok({
            type: "object",
            properties: {
              parsed: {
                type: "object",
                description:
                  "JSON-Resume-compatible profile: name, email, phone, profiles, summary, work, education, skills, certifications, language.",
              },
              contentHash: {
                type: "string",
                description: "SHA-256 of the extracted text — dedupe key used across the product.",
              },
              kind: { type: "string", description: "Sniffed document kind (txt/md/pdf/docx)." },
              pageCount: { type: "integer" },
              extractedChars: { type: "integer" },
              warnings: { type: "array", items: { type: "string" } },
              formatCheck: {
                type: "object",
                description:
                  "ATS format check (v1.4): deterministic parse simulation. verdict pass|warn|fail, score 0-100, and actionable findings (text layer, layout, encoding, structure).",
                properties: {
                  verdict: { type: "string", enum: ["pass", "warn", "fail"] },
                  score: { type: "integer" },
                  findings: {
                    type: "array",
                    items: {
                      type: "object",
                      properties: {
                        code: { type: "string" },
                        label: { type: "string" },
                        detail: { type: "string" },
                      },
                    },
                  },
                },
              },
            },
          }),
          401: errorResponse,
          413: errorResponse,
          415: errorResponse,
          422: errorResponse,
          429: errorResponse,
        },
      },
    },
    "/api/webhooks/ats": {
      post: {
        tags: ["Integrations"],
        summary: "Inbound ATS webhook: screen one candidate from an ATS event.",
        description:
          "Bearer token (API token, org-scoped). Body: { jobId, candidate: { resumeUrl, name?, email? } }. CandidLens fetches the resume (HTTPS on a public host only; redirects are re-checked, max 10 MiB), ingests it into the job (idempotent per text hash — safe to retry), and the review queue fills in. Read results back via the API or CLI.",
        responses: { 200: ok({ type: "object" }), 201: ok({ type: "object" }) },
      },
    },
    "/api/doctor": {
      post: {
        tags: ["Resume Doctor"],
        summary: "Check a resume: deterministic findings, a 0–100 score and a band.",
        description:
          "Session required; an organization is not (candidates use this too). Body: { text } (at least 120 non-whitespace characters, at most 200,000). No LLM and no network fetches: the same text always gets the same report, with every finding pinned to a character span. On the recruiter side of an organization the score is saved to its history (only a hash of the text is stored) and that text's history is returned; on the candidate side, or without an organization, nothing is saved and history is empty.",
        responses: { 200: ok({ type: "object" }) },
      },
      get: {
        tags: ["Resume Doctor"],
        summary: "Saved Resume Doctor scores for the active organization, newest first.",
        description:
          "Org members (viewer role or above). Optional ?hash= narrows to one resume text's history.",
        parameters: [
          {
            name: "hash",
            in: "query",
            required: false,
            schema: { type: "string" },
            description: "Text hash returned by a previous check.",
          },
        ],
        responses: { 200: ok({ type: "object" }) },
      },
    },
    "/api/account/password": {
      post: {
        tags: ["Account"],
        summary: "Add a first password to an account created with Google or GitHub.",
        description:
          "Session required; an organization is not. Body: { newPassword } (8–128 characters). Lets an account that signs in with Google or GitHub also sign in with email and password. 409 `password_already_set` when the account has one (change it through the auth API instead); 403 `session_not_fresh` when the user signed in more than 15 minutes ago and must sign in again first; 415 when the body is not JSON.",
        responses: { 200: ok({ type: "object" }) },
      },
    },
    "/api/account/email": {
      post: {
        tags: ["Account"],
        summary: "Start changing the sign-in email: send a confirmation link to the new address.",
        description:
          "Session required; an organization is not. Body: { newEmail }. The user must have signed in within the last 15 minutes (403 `session_not_fresh`). The link is valid for 1 hour and only opens a page: the change applies when the same signed-in user confirms it there. A new request replaces the previous link. 400 `same_email`; 409 `email_in_use`; 429 when too many links were sent; 503 `email_unavailable` when the server cannot send email; 415 when the body is not JSON.",
        responses: {
          200: ok({ type: "object" }),
          400: errorResponse,
          403: errorResponse,
          409: errorResponse,
        },
      },
    },
    "/api/account/email/pending": {
      get: {
        tags: ["Account"],
        summary: "The email change waiting for confirmation, if any.",
        description: "Session required. Returns { newEmail }, null when no change is waiting.",
        responses: { 200: ok({ type: "object" }), 401: errorResponse },
      },
    },
    "/api/account/email/confirm": {
      post: {
        tags: ["Account"],
        summary: "Confirm an email change with the token from the link.",
        description:
          "Session required: the user who asked for the change. Body: { token }. Returns { email }. Confirming also cancels any open password-reset link, and the old address gets a notice. 400 `invalid_token` when the token is wrong, used or expired; 409 `email_in_use` when another account took the address meanwhile; 415 when the body is not JSON.",
        responses: { 200: ok({ type: "object" }), 400: errorResponse, 409: errorResponse },
      },
    },
    "/api/account/deletion": {
      get: {
        tags: ["Account"],
        summary: "What deleting the account would do, for the confirmation screen.",
        description:
          "Session required. Returns { erase, leave, handOver }, each a list of organizations as { id, name }: erase holds those where the user is the only member (deleted with everything in them), leave those where another owner remains, and handOver those where the user must make someone else an owner first.",
        responses: { 200: ok({ type: "object" }), 401: errorResponse },
      },
    },
    "/api/account/delete": {
      post: {
        tags: ["Account"],
        summary: "Delete your own account.",
        description:
          "Session required, signed in within the last 15 minutes (403 `session_not_fresh`). Body: { confirmEmail }, the account's email typed back (400 `confirm_mismatch` otherwise). Erases organizations where the user is the only member, leaves the others and revokes the API tokens the user created there. The account's name, email, password, sign-in links and sessions are removed; audit entries stay. 409 `hand_over_ownership` while the user is the only owner of an organization with other members; 409 `organizations_changed` when the user's organizations changed during the request, in which case nothing was deleted; 415 when the body is not JSON.",
        responses: {
          200: ok({ type: "object" }),
          400: errorResponse,
          403: errorResponse,
          409: errorResponse,
        },
      },
    },
    "/api/doctor/file": {
      post: {
        tags: ["Resume Doctor"],
        summary: "Check a resume file: PDF, Word (.docx), .txt or .md.",
        description:
          "Same rules and response as POST /api/doctor, for multipart/form-data with a `file` part (at most 10 MiB). The file's text is extracted in memory and returned as `text`, which the findings' spans point into; the file is not stored. 422 `unreadable_document` for a scanned PDF or an unsupported format.",
        responses: { 200: ok({ type: "object" }) },
      },
    },
    "/api/doctor/{id}": {
      delete: {
        tags: ["Resume Doctor"],
        summary: "Delete one saved Resume Doctor score from the organization's history.",
        description: "Org members with edit rights (recruiter or above).",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: { 200: ok({ type: "object" }) },
      },
    },
    "/api/analytics": {
      get: {
        tags: ["Analytics"],
        summary: "Org-wide read-only aggregates for the recruiter dashboard.",
        description:
          "Jobs by status, pipeline stages (latest decision per candidate), criterion-score distribution, median upload-to-decision time, and bias-audit outcomes sourced from the hash-chained audit log. Viewer role is enough.",
        responses: { 200: ok({ type: "object" }) },
      },
    },
    "/api/talent-pool": {
      get: {
        tags: ["Talent pool"],
        summary:
          "Org-wide candidate rediscovery across every job: identity search, skill filter, stage filter, and rubric-weighted minimum score, with facet counts.",
        parameters: [
          {
            name: "q",
            in: "query",
            required: false,
            schema: { type: "string", maxLength: 200 },
            description:
              "Identity search across uploaded filename, email, and phone. Ignored in blind mode.",
          },
          {
            name: "skills",
            in: "query",
            required: false,
            schema: { type: "string" },
            description:
              "Comma-separated skill names; matches the parsed resume skills (falls back to full-text extraction).",
          },
          {
            name: "stage",
            in: "query",
            required: false,
            schema: { type: "string", enum: ["new", "shortlisted", "advanced", "rejected"] },
            description: "Filter to candidates whose latest decision is this stage.",
          },
          {
            name: "minScore",
            in: "query",
            required: false,
            schema: { type: "number", minimum: 1, maximum: 100 },
            description:
              "Minimum rubric-weighted overall (0-100) on the candidate's most recent completed run.",
          },
          { name: "page", in: "query", required: false, schema: { type: "integer", minimum: 1 } },
          {
            name: "pageSize",
            in: "query",
            required: false,
            schema: { type: "integer", minimum: 1, maximum: 100 },
          },
          {
            name: "blind",
            in: "query",
            required: false,
            schema: { type: "string", enum: ["1", "true"] },
            description:
              "Mask identity cues; the q filter is ignored (a match would confirm existence).",
          },
        ],
        responses: {
          200: ok({
            type: "object",
            properties: {
              candidates: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    id: { type: "string", format: "uuid" },
                    jobId: { type: "string", format: "uuid" },
                    jobTitle: { type: "string" },
                    label: { type: "string", nullable: true },
                    stage: {
                      type: "string",
                      nullable: true,
                      enum: ["new", "shortlisted", "advanced", "rejected", null],
                    },
                    skills: { type: "array", items: { type: "string" } },
                    overall: {
                      type: "number",
                      nullable: true,
                      description:
                        "Rubric-weighted overall 0-100 from the latest completed run; null when never scored.",
                    },
                    rubricVersion: { type: "integer", nullable: true },
                    runId: { type: "string", nullable: true },
                  },
                },
              },
              total: { type: "integer" },
              page: { type: "integer" },
              pageSize: { type: "integer" },
              facets: {
                type: "object",
                properties: {
                  stages: { type: "object", additionalProperties: { type: "integer" } },
                  skills: {
                    type: "array",
                    items: {
                      type: "object",
                      properties: { skill: { type: "string" }, count: { type: "integer" } },
                    },
                  },
                },
              },
            },
          }),
        },
      },
    },
    "/api/talent-pool/shortlist": {
      post: {
        tags: ["Talent pool"],
        summary:
          "Shortlist a rediscovered candidate. Recorded as a regular decision on the candidate's own job (required-reason, hash-chain audited), so it appears in review, analytics, and bias audits.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["candidateId"],
                properties: {
                  candidateId: { type: "string", format: "uuid" },
                  reason: {
                    type: "string",
                    maxLength: 500,
                    description: "Defaults to a rediscovery note when omitted.",
                  },
                },
              },
            },
          },
        },
        responses: {
          201: ok({ type: "object" }),
          404: errorResponse,
        },
      },
    },
    "/api/talent-pool/add-to-job": {
      post: {
        tags: ["Talent pool"],
        summary:
          "Add a rediscovered candidate to another open job. Re-ingests the stored original file through the real pipeline (parse, per-job dedupe, ATS format check, search index), so the copy is a first-class candidate on the target job. Audited with a link back to the source.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["candidateId", "jobId"],
                properties: {
                  candidateId: { type: "string", format: "uuid" },
                  jobId: { type: "string", format: "uuid" },
                  reason: {
                    type: "string",
                    maxLength: 500,
                    description: "Defaults to a rediscovery note when omitted.",
                  },
                },
              },
            },
          },
        },
        responses: {
          201: ok({ type: "object" }),
          200: ok({ type: "object" }),
          404: errorResponse,
          409: errorResponse,
        },
      },
    },
    "/api/jobs/{jobId}/candidates/{candidateId}/ai-content": {
      get: {
        tags: ["Candidates"],
        summary: "AI-content suspicion reading for this candidate's resume (deterministic).",
        description:
          "Heuristic, no LLM: flags AI-typical phrasing and structure as 'worth probing in the interview'. Levels: low / moderate / notable / insufficient_text. Never a verdict.",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
          {
            name: "candidateId",
            in: "path",
            required: true,
            schema: { type: "string", format: "uuid" },
          },
        ],
        responses: {
          200: ok({ type: "object" }),
          404: errorResponse,
        },
      },
    },
    "/api/jobs/{jobId}/candidates/{candidateId}/skills": {
      get: {
        tags: ["Candidates"],
        summary: "Skill-graph adjacency for this candidate against the job's target skills.",
        description:
          "Deterministic (no LLM): matched / adjacent / missing skills computed from the parsed resume against skills extracted from the job description (or an explicit `skills` comma list). Adjacent = same skill family, the 'also strong at' signal.",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
          {
            name: "candidateId",
            in: "path",
            required: true,
            schema: { type: "string", format: "uuid" },
          },
          {
            name: "skills",
            in: "query",
            required: false,
            schema: { type: "string" },
            description: "Comma-separated target skills; defaults to skills extracted from the JD.",
          },
        ],
        responses: { 200: ok({ type: "object" }), 404: errorResponse },
      },
    },
    "/api/jobs/{jobId}/candidates/{candidateId}/demographics": {
      put: {
        tags: ["Bias audit"],
        summary:
          "Record a candidate's self-reported value for one demographic dimension (e.g. `gender`, `race_ethnicity`). Merged per dimension; used only for aggregate adverse-impact math. Requires recruiter or owner. The reply never includes the answers on record.",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
          {
            name: "candidateId",
            in: "path",
            required: true,
            schema: { type: "string", format: "uuid" },
          },
        ],
        requestBody: jsonBody({
          type: "object",
          required: ["dimension", "value"],
          properties: {
            dimension: { type: "string", minLength: 1, maxLength: 64, examples: ["gender"] },
            value: { type: "string", minLength: 1, maxLength: 64 },
          },
        }),
        responses: {
          200: ok({ type: "object", properties: { ok: { type: "boolean" } } }),
          400: errorResponse,
          403: errorResponse,
          404: errorResponse,
        },
      },
    },
    "/api/jobs/{jobId}/score": {
      post: {
        tags: ["Scoring"],
        summary:
          "Score every candidate on the job against its latest rubric. Answers when the run is done. Requires LLM configuration.",
        description:
          "Recruiter or above. Returns { summary: { runId, rubricVersion, total, scored, failed, stopped?, results: [{ candidateId, ok, error? }] } }. On a host that limits how long a request may take, such as the hosted app, a large batch stops early: `stopped` is `time_limit`, the candidates it didn't reach are among the failures, and retry-failed goes on in the same run. `stopped` is `shutdown` when the server was stopped. 409 `no_rubric` without a rubric.",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
        ],
        requestBody: jsonBody({ type: "object" }),
        responses: {
          200: ok({ type: "object", properties: { summary: { type: "object" } } }),
          409: errorResponse,
          503: errorResponse,
        },
      },
    },
    "/api/jobs/{jobId}/runs": {
      get: {
        tags: ["Scoring"],
        summary: "Scoring runs for this job (most recent first).",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
        ],
        responses: {
          200: ok({
            type: "object",
            properties: { runs: { type: "array", items: { type: "object" } } },
          }),
        },
      },
    },
    "/api/jobs/{jobId}/runs/{runId}": {
      get: {
        tags: ["Scoring"],
        summary: "Run detail: per-candidate overall scores and per-criterion evidence spans.",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
          { name: "runId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
        ],
        responses: {
          200: ok({
            type: "object",
            properties: {
              run: { type: "object" },
              candidates: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    candidateId: { type: "string", format: "uuid" },
                    overall: { type: "number", description: "Weighted 0–100 aggregate." },
                    criteria: { type: "array", items: scoreRow },
                  },
                },
              },
            },
          }),
          404: errorResponse,
        },
      },
    },
    "/api/jobs/{jobId}/runs/{runId}/retry-failed": {
      post: {
        tags: ["Scoring"],
        summary:
          "Finish a run: score the candidates it failed on or didn't reach, into the same run.",
        description:
          "Recruiter or above. Uses the rubric version the run began with, and returns the same summary as scoring, counting only the candidates retried. 400 `nothing_to_retry` when the run has no failures; 409 `run_in_progress` while it is still scoring. A run whose server went away is closed the next time the job's runs are read, once nothing has been heard from it for a while, and can be retried then.",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
          { name: "runId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
        ],
        responses: {
          200: ok({ type: "object", properties: { summary: { type: "object" } } }),
          400: errorResponse,
          404: errorResponse,
          409: errorResponse,
          503: errorResponse,
        },
      },
    },

    "/api/jobs/{jobId}/search": {
      get: {
        tags: ["Search"],
        summary:
          "Search the job's resumes — those that match by meaning when indexed, merged with keyword matches.",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
          { name: "q", in: "query", required: true, schema: { type: "string", minLength: 2 } },
        ],
        responses: {
          200: ok({
            type: "object",
            properties: {
              mode: { type: "string", enum: ["semantic+keyword", "keyword", "empty"] },
              embeddingModel: { type: "string", nullable: true },
              indexed: { type: "integer", description: "Resumes with embedded chunks" },
              total: { type: "integer" },
              indexingEnabled: {
                type: "boolean",
                description: "The server can embed resumes, so POST /index can succeed",
              },
              hits: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    candidateId: { type: "string", format: "uuid" },
                    label: { type: "string", nullable: true },
                    score: { type: "number" },
                  },
                },
              },
            },
          }),
          400: errorResponse,
          404: errorResponse,
        },
      },
    },
    "/api/jobs/{jobId}/ask": {
      post: {
        tags: ["Search"],
        summary:
          "LLM answer over retrieved resume chunks; citations are verified server-side against the retrieved set.",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
        ],
        requestBody: jsonBody({
          type: "object",
          required: ["question"],
          properties: { question: { type: "string", minLength: 1, maxLength: 2000 } },
        }),
        responses: {
          200: ok({
            type: "object",
            properties: {
              answer: { type: "string" },
              citations: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    candidateId: { type: "string", format: "uuid" },
                    label: { type: "string" },
                    snippet: { type: "string" },
                  },
                },
              },
            },
          }),
          400: errorResponse,
          404: errorResponse,
          503: errorResponse,
        },
      },
    },
    "/api/jobs/{jobId}/index": {
      post: {
        tags: ["Search"],
        summary:
          "Embed every resume in the job (best-effort per resume; failures are logged and counted, never thrown).",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
        ],
        responses: {
          200: ok({
            type: "object",
            properties: {
              indexed: { type: "integer" },
              total: { type: "integer" },
            },
          }),
          404: errorResponse,
          503: errorResponse,
        },
      },
    },

    "/api/jobs/{jobId}/share": {
      get: {
        tags: ["Sharing"],
        summary: "List the job's public report links (token itself is never listed).",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
        ],
        responses: {
          200: ok({
            type: "object",
            properties: { links: { type: "array", items: { type: "object" } } },
          }),
          404: errorResponse,
        },
      },
      post: {
        tags: ["Sharing"],
        summary:
          "Create a public, read-only report link. The full URL (with token) is returned exactly once. Requires recruiter or owner; audit-logged.",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
        ],
        requestBody: jsonBody({ type: "object", properties: { title: { type: "string" } } }),
        responses: {
          201: ok({
            type: "object",
            properties: {
              link: {
                type: "object",
                properties: {
                  id: { type: "string", format: "uuid" },
                  token: { type: "string", description: "Opaque token; shown only here." },
                },
              },
            },
          }),
          404: errorResponse,
        },
      },
    },
    "/api/jobs/{jobId}/share/{linkId}": {
      delete: {
        tags: ["Sharing"],
        summary: "Revoke a public report link — takes effect on the next request. Audit-logged.",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
          {
            name: "linkId",
            in: "path",
            required: true,
            schema: { type: "string", format: "uuid" },
          },
        ],
        responses: { 200: ok({ type: "object" }), 404: errorResponse },
      },
    },
    "/api/share/{token}": {
      get: {
        tags: ["Sharing"],
        summary: "Public report behind a share token (no auth — the token is the credential).",
        description:
          "Shareable projection only: labels, overalls, criterion scores and rationales. Never contact info, demographics, or resume files. 410 when revoked; 404 `no_report` when nothing scored yet. Counts a read for the owner.",
        parameters: [{ name: "token", in: "path", required: true, schema: { type: "string" } }],
        security: [],
        responses: {
          200: ok({ type: "object", properties: { report: { type: "object" } } }),
          404: errorResponse,
          410: errorResponse,
        },
      },
    },
    "/api/jobs/{jobId}/runs/{runId}/interview-kit.json": {
      get: {
        tags: ["Interview kits"],
        summary:
          "Structured interview kit for a scored candidate (probes, anchors, evidence quotes).",
        description:
          "Deterministic debrief pack derived from the run's rubric anchors and the candidate's evidence. No LLM call.",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
          { name: "runId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
          { name: "candidate", in: "query", schema: { type: "string", format: "uuid" } },
        ],
        responses: {
          200: ok({ type: "object", properties: { kit: { type: "object" } } }),
          404: errorResponse,
        },
      },
    },
    "/api/jobs/{jobId}/runs/{runId}/interview-kit.html": {
      get: {
        tags: ["Interview kits"],
        summary: "Printable HTML interview kit (print → PDF).",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
          { name: "runId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
          { name: "candidate", in: "query", schema: { type: "string", format: "uuid" } },
        ],
        responses: {
          200: {
            description: "Standalone HTML document.",
            content: { "text/html": { schema: { type: "string" } } },
          },
          404: errorResponse,
        },
      },
    },
    "/api/jobs/{jobId}/portal": {
      get: {
        tags: ["Portal"],
        summary: "List the job's candidate portal links.",
        description:
          "Any org member. Link details only: id, candidateId, createdAt, submittedAt and revokedAt. A link's token is shown once, when it is created.",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
        ],
        responses: {
          200: ok({
            type: "object",
            properties: { links: { type: "array", items: { type: "object" } } },
          }),
          404: errorResponse,
        },
      },
    },
    "/api/jobs/{jobId}/portal/{candidateId}": {
      post: {
        tags: ["Portal"],
        summary:
          "Create a candidate portal link (opt-in demographics self-report). Token shown once.",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
          {
            name: "candidateId",
            in: "path",
            required: true,
            schema: { type: "string", format: "uuid" },
          },
        ],
        responses: {
          201: ok({ type: "object", properties: { link: { type: "object" } } }),
          404: errorResponse,
        },
      },
      delete: {
        tags: ["Portal"],
        summary: "Revoke a portal link by link id.",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
          {
            name: "linkId",
            in: "path",
            required: true,
            schema: { type: "string", format: "uuid" },
          },
        ],
        responses: { 200: ok({ type: "object" }), 404: errorResponse },
      },
    },
    "/api/portal/{token}": {
      get: {
        tags: ["Portal"],
        summary: "Public portal invitation (no auth — the token is the credential).",
        description: "Job title + opt-in disclosure only. 410 revoked, 409 already submitted.",
        parameters: [{ name: "token", in: "path", required: true, schema: { type: "string" } }],
        security: [],
        responses: {
          200: ok({ type: "object", properties: { invitation: { type: "object" } } }),
          404: errorResponse,
          409: errorResponse,
          410: errorResponse,
        },
      },
      post: {
        tags: ["Portal"],
        summary: "Submit the opt-in demographics self-report. Consumes the link.",
        description:
          "Send every answer in one request: the first accepted request uses up the link, and any later one gets 409. Each dimension may appear once. The older one-answer body `{ dimension, value }` is still accepted.",
        parameters: [{ name: "token", in: "path", required: true, schema: { type: "string" } }],
        security: [],
        requestBody: jsonBody({
          type: "object",
          required: ["answers"],
          properties: {
            answers: {
              type: "array",
              minItems: 1,
              maxItems: 10,
              items: {
                type: "object",
                required: ["dimension", "value"],
                properties: {
                  dimension: { type: "string", maxLength: 64, examples: ["gender"] },
                  value: { type: "string", maxLength: 64 },
                },
              },
            },
          },
        }),
        responses: {
          200: ok({ type: "object" }),
          400: errorResponse,
          409: errorResponse,
          410: errorResponse,
        },
      },
    },
    "/api/jobs/{jobId}/candidates/{candidateId}/report": {
      get: {
        tags: ["Candidate report"],
        summary: "List this candidate's report links (read counts, revocation state).",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
          {
            name: "candidateId",
            in: "path",
            required: true,
            schema: { type: "string", format: "uuid" },
          },
        ],
        responses: { 200: ok({ type: "object" }), 404: errorResponse },
      },
      post: {
        tags: ["Candidate report"],
        summary:
          "Create a candidate report link (token shown once; supersedes earlier active links).",
        description:
          "Requires at least one completed scoring run for the job (409 otherwise). The link lets the candidate see their own scores + evidence without an account.",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
          {
            name: "candidateId",
            in: "path",
            required: true,
            schema: { type: "string", format: "uuid" },
          },
        ],
        requestBody: jsonBody({
          type: "object",
          properties: { message: { type: "string", maxLength: 500 } },
        }),
        responses: { 201: ok({ type: "object" }), 404: errorResponse, 409: errorResponse },
      },
    },
    "/api/jobs/{jobId}/candidates/{candidateId}/report/{linkId}": {
      delete: {
        tags: ["Candidate report"],
        summary: "Revoke a candidate report link (instant).",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
          {
            name: "candidateId",
            in: "path",
            required: true,
            schema: { type: "string", format: "uuid" },
          },
          {
            name: "linkId",
            in: "path",
            required: true,
            schema: { type: "string", format: "uuid" },
          },
        ],
        responses: { 200: ok({ type: "object" }), 404: errorResponse },
      },
    },
    "/api/report/{token}": {
      get: {
        tags: ["Candidate report"],
        summary: "Public candidate report (no auth — the token is the credential).",
        description:
          "The candidate's own outcome: per-criterion scores with quoted evidence, anchored scale, overall band, optional recruiter note. No contact info, files, or other candidates. 410 revoked.",
        parameters: [{ name: "token", in: "path", required: true, schema: { type: "string" } }],
        security: [],
        responses: {
          200: ok({ type: "object", properties: { report: { type: "object" } } }),
          404: errorResponse,
          410: errorResponse,
        },
      },
    },
    "/api/jobs/{jobId}/audit-export.csv": {
      get: {
        tags: ["Sharing"],
        summary: "Hash-chained audit log for this job as CSV, with per-row chain verification.",
        description:
          "Each row recomputes its linkage hash so a reviewer can verify the chain outside the product. `chain_valid` is `yes`/`NO`.",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
        ],
        responses: {
          200: {
            description: "CSV attachment.",
            content: { "text/csv": { schema: { type: "string" } } },
          },
          404: errorResponse,
        },
      },
    },

    "/api/jobs/{jobId}/review": {
      get: {
        tags: ["Review"],
        summary: "Review queue: candidates with latest stage and scores, blind-masked on request.",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
        ],
        responses: {
          200: ok({
            type: "object",
            properties: { rows: { type: "array", items: { type: "object" } } },
          }),
        },
      },
    },
    "/api/jobs/{jobId}/decisions": {
      post: {
        tags: ["Review"],
        summary:
          "Record a pipeline decision (stage + required reason). Written to the hash-chained audit log; feeds bias metrics.",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
        ],
        requestBody: jsonBody({
          type: "object",
          required: ["candidateId", "stage", "reason"],
          properties: {
            candidateId: { type: "string", format: "uuid" },
            stage: {
              type: "string",
              enum: ["new", "shortlisted", "advanced", "offer", "rejected"],
            },
            reason: {
              type: "string",
              minLength: 1,
              description: "Free text; mandatory by design.",
            },
          },
        }),
        responses: { 201: ok({ type: "object" }), 422: errorResponse },
      },
    },
    "/api/jobs/{jobId}/scores/{scoreId}": {
      patch: {
        tags: ["Review"],
        summary:
          "Human override of a single criterion score; original value is preserved in the audit trail.",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
          {
            name: "scoreId",
            in: "path",
            required: true,
            schema: { type: "string", format: "uuid" },
          },
        ],
        requestBody: jsonBody({
          type: "object",
          required: ["score"],
          properties: { score: { type: "integer", minimum: 0, maximum: 5 } },
        }),
        responses: { 200: ok({ type: "object" }) },
      },
    },
    "/api/jobs/{jobId}/bias-audit": {
      post: {
        tags: ["Bias audit"],
        summary:
          "Adverse-impact report for one dimension: selection rates, four-fifths rule verdict, demographic parity difference. Non-reporters bucket as `undisclosed`.",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
        ],
        requestBody: jsonBody({
          type: "object",
          required: ["dimension"],
          properties: {
            dimension: { type: "string", enum: ["gender", "race", "ageBand", "disability"] },
          },
        }),
        responses: {
          200: ok({
            type: "object",
            properties: {
              dimension: { type: "string" },
              verdict: {
                type: "string",
                enum: ["pass", "flag"],
                description: "Four-fifths (80%) rule.",
              },
              groups: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    group: { type: "string" },
                    considered: { type: "integer" },
                    selected: { type: "integer" },
                    selectionRate: { type: "number", nullable: true },
                    impactRatio: { type: "number", nullable: true },
                    fourFifths: { type: "string", enum: ["pass", "flag", "n/a"] },
                  },
                },
              },
              disclaimer: { type: "string" },
            },
          }),
        },
      },
    },
  },
} as const;
