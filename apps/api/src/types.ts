import type { LanguageModel } from "@candidlens/core";
import type { Database } from "@candidlens/db";
import type { AuthContext } from "./auth.js";
import type { CandidLensIndexer } from "./indexing.js";
import type { ProviderChoice } from "./model.js";

/** Raw better-auth getSession() payload attached by the session middleware. */
export interface AuthSessionPayload {
  user: { id: string };
  session: { activeOrganizationId?: string | null | undefined };
}

/** How long scoring may go on, which depends on where the API runs. */
export interface ScoringLimits {
  /** Stop a batch after this long, so that it can close its run. */
  timeLimitMs?: number;
  /** A run without news for this long was cut off, and is closed. */
  staleAfterMs: number;
  /** Aborts when the server shuts down. */
  signal?: AbortSignal;
}

/** Shared Hono environment: what middleware may set and routes may read. */
export type AppEnv = {
  Variables: {
    db: Database;
    /** The server's own model. Organization routes use requireOrgModel(). */
    model: LanguageModel | null;
    /** Builds the model for an organization's saved provider choice. */
    modelForChoice: ((choice: ProviderChoice) => LanguageModel | null) | null;
    scoring: ScoringLimits;
    /** Semantic-search indexer; null when no embedding key is configured. */
    indexer: CandidLensIndexer | null;
    session: AuthSessionPayload | null;
    auth: AuthContext;
    requestId: string;
    /**
     * Why the server is running without an LLM (captured readLlmEnv()
     * message when the env is set but misconfigured). Null/absent when the
     * LLM is usable or simply unset.
     */
    llmConfigError: string | null;
  };
};
