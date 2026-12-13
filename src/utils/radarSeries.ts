/**
 * The one radar series engine.
 *
 * A radar round never ends on points — it ends on one of four events:
 *   1. one side is eliminated,
 *   2. the bomb detonates (plant + 40s fuse),
 *   3. the bomb is defused on the retake,
 *   4. regulation time expires with no plant (the CT side holds).
 *
 * The live radar animates those events; this file resolves them head-lessly
 * through the same 5v5 duel engine (`matchEngine.duelRound`) the arena uses, so
 * the pre-match MR12 plan, the hourly :30 league fixture that gets locked into
 * `league_rounds`, and the Skip button all produce the identical round. A map
 * that is watched, a map that is skipped and a fixture the table replays can no
 * longer disagree about who won a round.
 *
 * Nothing here reads `Math.random`, storage or React: a seed and the two clubs'
 * lineups fully determine the series.
 */
import { chanceFromPower, chemistryPower, coachPower, LEAGUE_POWER_SCALE, slotForRole, type PowerPlayer } from './tacticalPower';
import { MR12_REGULATION_ROUNDS, duelRound, mulberry32, type Duelist, type Rng } from '../matchEngine';

export type RadarSeriesStance = 'Aggressive' | 'Balanced' | 'Defensive';

/** One resolved radar round, from the home club's point of view. */
export type RadarSeriesRound = {
  homeWon: boolean;
  /** True when the round was decided by the bomb, not by elimination. */
  viaBomb: boolean;
  homeAlive: number;
  awayAlive: number;
};

/** The MR12 round plan of one map: first to 13, 12:12 after 24 rounds is a draw. */
export type RadarSeriesPlan = RadarSeriesRound[];

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/** MR12 halftime: rounds 1–12 are CT for the home club, 13–24 are T. */
const HALFTIME_ROUND = 12;
/**
 * A map is first-to-13, so a per-round edge compounds 13–24 times. 0.38 turns
 * the league's map-scale curve (86% at an 11-point gap) into the ~64/36 round
 * rate that actually produces that map result. It is only used by the legacy
 * scalar mode below; the card-duel mode plays real duels instead.
 */
const ROUND_COMPRESSION = 0.38;
/** A CT round the attackers never open is still a bomb round this often. */
const DEFUSED_RETALE_SHARE = 0.35;

/** One card as a duelist, on the shared power model. */
const toDuelist = (player: PowerPlayer, index: number, fallbackOvr: number): Duelist => {
  const role = slotForRole(player.role);
  const stat = (value: number | undefined): number => clamp(Number(value) || fallbackOvr, 1, 99);
  return {
    name: player.name ?? `${role} ${index + 1}`,
    role,
    slot: slotForRole(player.slot ?? player.role),
    ovr: stat(player.ovr),
    aim: stat(player.aim),
    rfl: stat(player.rfl),
    sns: stat(player.sns),
    clt: stat(player.clt),
  };
};

/**
 * One round, resolved with the radar's rules:
 *   • the attacking five has to open the site before the carrier plants,
 *   • a live bomb outlasts the attackers, so the round is decided by the
 *     retake/defuse race rather than by who is left standing,
 *   • a round the attackers never open is a CT hold (wipe or time expiry).
 *
 * The duels themselves are played card against card: the attacking five and the
 * defending five fight through `duelRound`, and the side still standing takes
 * the round. The plant/detonate pair stays as the feed's bomb story: attacking
 * winners take the site and detonate, and a share of the CT holds are defused
 * retakes.
 */
const resolveDuelRound = (
  home: Duelist[],
  away: Duelist[],
  homeBonus: number,
  awayBonus: number,
  homeIsCt: boolean,
  round: number,
  rng: Rng,
): RadarSeriesRound => {
  const attackers = homeIsCt ? away : home;
  const defenders = homeIsCt ? home : away;
  const result = duelRound(attackers, defenders, {
    round,
    squadBonus: homeIsCt ? awayBonus : homeBonus,
    opponentBonus: homeIsCt ? homeBonus : awayBonus,
  }, rng);
  const planted = result.squadWon;
  // A CT hold can still be a bomb round: the attackers planted and the retake
  // defused it before the plant could go off.
  const defused = !planted && rng() < DEFUSED_RETALE_SHARE;
  return {
    homeWon: homeIsCt ? !result.squadWon : result.squadWon,
    viaBomb: planted || defused,
    homeAlive: homeIsCt ? result.opponentAlive : result.squadAlive,
    awayAlive: homeIsCt ? result.squadAlive : result.opponentAlive,
  };
};

/**
 * Legacy scalar round: two match powers, no published five. Kept for callers
 * that only carry a club rating (an old save, a live arena plan).
 *
 * Both phases read one map-scale chance, and the plant/detonate pair is its
 * square root: an attacking side that holds `roundChance` still wins exactly
 * `roundChance` of its rounds (√c × √c), which keeps the calibration the league
 * table has always used while making the bomb the reason most rounds end.
 */
const resolvePowerRound = (
  homePower: number,
  awayPower: number,
  homeEdge: number,
  round: number,
  rng: Rng,
): RadarSeriesRound => {
  const homeIsCt = round <= HALFTIME_ROUND;
  const attackPower = homeIsCt ? awayPower : homePower;
  const defendPower = homeIsCt ? homePower : awayPower;
  // The one map-scale curve: 14.5 power is a decade, so equal clubs are a coin
  // flip and an 11-point gap is ~86% — the same numbers the table always used.
  // A map is 24 rounds, though, so a map-scale edge has to be compressed onto
  // one round: a 64/36 round rate already wins ~86% of first-to-13 maps.
  const mapChance = chanceFromPower(attackPower || 60, defendPower || 60, LEAGUE_POWER_SCALE);
  const roundChance = clamp(
    0.5 + (mapChance - 0.5 + (homeIsCt ? -homeEdge : homeEdge)) * ROUND_COMPRESSION,
    0.15,
    0.85,
  );
  const phase = Math.sqrt(roundChance);
  const survivors = (chance: number): number => Math.max(1, Math.min(5, Math.round(5 * chance)));

  // 1) Site take: the attackers have to open the site before the carrier plants.
  //    A round they never open is a CT hold, by elimination or on the clock.
  const planted = rng() < phase;
  // 2) Post-plant: the 40s fuse against the retake. The bomb outlasts the
  //    attackers, so a wiped T side still wins on detonation.
  const detonated = planted && rng() < phase;
  const tAlive = detonated ? survivors(phase) : 0;
  const ctAlive = detonated ? 0 : survivors(1 - phase);
  return {
    homeWon: homeIsCt ? !detonated : detonated,
    viaBomb: planted,
    homeAlive: homeIsCt ? ctAlive : tAlive,
    awayAlive: homeIsCt ? tAlive : ctAlive,
  };
};

export type RadarRoundPlanInput = {
  seed: number;
  /** Home stance edge, in absolute duel chance (legacy scalar mode). */
  homeEdge?: number;
  /** Legacy scalar mode: the two clubs' match powers. */
  homePower?: number;
  awayPower?: number;
  /**
   * Card-duel mode: the two clubs' five cards. When both are present every
   * round is played as the 5v5 duel it is; otherwise the scalar mode is used.
   */
  homeLineup?: PowerPlayer[];
  awayLineup?: PowerPlayer[];
  homeChemistry?: number;
  awayChemistry?: number;
  homeCoachTactical?: number;
  awayCoachTactical?: number;
};

/**
 * The MR12 plan of one map. Both the live match plan and the locked league
 * fixture are built from this call, so the same seed and the same two clubs
 * always produce the same 13:x / 12:12 score.
 *
 * `homeEdge` is the pre-match stance edge in absolute duel chance; the hourly
 * league fixture passes none (a bot has no stance), the live plan passes the
 * manager's own choice.
 */
export function radarRoundPlan(opts: RadarRoundPlanInput): RadarSeriesPlan {
  const rng = mulberry32(opts.seed >>> 0);
  // A club with a published five plays card against card; a seat without one
  // (an old save, an arena plan) keeps the scalar round.
  const duelMode = Boolean(opts.homeLineup?.length && opts.awayLineup?.length);
  const homeDuelists = duelMode ? (opts.homeLineup ?? []).map((player, index) => toDuelist(player, index, 60)) : [];
  const awayDuelists = duelMode ? (opts.awayLineup ?? []).map((player, index) => toDuelist(player, index, 60)) : [];
  const homeBonus = chemistryPower(opts.homeChemistry ?? 0) + coachPower(opts.homeCoachTactical ?? 0);
  const awayBonus = chemistryPower(opts.awayChemistry ?? 0) + coachPower(opts.awayCoachTactical ?? 0);
  const plan: RadarSeriesPlan = [];
  let home = 0;
  let away = 0;
  let round = 1;
  const playRound = (): void => {
    const result = duelMode
      ? resolveDuelRound(homeDuelists, awayDuelists, homeBonus, awayBonus, round <= HALFTIME_ROUND, round, rng)
      : resolvePowerRound(opts.homePower ?? 60, opts.awayPower ?? 60, opts.homeEdge ?? 0, round, rng);
    plan.push(result);
    round += 1;
    if (result.homeWon) home += 1; else away += 1;
  };
  while (home < 13 && away < 13 && plan.length < MR12_REGULATION_ROUNDS) playRound();
  // No draws: a 12:12 regulation series goes to overtime. Overtime plays MR3
  // blocks of six rounds; the first club to four rounds in a block takes the
  // map 16:14, 19:16 and so on. Every series therefore has one winner.
  while (home === away) {
    let otHome = 0;
    let otAway = 0;
    // One MR3 block is six rounds: first to four takes the block, 3:3 plays on.
    for (let i = 0; i < 6 && otHome < 4 && otAway < 4; i += 1) {
      const before = home;
      playRound();
      if (home > before) otHome += 1; else otAway += 1;
    }
  }
  return plan;
}

/** The map score of a plan, from the home club's side. */
export function radarSeriesScore(plan: RadarSeriesPlan): { homeScore: number; awayScore: number } {
  const homeScore = plan.reduce((total, round) => total + (round.homeWon ? 1 : 0), 0);
  return { homeScore, awayScore: plan.length - homeScore };
}
