import {
  chanceFromPower,
  chemistryPower,
  coachPower,
  DUEL_POWER_SCALE,
  slotPower,
  stanceWinEdge,
} from './utils/tacticalPower';

export type SimRole = 'Entry' | 'AWPer' | 'IGL' | 'Rifler' | 'Lurker';

export type Duelist = {
  name: string;
  role: SimRole;
  /** Slot the card actually occupies on the board; defaults to its own role. */
  slot?: SimRole;
  ovr: number;
  aim: number;
  rfl: number;
  sns: number;
  clt: number;
};

export type FeedTag = 'AWP' | 'CLUTCH' | 'ACE' | 'ROUND';

export type FeedLine = { text: string; tag?: FeedTag };

export type RoundTactic = 'Aggressive' | 'Balanced' | 'Defensive';

export type RoundInput = {
  squad: Duelist[];
  teamRating: number;
  chemistry: number;
  perks: string[];
  opponentName: string;
  opponentOvr: number;
  round: number;
  /** The player-selected pre-match stance, wired into every duel. */
  tactic?: RoundTactic;
  /** Equipped head coach's TACT value: +1.5% effectiveness per point. */
  coachTactical?: number;
};

export type RoundSim = {
  usWon: boolean;
  lines: FeedLine[];
  usAlive: number;
  themAlive: number;
  mvp: string;
};

const ROLES: SimRole[] = ['Entry', 'AWPer', 'IGL', 'Rifler', 'Lurker'];
const ENEMY_ROLES: SimRole[] = ['Entry', 'AWPer', 'Rifler', 'Lurker', 'IGL'];
const ENEMY_OFFSETS = [-2, 1, 2, -1, 0];

export type Rng = () => number;

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
const pick = <T,>(items: T[], rng: Rng): T => items[Math.floor(rng() * items.length)];

/** FNV-1a: stable string → 32-bit seed, identical on every client. */
export const hashString = (value: string): number => {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
};

/** Mulberry32: tiny deterministic PRNG so both managers replay the same rounds. */
export const mulberry32 = (seed: number): Rng => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/**
 * Shared match seed: match id + season + round + locked-lineup signature.
 * League and challenge clients derive the same value, so their round engines
 * can never drift into a 13:0 on one screen and a 10:13 on the other.
 */
export const matchSeed = (matchId: string, season: number, round: number, lineups = ''): number =>
  hashString(`${matchId}|s${season}|r${round}|${lineups}`);

/**
 * Regulation MR12: 24 rounds, first to 13. A 12:12 after 24 rounds is an
 * official draw — there is no artificial 25th tie-breaker round.
 */
export const MR12_REGULATION_ROUNDS = 24;

/**
 * A player's duel rating, taken from the shared power model: all four stats,
 * OVR, the role they actually play and the AWPer's long-angle edge.
 */
export const duelRating = (player: Duelist, bonus = 0): number =>
  clamp(slotPower(player, player.slot ?? player.role) + bonus, 0, 140);

/** Logistic duel odds from the same curve the radar duel uses. */
export const duelWinChance = (attacker: Duelist, defender: Duelist, attackerBonus = 0, defenderBonus = 0): number =>
  clamp(chanceFromPower(duelRating(attacker, attackerBonus), duelRating(defender, defenderBonus), DUEL_POWER_SCALE), 0.05, 0.95);

/** Clutch boost once a player is the last one standing (1vN). */
const clutchBonus = (player: Duelist): number => clamp(3 + (player.clt - 80) * 0.4, 2, 9);

type Alive = { unit: Duelist; bonus: number };

/** What one round's five duels are played with. */
export type DuelOptions = {
  /** Round number, used by the feed lines; defaults to 1. */
  round?: number;
  /** Feed prefix such as `R7`. Omit it to resolve the round silently. */
  label?: string;
  /** Power every duel of the first squad gets: chemistry + coach + perks. */
  squadBonus?: number;
  /** Power every duel of the second squad gets. */
  opponentBonus?: number;
  /** Pre-match stance of each side, in absolute duel-win chance. */
  tactic?: RoundTactic;
  opponentTactic?: RoundTactic;
};

/** The result of one 5v5 round, from the first squad's point of view. */
export type DuelOutcome = {
  squadWon: boolean;
  squadAlive: number;
  opponentAlive: number;
  mvp: string;
  lines: FeedLine[];
};

/**
 * One round of five-a-side duels.
 *
 * This is the single round resolver: the live arena, its Skip button and the
 * hourly league fixture all call it with the two clubs' five cards. Every card
 * fights with its own four stats and OVR through `slotPower`, so a lineup's
 * strength comes from the cards that are on the board, not from a team average.
 *
 * Both squads open the round (AWP long-angle pick, otherwise an entry duel) and
 * the opener is decided by a coin flip, so two identical lineups stay even. The
 * round is won by the side that is still standing when the duel loop ends.
 *
 * Nothing here reads `Math.random` when an `rng` is passed in: one seed plus the
 * two lineups fully determine the round.
 */
export function duelRound(
  squad: Duelist[],
  opponent: Duelist[],
  opts: DuelOptions = {},
  rng: Rng = Math.random,
): DuelOutcome {
  const round = opts.round ?? 1;
  const prefix = opts.label ?? `R${round}`;
  const feed = typeof opts.label === 'string';
  const squadTactic = opts.tactic ?? 'Balanced';
  const opponentTactic = opts.opponentTactic ?? 'Balanced';
  const us: Alive[] = squad.filter(Boolean).map((unit) => ({ unit, bonus: opts.squadBonus ?? 0 }));
  const them: Alive[] = opponent.filter(Boolean).map((unit) => ({ unit, bonus: opts.opponentBonus ?? 0 }));
  const ourNames = new Set(us.map((entry) => entry.unit.name));
  const lines: FeedLine[] = [];
  const kills = new Map<string, number>();
  const bump = (player: Alive): number => {
    const next = (kills.get(player.unit.name) ?? 0) + 1;
    kills.set(player.unit.name, next);
    if (feed && next === 5) lines.push({ tag: 'ACE', text: `${prefix} [${player.unit.name}] ACES the round — five kills, no answer.` });
    return next;
  };
  const trade = (winner: Alive, loser: Alive, note?: string): void => {
    if (!feed) return;
    lines.push({ text: `${prefix} [${winner.unit.name}] ${note ?? 'wins the duel'} over ${loser.unit.name} (${us.length}v${them.length}).` });
  };

  /**
   * One side opens the round: its AWPer can steal a pick on a long angle,
   * otherwise its Entry takes the first duel. Each side runs it once, so no
   * club starts the round with a free frag.
   */
  const opening = (actor: Alive[], foe: Alive[], stance: RoundTactic, actorIsUs: boolean): void => {
    if (!actor.length || !foe.length) return;
    const awp = actor.find((entry) => entry.unit.role === 'AWPer');
    const entry = actor.find((entry) => entry.unit.role === 'Entry');
    const foeEntry = foe.find((candidate) => candidate.unit.role === 'Entry') ?? foe[0];
    const awpChance = clamp(
      0.22 + ((awp?.unit.sns ?? 70) - 70) / 110 + (awp ? awp.bonus / 45 : 0) + (awp ? stanceWinEdge(stance, 'AWPer', false) : 0),
      0.12,
      0.62,
    );
    if (awp && rng() < awpChance) {
      const victim = pick(foe, rng);
      bump(awp);
      foe.splice(foe.indexOf(victim), 1);
      if (feed) lines.push({ tag: 'AWP', text: `${prefix} [${awp.unit.name}] AWP opening pick on ${victim.unit.name} — long angle held, ${foe.length} left.` });
      return;
    }
    if (!entry) return;
    // The Entry opening edge (+3) is already inside slotPower via ROLE_EDGE, so it
    // is not added again here: one role edge, counted in one place.
    const entryChance = clamp(duelWinChance(entry.unit, foeEntry.unit, entry.bonus, foeEntry.bonus) + stanceWinEdge(stance, entry.unit.role, false), 0.05, 0.95);
    if (rng() < entryChance) {
      bump(entry);
      foe.splice(foe.indexOf(foeEntry), 1);
      if (feed) lines.push({ text: `${prefix} [${entry.unit.name}] entry frags ${foeEntry.unit.name} to open the site (${us.length}v${them.length}).` });
    } else {
      bump(foeEntry);
      actor.splice(actor.indexOf(entry), 1);
      if (feed) lines.push({ text: `${prefix} [${foeEntry.unit.name}] stops ${actorIsUs ? 'our' : 'their'} entry push — ${us.length}v${them.length}.` });
    }
  };

  // The opener carries the opening edge, so the coin decides who gets it. Over
  // 24 rounds the two clubs open the same number of times on average.
  if (rng() < 0.5) {
    opening(us, them, squadTactic, true);
    opening(them, us, opponentTactic, false);
  } else {
    opening(them, us, opponentTactic, false);
    opening(us, them, squadTactic, true);
  }

  let clutchHero: Alive | null = null;
  let clutchEnemies = 0;
  let clutchKills = 0;

  while (us.length && them.length) {
    if (us.length === 1) {
      clutchHero = clutchHero ?? us[0];
      if (!clutchEnemies) clutchEnemies = them.length;
    }
    const attacker = pick(us, rng);
    const defender = pick(them, rng);
    const clutchEdge = us.length === 1 ? clutchBonus(attacker.unit) : 0;
    const enemyEdge = them.length === 1 ? clutchBonus(defender.unit) : 0;
    // The stance is a per-duel edge: our stance helps our duel, theirs helps
    // the other side of the same exchange.
    const tacticEdge = stanceWinEdge(squadTactic, attacker.unit.role, us.length === 1)
      - stanceWinEdge(opponentTactic, defender.unit.role, them.length === 1);
    const usWins = rng() < clamp(duelWinChance(attacker.unit, defender.unit, attacker.bonus + clutchEdge, defender.bonus + enemyEdge) + tacticEdge, 0.05, 0.95);
    if (usWins) {
      bump(attacker);
      them.splice(them.indexOf(defender), 1);
      if (us.length === 1 && clutchHero) clutchKills += 1;
      trade(attacker, defender);
    } else {
      bump(defender);
      us.splice(us.indexOf(attacker), 1);
      trade(defender, attacker);
    }
  }

  const squadWon = them.length === 0;
  if (squadWon && clutchHero && clutchKills >= 2 && feed) {
    lines.push({ tag: 'CLUTCH', text: `${prefix} [${clutchHero.unit.name}] closes it out with a 1v${clutchEnemies} clutch — ${clutchKills} straight duels under pressure.` });
  }

  // Round MVP also follows the winning side: a losing entry with the most kills
  // must not be presented as the round's MVP.
  const winningNames = squadWon ? ourNames : new Set(them.map((entry) => entry.unit.name));
  const mvp = [...kills.entries()]
    .filter(([name]) => winningNames.has(name))
    .sort((a, b) => b[1] - a[1])[0]?.[0]
    ?? [...winningNames][0]
    ?? '910';

  return { squadWon, squadAlive: us.length, opponentAlive: them.length, mvp, lines };
}

/** Fills a manager's five cards into the five slots, with an academy fallback. */
const buildSquad = (input: RoundInput): Duelist[] => {
  const base = clamp(input.teamRating > 0 ? input.teamRating : 70, 50, 99);
  return ROLES.map((role) => {
    // A card plays the slot it was placed in, not the role printed on it, so an
    // out-of-position lineup loses power exactly like it does on the radar.
    const found = input.squad.find((player) => (player.slot ?? player.role) === role)
      ?? input.squad.find((player) => player.role === role);
    return found ?? { name: `Academy ${role}`, role, ovr: base, aim: base, rfl: base, sns: base, clt: base };
  });
};

/** The opponent's five, derived from its published Team OVR. */
const buildOpponent = (input: RoundInput): Duelist[] =>
  ENEMY_ROLES.map((role, index) => {
    const ovr = clamp(input.opponentOvr + ENEMY_OFFSETS[index], 50, 99);
    return {
      name: `${input.opponentName} #${index + 1}`,
      role,
      slot: role,
      ovr,
      aim: clamp(ovr + (role === 'Entry' ? 2 : 1), 0, 99),
      rfl: clamp(ovr, 0, 99),
      sns: clamp(ovr + (role === 'AWPer' ? 3 : -2), 0, 99),
      clt: clamp(ovr - 1, 0, 99),
    };
  });

export function simulateRound(input: RoundInput, rng: Rng = Math.random): RoundSim {
  const teamBonus = chemistryPower(input.chemistry)
    + coachPower(input.coachTactical ?? 0)
    + (input.perks.includes('Aim Coach') ? 2 : 0)
    + (input.perks.includes('Tactical Genius') ? 1 : 0);
  // The one 5v5 round resolver: same duels, same feed text, same MVP.
  const outcome = duelRound(buildSquad(input), buildOpponent(input), {
    round: input.round,
    label: `R${input.round}`,
    squadBonus: teamBonus,
    opponentBonus: 0,
    tactic: input.tactic ?? 'Balanced',
  }, rng);
  return {
    usWon: outcome.squadWon,
    lines: outcome.lines,
    usAlive: outcome.squadAlive,
    themAlive: outcome.opponentAlive,
    mvp: outcome.mvp,
  };
}
