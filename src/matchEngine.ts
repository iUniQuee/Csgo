import { chanceFromPower } from './utils/tacticalPower';

export type SimRole = 'Entry' | 'AWPer' | 'IGL' | 'Rifler' | 'Lurker';

export type Duelist = {
  name: string;
  role: SimRole;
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
 * Deterministic MR12 series from the home side's perspective.
 * `true` means the home team won that round; the list ends at 13 rounds won or
 * after 24 rounds, which leaves a 12:12 draw.
 */
export function seededSeries(homeOvr: number, awayOvr: number, seed: number, homeBonus = 0): boolean[] {
  const rng = mulberry32(seed);
  // The same logistic chance the radar duels use, calibrated per round.
  const homeChance = clamp(chanceFromPower(homeOvr || 60, awayOvr || 60, 6) + homeBonus, 0.08, 0.92);
  const plan: boolean[] = [];
  let home = 0;
  let away = 0;
  while (home < 13 && away < 13 && plan.length < MR12_REGULATION_ROUNDS) {
    const homeWon = rng() < homeChance;
    plan.push(homeWon);
    if (homeWon) home += 1; else away += 1;
  }
  return plan;
}

/** Weighted duel rating: aim dominates, reflexes support it. */
export const duelRating = (player: Duelist, bonus = 0): number => clamp(player.aim * 0.62 + player.rfl * 0.38 + bonus, 0, 120);

/** Logistic duel odds — a 10-14 rating edge is roughly a 74-82% duel win chance. */
export const duelWinChance = (attacker: Duelist, defender: Duelist, attackerBonus = 0, defenderBonus = 0): number =>
  clamp(chanceFromPower(duelRating(attacker, attackerBonus), duelRating(defender, defenderBonus), 22), 0.05, 0.95);

/** Clutch boost once a player is the last one standing (1vN). */
const clutchBonus = (player: Duelist): number => clamp(3 + (player.clt - 80) * 0.4, 2, 9);

const TEAM_CHEM_SCALE = 25;
const SUPPORT_ROLES: SimRole[] = ['IGL', 'Lurker'];

/**
 * Absolute duel-win percentage added by the selected stance. Aggressive pushes
 * entry/aim duels but gives up 2% when last alive; Defensive buys back 1vX
 * clutches and support duels. The head coach adds 1.5% per TACT point to all of
 * it, so a +2 TACT coach is +3% tactical effectiveness in every round.
 */
const tacticWinEdge = (input: RoundInput, role: SimRole, clutch: boolean): number => {
  const coachEdge = clamp(Number(input.coachTactical) || 0, 0, 20) * 0.015;
  if (input.tactic === 'Aggressive') return coachEdge + (clutch ? -0.02 : 0.04);
  if (input.tactic === 'Defensive') return coachEdge + (clutch ? 0.04 : 0) + (SUPPORT_ROLES.includes(role) ? 0.04 : 0);
  return coachEdge;
};

type Alive = { unit: Duelist; bonus: number };

const buildSquad = (input: RoundInput, teamBonus: number): Alive[] => {
  const base = clamp(input.teamRating > 0 ? input.teamRating : 70, 50, 99);
  return ROLES.map((role) => {
    const found = input.squad.find((player) => player.role === role);
    const unit: Duelist = found ?? { name: `Academy ${role}`, role, ovr: base, aim: base, rfl: base, sns: base, clt: base };
    return { unit, bonus: teamBonus };
  });
};

const buildOpponent = (input: RoundInput): Alive[] =>
  ENEMY_ROLES.map((role, index) => {
    const ovr = clamp(input.opponentOvr + ENEMY_OFFSETS[index], 50, 99);
    const unit: Duelist = {
      name: `${input.opponentName} #${index + 1}`,
      role,
      ovr,
      aim: clamp(ovr + (role === 'Entry' ? 2 : 1), 0, 99),
      rfl: clamp(ovr, 0, 99),
      sns: clamp(ovr + (role === 'AWPer' ? 3 : -2), 0, 99),
      clt: clamp(ovr - 1, 0, 99),
    };
    return { unit, bonus: 0 };
  });

export function simulateRound(input: RoundInput, rng: Rng = Math.random): RoundSim {
  const round = input.round;
  const perks = input.perks;
  const teamBonus = clamp(input.chemistry / TEAM_CHEM_SCALE, 0, 4) + (perks.includes('Aim Coach') ? 2 : 0) + (perks.includes('Tactical Genius') ? 1 : 0);
  const us = buildSquad(input, teamBonus);
  const them = buildOpponent(input);

  const ourNames = new Set(us.map((entry) => entry.unit.name));
  const lines: FeedLine[] = [];
  const kills = new Map<string, number>();
  const bump = (player: Alive): number => {
    const next = (kills.get(player.unit.name) ?? 0) + 1;
    kills.set(player.unit.name, next);
    if (next === 5) lines.push({ tag: 'ACE', text: `R${round} [${player.unit.name}] ACES the round — five kills, no answer.` });
    return next;
  };
  const trade = (winner: Alive, loser: Alive, note?: string): void => {
    lines.push({ text: `R${round} [${winner.unit.name}] ${note ?? 'wins the duel'} over ${loser.unit.name} (${us.length}v${them.length}).` });
  };

  // Opening phase — Entry fraggers take the first duel, AWPers can steal an opening pick on a long angle.
  const ourAwp = us.find((entry) => entry.unit.role === 'AWPer');
  const ourEntry = us.find((entry) => entry.unit.role === 'Entry');
  const theirEntry = them.find((entry) => entry.unit.role === 'Entry') ?? them[0];
  const awpChance = clamp(0.22 + ((ourAwp?.unit.sns ?? 70) - 70) / 110 + teamBonus / 45 + (ourAwp ? tacticWinEdge(input, 'AWPer', false) : 0), 0.12, 0.62);

  if (ourAwp && rng() < awpChance) {
    const victim = pick(them, rng);
    bump(ourAwp);
    them.splice(them.indexOf(victim), 1);
    lines.push({ tag: 'AWP', text: `R${round} [${ourAwp.unit.name}] AWP opening pick on ${victim.unit.name} — long angle held, ${them.length} left.` });
  } else if (ourEntry) {
    const entryChance = clamp(duelWinChance(ourEntry.unit, theirEntry.unit, ourEntry.bonus + 2, theirEntry.bonus) + tacticWinEdge(input, ourEntry.unit.role, false), 0.05, 0.95);
    const won = rng() < entryChance;
    if (won) {
      bump(ourEntry);
      them.splice(them.indexOf(theirEntry), 1);
      lines.push({ text: `R${round} [${ourEntry.unit.name}] entry frags ${theirEntry.unit.name} to open the site (${us.length}v${them.length}).` });
    } else {
      bump(theirEntry);
      us.splice(us.indexOf(ourEntry), 1);
      lines.push({ text: `R${round} [${theirEntry.unit.name}] stops our entry push — ${us.length}v${them.length}.` });
    }
  }

  let clutchHero: Alive | null = null;
  let clutchEnemies = 0;
  let clutchKills = 0;

  while (us.length && them.length) {
    if (us.length === 1) {
      clutchHero = clutches(clutchHero, us[0]);
      if (!clutchEnemies) clutchEnemies = them.length;
    }
    const attacker = pick(us, rng);
    const defender = pick(them, rng);
    const clutchEdge = us.length === 1 ? clutchBonus(attacker.unit) : 0;
    const enemyEdge = them.length === 1 ? clutchBonus(defender.unit) : 0;
    const tacticEdge = tacticWinEdge(input, attacker.unit.role, us.length === 1);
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

  const usWon = them.length === 0;
  if (usWon && clutchHero && clutchKills >= 2) {
    lines.push({ tag: 'CLUTCH', text: `R${round} [${clutchHero.unit.name}] closes it out with a 1v${clutchEnemies} clutch — ${clutchKills} straight duels under pressure.` });
  }

  // Round MVP also follows the winning side: a losing entry with the most kills
  // must not be presented as the round's MVP.
  const winningNames = usWon ? ourNames : new Set(them.map((entry) => entry.unit.name));
  const mvp = [...kills.entries()]
    .filter(([name]) => winningNames.has(name))
    .sort((a, b) => b[1] - a[1])[0]?.[0]
    ?? [...winningNames][0]
    ?? '910';

  return { usWon, lines, usAlive: us.length, themAlive: them.length, mvp };
}

// Keeps the clutch hero reference stable across loop iterations.
function clutches(current: Alive | null, next: Alive): Alive {
  return current ?? next;
}
