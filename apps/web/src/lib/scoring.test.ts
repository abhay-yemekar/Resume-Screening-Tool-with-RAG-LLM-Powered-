import { describe, expect, it, vi } from "vitest";
import type { ScoreSummary } from "./api";
import { scoreToTheEnd } from "./scoring";

const round = (scored: number, failed: number, stopped = false): { summary: ScoreSummary } => ({
  summary: {
    runId: "run-1",
    total: scored + failed,
    scored,
    failed,
    ...(stopped ? { stopped: "time_limit" as const } : {}),
    results: [],
  },
});

describe("scoreToTheEnd", () => {
  it("goes on with the same run until everyone is scored", async () => {
    const retry = vi
      .fn()
      .mockResolvedValueOnce(round(20, 10, true))
      .mockResolvedValueOnce(round(9, 1));
    const progress = vi.fn();
    const result = await scoreToTheEnd(async () => round(20, 30, true), retry, progress);
    expect(result).toMatchObject({ total: 50, scored: 49, failed: 1 });
    expect(retry.mock.calls).toEqual([["run-1"], ["run-1"]]);
    expect(progress.mock.calls).toEqual([[{ scored: 20, total: 50 }], [{ scored: 40, total: 50 }]]);
  });

  it("does not retry failures of a run that reached everyone", async () => {
    const retry = vi.fn();
    const result = await scoreToTheEnd(async () => round(3, 2), retry, vi.fn());
    expect(result).toMatchObject({ total: 5, scored: 3, failed: 2 });
    expect(retry).not.toHaveBeenCalled();
  });

  it("gives up after a round that scores nobody", async () => {
    const retry = vi.fn().mockResolvedValue(round(0, 4, true));
    const result = await scoreToTheEnd(async () => round(1, 4, true), retry, vi.fn());
    expect(result).toMatchObject({ total: 5, scored: 1, failed: 4, stopped: "time_limit" });
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
