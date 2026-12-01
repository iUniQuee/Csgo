/**
 * The one OVR-driven tactical power model.
 *
 * The live radar and the league engine must never disagree about who is
 * stronger: a duel on the minimap, a 13:x league fixture and the season table
 * all read the same card stats. This module is that single source:
 *
 *   • `agentPower` is the weighted power of one player (AIM + RFL + SNS + CLT
 *     + OVR, with the AWPer's long-angle edge and the last-man clutch weight),
 *   • `teamPower` is the power of a balanced five at a published Team OVR
 *     (the five-card average + chemistry + coach strength the league stores),
 *   • `chanceFromPower` is the logistic duel chance used everywhere.
 *
 * Nothing here reads `Math.random`, storage or React, so the league fixtures
 * stay deterministic and the radar stays reproducible from its match seed.
 */

/** How each card stat contributes to a player's tactical power. */
export const STAT_WEIGHTS = { aim: 0.38, rfl: 0.22, sns: 0.18, clt: 0.12, ovr: 0.1 } as const;
/** The AWPer's long-sightline edge in a duel. */
export const AWP_EDGE = 9;
/** Extra power the final surviving player gets from CLT. */
export const LAST_MAN_CLT_WEIGHT = 0.12;

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

export type PowerStats = {
  aim: number;
  rfl: number;
  sns: number;
  clt: number;
  ovr: number;
  role?: string;
};

/**
 * Weighted power of one player. AIM and RFL win the exchange, SNS controls the
 * first shot and utility, CLT decides the last-man duel, and OVR supplies the
 * small general-quality edge. The AWPer gets the long-angle bonus and a player
 * left alone on their team gets the CLT-weighted clutch value.
 */
export const agentPower = (player: PowerStats, lastMan = false): number => {
  const role = player.role ?? '';
  const power = player.aim * STAT_WEIGHTS.aim
    + player.rfl * STAT_WEIGHTS.rfl
    + player.sns * STAT_WEIGHTS.sns
    + player.clt * STAT_WEIGHTS.clt
    + player.ovr * STAT_WEIGHTS.ovr
    + (role === 'AWPer' ? AWP_EDGE : 0);
  return power + (lastMan ? player.clt * LAST_MAN_CLT_WEIGHT : 0);
};

/** The five roles every club fields, in card order. */
export const POWER_ROLES = ['Entry', 'AWPer', 'IGL', 'Rifler', 'Lurker'] as const;

/**
 * Power of a balanced five at a published Team OVR. Because the stat weights sum
 * to 1 and OVR already folds in the five-card average plus chemistry and coach
 * bonuses, this is the club's OVR with the one AWPer's long-angle edge spread
 * over the lineup — so an OVR gap stays an OVR gap, and no club is flattened to
 * a coin flip.
 */
export const teamPower = (strength: number): number => {
  const value = clamp(Number(strength) || 50, 1, 99);
  const total = POWER_ROLES.reduce((sum, role) => sum + agentPower({
    aim: value, rfl: value, sns: value, clt: value, ovr: value, role,
  }), 0);
  return total / POWER_ROLES.length;
};

/**
 * Logistic duel chance from an attacker/defender power gap. `scale` is how many
 * power points move the chance by one decade: the radar uses 22 (a single
 * duel), while a full league fixture uses a tighter scale because one fixture
 * compounds many duels.
 */
export const chanceFromPower = (attacker: number, defender: number, scale = 22): number =>
  1 / (1 + Math.pow(10, -((attacker || 50) - (defender || 50)) / Math.max(1, scale)));

/** A league fixture is a whole map, so its scale is tighter than one duel's. */
export const LEAGUE_POWER_SCALE = 14.5;
