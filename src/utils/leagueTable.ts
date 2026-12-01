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
import { chanceFromPower, LEAGUE_POWER_SCALE, teamPower } from './tacticalPower';

export const SLOTS_PER_DAY = 24;
export const SLOT_OFFSET_MIN = 30;
/** The live broadcast window runs :30–:40, long enough to watch all 24 rounds. */
export const SLOT_WINDOW_MIN = 10;
/**
 * 12:12 draws happen at the same rate the live radar produces them (~1 in 10)
 * between evenly matched clubs; a wide Team OVR gap makes them far rarer.
 */
export const LEAGUE_DRAW_CHANCE = 0.1;
/**
 * How many points of effective Team OVR move a fixture's win share by one
 * logistic decade (see `chanceFromPower`). 14.5 keeps an 11-point gap at
 * roughly 86% and a 14-point gap at roughly 90% for the stronger club (so an
 * OVR 57 squad beats OVR 43–46 clubs reliably) while two clubs within a point
 * or two stay close to a coin flip with the occasional 12:12.
 */
export const FIXTURE_WIN_SCALE = LEAGUE_POWER_SCALE;
/** Lowest / highest effective strength fed into the fixture probabilities. */
export const MIN_TEAM_STRENGTH = 30;
export const MAX_TEAM_STRENGTH = 99;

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

const clampStrength = (value: number | undefined): number =>
  Math.max(MIN_TEAM_STRENGTH, Math.min(MAX_TEAM_STRENGTH, Math.round(Number(value) || 50)));

/**
 * The strength a club actually plays with: Team OVR plus its chemistry and
 * coach bonuses (`strength`), or its published OVR when no live squad rating was
 * supplied. AI clubs pass their owner-free display OVR, which already carries
 * their coach power.
 */
export const teamStrength = (team: LeagueTeam): number =>
  clampStrength(team.strength ?? team.ovr);

/**
 * The one result function of the league. The score is OVR-weighted through the
 * same tactical power model the live radar uses: the win share comes from the
 * two clubs' effective Team OVR (cards + chemistry + coach), and the margin
 * follows the gap — close clubs finish 13–11 / 13–12 or draw 12:12, while a
 * real mismatch wins by a wider score.
 *
 * The random roll is still seeded by Season + day + Division + Round + pair, so
 * a fixture is reproducible for the strengths it was played with. Because a
 * card upgrade changes `strength`, an already played round must never call this
 * again: the shared table keeps the first recorded score in `league_rounds` and
 * replays it forever.
 */
export function leagueFixtureScores(opts: {
  dayKey: string;
  division: number;
  round: number;
  homeId: string;
  awayId: string;
  season?: number;
  homeStrength?: number;
  awayStrength?: number;
}): FixtureScores {
  const random = seededRandom(hashSeed(fixtureSeed(opts.season ?? SEASON_NUMBER, opts.dayKey, opts.division, opts.round, opts.homeId, opts.awayId)));
  const home = clampStrength(opts.homeStrength);
  const away = clampStrength(opts.awayStrength);
  const gap = home - away;
  // One logistic duel chance from the shared power model: equal clubs are a coin
  // flip, +14 OVR is ~90% for the stronger side.
  const homeWinShare = chanceFromPower(teamPower(home), teamPower(away), FIXTURE_WIN_SCALE);
  // Evenly matched clubs draw ~1 in 10; every 18 points of separation divides
  // that by up to ten, so a mismatch almost never ends 12:12.
  const drawChance = LEAGUE_DRAW_CHANCE * Math.max(0.1, 1 - Math.abs(gap) / 18);
  if (random() < drawChance) return { homeScore: 12, awayScore: 12 };
  // Close clubs trade rounds (13:11, 13:12); a wide OVR gap ends 13:1–13:4.
  const marginFloor = Math.max(1, Math.min(12, 11 - Math.round(Math.abs(gap) * 0.62)));
  const marginSpread = 1 + Math.round(Math.abs(gap) / 7);
  const loserScore = Math.max(1, Math.min(12, marginFloor - Math.floor(random() * marginSpread)));
  return random() < homeWinShare
    ? { homeScore: 13, awayScore: loserScore }
    : { homeScore: loserScore, awayScore: 13 };
}

/** One recorded fixture of a completed :30 round. */
export type LeagueFixture = { round: number; homeId: string; awayId: string; homeScore: number; awayScore: number };

/** Recorded results of finished rounds, looked up by round + pair. */
export type FixtureLookup = (round: number, homeId: string, awayId: string) => FixtureScores | undefined;

/**
 * Lookup over the fixtures Supabase already locked. Both orientations resolve,
 * so a stored fixture is reused even if a later seat change flips home/away.
 */
export const fixtureLookup = (fixtures: Iterable<LeagueFixture>): FixtureLookup => {
  const recorded = new Map<string, FixtureScores>();
  for (const fixture of fixtures) {
    recorded.set(`${fixture.round}|${fixture.homeId}|${fixture.awayId}`, { homeScore: fixture.homeScore, awayScore: fixture.awayScore });
    recorded.set(`${fixture.round}|${fixture.awayId}|${fixture.homeId}`, { homeScore: fixture.awayScore, awayScore: fixture.homeScore });
  }
  return (round, homeId, awayId) => recorded.get(`${round}|${homeId}|${awayId}`);
};

/**
 * The eight head-to-head fixtures of one :30 round for a 16-club division, with
 * the OVR-weighted seeded score of every pair. The sync writes them to
 * `league_rounds` before the round counts, so the values computed here become
 * the permanent record of that round.
 */
export function leagueRoundFixtures(teams: LeagueTeam[], round: number, dayKey: string, division: number, season = SEASON_NUMBER): LeagueFixture[] {
  const slot = clampInt(round, 0, SLOTS_PER_DAY - 1);
  const byId = new Map(teams.map((team) => [team.id, team]));
  const schedule = buildSchedule(teams.map((team) => team.id));
  const pairs = schedule[slot % Math.max(1, schedule.length)] ?? [];
  return pairs.flatMap(([homeId, awayId]) => {
    if (homeId === 'bye' || awayId === 'bye') return [];
    const home = byId.get(homeId);
    const away = byId.get(awayId);
    if (!home || !away) return [];
    const { homeScore, awayScore } = leagueFixtureScores({
      season,
      dayKey,
      division,
      round: slot,
      homeId,
      awayId,
      homeStrength: teamStrength(home),
      awayStrength: teamStrength(away),
    });
    return [{ round: slot, homeId, awayId, homeScore, awayScore }];
  });
}

/** Applies one fixture to the two seats of a table. */
const applyFixture = (home: LeagueTeam, away: LeagueTeam, homeScore: number, awayScore: number): void => {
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
};

/**
 * Simulates one division's own 16 clubs through the same round-robin schedule
 * used by the live room. Every round pairs all 16 seats exactly once, so the
 * table is always internally consistent: W + D + L = round for every club,
 * total wins = total losses, total RD = 0 and points = 3 × wins + draws.
 *
 * A round that Supabase already locked is replayed from `locked` exactly as it
 * was recorded, whatever the clubs' ratings are today; only rounds without a
 * locked record are scored from the OVR-weighted seed.
 */
export function simulateLeagueTable(teams: LeagueTeam[], round: number, dayKey: string, division: number, season = SEASON_NUMBER, locked?: FixtureLookup): LeagueTeam[] {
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
      const recorded = locked?.(slot, homeId, awayId);
      const { homeScore, awayScore } = recorded ?? leagueFixtureScores({
        season,
        dayKey,
        division,
        round: slot,
        homeId,
        awayId,
        homeStrength: teamStrength(home),
        awayStrength: teamStrength(away),
      });
      applyFixture(home, away, homeScore, awayScore);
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
export const alignDivisionTable = (teams: LeagueTeam[], round: number, dayKey: string, division: number, season = SEASON_NUMBER, locked?: FixtureLookup): LeagueTeam[] =>
  isBalancedDivisionTable(teams, round) ? teams : simulateLeagueTable(teams, round, dayKey, division, season, locked);
