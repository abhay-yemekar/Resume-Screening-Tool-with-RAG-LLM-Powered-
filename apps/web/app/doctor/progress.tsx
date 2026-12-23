"use client";

import { useState } from "react";
import type { DoctorCheck } from "@/lib/doctor-history";

const ROWS = 3;

/** For a button that replaces the one just pressed, which had the focus. */
const focusOnMount = (el: HTMLButtonElement | null) => el?.focus();

const points = (n: number) => `${n} point${n === 1 ? "" : "s"}`;

function summary(checks: DoctorCheck[]): string {
  const first = checks[0];
  const last = checks.at(-1);
  if (!first || !last || checks.length === 1) {
    return "Edit your resume and check it again: your next scores show up here.";
  }
  const change = last.score - first.score;
  if (change === 0) return "Same score as your first saved check";
  return `${change > 0 ? "Up" : "Down"} ${points(Math.abs(change))} since your first saved check`;
}

/** The scores as a line, on the full 0–100 scale so small moves look small. */
function Trend({ checks }: { checks: DoctorCheck[] }) {
  const width = 480;
  const height = 96;
  const pad = 16;
  const at = checks.map((c, i) => ({
    x: pad + (i * (width - 2 * pad)) / (checks.length - 1),
    y: height - pad - (c.score / 100) * (height - 2 * pad),
  }));
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="mt-3 block w-full"
      role="img"
      aria-label={`Scores from oldest to newest: ${checks.map((c) => c.score).join(", ")}`}
    >
      <line
        x1={pad}
        x2={width - pad}
        y1={height - pad}
        y2={height - pad}
        stroke="var(--hl-border)"
      />
      <polyline
        points={at.map((p) => `${p.x},${p.y}`).join(" ")}
        fill="none"
        stroke="var(--hl-accent)"
        strokeWidth="2"
      />
      {at.map((p, i) => (
        <circle key={checks[i]?.at} cx={p.x} cy={p.y} r="4" fill="var(--hl-accent)" />
      ))}
    </svg>
  );
}

/**
 * The candidate's own scores over time, from this browser
 * (src/lib/doctor-history.ts).
 */
export function DoctorProgress({
  checks,
  onClear,
}: {
  checks: DoctorCheck[];
  onClear: () => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const [clearing, setClearing] = useState<"no" | "asking" | "kept">("no");
  const newestFirst = checks
    .map((check, i) => ({
      check,
      change: i > 0 ? check.score - (checks[i - 1]?.score ?? 0) : null,
    }))
    .reverse();
  const rows = showAll ? newestFirst : newestFirst.slice(0, ROWS);

  return (
    <section
      aria-label="Your progress"
      className="rounded-lg border p-4"
      style={{ borderColor: "var(--hl-border)" }}
    >
      <h2 className="text-sm font-semibold">Your progress</h2>
      <p className="mt-1 text-sm" style={{ color: "var(--hl-mist)" }}>
        {summary(checks)}
      </p>
      {checks.length > 1 && <Trend checks={checks} />}
      <ul className="mt-2 text-xs">
        {rows.map(({ check, change }) => (
          <li
            key={check.at}
            className="flex items-center justify-between gap-3 border-t py-2"
            style={{ borderColor: "var(--hl-border)" }}
          >
            <span className="min-w-0 flex-1" style={{ color: "var(--hl-mist)" }}>
              {new Date(check.at).toLocaleString(undefined, {
                dateStyle: "medium",
                timeStyle: "short",
              })}
            </span>
            <span style={{ color: "var(--hl-mist)" }}>
              {check.findings} finding{check.findings === 1 ? "" : "s"}
            </span>
            <span className="font-semibold tabular-nums">{check.score}</span>
            <span
              className="w-7 text-right tabular-nums"
              style={{ color: (change ?? 0) < 0 ? "var(--hl-bad)" : "var(--hl-good)" }}
            >
              {change ? (change > 0 ? `+${change}` : `−${-change}`) : null}
            </span>
          </li>
        ))}
      </ul>
      {checks.length > ROWS && (
        <button
          type="button"
          aria-expanded={showAll}
          onClick={() => setShowAll((v) => !v)}
          className="py-1 text-xs underline"
          style={{ color: "var(--hl-mist)" }}
        >
          {showAll ? "Show fewer" : `Show all ${checks.length} checks`}
        </button>
      )}
      <div
        className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t pt-3 text-xs"
        style={{ borderColor: "var(--hl-border)", color: "var(--hl-mist)" }}
      >
        <p>Scores are saved on this device only. Your resume isn&apos;t saved.</p>
        {clearing === "asking" ? (
          <span className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClear}
              className="py-1 underline"
              style={{ color: "var(--hl-bad)" }}
            >
              Clear {checks.length === 1 ? "1 score" : `all ${checks.length} scores`}
            </button>
            <button
              type="button"
              ref={focusOnMount}
              onClick={() => setClearing("kept")}
              className="py-1 underline"
            >
              Keep
            </button>
          </span>
        ) : (
          <button
            type="button"
            ref={clearing === "kept" ? focusOnMount : null}
            onClick={() => setClearing("asking")}
            className="py-1 underline"
          >
            Clear history
          </button>
        )}
      </div>
    </section>
  );
}
