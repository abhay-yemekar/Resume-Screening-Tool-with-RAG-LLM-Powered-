import type { LanguageModel } from "@candidlens/core";
import { type Database, orgSettings } from "@candidlens/db";
import { eq } from "drizzle-orm";
import type { Context } from "hono";
import { isMissingTableError, requireLlmModel } from "./llm-error.js";
import type { ProviderChoice } from "./model.js";
import type { AppEnv } from "./types.js";

/**
 * The provider choice an organization saved in Settings. A deployment whose
 * migrations haven't run yet has no table for it: that counts as no choice,
 * with a flag so Settings can say so.
 */
export async function savedProviderChoice(
  db: Database,
  orgId: string,
): Promise<ProviderChoice & { migrationsPending: boolean }> {
  try {
    const [row] = await db
      .select({ saved: orgSettings.llmProvider })
      .from(orgSettings)
      .where(eq(orgSettings.orgId, orgId))
      .limit(1);
    const saved = row?.saved as Partial<ProviderChoice> | undefined;
    return {
      llmProvider: saved?.llmProvider ?? null,
      fallbackOrder: saved?.fallbackOrder ?? [],
      migrationsPending: false,
    };
  } catch (err) {
    if (!isMissingTableError(err)) throw err;
    return { llmProvider: null, fallbackOrder: [], migrationsPending: true };
  }
}

/**
 * The model for the caller's organization: its saved provider first, then
 * the fallbacks (see providerOrder). Every route that runs a model for an
 * organization uses this; without a choice it is the server's own model.
 */
export async function requireOrgModel(c: Context<AppEnv>): Promise<LanguageModel> {
  const serverModel = requireLlmModel(c);
  const modelForChoice = c.get("modelForChoice");
  if (modelForChoice === null) return serverModel;
  const choice = await savedProviderChoice(c.get("db"), c.get("auth").orgId);
  if (choice.llmProvider === null && choice.fallbackOrder.length === 0) return serverModel;
  return modelForChoice(choice) ?? serverModel;
}
