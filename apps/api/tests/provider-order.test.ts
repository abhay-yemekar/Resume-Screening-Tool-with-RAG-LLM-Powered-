/** Which provider an organization's choice puts first, and what follows it. */
import { createMockModel, type ProviderConfig } from "@candidlens/core";
import { describe, expect, it } from "vitest";
import type { LlmEnv } from "../src/env.js";
import { modelFromEnv, providerOrder } from "../src/model.js";

const LLM: LlmEnv = {
  provider: "google",
  model: "g-1",
  apiKey: "k",
  fallbacks: [
    { provider: "groq", model: "q-1", apiKey: "k" },
    { provider: "mistral", model: "m-1", apiKey: "k" },
  ],
};
const order = (llmProvider: string | null, fallbackOrder: string[] = []) =>
  providerOrder(LLM, { llmProvider, fallbackOrder }).map((p) => p.provider);

describe("providerOrder", () => {
  it("is the server's order without a choice", () => {
    expect(providerOrder(LLM).map((p) => p.provider)).toEqual(["google", "groq", "mistral"]);
    expect(order(null)).toEqual(["google", "groq", "mistral"]);
  });

  it("moves the chosen provider to the front and keeps the rest", () => {
    expect(order("mistral")).toEqual(["mistral", "google", "groq"]);
    expect(providerOrder(LLM, { llmProvider: "groq", fallbackOrder: [] })[0]?.model).toBe("q-1");
  });

  it("uses a saved fallback order instead of the server's", () => {
    expect(order("groq", ["mistral"])).toEqual(["groq", "mistral"]);
    expect(order(null, ["mistral", "groq"])).toEqual(["google", "mistral", "groq"]);
  });

  it("skips providers the server no longer has", () => {
    expect(order("anthropic")).toEqual(["google", "groq", "mistral"]);
    expect(order("groq", ["anthropic", "google"])).toEqual(["groq", "google"]);
  });
});

describe("modelFromEnv with a choice", () => {
  const overloaded = new Error("503 the model is overloaded");
  function build(choice: string | null, failing: string[] = []) {
    const used: string[] = [];
    const model = modelFromEnv(LLM, { llmProvider: choice, fallbackOrder: [] }, (({
      id,
    }: ProviderConfig) => {
      const mock = createMockModel({
        provider: id,
        ...(failing.includes(id) ? { failWith: overloaded } : { args: {} }),
      }).model as unknown as { doGenerate: (p: unknown) => Promise<unknown> };
      return {
        ...mock,
        doGenerate: (params: unknown) => {
          used.push(id);
          return mock.doGenerate(params);
        },
      };
    }) as never) as unknown as { doGenerate: (p: unknown) => Promise<unknown> };
    return { used, call: () => model.doGenerate({ prompt: [] }) };
  }

  it("calls only the chosen provider while it works", async () => {
    const { used, call } = build("mistral");
    await call();
    expect(used).toEqual(["mistral"]);
  });

  it("falls back in order when the chosen provider is overloaded", async () => {
    const { used, call } = build("mistral", ["mistral", "google"]);
    await call();
    expect(used).toEqual(["mistral", "google", "groq"]);
  });
});
