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
import { LEAGUE_POWER_SCALE, lineupPower, teamPower, type PowerPlayer } from './tacticalPower';
import { radarRoundPlan, radarSeriesScore } from './radarSeries';

export const SLOTS_PER_DAY = 24;
export const SLOT_OFFSET_MIN = 30;
/** The live broadcast window runs :30–:40, long enough to watch all 24 rounds. */
export const SLOT_WINDOW_MIN = 10;
/**
 * Draw rate used by the pre-season / offline AI day sims. The league has no
 * draws: an MR12 series that reaches 12:12 plays overtime, so one club always
 * wins. Kept as a constant for the legacy day sims that still read it.
 */
export const LEAGUE_DRAW_CHANCE = 0;
/**
 * How many points of effective Team OVR move a fixture's map win chance by one
 * logistic decade (see `chanceFromPower`). 14.5 keeps an 11-point gap at
 * roughly 86% for the stronger club, so an OVR 57 squad beats OVR 43–46 clubs
 * reliably while two clubs within a point or two stay close to a coin flip.
 * `radarSeries` compresses this map-scale chance onto the per-round rate a
 * first-to-13 map needs (see `ROUND_COMPRESSION` there).
 */
export const FIXTURE_WIN_SCALE = LEAGUE_POWER_SCALE;
/** Lowest / highest effective strength fed into the fixture probabilities. */
export const MIN_TEAM_STRENGTH = 30;
export const MAX_TEAM_STRENGTH = 99;

/** Season 1 opened at 00:00 on 2026-12-01 in the league's own +08:00 clock. */
export const SEASON_ONE_START_MS = Date.parse('2026-12-01T00:00:00+08:00');
/**
 * Opening season, used only as the fallback for a legacy row or a caller that
 * carries no season at all. The live season is the manager's `league.season`,
 * passed explicitly into every read, write and fixture seed.
 */
export const INITIAL_SEASON = 1;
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
 * The effective match power of a seat. A club that publishes its five cards is
 * measured slot by slot — four stats, role fit, chemistry and coach — through
 * the same model the live radar duels use; a legacy or roster-less seat falls
 * back to its published Team OVR on that same model.
 */
export const teamMatchPower = (team: LeagueTeam): number =>
  team.lineup && team.lineup.length
    ? lineupPower({ lineup: team.lineup, chemistry: team.chemistry, coachTactical: team.coachTactical }).average
    : teamPower(teamStrength(team));

/**
 * The one result function of the league.
 *
 * The score is not rolled as a win share with a made-up margin: the fixture
 * plays an MR12 series through `radarSeries` — the same engine the live radar
 * plan and the Skip button use — and every round of it is the same 5v5 card
 * duel the arena plays. A club's five cards fight card against card, so a +20
 * AIM on one card moves the map, while a Team OVR average no longer decides it.
 * The 12:12 draws, the plant/detonation wins and the defused retakes are the
 * ones the radar itself would produce for these two lineups.
 *
 * A seat without a published five (a legacy row, a roster-less AI club) keeps
 * the scalar power round at its Team OVR.
 *
 * The seed is Season + day + Division + Round + pair, so a fixture is
 * reproducible for the lineups it was played with. Because a card upgrade
 * changes a lineup, an already played round must never call this again: the
 * shared table keeps the first recorded score in `league_rounds` and replays it
 * forever.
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
  /** The seat's five cards — the fixture is played card against card. */
  homeLineup?: PowerPlayer[];
  awayLineup?: PowerPlayer[];
  homeChemistry?: number;
  awayChemistry?: number;
  homeCoachTactical?: number;
  awayCoachTactical?: number;
  /** Scalar fallback power of a seat that publishes no five. */
  homePower?: number;
  awayPower?: number;
}): FixtureScores {
  const home = clampStrength(opts.homeStrength);
  const away = clampStrength(opts.awayStrength);
  // The exact engine of the live match plan: an MR12 series of 5v5 card duels.
  // A seat without a lineup is measured at its Team OVR through the same curve.
  const plan = radarRoundPlan({
    homeLineup: opts.homeLineup,
    awayLineup: opts.awayLineup,
    homeChemistry: opts.homeChemistry,
    awayChemistry: opts.awayChemistry,
    homeCoachTactical: opts.homeCoachTactical,
    awayCoachTactical: opts.awayCoachTactical,
    homePower: opts.homePower ?? teamPower(home),
    awayPower: opts.awayPower ?? teamPower(away),
    seed: hashSeed(fixtureSeed(opts.season ?? INITIAL_SEASON, opts.dayKey, opts.division, opts.round, opts.homeId, opts.awayId)),
  });
  return radarSeriesScore(plan);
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
export function leagueRoundFixtures(teams: LeagueTeam[], round: number, dayKey: string, division: number, season = INITIAL_SEASON): LeagueFixture[] {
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
      homeLineup: home.lineup,
      awayLineup: away.lineup,
      homeChemistry: home.chemistry,
      awayChemistry: away.chemistry,
      homeCoachTactical: home.coachTactical,
      awayCoachTactical: away.coachTactical,
    });
    // `league_rounds` keeps a finished MR12 shape: an overtime final (16:14,
    // 19:16, …) is stored as 13:11, 13:10 — the same winner and the same round
    // difference, so the shared table can never disagree with the played map.
    const margin = Math.abs(homeScore - awayScore);
    const stored = Math.max(homeScore, awayScore) > 13
      ? (homeScore > awayScore
        ? { homeScore: 13, awayScore: Math.max(0, 13 - margin) }
        : { homeScore: Math.max(0, 13 - margin), awayScore: 13 })
      : { homeScore, awayScore };
    return [{ round: slot, homeId, awayId, homeScore: stored.homeScore, awayScore: stored.awayScore }];
  });
}

/** Resolved fixtures of one division day's elapsed rounds. */
export type LeagueRoundPlan = {
  /** Every fixture that counts for the elapsed rounds. */
  fixtures: LeagueFixture[];
  /** Fixtures that have no recorded round yet and must be inserted. */
  missing: LeagueFixture[];
};

/**
 * Resolve the elapsed fixtures of one division day.
 *
 * Any round with at least one recorded row in `league_rounds` is frozen: its
 * fixtures stay exactly as recorded and no fixture is added to it, even when
 * the seat list changed later (a new club joined, or a club moved division).
 * A round with a single manually locked result (`lockPlayedFixture`) is frozen
 * in the same way; a recorded round is never topped up with generated pairs.
 * Only a round with no recorded fixture at all is generated from the current
 * seats, so a new seat only plays rounds that have not been played yet.
 */
export function planLeagueRoundFixtures(opts: {
  teams: LeagueTeam[];
  round: number;
  dayKey: string;
  division: number;
  season?: number;
  existing?: Iterable<LeagueFixture>;
  /** Rounds that already had a row in `league_rounds` before stale rows were filtered. */
  frozenRounds?: Iterable<number>;
  /**
   * First round the day counts (default 0). A reset day starts at a later
   * round: rounds before it are not generated, so they can never appear in
   * the table or be written to `league_rounds`.
   */
  fromRound?: number;
}): LeagueRoundPlan {
  const rounds = clampInt(opts.round, 0, SLOTS_PER_DAY);
  const division = clampInt(opts.division, 0, 14);
  const season = opts.season ?? INITIAL_SEASON;
  const fromRound = clampInt(opts.fromRound ?? 0, 0, SLOTS_PER_DAY);
  const frozen = new Set<number>();
  if (opts.frozenRounds) {
    for (const slot of opts.frozenRounds) {
      const round = clampInt(slot, 0, SLOTS_PER_DAY - 1);
      if (round === slot && round < rounds) frozen.add(round);
    }
  }
  const existingByRound = new Map<number, LeagueFixture[]>();
  if (opts.existing) {
    for (const fixture of opts.existing) {
      const slot = clampInt(fixture.round, 0, SLOTS_PER_DAY - 1);
      if (slot !== fixture.round || slot >= rounds || slot < fromRound) continue;
      const group = existingByRound.get(slot);
      if (group) group.push(fixture); else existingByRound.set(slot, [fixture]);
    }
  }
  const fixtures: LeagueFixture[] = [];
  const missing: LeagueFixture[] = [];
  for (let slot = fromRound; slot < rounds; slot += 1) {
    const recorded = existingByRound.get(slot);
    if (recorded && recorded.length) {
      // Any recorded fixture freezes the whole round. Never add a pair to a
      // round that was already played: its recorded rows are the full history.
      fixtures.push(...recorded);
      continue;
    }
    if (frozen.has(slot)) continue;
    const generated = leagueRoundFixtures(opts.teams, slot, opts.dayKey, division, season);
    fixtures.push(...generated);
    missing.push(...generated);
  }
  return { fixtures, missing };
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
export function simulateLeagueTable(
  teams: LeagueTeam[],
  round: number,
  dayKey: string,
  division: number,
  season = INITIAL_SEASON,
  locked?: FixtureLookup,
  /**
   * Exact fixtures already recorded for this division day. When supplied, a
   * round with recorded fixtures is replayed from this list instead of today's
   * seat schedule, so a later seat change cannot rewrite or duplicate it.
   */
  recordedFixtures?: Iterable<LeagueFixture>,
  /** First round that counts (default 0); a reset day skips earlier rounds. */
  fromRound = 0,
): LeagueTeam[] {
  const table = teams.map(emptyTeamStats);
  const byId = new Map(table.map((team) => [team.id, team]));
  const schedule = buildSchedule(table.map((team) => team.id));
  const rounds = clampInt(round, 0, SLOTS_PER_DAY);
  const firstRound = clampInt(fromRound, 0, SLOTS_PER_DAY);
  const recordedByRound = new Map<number, LeagueFixture[]>();
  if (recordedFixtures) {
    for (const fixture of recordedFixtures) {
      const slot = clampInt(fixture.round, 0, SLOTS_PER_DAY - 1);
      if (slot !== fixture.round || slot >= rounds || slot < firstRound) continue;
      const group = recordedByRound.get(slot);
      if (group) group.push(fixture); else recordedByRound.set(slot, [fixture]);
    }
  }
  for (let slot = firstRound; slot < rounds; slot += 1) {
    const recordedRound = recordedByRound.get(slot);
    if (recordedRound && recordedRound.length) {
      // One club may play only once in a round. Keep the first recorded fixture
      // of each club even if an older un-cleaned table holds duplicates.
      const used = new Set<string>();
      recordedRound.forEach((fixture) => {
        if (fixture.homeId === 'bye' || fixture.awayId === 'bye') return;
        if (used.has(fixture.homeId) || used.has(fixture.awayId)) return;
        const home = byId.get(fixture.homeId);
        const away = byId.get(fixture.awayId);
        if (!home || !away || home === away) return;
        if (slot < (home.joinRound ?? 0) || slot < (away.joinRound ?? 0)) return;
        used.add(fixture.homeId);
        used.add(fixture.awayId);
        const recorded = locked?.(slot, fixture.homeId, fixture.awayId) ?? {
          homeScore: fixture.homeScore, awayScore: fixture.awayScore,
        };
        applyFixture(home, away, recorded.homeScore, recorded.awayScore);
      });
      continue;
    }
    const pairs = schedule[slot % schedule.length] ?? [];
    pairs.forEach(([homeId, awayId]) => {
      if (homeId === 'bye' || awayId === 'bye') return;
      const home = byId.get(homeId);
      const away = byId.get(awayId);
      if (!home || !away) return;
      if (slot < (home.joinRound ?? 0) || slot < (away.joinRound ?? 0)) return;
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
        homeLineup: home.lineup,
        awayLineup: away.lineup,
        homeChemistry: home.chemistry,
        awayChemistry: away.chemistry,
        homeCoachTactical: home.coachTactical,
        awayCoachTactical: away.coachTactical,
      });
      applyFixture(home, away, homeScore, awayScore);
    });
  }
  return table;
}

/**
 * A division table must be paired: each seat's record adds up (played =
 * wins + losses + draws, points = 3 × wins + draws) and every fixture gives one
 * win + one loss or a shared 12:12 draw (total wins = total losses, total draws
 * even). Played counts do NOT have to be equal: a club that joined after some
 * rounds were recorded has fewer played matches than the clubs that were there
 * from the start, and that is a valid table.
 */
export const isBalancedDivisionTable = (teams: LeagueTeam[]): boolean => {
  if (!teams.length) return false;
  if (!teams.every((team) => {
    const draws = teamDraws(team);
    return team.played >= 0
      && team.wins >= 0
      && team.losses >= 0
      && team.played === team.wins + team.losses + draws
      && team.points === leaguePoints(team.wins, draws);
  })) return false;
  const wins = teams.reduce((sum, team) => sum + team.wins, 0);
  const losses = teams.reduce((sum, team) => sum + team.losses, 0);
  const draws = teams.reduce((sum, team) => sum + teamDraws(team), 0);
  return wins === losses && draws % 2 === 0;
};

/**
 * Keeps the live room on the same table as the shared record.
 *
 * When recorded fixtures are supplied they win: the table is rebuilt from the
 * exact recorded pairs (and the current seats only fill rounds with no record),
 * so a locally simulated table that disagrees with the server can never be
 * kept just because its totals look balanced. Without recorded fixtures a
 * paired local table is kept as-is; an unpaired one is rebuilt from the seeded
 * schedule.
 */
export const alignDivisionTable = (
  teams: LeagueTeam[],
  round: number,
  dayKey: string,
  division: number,
  season = INITIAL_SEASON,
  locked?: FixtureLookup,
  recordedFixtures?: Iterable<LeagueFixture>,
  fromRound = 0,
): LeagueTeam[] => {
  const recorded = recordedFixtures ? [...recordedFixtures] : [];
  if (recorded.length) return simulateLeagueTable(teams, round, dayKey, division, season, locked, recorded, fromRound);
  return isBalancedDivisionTable(teams) ? teams : simulateLeagueTable(teams, round, dayKey, division, season, locked, undefined, fromRound);
};
