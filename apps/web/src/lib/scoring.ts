import type { ScoreSummary } from "@/lib/api";

export interface ScoreProgress {
  scored: number;
  total: number;
}

/**
 * Score until nobody is left. Where the server has a time limit for one
 * request, it stops, closes the run and says so; retrying the run goes on
 * from there. A round that scores nobody ends it, so a provider that is
 * down can't keep this going. The result covers all rounds.
 */
export async function scoreToTheEnd(
  start: () => Promise<{ summary: ScoreSummary }>,
  retry: (runId: string) => Promise<{ summary: ScoreSummary }>,
  onProgress: (progress: ScoreProgress) => void,
): Promise<ScoreSummary> {
  let { summary } = await start();
  const { total } = summary;
  let { scored } = summary;
  while (summary.stopped === "time_limit" && summary.scored > 0) {
    onProgress({ scored, total });
    ({ summary } = await retry(summary.runId));
    scored += summary.scored;
  }
  return { ...summary, total, scored };
}
