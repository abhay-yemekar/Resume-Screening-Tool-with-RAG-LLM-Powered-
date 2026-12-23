/**
 * A candidate's Resume Doctor scores, kept in this browser only, like the
 * application tracker. An entry is the score, its band, the number of
 * findings and the time: never the resume, a hash of it or a file name.
 * Entries are filed per account, so people who share a browser don't see
 * each other's.
 */
import type { DoctorReport } from "@/lib/api";

export interface DoctorCheck {
  at: string;
  score: number;
  band: DoctorReport["band"];
  findings: number;
}

const MAX_CHECKS = 20;
const storageKey = (userId: string) => `candidlens.doctor-history.${userId}`;

function isCheck(value: unknown): value is DoctorCheck {
  const c = value as Partial<DoctorCheck> | null;
  return (
    typeof c === "object" &&
    c !== null &&
    typeof c.at === "string" &&
    !Number.isNaN(Date.parse(c.at)) &&
    typeof c.score === "number" &&
    typeof c.findings === "number" &&
    (c.band === "excellent" || c.band === "good" || c.band === "needs_work")
  );
}

/** The saved checks, oldest first. */
export function loadDoctorChecks(userId: string): DoctorCheck[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(storageKey(userId)) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter(isCheck).slice(-MAX_CHECKS) : [];
  } catch {
    return [];
  }
}

/**
 * Add a report to the saved checks and return them. The same result twice
 * in a row is one check, so rerunning an unchanged resume adds nothing.
 */
export function saveDoctorCheck(
  userId: string,
  report: Pick<DoctorReport, "score" | "band"> & { findings: readonly unknown[] },
  now: Date = new Date(),
): DoctorCheck[] {
  const checks = loadDoctorChecks(userId);
  const check: DoctorCheck = {
    at: now.toISOString(),
    score: report.score,
    band: report.band,
    findings: report.findings.length,
  };
  const last = checks.at(-1);
  if (last && last.score === check.score && last.findings === check.findings) return checks;
  const next = [...checks, check].slice(-MAX_CHECKS);
  try {
    window.localStorage.setItem(storageKey(userId), JSON.stringify(next));
  } catch {
    // Storage is full or blocked: the list still shows until the page closes.
  }
  return next;
}

export function clearDoctorChecks(userId: string): void {
  try {
    window.localStorage.removeItem(storageKey(userId));
  } catch {
    // Storage is blocked, so nothing was saved either.
  }
}
