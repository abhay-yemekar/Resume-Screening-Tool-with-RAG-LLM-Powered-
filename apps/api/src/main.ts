// Must stay the first import: @candidlens/db builds the auth config (secret,
// base URL, trusted origins) from process.env when it is evaluated.
import "dotenv/config";
import { createDb } from "@candidlens/db";
import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { loadEnv, readLlmEnv } from "./env.js";
import { createIndexer, embeddingModelFromEnv } from "./indexing.js";
import { modelFromEnv } from "./model.js";
import { flushSentry, initSentry } from "./observability.js";

initSentry();

const env = loadEnv();
const database = createDb(env.DATABASE_URL);
const embedding = embeddingModelFromEnv(process.env);
const llm = readLlmEnv();
const app = createApp({
  db: database,
  llm: modelFromEnv(llm),
  llmForChoice: (choice) => modelFromEnv(llm, choice),
  indexer: embedding ? createIndexer(database, embedding) : null,
});

const server = serve({ fetch: app.fetch, port: env.PORT }, (info) => {
  console.log(`CandidLens API listening on http://localhost:${info.port}`);
});

async function shutdown(): Promise<void> {
  server.close(() => {
    void flushSentry().finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(0), 2000).unref();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
