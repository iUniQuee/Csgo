/**
 * The one deterministic league-table engine.
 *
 * Every fixture result is derived from a stable hash of the league day, the
 * division, the round and the two club ids. Two clients that recompute the same
 * division for the same completed :30 slots therefore always produce exactly the
 * same W/D/L, round difference, points and form — which is what lets Supabase
 * hold one canonical Season 1 table instead of every browser inventing its own
 * AI results.
 *
 * The league clock is fixed to UTC+8 (the Season 1 launch timezone) rather than
 * the visitor's local clock, so a manager in Ulaanbaatar and a manager in London
 * still read the same 16-club table.
 */
import type { LeagueTeam } from './matchmakingEngine';

export const SLOTS_PER_DAY = 24;
export const SLOT_OFFSET_MIN = 30;
/** The live broadcast window runs :30–:40, long enough to watch all 24 rounds. */
export const SLOT_WINDOW_MIN = 10;
/** 12:12 draws happen at the same rate the live radar produces them (~1 in 10). */
export const LEAGUE_DRAW_CHANCE = 0.1;

/** Season 1 opened at 00:00 on 2026-12-01 in the league's own +08:00 clock. */
export const SEASON_ONE_START_MS = Date.parse('2026-12-01T00:00:00+08:00');
/** The canonical season number stored with every shared standings row. */
export const SEASON_NUMBER = 1;
export const LEAGUE_UTC_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 86400000;

const clampInt = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, Math.floor(Number(value) || 0)));

/** `YYYY-MM-DD` of the league day (00:00 UTC+8), identical on every client. */
export const leagueDayKey = (now = Date.now()): string => {
  const date = new Date(now + LEAGUE_UTC_OFFSET_MS);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
};

/** Timestamp of 00:00 on the current league day. */
export const leagueDayStart = (now = Date.now()): number => {
  const shifted = now + LEAGUE_UTC_OFFSET_MS;
  return shifted - (shifted % DAY_MS) - LEAGUE_UTC_OFFSET_MS;
};

/** Minutes since the league day started (may exceed 1440 on a stale clock). */
const leagueMinutesOfDay = (now = Date.now()): number => (now - leagueDayStart(now)) / 60000;

/** :30 rounds already completed today (0–24); the live :30–:40 window is excluded. */
export const completedLeagueSlots = (now = Date.now()): number =>
  clampInt((leagueMinutesOfDay(now) - SLOT_OFFSET_MIN) / 60 + 1, 0, SLOTS_PER_DAY);

/** Hour of the live 12:12 broadcast window, or null outside :30–:40. */
export const leagueSlotHour = (now = Date.now()): number | null => {
  const minutes = leagueMinutesOfDay(now);
  const hour = Math.floor(minutes / 60);
  const offset = minutes - hour * 60;
  return hour >= 0 && hour < SLOTS_PER_DAY && offset >= SLOT_OFFSET_MIN && offset < SLOT_OFFSET_MIN + SLOT_WINDOW_MIN
    ? hour
    : null;
};

/**
 * The canonical round every division shows. A live :30–:40 window is not
 * counted as completed until it settles at :40.
 */
export const leagueRoundsElapsed = (now = Date.now()): number => {
  const completed = completedLeagueSlots(now);
  return leagueSlotHour(now) !== null ? Math.max(0, completed - 1) : completed;
};

/** Stable seed for one division's whole league day. */
export const divisionSeed = (division: number, now = Date.now()): string =>
  `${leagueDayKey(now)}|d${clampInt(division, 0, 14) + 1}`;

/** Stable hash → PRNG, so every client derives the same AI records for the date. */
export const hashSeed = (value: string): number => {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
};

export const seededRandom = (seed: number): (() => number) => {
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
 * Draws are part of the official 12:12 rule: Win = 3 pts, Draw = 1 pt, Loss = 0.
 * The stored points already encode them, so seats saved before this rule (and
 * every Supabase row, which has no draws column) still report their draws.
 */
export const teamDraws = (team: LeagueTeam): number => {
  if (typeof team.draws === 'number' && Number.isFinite(team.draws)) return Math.max(0, Math.floor(team.draws));
  const wins = Math.max(0, Math.floor(Number(team.wins) || 0));
  const points = Math.max(0, Math.floor(Number(team.points) || 0));
  return Math.max(0, points - wins * 3);
};

/** League points: 3 for a win, 1 for a 12:12 draw, 0 for a loss. */
export const leaguePoints = (wins: number, draws: number): number =>
  Math.max(0, Math.floor(Number(wins) || 0)) * 3 + Math.max(0, Math.floor(Number(draws) || 0));

/** Keeps the last-five FORM column on the league table in sync with league results. */
export const withForm = (team: LeagueTeam, result: 'W' | 'L' | 'D'): void => {
  const next: Array<'W' | 'L' | 'D'> = [...(team.form ?? []), result];
  // FORM is league-only: show at most one badge per league result, never scrimmages.
  const played = team.wins + team.losses + teamDraws(team);
  team.form = next.slice(-Math.max(1, Math.min(5, played)));
};

export const emptyTeamStats = (team: LeagueTeam): LeagueTeam => ({
  ...team,
  played: 0,
  wins: 0,
  losses: 0,
  draws: 0,
  roundDiff: 0,
  points: 0,
  form: [],
});

export const sortLeague = (teams: LeagueTeam[]): LeagueTeam[] =>
  [...teams].sort((a, b) => b.points - a.points || b.roundDiff - a.roundDiff || b.wins - a.wins || b.ovr - a.ovr);

/** Round-robin schedule: every round pairs all 16 seats exactly once. */
export function buildSchedule(teamIds: string[]): [string, string][][] {
  // Sorted ids: every account in a division gets the exact same fixture list.
  const pool = [...teamIds].sort();
  const odd = pool.length % 2 === 1;
  if (odd) pool.push('bye');
  const rounds: [string, string][][] = [];
  for (let round = 0; round < pool.length - 1; round += 1) {
    const pairs: [string, string][] = [];
    for (let index = 0; index < pool.length / 2; index += 1) pairs.push([pool[index], pool[pool.length - 1 - index]]);
    if (odd) {
      const byeIndex = pairs.findIndex((pair) => pair.includes('bye'));
      const userBye = byeIndex >= 0 && pairs[byeIndex].includes('user');
      if (userBye && pairs.length > 1) {
        const otherIndex = pairs.findIndex((_, index) => index !== byeIndex);
        const opponent = pairs[otherIndex][0];
        pairs[byeIndex] = ['user', opponent];
        pairs.splice(otherIndex, 1);
      } else if (byeIndex >= 0) pairs.splice(byeIndex, 1);
    }
    rounds.push(pairs);
    pool.splice(1, 0, pool.pop() as string);
  }
  return rounds;
}

/**
 * Seed of one head-to-head fixture. Season, league day, division, round and the
 * two club ids are all part of it, so a completed :30 round can never change.
 */
export const fixtureSeed = (season: number, dayKey: string, division: number, round: number, homeId: string, awayId: string): string =>
  `s${clampInt(season, 1, 99)}|${dayKey}|d${clampInt(division, 0, 14) + 1}|r${clampInt(round, 0, SLOTS_PER_DAY)}|${homeId}|${awayId}`;

export type FixtureScores = { homeScore: number; awayScore: number };

/**
 * The one result function of the league. Two clubs paired in the same Season /
 * Division / Round always get the same 13:x or 12:12 score, in every browser
 * and on every reload, because the result reads nothing but the fixture seed:
 * no clock, no `Math.random` and no live rating, so upgrading a card can never
 * re-roll a round that has already been played.
 */
export function leagueFixtureScores(opts: {
  dayKey: string;
  division: number;
  round: number;
  homeId: string;
  awayId: string;
  season?: number;
}): FixtureScores {
  const random = seededRandom(hashSeed(fixtureSeed(opts.season ?? SEASON_NUMBER, opts.dayKey, opts.division, opts.round, opts.homeId, opts.awayId)));
  const loserScore = 4 + Math.floor(random() * 8);
  const drew = random() < LEAGUE_DRAW_CHANCE;
  if (drew) return { homeScore: 12, awayScore: 12 };
  return random() < 0.5
    ? { homeScore: 13, awayScore: loserScore }
    : { homeScore: loserScore, awayScore: 13 };
}

/**
 * Simulates one division's own 16 clubs through the same round-robin schedule
 * used by the live room. Every round pairs all 16 seats exactly once, so the
 * table is always internally consistent: W + D + L = round for every club,
 * total wins = total losses, total RD = 0 and points = 3 × wins + draws. Every
 * fixture is the seeded `leagueFixtureScores` result, so the table for a given
 * Season + Division + Round is identical for every viewer, forever.
 */
export function simulateLeagueTable(teams: LeagueTeam[], round: number, dayKey: string, division: number, season = SEASON_NUMBER): LeagueTeam[] {
  const table = teams.map(emptyTeamStats);
  const byId = new Map(table.map((team) => [team.id, team]));
  const schedule = buildSchedule(table.map((team) => team.id));
  const rounds = clampInt(round, 0, SLOTS_PER_DAY);
  for (let slot = 0; slot < rounds; slot += 1) {
    const pairs = schedule[slot % schedule.length] ?? [];
    pairs.forEach(([homeId, awayId]) => {
      if (homeId === 'bye' || awayId === 'bye') return;
      const home = byId.get(homeId);
      const away = byId.get(awayId);
      if (!home || !away) return;
      const { homeScore, awayScore } = leagueFixtureScores({
        season, dayKey, division, round: slot, homeId, awayId,
      });
      const drew = homeScore === awayScore;
      const homeWon = homeScore > awayScore;
      const homeResult: 'W' | 'L' | 'D' = drew ? 'D' : homeWon ? 'W' : 'L';
      home.played += 1; away.played += 1;
      home.wins += homeResult === 'W' ? 1 : 0; home.losses += homeResult === 'L' ? 1 : 0;
      home.draws = teamDraws(home) + (homeResult === 'D' ? 1 : 0);
      away.wins += homeResult === 'L' ? 1 : 0; away.losses += homeResult === 'W' ? 1 : 0;
      away.draws = teamDraws(away) + (homeResult === 'D' ? 1 : 0);
      home.points += homeResult === 'W' ? 3 : homeResult === 'D' ? 1 : 0;
      away.points += homeResult === 'L' ? 3 : homeResult === 'D' ? 1 : 0;
      home.roundDiff += homeScore - awayScore; away.roundDiff += awayScore - homeScore;
      withForm(home, homeResult); withForm(away, homeResult === 'W' ? 'L' : homeResult === 'L' ? 'W' : 'D');
    });
  }
  return table;
}

/**
 * A completed division table must be strictly paired: every seat played the same
 * round, and each of the 8 fixtures per round produced one win + one loss or a
 * shared 12:12 draw. Anything else (an old random table, a late joiner, a stale
 * save) is rebuilt from the seeded schedule instead of patched seat by seat.
 */
export const isBalancedDivisionTable = (teams: LeagueTeam[], round: number): boolean => {
  if (!teams.length) return false;
  const target = clampInt(round, 0, SLOTS_PER_DAY);
  if (!teams.every((team) => team.played === target && team.wins + team.losses + teamDraws(team) === target)) return false;
  const wins = teams.reduce((sum, team) => sum + team.wins, 0);
  const losses = teams.reduce((sum, team) => sum + team.losses, 0);
  const draws = teams.reduce((sum, team) => sum + teamDraws(team), 0);
  return wins === losses && draws % 2 === 0;
};

/**
 * Keeps the live room on the same round as the shared table. A complete pair-
 * balanced table is kept as-is (it already carries this club's real results); an
 * incomplete or unpaired one is rebuilt from the one seeded schedule, so no seat
 * is ever filled in on its own.
 */
export const alignDivisionTable = (teams: LeagueTeam[], round: number, dayKey: string, division: number, season = SEASON_NUMBER): LeagueTeam[] =>
  isBalancedDivisionTable(teams, round) ? teams : simulateLeagueTable(teams, round, dayKey, division, season);
