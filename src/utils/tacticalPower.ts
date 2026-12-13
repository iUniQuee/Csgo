/**
 * The one power model of CS Manager.
 *
 * A live radar duel, a skipped round, an hourly :30 league fixture and the
 * nightly ecosystem cycle must never disagree about who is stronger. Every one
 * of them resolves a duel through the functions below, from the same five
 * cards: their four stats, the role each card is played in, the club's
 * chemistry and the head coach's TACTICAL stat.
 *
 *   • `slotPower` is one player's power in the slot they actually occupy:
 *     AIM + RFL + SNS + CLT + OVR, the AWPer's long-angle edge and the
 *     last-man clutch weight, with an explicit out-of-position penalty.
 *   • `lineupPower` is a five-slot lineup at a given chemistry / coach value,
 *     including that chemistry and coach power. This is the club's match power.
 *   • `teamPower` is the same computation for a club that only publishes a
 *     scalar Team OVR (an AI seat without a roster, a legacy row).
 *   • `chanceFromPower` is the logistic duel chance.
 *   • `stanceWinEdge` is the pre-match stance edge, in absolute win chance.
 *
 * Nothing here reads `Math.random`, storage or React, so league fixtures stay
 * deterministic and the radar stays reproducible from its match seed.
 */

/** How each card stat contributes to a player's tactical power. */
export const STAT_WEIGHTS = { aim: 0.38, rfl: 0.22, sns: 0.18, clt: 0.12, ovr: 0.1 } as const;
/** The AWPer's long-sightline edge in a duel. */
export const AWP_EDGE = 4;
/** Extra power the final surviving player gets from CLT. */
export const LAST_MAN_CLT_WEIGHT = 0.12;
/** Team chemistry: every 25 points are worth +1 power for each player. */
export const CHEM_POWER_PER_25 = 1;
/** Head coach: each TACTICAL point is worth this much power for each player. */
export const COACH_POWER_PER_POINT = 0.8;
/** One duel's logistic decade (the radar and the round engine use this). */
export const DUEL_POWER_SCALE = 22;
/** A whole map compounds many duels, so a league fixture uses a tighter scale. */
export const LEAGUE_POWER_SCALE = 14.5;

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

export type PowerStats = {
  aim: number;
  rfl: number;
  sns: number;
  clt: number;
  ovr: number;
  role?: string;
};

/** One card in a lineup: its stats, its natural role and the slot it holds. */
export type PowerPlayer = PowerStats & { name?: string; slot?: string };

/** The five roles every club fields, in card/slot order. */
export const POWER_ROLES = ['Entry', 'AWPer', 'IGL', 'Rifler', 'Lurker'] as const;
export type PowerRole = (typeof POWER_ROLES)[number];
/**
 * The role edge a card gets when it plays its own natural slot. Every role now
 * brings a small edge, so no single role is the only one worth fielding.
 */
export const ROLE_EDGE: Record<PowerRole, number> = { Entry: 3, AWPer: AWP_EDGE, IGL: 2, Rifler: 2, Lurker: 2 };

/** `Support` is the ecosystem's name for the Lurker slot. */
export const slotForRole = (role?: string): PowerRole => {
  if (role === 'AWPer' || role === 'Entry' || role === 'IGL' || role === 'Rifler' || role === 'Lurker') return role;
  if (role === 'Support') return 'Lurker';
  return 'Rifler';
};

/**
 * How well a card's natural role plays in each slot. A natural fit is 1.0; a
 * card forced out of position loses part of its stat power, and an AWPer only
 * keeps the AWP edge in the AWPer slot.
 */
const ROLE_FIT: Record<PowerRole, Record<PowerRole, number>> = {
  Entry: { Entry: 1, AWPer: 0.88, IGL: 0.86, Rifler: 0.92, Lurker: 0.88 },
  AWPer: { Entry: 0.86, AWPer: 1, IGL: 0.82, Rifler: 0.9, Lurker: 0.84 },
  IGL: { Entry: 0.88, AWPer: 0.84, IGL: 1, Rifler: 0.9, Lurker: 0.9 },
  Rifler: { Entry: 0.94, AWPer: 0.88, IGL: 0.88, Rifler: 1, Lurker: 0.92 },
  Lurker: { Entry: 0.86, AWPer: 0.84, IGL: 0.86, Rifler: 0.92, Lurker: 1 },
};

/** The out-of-position multiplier of a card's role in a slot (1 = natural). */
export const roleFit = (role: string | undefined, slot: string | undefined): number =>
  ROLE_FIT[slotForRole(role)][slotForRole(slot)] ?? 1;

/**
 * Weighted power of one player in the slot they occupy. AIM and RFL win the
 * exchange, SNS controls the first shot and utility, CLT decides the last-man
 * duel, and OVR supplies the small general-quality edge. The role edge is added
 * only in the card's own slot (the AWPer keeps the long-angle edge that way), a
 * misfit loses part of its stats instead, and a player left alone on their team
 * gets the CLT-weighted clutch value.
 */
export const slotPower = (player: PowerStats, slot: string | undefined, lastMan = false): number => {
  const position = slotForRole(slot);
  const fit = roleFit(player.role, position);
  const base = player.aim * STAT_WEIGHTS.aim
    + player.rfl * STAT_WEIGHTS.rfl
    + player.sns * STAT_WEIGHTS.sns
    + player.clt * STAT_WEIGHTS.clt
    + player.ovr * STAT_WEIGHTS.ovr;
  // One edge per card, only when it holds its own slot: fit is 1 exactly then.
  const roleEdge = fit === 1 ? ROLE_EDGE[slotForRole(player.role)] : 0;
  return base * fit + roleEdge + (lastMan ? clamp(player.clt, 0, 99) * LAST_MAN_CLT_WEIGHT : 0);
};

/** Power of one player in their natural slot. */
export const agentPower = (player: PowerStats & { slot?: string }, lastMan = false): number =>
  slotPower(player, player.slot ?? player.role, lastMan);

/** Team chemistry as match power: 0 chemistry = +0, 100 chemistry = +4. */
export const chemistryPower = (chemistry: number): number =>
  clamp(Number.isFinite(chemistry) ? chemistry : 0, 0, 100) / 25 * CHEM_POWER_PER_25;

/** Head-coach TACTICAL as match power: each point is worth +0.8 power. */
export const coachPower = (coachTactical: number): number =>
  clamp(Number.isFinite(coachTactical) ? coachTactical : 0, 0, 20) * COACH_POWER_PER_POINT;

/**
 * Fills one lineup into the five slots. An explicit `slot` wins (that is the
 * board position the manager assigned, even when it is out of position); a card
 * without one is placed in its natural role's slot.
 */
const orderIntoSlots = (players: PowerPlayer[]): Array<PowerPlayer | undefined> => {
  const pool = players.filter(Boolean);
  const taken = new Set<number>();
  return POWER_ROLES.map((slot) => {
    let at = pool.findIndex((player, index) => !taken.has(index) && Boolean(player.slot) && slotForRole(player.slot) === slot);
    if (at < 0) at = pool.findIndex((player, index) => !taken.has(index) && slotForRole(player.role) === slot);
    if (at < 0) at = pool.findIndex((_, index) => !taken.has(index));
    if (at < 0) return undefined;
    taken.add(at);
    return pool[at];
  });
};

/** A roster ordered into the five slots (shorter when a role is missing). */
export const lineupFromRoster = (players: PowerPlayer[]): PowerPlayer[] =>
  orderIntoSlots(players).flatMap((player) => (player ? [player] : []));

export type LineupPowerInput = {
  /** Five cards, in any order; they are placed into `POWER_ROLES`. */
  lineup: PowerPlayer[];
  /** 0–100 team chemistry. */
  chemistry?: number;
  /** Equipped head coach's TACTICAL stat. */
  coachTactical?: number;
  /** OVR used to fill a slot the lineup cannot cover. */
  fallbackOvr?: number;
};

export type LineupPower = {
  /** Power of each slot, chemistry and coach included. */
  slots: number[];
  total: number;
  /** Average slot power — the club's effective match power. */
  average: number;
  chemistry: number;
  coach: number;
};

/**
 * The club's match power: the five cards in their slots, plus chemistry and
 * the head coach. This single value is what a league fixture, a live radar
 * round and an ecosystem match all compare.
 */
export const lineupPower = (input: LineupPowerInput): LineupPower => {
  const slots = orderIntoSlots(input.lineup ?? []);
  const covered = slots.filter((player): player is PowerPlayer => Boolean(player));
  const averageOvr = covered.length
    ? covered.reduce((sum, player) => sum + clamp(Number(player.ovr) || 0, 1, 99), 0) / covered.length
    : clamp(Number(input.fallbackOvr) || 60, 1, 99);
  const chemistry = chemistryPower(input.chemistry ?? 0);
  const coach = coachPower(input.coachTactical ?? 0);
  const powers = POWER_ROLES.map((slot, index) => {
    const player = slots[index] ?? {
      aim: averageOvr, rfl: averageOvr, sns: averageOvr, clt: averageOvr, ovr: averageOvr, role: slot,
    };
    return slotPower(player, slot) + chemistry + coach;
  });
  const total = powers.reduce((sum, power) => sum + power, 0);
  return { slots: powers, total, average: total / POWER_ROLES.length, chemistry, coach };
};

/**
 * Power of a balanced five at a published Team OVR. Used for a seat that has no
 * published lineup (an AI club without a roster, a legacy row): the stats are
 * the OVR itself, so an OVR gap stays an OVR gap.
 */
export const teamPower = (strength: number): number => {
  const value = clamp(Number(strength) || 50, 1, 99);
  return lineupPower({
    lineup: POWER_ROLES.map((role) => ({ aim: value, rfl: value, sns: value, clt: value, ovr: value, role })),
    fallbackOvr: value,
  }).average;
};

/**
 * Logistic duel chance from an attacker/defender power gap. `scale` is how many
 * power points move the chance by one decade: 22 for a single duel, 14.5 for a
 * whole league map.
 */
export const chanceFromPower = (attacker: number, defender: number, scale = DUEL_POWER_SCALE): number =>
  1 / (1 + Math.pow(10, -((attacker || 50) - (defender || 50)) / Math.max(1, scale)));

export type StanceTactic = 'Aggressive' | 'Balanced' | 'Defensive';

const SUPPORT_ROLES: string[] = ['IGL', 'Lurker'];

/**
 * The pre-match stance, in absolute duel-win chance. Aggressive presses the aim
 * duel (+4%) but gives up 2% when last alive; Defensive buys back clutches and
 * support duels (+4% each); winning the stance triangle adds +3%.
 */
export const stanceWinEdge = (
  stance: StanceTactic | string,
  role: string,
  clutch = false,
  counter = false,
): number => {
  let edge = counter ? 0.03 : 0;
  if (stance === 'Aggressive') edge += clutch ? -0.02 : 0.04;
  else if (stance === 'Defensive') {
    edge += (clutch ? 0.04 : 0) + (SUPPORT_ROLES.includes(slotForRole(role)) ? 0.04 : 0);
  }
  return edge;
};
