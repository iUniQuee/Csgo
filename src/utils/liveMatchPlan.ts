/**
 * Helpers for the live match plan shared by both managers of one fixture.
 *
 * A live league/challenge match is played from a canonical `matchPlan`
 * (`matchId`, `seed`, `localPlan`). The Skip button must read the remaining
 * rounds only from that plan, never from random or local-room ratings, so both
 * managers see the same score.
 */
export type LiveMatchScore = { us: number; them: number };

export type LivePlanRound = { round: number; usWon: boolean; us: number; them: number };

/** MR12: first to 13 in regulation, or first to 16 with a 2-round lead in OT. */
export const isLiveMatchDecided = (score: LiveMatchScore): boolean =>
  score.us + score.them <= 24
    ? score.us >= 13 || score.them >= 13
    : Math.max(score.us, score.them) >= 16 && Math.abs(score.us - score.them) >= 2;

/**
 * Play the remaining rounds of a match from the shared `localPlan` only.
 * `localPlan[round - 1]` is `true` when our club wins that round.
 * The loop stops when the map is decided or the plan has no more rounds.
 */
export const skipScoreFromPlan = (
  localPlan: boolean[],
  start: { score: LiveMatchScore; round: number },
): { score: LiveMatchScore; rounds: LivePlanRound[] } => {
  let score = { ...start.score };
  let round = start.round;
  const rounds: LivePlanRound[] = [];
  let guard = 60;
  while (!isLiveMatchDecided(score) && guard-- > 0) {
    const planned = localPlan[round - 1];
    if (planned === undefined) break;
    const usWon = planned === true;
    score = { us: score.us + (usWon ? 1 : 0), them: score.them + (usWon ? 0 : 1) };
    rounds.push({ round, usWon, us: score.us, them: score.them });
    round += 1;
  }
  return { score, rounds };
};
