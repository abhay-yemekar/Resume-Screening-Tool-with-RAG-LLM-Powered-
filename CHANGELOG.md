# Changelog

All notable changes to CandidLens (called HireLens until November 2026) are
documented here. Format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versioning is
[SemVer](https://semver.org/).

## [Unreleased]

### Added

- The candidate home has a card for the Resume Doctor. In the app, only
  the header's "Doctor" link led there, and phones don't show it (#140).
- The Resume Doctor shows candidates their progress: the scores of their
  last 20 checks, with the change since the first. The history stays in
  the browser, holds nothing from the resume, and can be cleared (#140).

### Fixed

- Each card on the candidate home took two Tab presses, because its link
  wrapped a button. It is one link now.
- The provider an owner picks in Settings now takes effect. It was saved
  but never read, so every organization's resumes went to the server's
  default provider. Scoring, retries, rubric drafts and Ask try the chosen
  provider first, and Settings shows the order in use. **If an owner saved
  a choice before, it starts to apply with this version** (#254).
- A scoring run that was cut off, by the hosted app's two-minute limit or
  a restart, stayed "running" for good, and the scores it had finished
  showed nowhere. A batch now stops in time and closes its run, and the
  job page and the CLI go on by themselves until everyone is scored. A run
  whose server went away is closed the next time the job is opened, with
  its finished scores kept and the rest ready to retry (#256).
- "Retry failed" finishes the same run, with the rubric it began with. It
  used to start a new run with only those candidates, which left everyone
  else out of the shared report (#256).
- One candidate's scores, evidence and audit entry are saved together. A
  database error partway left half a score that no retry could complete,
  and each retry called the model again (#256).

### Security

- The Resume Doctor saved a score to the active organization's history
  even on the candidate side, where people check their own resume, and
  every member could read it through the API. Candidate-side checks are no
  longer saved on the server (#140).

## [1.5.3] — 2026-12-22

### Changed

- Dependency updates: Next.js 16.5.1, better-auth 1.7.30, the Vercel
  model SDK 7.1.5 and its providers, Sentry 11.27, nodemailer 10.6.6,
  fflate 0.8.4, which fixes a hang when reading a ZIP, Biome 2.6.11 and
  6 other minor and patch updates (#242).

### Fixed

- `GET /api/health` and the OpenAPI document reported version 0.1.0. They
  now report the release version, read from the API's `package.json`,
  which the release PR bumps together with the CLI's; a test fails when
  the two differ (#239).
- A malformed ID answered `500 internal_error` and was reported as a
  server error. A malformed ID in a URL now gets `404 not_found`, the
  answer for an unknown ID, and the talent pool's shortlist and
  add-to-job routes answer `400 invalid_body` for one in the request
  body (#239).
- The OpenAPI document was missing ten routes: account email changes and
  deletion, the model provider settings, the job's portal link list and
  removing a candidate. Its test now checks the document against the
  routes the API serves, so a new route without an entry fails CI. The
  API reference page lists the areas it left out, fixes the jobs rows and
  drops a note about the error schema that was no longer true (#239).

### Security

- The web app now turns PostHog session replay off in code. It was off
  only in the PostHog project settings, so switching it on there would
  have recorded screens showing candidates' resumes (#239).

## [1.5.2] — 2026-12-14

### Changed

- Dependency updates: Next.js 16.4.6, better-auth 1.7.25, the Vercel
  model SDK and its providers, Hono 4.13.18, Biome 2.6.7, Vitest 5.1,
  Storybook 10.6.7 and 11 other minor and patch updates (#221).
- Dependency updates: Next.js 16.5.0, better-auth 1.7.29, the Vercel
  model SDK 7.1 and its providers, Hono 4.13.23, Sentry 11.23, Biome
  2.6.10, Turbo 2.11.14 and 15 other minor and patch updates (#234).

### Fixed

- Deleting an account could fail with a deadlock when an audit entry for
  one of its organizations was being written at the same moment, say by
  the scheduled bias-audit sweep or a scoring run still going. The
  deletion locked the organizations before the audit log, the opposite of
  an audit write; it now takes the audit locks first. Shortlisting from
  the talent pool writes its audit entry first for the same reason. If you
  join an organization in the moment you confirm, the deletion now stops
  and asks you to check the list and confirm again (#200).

### Security

- Hono 4.13.18 fixes unbounded memory use in `bodyLimit()`
  (GHSA-39q9-qp46-w8xg), which the API applies to every request, and
  @hono/node-server 2.1.8 fixes a path-rule bypass with backslashes
  (GHSA-jpvv-r467-5p4w) in the self-hosted API server (#221).
- PDF resumes are read with unpdf 1.9.1, which bundles PDF.js 6.4.299.
  unpdf 1.8.1 bundled PDF.js 6.1.200, inside the range of
  GHSA-hq66-cqwq-w95j (CVE-2026-16633), where a malicious PDF can run
  JavaScript in a viewer that runs document scripts. Text extraction
  runs none, so the exposure was low (#223).
- Recording a candidate's demographics now needs the recruiter role or
  above. Before, a viewer could change the data behind the bias report,
  and the reply listed every answer on record, so any member could read
  a candidate's portal answers. The reply is now just `{ "ok": true }`
  (#228).
- The database package no longer lists the deprecated `@better-auth/cli`,
  which pulled better-auth 1.4.21 and drizzle-orm 0.41.0, versions with
  critical and high advisories, into the lockfile. Neither reached the
  app or the images (#228).
- Criterion keys are trimmed without a regular expression that CodeQL
  flags as slow on long runs of hyphens. The keys are unchanged (#228).
- posthog-js 1.457.11 depends on DOMPurify 3.5.1. The DOMPurify 3.4.18
  it replaces is inside GHSA-hrxw-jjj6-2g2j (high), a bypass of the
  `SAFE_FOR_TEMPLATES` mode. The web app loads posthog-js only when a
  PostHog key is set (#234).
- Vitest runs on Vite 8.2.6 instead of 8.2.2, which six advisories cover
  (one high), all in Vite's development server and its editor launcher.
  Vite runs only in tests and Storybook, never in the app or the images
  (#234).

## [1.5.1] — 2026-11-20

### Changed

- The examples and the quickstart name `gemini-3.5-flash-lite` as the
  Google model. Google retires `gemini-2.5-flash`: from 1 Dec 2026 its
  requests go to `gemini-3.5-flash-lite`, at the same price. A `.env` that
  still names 2.5 Flash keeps scoring, but its scores record the old model
  id; set `CANDIDLENS_LLM_MODEL=gemini-3.5-flash-lite` to record the model
  that scores (#201).

### Fixed

- Keyword search matched inside words and on words every resume has, so
  "experience with payments" listed 10 of the 12 demo resumes. Terms now
  skip stop words and resume headings, match only where a word starts
  ("postgres" still finds PostgreSQL), and count for more the rarer they
  are in the job; a resume must score at least a third of the best match.
  On the demo resumes, search precision went from 0.34 to 0.66 (recall
  0.90 to 0.88), and from 0.40 to 0.96 on held-out queries (recall 0.94
  to 1.00). Ask's keyword fallback uses the same matching (#208).
- Search by meaning listed every resume, whatever the query: its distance
  cut-off kept them all. A resume now matches when it stands out from the
  rest of the job by a set margin, so an unrelated query finds nobody and
  Ask reads only the resumes that match. On the demo resumes, precision
  went from 0.17 to 0.94 with the right resume still first. The Index
  button now shows whenever some resumes are unindexed and the server can
  embed them, and the results refresh once indexing finishes (#206).
- Search by meaning never worked: it called Google's `text-embedding-004`,
  which Google shut down on 14 Jan 2026, so no resume was indexed and
  search quietly answered from keywords. It now uses `gemini-embedding-2`
  at 768 values, so the database needs no migration. A failed index call
  is logged with the provider's reason and leaves a resume's stored chunks
  in place. The "Index resumes for semantic search" button never showed
  because the API sent the indexed count as text; it is a number now.
  After upgrading, use that button once in each job to index the resumes
  uploaded before (#203).

## [1.5.0] — 2026-11-18

### Added

- **Change email and delete account** — Settings → Sign-in & security can
  change your sign-in email through a link sent to the new address,
  confirmed while signed in; the old address gets a notice. Settings →
  Delete account shows what happens to each organization, then erases the
  ones only you belong to, refuses while you are the only owner of a
  shared one (Members can now make someone an owner), and leaves the
  rest. Your name, email, sign-in methods and sessions are removed; the
  audit log keeps an anonymous id so shared audit chains still verify
  (#162).
- **Forgot password and email confirmation** — "Forgot password?" emails a
  one-time link (valid 1 hour) to choose a new password; it also gives an
  account made with Google or GitHub its first password, and signs the
  account out everywhere. Sign-up emails a link to confirm the address,
  and Settings can send it again. Email goes out over SMTP (a Gmail app
  password works; see `CANDIDLENS_SMTP_*` in `.env.example`), capped per
  address per hour and per kind per day (#162).

- **Resume Doctor** (`/doctor`) — deterministic resume checks (contact,
  structure, dates, impact, brevity, parseability) with a 0–100 score and
  every flag pinned to the exact line. No model involved: the same text
  always gets the same report. Candidates use it without an organization;
  inside one, score history is kept (only a hash of the text is stored).
  Accepts pasted text or a PDF, Word, .txt or .md file (#129, #148).
- **Multi-provider AI** — a failover chain (`HIRELENS_LLM_FALLBACKS`) that
  serves from the next provider on transient failures, retry with backoff
  on overload and rate limits, Mistral and Cerebras as providers, and an
  owner-only per-organization provider setting with a connection test
  (#106, #107).
- **Settings → Sign-in & security** — see which ways you can sign in,
  add a password to an account made with Google or GitHub, change or
  remove your password, connect or disconnect Google and GitHub (one way
  to sign in always stays), and sign out other devices. The sign-in and sign-up forms
  now say when an email belongs to a Google or GitHub account and where to
  add a password (#162).
- **Talent pool: add to job** — re-ingest a rediscovered candidate into any
  open job, audited (#100).
- **First real-model eval run** published on `/evaluation`: Groq
  `gpt-oss-120b`, 29/30 direction accuracy with its 95% interval (#137).

### Changed

- **The CLI is `candidlens` on npm**, published with provenance. Run
  `npx candidlens`. The `hirelens` package gets a last 1.5.0 release that
  forwards to `candidlens`, printing a one-line notice on stderr. The
  session moves to `~/.candidlens`; one saved in `~/.hirelens` is still
  read until the next login. When `HOME` is unset, as in a Windows
  shell, the session now goes in the home folder instead of the current
  folder. The release images are `candidlens-api` and `candidlens-web`,
  and 1.5.x also pushes them under the old `hirelens-*` names (#210).
- The repository moved to `github.com/abhay-yemekar/candidlens` (the old
  address redirects), and a fresh clone lands in `candidlens/`. Docker
  Compose pins its project name to `hirelens`, so a stack keeps its
  containers and data volume whatever the folder is called (#180).
- The README, docs and repository files describe CandidLens: a new front
  page with the product shot, features by audience, a how-it-works
  diagram, the real-model evaluation numbers and a complete settings
  reference (#173).
- The docs live in one place, the site's `/docs` pages. The undeployed
  Fumadocs copy in `apps/docs` is gone, and the README links the live
  pages. Pages that disagreed with the code now match it: blind review
  masks emails, phone numbers, links and the name line, not schools or
  graduation years; the bias audit's reference group is the
  highest-rate group with at least 4 candidates; API errors are
  `{ ok: false, error, message? }` (#182).
- Every password field has a show/hide button. Sign-up says passwords
  need 8 characters, and messages in Settings → Sign-in & security show
  next to the part of the card they belong to (#164).
- **HireLens is now CandidLens.** The app, the site, the link-preview
  image and the API's name use the new name, with a "formerly HireLens"
  note in the site footer. The CLI and Docker images keep their names
  until their next release.
- Settings are renamed from `HIRELENS_*` to `CANDIDLENS_*` for the
  CandidLens rename. The old names still work, so existing deployments and
  `.env` files need no changes; when both are set, the new name wins.
- The landing page's product shots render from a recorded real-model run
  over the demo resumes, so every number comes from the engine (#144).
- `/api/health?db=1` compares applied migrations with the checked-in
  journal and reports what is missing; the hosted app serves non-LLM routes
  when the LLM configuration is invalid instead of failing every route
  (#107, `4ed4514`, `ee358b4`).
- Provider and schema failures return a typed `502` with the provider's
  reason, and internal errors carry a correlation `errorId` (#104).
- Vercel preview builds no longer run migrations against the production
  database unless `MIGRATE_ON_PREVIEW=1` (#139).
- Dependency updates: Next.js 16.4.3, Biome 2.6.3, motion 14, Sentry 11,
  dotenv 18 and a grouped minor/patch update (#90, #91, #99, #108, #116,
  #118).

### Fixed

- The candidate portal lost the race/ethnicity answer when a candidate
  answered both questions: it sent one request per answer, the first used
  up the link, and the second got a 409 that the page showed as "Thank
  you". The page now sends every answer in one request
  (`{ answers: [...] }`), the API stores them and uses up the link in one
  transaction (two requests at once can't both succeed), and a failed
  submission shows an error instead of the thank-you screen (#186).
- The live demo withheld most scores because Gemini quotes several resume
  lines as one ("Led X. Built Y."), which matched no single passage. A
  quote now matches when every sentence in it is verbatim resume text;
  each line is kept and highlighted as its own evidence span. A quote with
  any line that isn't in the resume is still withheld (#175).
- Shortlisting from the talent pool wrote no audit-log entry, so those
  decisions were missing from the hash-chained trail and its export. It
  now records `decision.recorded`, like a decision from the review queue
  (with `source: "talent_pool"`), in the same transaction as the decision
  (#187).
- A Docker Compose stack ignored the model failover chain, the retry
  deadline and the email settings in `.env`, and its web app never showed
  "Forgot password?" or the Google and GitHub buttons. The API container
  now reads the whole root `.env`; the web image takes
  `NEXT_PUBLIC_EMAIL_ENABLED` and the sign-in button settings when it is
  built. The `CANDIDLENS_MAIL_FROM` example in `.env.example` is quoted so
  Compose can read the file (#159).
- The demographics route was served at a doubled path,
  `/api/jobs/:jobId/demographics/:candidateId/demographics`, while the
  OpenAPI document listed `/api/jobs/:jobId/candidates/:candidateId/demographics`
  (a 404). It now answers at the documented path. The document also had the
  wrong request body for it, and its error schema said `{ error, code }`;
  it now gives `{ dimension, value }` and the real error body,
  `{ ok: false, error, message? }`. A test checks that every documented
  route is served (#188).
- The Resume Doctor said "No experience section detected" when role lines
  used en or em dashes (`Engineer—Acme  Mar 2021 – Present`); they now
  parse, and a found Experience heading with no readable roles says
  "Couldn't read your roles" instead. "Table-style layout" no longer fires
  for pipes in contact headers or skill lists, only for rows framed by
  pipes or 3+ stacked rows of the same shape. Employment dates no longer
  read a company that starts like a month ("Marriott 2019") as a month,
  and long month-like text no longer slows parsing (#167).
- `candidlens score <jobId> <directory>` skipped files with uppercase
  extensions such as `resume.PDF`; a directory now takes them in any
  letter case. CLI errors no longer print a second line reading
  `unreachable`. `apps/api/.env.example` lists all seven model providers,
  adding Mistral and Cerebras (#190).
- The public parse API says the roles couldn't be read when the
  Experience heading is there, instead of "No experience section
  detected." Labelled lines under a role (`Stack: Python | Airflow`) are
  no longer read as roles, and education lines separated by en or em
  dashes give the right institution (#170).
- Settings → Integrations — API tokens showed recruiters, hiring managers
  and viewers a "forbidden" error and a "Create one" hint, because it
  called the owner-only token API for everyone. It now checks the
  member's role first; only owners load and manage tokens, and everyone
  else sees one "owners only" note (#189).
- Evidence quotes written with a different hyphen, dash or quote
  character than the resume were not found, so their scores were
  withheld (#143).
- Groq's strict structured output rejected the scoring and rubric schemas
  (#135); Google's schema rejection now falls back to JSON-text mode
  (#105).
- The eval harness ranked the reversed position-bias pass by the first
  pass's scores, so Kendall's τ was always 1 (#132).
- The audit-log export verifies full chain linkage and covers the actor;
  appends are serialized per organization (#102).
- Blind review is enforced at scoring time (`4ed4514`).
- Public pages render for crawlers before the client theme loads (#103).

### Security

- Search embeddings, which always call Google, used the model key whatever
  the provider was. A self-hosted instance on Anthropic, Groq,
  OpenRouter, Mistral or Cerebras sent that key and each uploaded
  resume's text to Google. Embeddings now use only a Google key:
  `CANDIDLENS_EMBEDDING_API_KEY`, the model key when the provider is
  `google`, or `CANDIDLENS_LLM_GOOGLE_API_KEY`; without one, search
  matches keywords (#184).
- Google or GitHub no longer joins an existing account just because the
  email matches; connect them from Settings → Sign-in & security while
  signed in. Otherwise someone could register a stranger's email first
  and share the account once its owner signed in with Google (#162).
- Next.js 16.4.3 closes critical framework advisories (#116).
- The ATS webhook's resume fetch is limited to public HTTPS hosts, with
  every redirect re-checked and a streamed size cap (#125).
- Revoking portal and candidate-report links is scoped to the caller's
  organization (#120); analytics decision reads are scoped likewise (#122).
- The API loads `.env` before the auth configuration, and production
  refuses a missing, short or placeholder `BETTER_AUTH_SECRET` (#127).

## [1.4.0] — 2026-10-06

### Added

- **Application tracker (candidate side)** — `/tracker`: candidates track
  their applications (role, company, status, notes and their self-check
  score), stored on their device only and exportable as CSV (#87).
- **ATS format check (v1.4 milestone 3)** — a deterministic parse simulation
  that asks "what will an ATS/parser make of this resume?" before anyone
  spends a scoring run. The checker (pure function in core, same text the
  scoring pipeline reads) reports a `pass | warn | fail` verdict, a 0–100
  score, and actionable findings across four groups: text layer (scanned
  pages, near-empty pages), layout (table/pipe rows, multi-column
  fragments, low text density), encoding (mojibake), and structure (no
  email/phone/experience/skills detected, nothing parseable). Stored at
  ingest on the document, surfaced on the candidate page as the **ATS
  format check** card, and returned by `POST /api/public/parse` as
  `formatCheck` so integrations can drop or fix mangled resumes before
  ingesting.
- **Public parser API** — `POST /api/public/parse`: stateless resume parsing
  for integrations. Send a multipart file (txt/md/pdf/docx) or raw text with
  an org API token (same `hl_…` credentials as the ATS webhook — create them
  in Settings → Integrations) and get back the JSON-Resume-compatible
  profile, a SHA-256 content hash for dedupe, language, page count, and
  layout warnings. Nothing is stored server-side. Rate limited per token
  (default 60 requests/minute, `429` + `Retry-After`); rate limit is
  tunable via `HIRELENS_PARSE_RATE_LIMIT`.
- **Talent-pool rediscovery (recruiter side)** — one search across every
  candidate in every job in your workspace. Filter by identity (filename,
  email, phone), skills (facet chips with counts, from the parsed resume —
  falling back to full-text extraction), latest decision stage, and a
  minimum rubric-weighted overall score (0-100, same formula the run pages
  use). **Shortlist** records a regular, required-reason decision on the
  candidate's own job, so rediscovered people land in review, analytics,
  and bias audits with the rest of the pipeline. Blind review is honored:
  `?blind=1` masks identity cues and drops the identity filter. The API
  surface is `GET /api/talent-pool` + `POST /api/talent-pool/shortlist`,
  fully specified in the OpenAPI document. Reached from the header
  ("Talent pool") or the quiet link on the Jobs page; recruiter side only.

## [1.2.0] — 2026-09-24

The candidate-side release: HireLens now serves both sides of hiring at
equal level, plus the recruiter depth that matches it.

### Added — candidate side

- **Self-check (free, no account)** — paste a resume + any job description,
  get evidence-backed scores against a real rubric in seconds; heuristic
  fallback keeps it honest without an LLM key.
- **Candidate reports** — a recruiter generates a per-candidate link; the
  candidate sees their own outcome (per-criterion scores, exact evidence
  quotes, anchored scale) and never anyone else's data. Token = credential,
  shown once, revocable, read-counted, hash-chain audited.
- **Candidate report center** — reports you open are remembered on your
  device only (clearable, nothing server-side), matching the privacy pitch.
- **Dual-side product** — one-time track chooser after signup (recruiter or
  candidate), sign-in routes to your side, and Settings → Account switches
  sides anytime.

### Added — recruiter side

- **Skill-graph adjacency** — matched / adjacent / missing skills computed
  from the parsed resume against JD-derived targets, with an explicit query
  override for custom searches.
- **Semantic Search & Ask** — pgvector KNN over a job's resumes with keyword
  fallback, plus cited LLM answers verified server-side against the
  retrieved chunk set.
- **Analytics dashboard** — read-only org aggregates: pipeline stages, score
  distributions, decision speed, bias snapshot trends.
- **Scheduled bias audits** — cron snapshots per job (four-fifths ratio,
  selection rates, parity difference) with org-level trend charts.
- **AI-content detection** — deterministic (no LLM) suspicion scoring with
  per-signal reasons, so recruiters can probe authenticity in interview.
- **ATS integration** — `POST /api/webhooks/ats` with SHA-256-hashed bearer
  API tokens (Settings → Integrations), HTTPS-only, replay-safe; the
  integration guide documents a real endpoint.
- **Rubric library** — 8 curated role presets with one-click import into any
  job's rubric editor.
- **Candidate ops** — contact extraction (email/phone columns), original
  resume viewing, pagination + search, org/job editing and archiving,
  members/roles/invites, audit CSV export.
- **Public share links** — once-only read-only run reports with title,
  read counts, and instant revocation.

### Changed

- Design-token bridge hoisted to `:root` — marketing-layout pages
  (self-check, track chooser) render true brand colors.
- Account chip in the product nav: side-aware "My hub / Open workspace",
  explicit path back to the website.
- Demo GIF regenerated against production (real `gemini-2.5-flash` badge).

## [1.1.0] — 2026-09-20

### Added

- **Interview kits** — printable debrief pack per scored candidate: probe
  questions derived from the rubric's anchored 0–5 scale, awarded/next-level
  anchors, and the evidence quotes as a listen-for list. JSON + standalone
  HTML; deterministic (no extra LLM call); exports are audit-logged.
- **Candidate portal** — one-shot, token-gated links (`/portal/[token]`) let
  candidates opt in to a demographics self-report without an account. The
  page states the data policy before any input; submissions feed the same
  isolated demographics table the bias audit reads; create/submit/revoke are
  hash-chain audited; links revoke instantly and never replay after submit.
- **API surface** — four new endpoints documented in the live OpenAPI 3.1
  contract (kit JSON/HTML export, portal create/revoke, public invite/submit).

## [1.0.0] — 2026-09-18

First public release. 🎉

### Added

- **AI resume screening that shows its work** — every 0–5 criterion score
  carries a quoted snippet from the resume as evidence, combined into an
  overall /100 with per-criterion breakdown.
- **Review queue** — ranked candidates with score, stage (New / Shortlisted /
  Advanced / Rejected), and one-click decisions; every decision recorded in an
  audit log with a required reason.
- **Blind review mode** — hide candidate names while deciding, reveal after.
- **Bias audit** — four-fifths (80%) selection-rate check across reported
  gender groups, with a downloadable report.
- **Scoring integrity** — rate-limit-aware retries, persisted per-candidate
  failures, "Retry failed" action, and a results banner that names exactly who
  failed and why. Failed candidates are never silently dropped.
- **Bulk upload** — individual resumes (PDF, TXT, MD) or a ZIP with many
  resumes; duplicates skipped automatically; unreadable files reported, not
  hidden.
- **Multi-tenant organizations** with Better Auth (email + Google + GitHub
  sign-in), first-party cookies, same-origin API mount.
- **CLI** (`npx hirelens`) — login, orgs, jobs, rubric derivation from a JD,
  folder upload + scoring with `--json` machine output.
- **Marketing site** — product tour, live demo with seeded data, docs, FAQ,
  Privacy / Cookies / Terms pages; accessible (axe-clean) and SEO-complete.
- **Self-host** — `docker compose up` (web + API + pgvector Postgres); images
  published to GHCR per release.
- **Observability, opt-in** — Sentry errors, PostHog product analytics
  (explicit events only, autocapture off), Langfuse LLM tracing. Nothing
  phones home until the operator sets the keys.
- **CI** — lint, typecheck, unit + integration tests against a real Postgres
  (fail loudly on CI, never silently skip), build, secrets scan, CodeQL.

### Platform

- Free-tier friendly deployment: Vercel (Hobby), Neon Postgres + pgvector,
  Google Gemini free tier as the default LLM.
- MIT licensed. Resumes never have to leave the operator's machine.

[Unreleased]: https://github.com/abhay-yemekar/candidlens/compare/v1.5.3...HEAD
[1.5.3]: https://github.com/abhay-yemekar/candidlens/compare/v1.5.2...v1.5.3
[1.5.2]: https://github.com/abhay-yemekar/candidlens/compare/v1.5.1...v1.5.2
[1.5.1]: https://github.com/abhay-yemekar/candidlens/compare/v1.5.0...v1.5.1
[1.5.0]: https://github.com/abhay-yemekar/candidlens/releases/tag/v1.5.0
[1.0.0]: https://github.com/abhay-yemekar/candidlens/releases/tag/v1.0.0
