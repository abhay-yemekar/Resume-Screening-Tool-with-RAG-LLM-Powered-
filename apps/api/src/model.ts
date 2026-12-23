import type { LanguageModel } from "@candidlens/core";
import { type ChainEntry, createFailoverModel, resolveLanguageModel } from "@candidlens/core";
import type { LlmEnv } from "./env.js";

/** What an organization saved in Settings (routes/settings.ts). */
export interface ProviderChoice {
  llmProvider: string | null;
  fallbackOrder: string[];
}

/**
 * The server's providers in the order to try them. The environment's order
 * is the default. An organization's choice moves its provider to the front,
 * and a saved fallback order replaces the rest. Only providers the server
 * has set up can appear, so a saved one that was removed is skipped.
 */
export function providerOrder(
  llm: LlmEnv,
  choice?: ProviderChoice,
): Array<Omit<LlmEnv, "fallbacks">> {
  const { fallbacks, ...primary } = llm;
  const all = [primary, ...fallbacks];
  if (choice === undefined) return all;
  const first = all.find((p) => p.provider === choice.llmProvider) ?? primary;
  const rest =
    choice.fallbackOrder.length > 0
      ? choice.fallbackOrder.flatMap((id) => all.filter((p) => p.provider === id))
      : all;
  return [first, ...rest.filter((p) => p !== first)];
}

/**
 * Build the LanguageModel from parsed env: the server's own, or the one for
 * an organization's `choice`. Returns null when CANDIDLENS_LLM_* is unset
 * (LLM routes respond 503 llm_not_configured).
 *
 * With more than one provider the model is a failover chain: the first
 * serves every call; the others are tried only on transient provider
 * failures (overload / rate limit). Every fallback has its own model id by
 * construction — readLlmEnv rejects a fallback without
 * CANDIDLENS_LLM_<ID>_MODEL at boot, so no cross-provider inheritance can
 * reach this module.
 */
export function modelFromEnv(
  llm: LlmEnv | null,
  choice?: ProviderChoice,
  resolve: typeof resolveLanguageModel = resolveLanguageModel,
): LanguageModel | null {
  if (llm === null) return null;
  const entries = providerOrder(llm, choice).map(
    (p): ChainEntry => ({
      id: p.provider,
      model: resolve({
        id: p.provider,
        model: p.model,
        ...(p.apiKey === undefined ? {} : { apiKey: p.apiKey }),
        ...(p.baseUrl === undefined ? {} : { baseUrl: p.baseUrl }),
      }),
    }),
  );
  const [first] = entries;
  return entries.length === 1 && first ? first.model : createFailoverModel(entries);
}
