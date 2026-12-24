import { describe, expect, it } from "vitest";
import { z } from "zod";
import { generateStructured, setTransientRetryDelayForTests } from "./generate.js";

// Shrink the transient ladder's sleeps so overload-retry tests are fast.
setTransientRetryDelayForTests(1);

import {
  assertValidProviderConfig,
  createMockModel,
  type LanguageModel,
  LlmConfigError,
  LlmRuntimeError,
  type ProviderConfig,
  SchemaViolationError,
} from "./index.js";

const Reply = z.object({ title: z.string(), score: z.number().min(0).max(100) });

describe("generateStructured", () => {
  it("returns parsed object and usage on a well-formed first attempt", async () => {
    const { model, calls } = createMockModel({ args: { title: "t", score: 80 } });
    const res = await generateStructured(
      model as LanguageModel,
      { system: "s", prompt: "p" },
      Reply,
    );
    expect(res.object).toEqual({ title: "t", score: 80 });
    expect(res.attempts).toBe(1);
    expect(res.usage.totalTokens).toBe(30);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.system).toBe("s");
    expect(calls[0]?.prompt).toBe("p");
    expect(calls[0]?.temperature).toBe(0);
  });

  it("repairs once when the first output violates the schema", async () => {
    const { model, calls } = createMockModel({
      argsPerCall: [
        { title: "t", score: 999 },
        { title: "t", score: 42 },
      ],
    });
    const res = await generateStructured(
      model as LanguageModel,
      { system: "s", prompt: "p" },
      Reply,
    );
    expect(res.object).toEqual({ title: "t", score: 42 });
    expect(res.attempts).toBe(2);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.system).toContain("violated the schema");
    expect(calls[1]?.prompt).toContain("Previous output that violated the schema");
  });

  it("throws SchemaViolationError when every attempt violates the schema", async () => {
    const { model, calls } = createMockModel({ args: { title: "t", score: 999 } });
    await expect(
      generateStructured(model as LanguageModel, { system: "s", prompt: "p" }, Reply),
    ).rejects.toBeInstanceOf(SchemaViolationError);
    expect(calls).toHaveLength(2);
  });

  it("falls back to JSON-text mode when a provider rejects the schema, and remembers it", async () => {
    const { model, calls } = createMockModel({
      provider: "rejecting-provider",
      failWithOnce: new Error(
        'Invalid JSON payload received. Unknown name "items" at ... Proto field is not repeating, cannot start list.',
      ),
      args: { title: "t", score: 80 },
    });
    const res = await generateStructured(
      model as LanguageModel,
      { system: "s", prompt: "p" },
      Reply,
    );
    expect(res.object).toEqual({ title: "t", score: 80 });
    expect(calls).toHaveLength(2);
    expect(calls[1]?.system).toContain("JSON Schema");
  });

  // Regression: production Google error seen live on /rubrics/derive —
  // the tuple-shaped `scale` items schema got rejected as
  // "schema at properties.criteria.items.properties.scale.items must be a
  // boolean or an object". That wording must also trigger JSON-text mode.
  it("falls back to JSON-text mode on Google's 'schema at …' structural rejection", async () => {
    const { model, calls } = createMockModel({
      provider: "google",
      failWithOnce: new Error(
        "schema at properties.criteria.items.properties.scale.items must be a boolean or an object",
      ),
      args: { title: "t", score: 80 },
    });
    const res = await generateStructured(
      model as LanguageModel,
      { system: "s", prompt: "p" },
      Reply,
    );
    expect(res.object).toEqual({ title: "t", score: 80 });
    expect(calls).toHaveLength(2);
    expect(calls[1]?.system).toContain("JSON Schema");
  });

  // Regression: Groq (OpenAI-compatible strict structured output) rejects a
  // schema it can't enforce with "invalid JSON schema for response_format".
  // That must fall back to JSON-text mode too, not fail the scoring call.
  it("falls back to JSON-text mode on Groq's strict-schema rejection", async () => {
    const { model, calls } = createMockModel({
      provider: "groq",
      failWithOnce: new Error(
        "invalid JSON schema for response_format: 'response': /properties/criteria/items/required: `required` is required to be supplied and to be an array including every key in properties.",
      ),
      args: { title: "t", score: 80 },
    });
    const res = await generateStructured(
      model as LanguageModel,
      { system: "s", prompt: "p" },
      Reply,
    );
    expect(res.object).toEqual({ title: "t", score: 80 });
    expect(calls).toHaveLength(2);
    expect(calls[1]?.system).toContain("JSON Schema");
  });

  // Phase 0: provider overload (“high demand”) gets its own transient retry
  // ladder before the error escapes — the free-tier spike case.
  it("hands the caller's signal to the model, and makes no call once it aborted", async () => {
    const { model, calls } = createMockModel({ args: { title: "t", score: 80 } });
    const seen: unknown[] = [];
    const inner = model as unknown as { doGenerate: (p: unknown) => Promise<unknown> };
    const watched = {
      ...inner,
      doGenerate: (params: { abortSignal?: AbortSignal }) => {
        seen.push(params.abortSignal?.aborted);
        return inner.doGenerate(params);
      },
    } as unknown as typeof model;
    const caller = new AbortController();
    const request = { system: "s", prompt: "p", signal: caller.signal };
    await generateStructured(watched, request, Reply);
    expect(seen).toEqual([false]);
    caller.abort();
    await expect(generateStructured(watched, request, Reply)).rejects.toThrow();
    expect(calls).toHaveLength(1);
  });

  it("retries transient provider overload and succeeds within the ladder", async () => {
    let call = 0;
    const { model, calls } = createMockModel({
      provider: "google",
      args: { title: "t", score: 80 },
    });
    const orig = (model as unknown as { doGenerate: (o: unknown) => Promise<unknown> }).doGenerate;
    (model as unknown as { doGenerate: (o: unknown) => Promise<unknown> }).doGenerate = async (
      o: unknown,
    ) => {
      call += 1;
      if (call === 1) {
        throw new Error(
          "Provider call failed: AI_APICallError: This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.",
        );
      }
      return orig(o);
    };
    const res = await generateStructured(
      model as LanguageModel,
      { system: "s", prompt: "p" },
      Reply,
    );
    expect(res.object).toEqual({ title: "t", score: 80 });
    // The overloaded attempt throws before the mock records it, so the
    // captured-calls list may be shorter — the call counter is what proves
    // the retry ladder fired.
    expect(call).toBeGreaterThanOrEqual(2);
  });

  it("does not burn transient retries on permanent errors (schema rejection proceeds to JSON mode)", async () => {
    const { model, calls } = createMockModel({
      provider: "transient-test",
      failWithOnce: new Error(
        "schema at properties.criteria.items.properties.scale.items must be a boolean or an object",
      ),
      args: { title: "t", score: 80 },
    });
    const res = await generateStructured(
      model as LanguageModel,
      { system: "s", prompt: "p" },
      Reply,
    );
    expect(res.object).toEqual({ title: "t", score: 80 });
    // 1 rejected native-schema call + 1 JSON-mode call — no transient ladder.
    expect(calls).toHaveLength(2);
  });

  it("wraps provider failures in LlmRuntimeError", async () => {
    const { model } = createMockModel({ failWith: new Error("boom") });
    await expect(
      generateStructured(model as LanguageModel, { system: "s", prompt: "p" }, Reply),
    ).rejects.toBeInstanceOf(LlmRuntimeError);
  });
});

describe("assertValidProviderConfig", () => {
  const valid: ProviderConfig = { id: "google", model: "gemini-3-flash", apiKey: "k" };

  it("accepts a hosted provider with key and model", () => {
    expect(() => assertValidProviderConfig(valid)).not.toThrow();
  });

  it("rejects hosted providers without a key and ollama without baseUrl", () => {
    expect(() => assertValidProviderConfig({ id: "google", model: "gemini-3-flash" })).toThrow(
      LlmConfigError,
    );
    expect(() => assertValidProviderConfig({ id: "ollama", model: "llama3" })).toThrow(/baseUrl/);
  });

  it("rejects empty model ids", () => {
    expect(() => assertValidProviderConfig({ ...valid, model: "  " })).toThrow(/model/);
  });
});
