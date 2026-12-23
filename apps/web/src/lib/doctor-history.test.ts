import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDoctorChecks, loadDoctorChecks, saveDoctorCheck } from "./doctor-history";

const report = (score: number, findings = 2) => ({
  score,
  band: score >= 85 ? ("excellent" as const) : ("good" as const),
  findings: Array.from({ length: findings }, () => ({ detail: "resume text must not be saved" })),
});

describe("doctor history", () => {
  let store: Map<string, string>;

  beforeEach(() => {
    store = new Map();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("keeps checks oldest first, with nothing from the resume", () => {
    saveDoctorCheck("u1", report(62, 7), new Date("2026-12-01T10:00:00Z"));
    saveDoctorCheck("u1", report(91), new Date("2026-12-02T10:00:00Z"));
    expect(loadDoctorChecks("u1")).toEqual([
      { at: "2026-12-01T10:00:00.000Z", score: 62, band: "good", findings: 7 },
      { at: "2026-12-02T10:00:00.000Z", score: 91, band: "excellent", findings: 2 },
    ]);
    expect([...store.values()].join()).not.toContain("resume text");
  });

  it("adds nothing when the result is the same as the last one", () => {
    saveDoctorCheck("u1", report(70), new Date("2026-12-01T10:00:00Z"));
    const again = saveDoctorCheck("u1", report(70), new Date("2026-12-05T10:00:00Z"));
    expect(again).toHaveLength(1);
    expect(again[0]?.at).toBe("2026-12-01T10:00:00.000Z");
  });

  it("keeps the latest 20", () => {
    for (let i = 1; i <= 25; i++) saveDoctorCheck("u1", report(i));
    const scores = loadDoctorChecks("u1").map((c) => c.score);
    expect(scores).toHaveLength(20);
    expect([scores[0], scores.at(-1)]).toEqual([6, 25]);
  });

  it("files checks per account and clears only that account's", () => {
    saveDoctorCheck("u1", report(70));
    saveDoctorCheck("u2", report(80));
    clearDoctorChecks("u1");
    expect(loadDoctorChecks("u1")).toEqual([]);
    expect(loadDoctorChecks("u2")).toHaveLength(1);
  });

  it("ignores damaged data and blocked storage", () => {
    store.set("candidlens.doctor-history.u1", "{not json");
    expect(loadDoctorChecks("u1")).toEqual([]);
    store.set("candidlens.doctor-history.u1", JSON.stringify([null, { score: "9" }, 4]));
    expect(loadDoctorChecks("u1")).toEqual([]);
    vi.stubGlobal("window", {
      get localStorage() {
        throw new Error("blocked");
      },
    });
    expect(saveDoctorCheck("u1", report(70))).toHaveLength(1);
    expect(() => clearDoctorChecks("u1")).not.toThrow();
  });
});
