"use client";

import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from "@candidlens/ui";
import { CheckCircle2, RefreshCw, XCircle } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { NoticeBanner } from "@/components/notice-banner";
import { ApiRequestError, apiFetch } from "@/lib/api";

interface ProviderEntry {
  id: string;
  label: string;
  model: string;
}

interface ProbeResult {
  id: string;
  ok: boolean;
  latencyMs: number;
  error?: string;
}

interface LlmSettings {
  setting: { llmProvider: string | null; fallbackOrder: string[] };
  configured: ProviderEntry[];
  providerLabels: Record<string, string>;
  /** org_settings table missing — server migrations haven't run. */
  migrationsPending?: boolean;
  /** CANDIDLENS_LLM_* is set but invalid — degraded mode's actual reason (sanitised, env-var names only). */
  llmConfigError?: string;
}

/**
 * AI provider settings: show which providers the server has credentials
 * for (ids only — keys never appear here), live-test each one, and let
 * owners pick the provider the org's scoring, rubric drafts and Ask try
 * first. The server's other providers stay on as fallbacks.
 */
export function LlmProvidersCard() {
  const [data, setData] = useState<LlmSettings | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [probes, setProbes] = useState<Record<string, ProbeResult> | null>(null);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [savedNote, setSavedNote] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiFetch<LlmSettings & { ok: true }>("/api/settings/llm");
      setData(res);
      setSelected(res.setting.llmProvider);
    } catch (err) {
      setError(err);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function pick(providerId: string | null) {
    if (!data) return;
    setSaving(providerId === selected ? selected : providerId);
    setError(null);
    setSavedNote(false);
    try {
      await apiFetch("/api/settings/llm", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ llmProvider: providerId }),
      });
      setSelected(providerId);
      // Saving from here clears a fallback order saved through the API.
      setData({ ...data, setting: { llmProvider: providerId, fallbackOrder: [] } });
      setSavedNote(true);
    } catch (err) {
      setError(err);
    } finally {
      setSaving(null);
    }
  }

  async function testAll() {
    if (!data || data.configured.length === 0) return;
    setTesting(true);
    setError(null);
    try {
      const res = await apiFetch<{ ok: true; results: ProbeResult[] }>("/api/settings/llm/test", {
        method: "POST",
      });
      const byId: Record<string, ProbeResult> = {};
      for (const r of res.results) byId[r.id] = r;
      setProbes(byId);
    } catch (err) {
      setError(err);
    } finally {
      setTesting(false);
    }
  }

  // The order the server tries them in (apps/api/src/model.ts): the choice,
  // then the server's own order, which starts with its default. The card only
  // saves a provider, but the API can also save a fixed fallback order.
  const configured = data?.configured ?? [];
  const chosen = configured.find((p) => p.id === selected);
  const removed = selected !== null && !chosen ? selected : null;
  const saved = data?.setting.fallbackOrder ?? [];
  const first = chosen ?? configured[0];
  const rest =
    saved.length > 0 ? saved.flatMap((id) => configured.filter((p) => p.id === id)) : configured;
  const order = first ? [first, ...rest.filter((p) => p !== first)] : [];
  const label = (id: string) => data?.providerLabels[id] ?? id;

  const message = (err: unknown): string =>
    err instanceof ApiRequestError ? err.message || err.code : "Something went wrong.";

  return (
    <Card style={{ background: "var(--hl-card)", borderColor: "var(--hl-border)" }}>
      <CardHeader>
        <CardTitle style={{ color: "var(--hl-cream)" }}>AI providers</CardTitle>
        <CardDescription style={{ color: "var(--hl-mist)" }}>
          The AI provider your organization uses first for scoring, rubric drafts and Ask. API keys
          stay server-side — this card never shows them.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {error ? <NoticeBanner error={error} /> : null}

        {/* Degraded mode's real reason: the env HAS LLM variables but they
            are invalid. Without this the empty provider list looks like a
            missing key. */}
        {data?.llmConfigError ? (
          <NoticeBanner
            descriptor={{
              tone: "error",
              text: `The server's CANDIDLENS_LLM_* environment is set but invalid, so scoring and derivation are degraded. Operator fix: ${data.llmConfigError}`,
            }}
          />
        ) : null}

        {data?.migrationsPending ? (
          <NoticeBanner
            descriptor={{
              tone: "warning",
              text: "Server migrations haven't run yet, so saving a provider choice is unavailable for now. Ask your operator to run: pnpm --filter @candidlens/db db:migrate",
            }}
          />
        ) : null}

        {!data ? (
          <p className="text-sm" style={{ color: "var(--hl-muted)" }}>
            Loading…
          </p>
        ) : data.configured.length === 0 ? (
          <p className="text-sm" style={{ color: "var(--hl-muted)" }}>
            No AI providers are configured on this server. Self-hosters: set
            CANDIDLENS_LLM_PROVIDER, CANDIDLENS_LLM_MODEL and CANDIDLENS_LLM_API_KEY — see the
            self-hosting guide.
          </p>
        ) : (
          <>
            {removed ? (
              <NoticeBanner
                descriptor={{
                  tone: "warning",
                  text: `Your saved choice, ${label(removed)}, is no longer set up on this server, so the server default is used. Pick another provider, or ask your operator to add it back.`,
                }}
              />
            ) : null}
            <div className="flex flex-col gap-2">
              {data.configured.map((p) => {
                const active = selected === p.id;
                const probe = probes?.[p.id];
                const busy = saving === p.id;
                return (
                  <div
                    key={p.id}
                    className="flex flex-wrap items-center gap-3 rounded-[var(--radius-card)] border px-4 py-3"
                    style={{
                      borderColor: active ? "var(--hl-accent)" : "var(--hl-border)",
                      background: active
                        ? "color-mix(in oklab, var(--hl-accent) 8%, transparent)"
                        : "transparent",
                    }}
                  >
                    <label className="flex min-w-0 flex-1 items-center gap-3">
                      <input
                        type="radio"
                        name="llm-provider"
                        checked={active}
                        onChange={() => void pick(p.id)}
                        className="accent-[var(--hl-accent)]"
                        aria-label={`Use ${p.label} as the default provider`}
                      />
                      <span className="min-w-0">
                        <span
                          className="block text-sm font-medium"
                          style={{ color: "var(--hl-cream)" }}
                        >
                          {data.providerLabels[p.id] ?? p.label}
                          {p === configured[0] && (
                            <span
                              className="ml-2 text-xs font-normal"
                              style={{ color: "var(--hl-muted)" }}
                            >
                              server default
                            </span>
                          )}
                        </span>
                        <span
                          className="block truncate text-xs"
                          style={{ color: "var(--hl-muted)" }}
                        >
                          model: {p.model}
                        </span>
                      </span>
                    </label>
                    <span className="flex items-center gap-2">
                      {busy && (
                        <span className="text-xs" style={{ color: "var(--hl-muted)" }}>
                          Saving…
                        </span>
                      )}
                      {probe && (
                        <span
                          className="flex items-center gap-1 text-xs"
                          style={{
                            color: probe.ok ? "var(--color-success)" : "var(--color-danger)",
                          }}
                          title={probe.error ?? `Pong in ${probe.latencyMs} ms`}
                        >
                          {probe.ok ? (
                            <CheckCircle2 aria-hidden className="h-3.5 w-3.5" />
                          ) : (
                            <XCircle aria-hidden className="h-3.5 w-3.5" />
                          )}
                          {probe.ok ? `${probe.latencyMs} ms` : "failed"}
                        </span>
                      )}
                    </span>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Button variant="outline" size="sm" disabled={testing} onClick={() => void testAll()}>
                <RefreshCw
                  aria-hidden
                  className={`mr-1.5 h-3.5 w-3.5 ${testing ? "animate-spin" : ""}`}
                />
                {testing ? "Testing…" : "Test all providers"}
              </Button>
              <Button
                size="sm"
                disabled={saving !== null || selected === null}
                variant="ghost"
                onClick={() => void pick(null)}
              >
                Use server default
              </Button>
              {savedNote && (
                <span className="text-sm" style={{ color: "var(--color-success)" }}>
                  ✓ Saved
                </span>
              )}
            </div>
            <p className="text-xs" style={{ color: "var(--hl-muted)" }}>
              {order.length > 1
                ? `Order in use: ${order.map((p) => label(p.id)).join(", then ")}. A resume goes to the next provider only when the one before it is overloaded, rate-limited or down.`
                : `Everything goes to ${label(order[0]?.id ?? "")}; there is no fallback.`}{" "}
              Your operator sets the list with CANDIDLENS_LLM_FALLBACKS. Search by meaning isn't
              covered by this choice: it always uses Google's embedding model.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
