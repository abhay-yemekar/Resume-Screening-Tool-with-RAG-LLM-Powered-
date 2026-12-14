/**
 * The served OpenAPI document must name every route the app serves, and
 * only those. This is the honesty contract: a new endpoint without a spec
 * entry fails CI, so the public docs can't silently rot.
 */

import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";

describe("GET /api/openapi.json", () => {
  it("serves an OpenAPI 3.1 document with auth security and error schema", async () => {
    const app = createApp({ db: {} as never, llm: {} as never });
    const res = await app.request("/api/openapi.json");
    expect(res.status).toBe(200);
    const doc = (await res.json()) as {
      openapi: string;
      paths: Record<string, unknown>;
      security?: unknown;
    };
    expect(doc.openapi.startsWith("3.1")).toBe(true);
    expect(Object.keys(doc.paths).length).toBeGreaterThan(15);
    expect(doc.security).toBeDefined();
    for (const key of ["/api/jobs/{jobId}/score", "/api/jobs/{jobId}/decisions", "/api/health"]) {
      expect(doc.paths[key]).toBeDefined();
    }
  });

  it("documents every route the app serves", async () => {
    const app = createApp({ db: {} as never, llm: {} as never });
    const res = await app.request("/api/openapi.json");
    const doc = (await res.json()) as { paths: Record<string, Record<string, unknown>> };
    const documented = new Set(
      Object.entries(doc.paths).flatMap(([path, operations]) =>
        Object.keys(operations).map((method) => `${method.toUpperCase()} ${shape(path)}`),
      ),
    );
    for (const route of app.routes) {
      // Middleware, and Better Auth's catch-all: the spec names the auth
      // routes clients use one by one (see the next test).
      if (route.method === "ALL" || route.path.startsWith("/api/auth/")) continue;
      const key = `${route.method} ${shape(route.path)}`;
      expect(documented.has(key), `served but not documented: ${route.method} ${route.path}`).toBe(
        true,
      );
    }
  });

  it("documents the better-auth routes the client integration relies on", async () => {
    const app = createApp({ db: {} as never, llm: {} as never });
    const res = await app.request("/api/openapi.json");
    const doc = (await res.json()) as { paths: Record<string, unknown> };
    for (const key of [
      "/api/auth/sign-up/email",
      "/api/auth/sign-in/email",
      "/api/auth/get-session",
      "/api/auth/organization/list",
      "/api/auth/organization/create",
      "/api/auth/organization/set-active",
    ]) {
      expect(doc.paths[key]).toBeDefined();
    }
  });

  it("documents only routes the app actually serves", async () => {
    const app = createApp({ db: {} as never, llm: {} as never });
    const served = new Set(
      app.routes.filter((r) => r.method !== "ALL").map((r) => `${r.method} ${shape(r.path)}`),
    );
    const res = await app.request("/api/openapi.json");
    const doc = (await res.json()) as { paths: Record<string, Record<string, unknown>> };
    for (const [path, operations] of Object.entries(doc.paths)) {
      // Better Auth serves everything under /api/auth through one catch-all.
      if (path.startsWith("/api/auth/")) continue;
      for (const method of Object.keys(operations)) {
        const key = `${method.toUpperCase()} ${shape(path)}`;
        expect(served.has(key), `documented but not served: ${method} ${path}`).toBe(true);
      }
    }
  });

  it("describes the error body every route returns", async () => {
    const app = createApp({ db: {} as never, llm: {} as never });
    const doc = (await (await app.request("/api/openapi.json")).json()) as {
      paths: Record<string, Record<string, { responses: Record<string, ErrorDoc> }>>;
    };
    const notFound = doc.paths["/api/jobs/{id}"]?.["get"]?.responses["404"];
    const schema = notFound?.content["application/json"]?.schema as {
      required: string[];
      properties: Record<string, unknown>;
    };
    expect(schema.required).toEqual(["ok", "error"]);

    // A real error from the app fits that schema.
    const res = await app.request("/no-such-page");
    expect(res.status).toBe(404);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body["ok"]).toBe(false);
    expect(typeof body["error"]).toBe("string");
    for (const key of Object.keys(body)) expect(Object.keys(schema.properties)).toContain(key);
  });
});

interface ErrorDoc {
  content: Record<string, { schema: unknown }>;
}

/** Path shape with parameter names dropped: "/api/jobs/{}/candidates/{}". */
function shape(path: string): string {
  return path.replace(/:\w+(\{[^}]*\})?|\{\w+\}/g, "{}");
}
