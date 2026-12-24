// Must stay the first import: @candidlens/db builds the auth config (secret,
// base URL, trusted origins) from process.env when it is evaluated.
import "dotenv/config";
import { createDb } from "@candidlens/db";
import { serve } from "@hono/node-server";
import { createApp, DEFAULT_STALE_AFTER_MS } from "./app.js";
import { loadEnv, readLlmEnv } from "./env.js";
import { createIndexer, embeddingModelFromEnv } from "./indexing.js";
import { modelFromEnv } from "./model.js";
import { flushSentry, initSentry } from "./observability.js";

initSentry();

const env = loadEnv();
const database = createDb(env.DATABASE_URL);
const embedding = embeddingModelFromEnv(process.env);
const llm = readLlmEnv();
const shuttingDown = new AbortController();
const app = createApp({
  db: database,
  llm: modelFromEnv(llm),
  llmForChoice: (choice) => modelFromEnv(llm, choice),
  scoring: { staleAfterMs: DEFAULT_STALE_AFTER_MS, signal: shuttingDown.signal },
  indexer: embedding ? createIndexer(database, embedding) : null,
});

const server = serve({ fetch: app.fetch, port: env.PORT }, (info) => {
  console.log(`CandidLens API listening on http://localhost:${info.port}`);
});

async function shutdown(): Promise<void> {
  // Scoring batches stop, close their runs and answer, which ends their
  // requests. Docker kills the process 10 s after asking it to stop.
  shuttingDown.abort();
  server.close(() => {
    void flushSentry().finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(0), 8000).unref();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
