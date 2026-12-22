/**
 * Start the API and web images and check that they work, before the
 * release workflow publishes them:
 *
 *   node scripts/test-images.mjs <api-image> <web-image> [version]
 *
 * The API runs against a new, empty Postgres with the settings that
 * docker-compose.yml gives it. Each container has to pass its own health
 * check, the API has to report `version` (default: the version in
 * apps/api/package.json) with every migration applied, and the web app has
 * to serve its pages and the static files they load. Everything started
 * here has a random name and port and is removed at the end, so this is
 * safe to run next to a local stack.
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const START_TIMEOUT_MS = 120_000;

const root = new URL("../", import.meta.url);
const [apiImage, webImage, versionArg] = process.argv.slice(2);
if (!apiImage || !webImage) {
  console.error("Usage: node scripts/test-images.mjs <api-image> <web-image> [version]");
  process.exit(2);
}
const version =
  versionArg || JSON.parse(readFileSync(new URL("apps/api/package.json", root), "utf8")).version;

const prefix = `candidlens-image-test-${randomBytes(4).toString("hex")}`;
const postgres = `${prefix}-postgres`;
const api = `${prefix}-api`;
const web = `${prefix}-web`;
const started = [];

const docker = (args, options = {}) =>
  execFileSync("docker", args, { encoding: "utf8", ...options }).trim();

function run(name, args) {
  started.push(name);
  docker(["run", "-d", "--name", name, "--network", prefix, ...args]);
}

function check(condition, message) {
  if (!condition) throw new Error(message);
}

/** Wait for the container's own health check; stop at once if it exits. */
async function waitHealthy(name) {
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const [status, health] = docker([
      "inspect",
      "-f",
      "{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}",
      name,
    ]).split(" ");
    check(status === "running", `${name} stopped (${status}) instead of starting`);
    check(health !== "none", `${name} has no health check`);
    check(health !== "unhealthy", `${name} is unhealthy`);
    if (health === "healthy") return;
    await sleep(1000);
  }
  throw new Error(`${name} was not healthy after ${START_TIMEOUT_MS / 1000} seconds`);
}

const get = (url) => fetch(url, { redirect: "manual", signal: AbortSignal.timeout(15_000) });
const baseUrl = (name, port) => `http://${docker(["port", name, `${port}/tcp`]).split("\n")[0]}`;

async function testApi() {
  run(postgres, [
    ...["-e", "POSTGRES_PASSWORD=postgres", "-e", "POSTGRES_DB=hirelens"],
    // Over TCP: while Postgres sets itself up it listens on the socket only.
    ...["--health-cmd", "pg_isready -h 127.0.0.1 -U postgres -d hirelens"],
    ...["--health-interval", "2s", "--health-retries", "30"],
    "pgvector/pgvector:pg16",
  ]);
  await waitHealthy(postgres);
  docker(["exec", "-i", postgres, "psql", "-U", "postgres", "-d", "hirelens", "-q"], {
    input: readFileSync(new URL("docker/init/01-extensions.sql", root)),
  });

  run(api, [
    ...["-p", "127.0.0.1::4000"],
    ...["-e", `DATABASE_URL=postgres://postgres:postgres@${postgres}:5432/hirelens`],
    ...["-e", `BETTER_AUTH_SECRET=${randomBytes(32).toString("hex")}`],
    ...["-e", "BETTER_AUTH_URL=http://localhost:4000"],
    ...["-e", "CORS_ORIGINS=http://localhost:3000"],
    apiImage,
  ]);
  await waitHealthy(api);

  const url = baseUrl(api, 4000);
  const res = await get(`${url}/api/health?db=1`);
  const body = await res.text();
  check(res.status === 200, `GET /api/health?db=1 answered ${res.status}: ${body}`);
  const health = JSON.parse(body);
  check(health.version === version, `the API reports ${health.version}, expected ${version}`);
  check(
    health.migrations?.applied > 0 && health.migrations.behindBy === 0,
    `migrations are not current: ${body}`,
  );
  const jobs = await get(`${url}/api/jobs`);
  check(jobs.status === 401, `GET /api/jobs without a session answered ${jobs.status}, not 401`);
  console.log(`API ok: version ${version}, ${health.migrations.applied} migrations applied`);
}

async function testWeb() {
  run(web, ["-p", "127.0.0.1::3000", webImage]);
  await waitHealthy(web);

  const url = baseUrl(web, 3000);
  let html = "";
  for (const path of ["/signin", "/"]) {
    const res = await get(url + path);
    check(res.status === 200, `GET ${path} answered ${res.status}`);
    html = await res.text();
    check(html.includes("CandidLens"), `GET ${path} is not a CandidLens page`);
  }
  // The Dockerfile copies the static files separately from the server, so
  // pages can load while everything they link to is missing.
  for (const type of ["css", "js"]) {
    const file = html.match(new RegExp(`/_next/static/[^"'\\s?]+\\.${type}`))?.[0];
    check(file, `the home page links to no .${type} file`);
    const res = await get(url + file);
    check(res.status === 200, `GET ${file} answered ${res.status}`);
  }
  console.log("Web ok: pages and static files load");
}

function cleanUp() {
  for (const name of started) {
    // -v also removes the volume the Postgres image creates.
    try {
      docker(["rm", "-f", "-v", name], { stdio: "ignore" });
    } catch {}
  }
  try {
    docker(["network", "rm", prefix], { stdio: "ignore" });
  } catch {}
}

let failed = false;
try {
  docker(["network", "create", prefix]);
  await Promise.all([testApi(), testWeb()]);
} catch (err) {
  failed = true;
  console.error(`Image check failed: ${err instanceof Error ? err.message : err}`);
  for (const name of started) {
    console.error(`\n--- ${name}: last log lines`);
    try {
      execFileSync("docker", ["logs", "--tail", "40", name], { stdio: ["ignore", 2, 2] });
    } catch {}
  }
} finally {
  cleanUp();
}
process.exit(failed ? 1 : 0);
