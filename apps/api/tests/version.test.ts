/**
 * One release number: the API reports the version the CLI ships with, so
 * /api/health, the OpenAPI document, npm and the container images agree.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { API_VERSION } from "../src/version.js";

const cliPackage = JSON.parse(
  readFileSync(new URL("../../cli/package.json", import.meta.url), "utf8"),
) as { version: string };

describe("release version", () => {
  it("matches the CLI's (the release PR bumps apps/api/package.json too)", () => {
    expect(API_VERSION).toBe(cliPackage.version);
  });

  it("is what /api/health and the OpenAPI document report", async () => {
    const app = createApp({ db: {} as never, llm: {} as never });
    const health = (await (await app.request("/api/health")).json()) as { version: string };
    expect(health.version).toBe(API_VERSION);
    const doc = (await (await app.request("/api/openapi.json")).json()) as {
      info: { version: string };
    };
    expect(doc.info.version).toBe(API_VERSION);
  });
});
