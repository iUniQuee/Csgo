/**
 * Shared league standings — the single canonical table every manager reads,
 * for whichever season is live.
 *
 * The old client only persisted each manager's own row, so the 15 AI clubs were
 * re-simulated (with `Math.random`) inside every browser: two managers in the
 * same division could see completely different tables. This service rebuilds
 * all 15 divisions from the shared data instead:
 *
 *   • the signed-in manager's own row comes from their live league state,
 *   • every other seat is either a real manager row from `league_teams` or an
 *     AI club from the ecosystem pool,
 *   • the whole 16-club division is simulated by the deterministic
 *     `utils/leagueTable` engine with a league-day + division seed.
 *
 * Any client that runs the same completed :30 rounds therefore computes exactly
 * the same records. Readers always read this persisted table, so Division
 * Standings and the Global Top Clubs leaderboard cannot drift apart.
 *
 * Every real manager plays with their true Team OVR (five-card average + coach
 * TACTICAL) plus their chemistry bonus, resolved from the lineup they publish —
 * never the old placeholder `squad_ovr` of 50. `registerClubRatings` installs
 * that resolver (`App.tsx` owns the card and coach catalogs).
 *
 * The table is only a cache: the insert-only `league_rounds` record stays the
 * authority for every played fixture. That is why any signed-in manager may
 * refresh today's rows through `sync_league_standings`
 * (supabase/league-standings-sync.sql) — without it, RLS let a client correct
 * only its own row and the AI rows, so a club that had not opened the Arena
 * since an earlier :30 kept a stale `12/0/1` while the live table showed
 * `9/1/4`.
 *
 * Everything degrades to an empty result when Supabase is not configured or
 * `supabase/season-one-standings.sql` has not been applied; the app then keeps
 * its local, deterministic division fallback.
 */
import { getSupabase, isSupabaseConfigured } from './supabase';
import type { TopClubRow } from './leagueService';
import type { LeagueReplayRequest, LeagueReplayResponse } from '../utils/radarReplay';
import {
  fixtureLookup,
  leagueDayKey,
  leagueRoundsElapsed,
  planLeagueRoundFixtures,
  INITIAL_SEASON,
  simulateLeagueTable,
  SLOTS_PER_DAY,
  type FixtureLookup,
  type LeagueFixture,
} from '../utils/leagueTable';
import type { LeagueTeam, TeamKind } from '../utils/matchmakingEngine';
import type { PowerPlayer } from '../utils/tacticalPower';

/** One persisted club row of the canonical standings table. */
export type SharedStanding = {
  season: number;
  dayKey: string;
  division: number;
  clubId: string;
  userId: string | null;
  clubName: string;
  managerName: string;
  kind: TeamKind;
  ovr: number;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  roundDiff: number;
  points: number;
  form: Array<'W' | 'L' | 'D'>;
  updatedAt: number;
};

/** A real manager seat fetched from `league_teams`. */
export type ManagerSeat = {
  userId: string;
  clubName: string;
  managerName: string;
  division: number;
  squadOvr: number;
  /** Effective match strength (OVR + chemistry + coach), defaults to `squadOvr`. */
  strength?: number;
  /** The manager's published five, in slot order. */
  lineup?: PowerPlayer[];
  /** 0–100 chemistry the club plays with. */
  chemistry?: number;
  /** Equipped head coach's TACTICAL stat. */
  coachTactical?: number;
  wins: number;
  losses: number;
  draws: number;
  roundDiff: number;
  points: number;
};

export type BotSeat = {
  id: string;
  name: string;
  ovr: number;
  strength?: number;
  lineup?: PowerPlayer[];
  chemistry?: number;
  coachTactical?: number;
};

type StandingDbRow = {
  season?: number | null;
  day_key?: string | null;
  division?: number | null;
  club_id?: string | null;
  user_id?: string | null;
  club_name?: string | null;
  manager_name?: string | null;
  kind?: string | null;
  ovr?: number | null;
  played?: number | null;
  wins?: number | null;
  draws?: number | null;
  losses?: number | null;
  round_diff?: number | null;
  points?: number | null;
  form?: unknown;
  updated_at?: string | null;
};

type LeagueSeatRow = {
  user_id?: string | null;
  club_name?: string | null;
  division?: number | null;
  squad_ovr?: number | null;
  wins?: number | null;
  losses?: number | null;
  round_diff?: number | null;
  points?: number | null;
  profiles?: { manager_name?: string | null } | Array<{ manager_name?: string | null }> | null;
};

/** A locked fixture together with the division it belongs to. */
export type LockedFixture = LeagueFixture & { division: number };

/** A `league_rounds` row read across the season, so it carries its day too. */
export type SeasonLockedFixture = LockedFixture & { dayKey: string };

type ClubDivisionRow = {
  club_id?: string | null;
  division?: number | null;
  day_key?: string | null;
  club_name?: string | null;
  kind?: string | null;
  user_id?: string | null;
};

/** One club of the canonical division registry (`league_club_divisions`). */
export type ClubDivisionClub = {
  clubId: string;
  division: number;
  clubName: string;
  kind: TeamKind;
  userId: string | null;
  /** Closed day that produced this destination; newer entries win a new-day roster. */
  dayKey?: string;
};

/** Canonical club destinations and the closed day that produced them. */
export type ClubDivisionSnapshot = {
  dayKey: string;
  divisions: Record<string, number>;
  /** Every registered club with its canonical name, kind and division. */
  clubs: ClubDivisionClub[];
};

/** Result of one server-side end-of-day promotion/relegation pass. */
export type FinalizeDayResult = { ok: boolean; season: number; divisions: number; moved: number; clubs: number };

/** One row of the immutable `league_rounds` fixture lock. */
type RoundDbRow = {
  season?: number | null;
  day_key?: string | null;
  division?: number | null;
  round?: number | null;
  home_id?: string | null;
  away_id?: string | null;
  home_score?: number | null;
  away_score?: number | null;
};

const TABLE = 'league_standings';
const COLUMNS = 'season, day_key, division, club_id, user_id, club_name, manager_name, kind, ovr, played, wins, draws, losses, round_diff, points, form, updated_at';
/** Permanent record of completed :30 fixtures (see supabase/league-round-lock.sql). */
const ROUND_TABLE = 'league_rounds';
const ROUND_COLUMNS = 'season, day_key, division, round, home_id, away_id, home_score, away_score';
/**
 * Stamped on every lock so a fixture's engine is identifiable. v4 is the radar
 * series engine (`utils/radarSeries.ts`): every seat, real managers included, is
 * measured by its five cards + coach TACTICAL + chemistry, and the fixture is
 * played as an MR12 series of site takes and plant/retake rounds instead of a
 * single win-share roll. The stamp only labels which engine produced a lock: a
 * round that has already been played is replayed as recorded, whatever stamp a
 * newer build carries, so a build change can never re-roll today's table.
 */
const FIXTURE_ENGINE = 'radar-series-v4';

/** Refreshes today's shared standings cache (see supabase/league-standings-sync.sql). */
const SYNC_FUNCTION = 'sync_league_standings';
/** Canonical destination of every club, AI included (supabase/league-day-finalize.sql). */
const CLUB_DIVISION_TABLE = 'league_club_divisions';
/** Per-day/division reset marker: a day starts at `from_round` (supabase/league-day-2026-12-15-div7-reset.sql). */
const DAY_RESET_TABLE = 'league_day_resets';
const LOCK_ROUND_FUNCTION = 'lock_league_round_fixtures';
/** Ranks a closed day's canonical rows and moves every club (supabase/league-day-finalize.sql). */
const FINALIZE_FUNCTION = 'finalize_league_day';

/**
 * No shared read or write may keep a view spinning forever.
 *
 * The Supabase client has no request timeout of its own: a dropped connection, a
 * paused project or a statement waiting on a lock leaves the promise pending, and
 * Division Standings then stayed on "Syncing the canonical league table…" with
 * no rows and no error. Every call on this path is bounded, and a timeout is
 * handled exactly like a failed call (its own fallback).
 */
const NETWORK_DEADLINE_MS = 10000;
const TIMEOUT_ERROR = { message: 'The shared league table did not answer in time.' };
const deadlined = <T>(task: PromiseLike<T>, fallback: T, ms = NETWORK_DEADLINE_MS): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((resolve) => { timer = setTimeout(() => resolve(fallback), ms); });
  return Promise.race([Promise.resolve(task).catch(() => fallback), timeout])
    .finally(() => { if (timer !== undefined) clearTimeout(timer); });
};

/**
 * Reads every page of a Supabase query. Supabase caps one response at 1,000
 * rows, so a single `.limit(4000)` silently drops the rest of a league day.
 */
export const fetchAllPages = async <T>(
  fetchPage: (from: number, to: number) => Promise<T[]>,
  pageSize = 1000,
): Promise<T[]> => {
  const size = Math.max(1, Math.floor(pageSize));
  const rows: T[] = [];
  for (let pageIndex = 0; pageIndex < 100; pageIndex += 1) {
    const from = pageIndex * size;
    const page = await fetchPage(from, from + size - 1);
    rows.push(...page);
    if (page.length < size) break;
  }
  return rows;
};

/** A rival club's true Team OVR and the power its fixtures are weighted by. */
export type ClubRating = {
  ovr: number;
  strength: number;
  lineup?: PowerPlayer[];
  chemistry?: number;
  coachTactical?: number;
};
type ClubRatingResolver = (userId: string) => Promise<ClubRating | null>;

let rateClub: ClubRatingResolver | null = null;
/**
 * Installs the resolver that reads a real manager's published five + coach.
 * `standingsService` cannot own it: the card and coach catalogs live in the app.
 */
export const registerClubRatings = (resolver: ClubRatingResolver | null): void => {
  rateClub = resolver;
};

/** Batches rating reads so a full leaderboard never fires every one at once. */
const RATING_BATCH = 6;
const withClubRatings = async (seats: ManagerSeat[]): Promise<ManagerSeat[]> => {
  const resolve = rateClub;
  if (!resolve || !seats.length) return seats;
  const rated = [...seats];
  for (let index = 0; index < rated.length; index += RATING_BATCH) {
    const batch = rated.slice(index, index + RATING_BATCH);
    const ratings = await Promise.all(batch.map(async (seat) => {
      // A slow club preview must not hold the whole division table back.
      try { return await deadlined(Promise.resolve(resolve(seat.userId)), null, 6000); } catch { return null; }
    }));
    ratings.forEach((rating, offset) => {
      if (!rating || rating.ovr <= 0) return;
      const seat = rated[index + offset];
      rated[index + offset] = {
        ...seat,
        squadOvr: Math.max(1, Math.min(99, Math.round(rating.ovr))),
        strength: Math.max(1, Math.min(99, Math.round(rating.strength || rating.ovr))),
        lineup: rating.lineup ?? seat.lineup,
        chemistry: rating.chemistry ?? seat.chemistry,
        coachTactical: rating.coachTactical ?? seat.coachTactical,
      };
    });
  }
  return rated;
};

const int = (value: unknown, fallback = 0): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : fallback;
const text = (value: unknown, fallback = ''): string => (typeof value === 'string' && value.trim() ? value.trim() : fallback);
const clampDivision = (value: unknown): number => Math.max(0, Math.min(14, Math.floor(Number(value) || 0)));
/**
 * The live season a manager plays in. A missing/zero value is a legacy row of
 * the opening season, so every caller can pass `league.season` straight in.
 */
const clampSeason = (value: unknown): number => {
  const season = Math.floor(Number(value) || 0);
  return season >= 1 ? Math.min(99, season) : INITIAL_SEASON;
};

let reported = false;
const report = (message: string, error: unknown): void => {
  if (reported) return;
  reported = true;
  console.warn(message, error);
};

/** Same once-per-session logging, kept apart from the read warnings. */
let syncReported = false;
const reportSync = (message: string, error: unknown): void => {
  if (syncReported) return;
  syncReported = true;
  console.warn(message, error);
};

/** Once-per-session logging for the optional day-reset marker table. */
let resetReported = false;
const reportReset = (message: string, error: unknown): void => {
  if (resetReported) return;
  resetReported = true;
  console.warn(message, error);
};

const embeddedManager = (row: LeagueSeatRow): string => {
  const profile = Array.isArray(row.profiles) ? row.profiles[0] ?? null : row.profiles ?? null;
  return text(profile?.manager_name, 'MANAGER');
};

/** Draws of a legacy seat: points already encode wins × 3 + draws. */
const drawsFromRecord = (points: unknown, wins: unknown): number =>
  Math.max(0, int(points) - int(wins) * 3);

const emptySeat = (seat: BotSeat, division: number, index: number, kind: TeamKind): LeagueTeam => {
  const ovr = Math.max(1, Math.min(99, Math.round(Number(seat.ovr) || 50)));
  return {
    id: seat.id || `ai-d${division + 1}-${index + 1}`,
    name: seat.name,
    ovr,
    strength: Math.max(1, Math.min(99, Math.round(Number(seat.strength) || ovr))),
    lineup: seat.lineup,
    chemistry: seat.chemistry,
    coachTactical: seat.coachTactical,
    kind,
    played: 0,
    wins: 0,
    losses: 0,
    draws: 0,
    roundDiff: 0,
    points: 0,
    form: [],
  };
};

const rowFromTeam = (team: LeagueTeam, division: number, dayKey: string, managerName: string, season: number): SharedStanding => ({
  season,
  dayKey,
  division,
  clubId: team.id,
  userId: team.userId ?? null,
  clubName: team.name,
  managerName,
  kind: (team.kind ?? 'bot') as TeamKind,
  ovr: team.ovr,
  played: team.played,
  wins: team.wins,
  draws: Math.max(0, team.draws ?? Math.max(0, team.points - team.wins * 3)),
  losses: team.losses,
  roundDiff: team.roundDiff,
  points: team.points,
  form: (team.form ?? []).filter((entry): entry is 'W' | 'L' | 'D' => entry === 'W' || entry === 'L' || entry === 'D').slice(-5),
  updatedAt: Date.now(),
});

const dbPayload = (row: SharedStanding) => ({
  season: row.season,
  day_key: row.dayKey,
  division: row.division,
  club_id: row.clubId,
  user_id: row.userId,
  club_name: row.clubName,
  manager_name: row.managerName,
  kind: row.kind,
  ovr: row.ovr,
  played: row.played,
  wins: row.wins,
  draws: row.draws,
  losses: row.losses,
  round_diff: row.roundDiff,
  points: row.points,
  form: row.form,
  updated_at: new Date(row.updatedAt).toISOString(),
});

const standingFromDb = (raw: StandingDbRow): SharedStanding | null => {
  const clubId = text(raw.club_id);
  if (!clubId) return null;
  const form = Array.isArray(raw.form)
    ? raw.form.filter((entry): entry is 'W' | 'L' | 'D' => entry === 'W' || entry === 'L' || entry === 'D').slice(-5)
    : [];
  const wins = int(raw.wins);
  const points = int(raw.points);
  const kind = raw.kind === 'player' || raw.kind === 'human' ? raw.kind : 'bot';
  return {
    season: clampSeason(raw.season),
    dayKey: text(raw.day_key),
    division: clampDivision(raw.division),
    clubId,
    userId: text(raw.user_id) || null,
    clubName: text(raw.club_name, 'CLUB'),
    managerName: text(raw.manager_name, kind === 'bot' ? 'AI MANAGER' : 'MANAGER'),
    kind,
    ovr: int(raw.ovr, 50),
    played: int(raw.played),
    wins,
    draws: raw.draws === null || raw.draws === undefined ? drawsFromRecord(points, wins) : int(raw.draws),
    losses: int(raw.losses),
    roundDiff: typeof raw.round_diff === 'number' && Number.isFinite(raw.round_diff) ? Math.floor(raw.round_diff) : 0,
    points,
    form,
    updatedAt: raw.updated_at ? Date.parse(raw.updated_at) : 0,
  };
};

/** The club seat a real manager occupies in their division. */
export type OwnSeat = {
  userId: string; clubName: string; managerName: string; ovr: number;
  /** Division the manager plays in (may differ from the seat being built). */
  division?: number;
  /** Effective strength (OVR + chemistry + coach) the fixture engine weights by. */
  strength?: number;
  /** Published five, chemistry and coach: the exact inputs the radar plays with. */
  lineup?: PowerPlayer[];
  chemistry?: number;
  coachTactical?: number;
  /** First :30 slot of the day this club counts; earlier rounds are skipped. */
  joinRound?: number;
  wins: number; losses: number; roundDiff: number; points: number; draws?: number;
};

/**
 * Builds one division's 16 seats, sorted deterministically (humans by user id,
 * then the division's AI clubs) so every client derives the same fixture list.
 * Only this division's seats are ever used, so Div 1 clubs never face Div 2
 * clubs.
 */
/** Logged once: a division only ranks 16 clubs, so extra managers sit out. */
let seatOverflowReported = false;
const reportSeatOverflow = (division: number, managers: number): void => {
  if (seatOverflowReported) return;
  seatOverflowReported = true;
  console.warn(`[league_standings] Division ${division + 1} has ${managers} real managers for 16 seats; the extra clubs sit out until a seat frees up. Divisional zones are needed past 16 per division.`);
};

/**
 * A club of the day's persisted 16-club table, seated from its cached row.
 *
 * Only the clubs of `league_standings` for `(season, day_key, division)` play a
 * league day. The roster is therefore read from that one record instead of
 * being re-picked from each device's own AI ladder, so every manager sees the
 * same 16 clubs from the first :30 to the last. Stats are never taken from here;
 * the row only supplies the identity (and rating) of a club this device's pool
 * happens not to hold.
 */
const rosterSeat = (row: SharedStanding): LeagueTeam => ({
  id: row.userId ? `online-${row.userId}` : row.clubId,
  userId: row.userId ?? undefined,
  name: row.clubName,
  manager: row.managerName,
  kind: row.userId ? 'human' : 'bot',
  ovr: Math.max(1, Math.min(99, Math.round(row.ovr) || 50)),
  played: 0, wins: 0, losses: 0, draws: 0, roundDiff: 0, points: 0, form: [],
});

export function divisionSeats(opts: {
  division: number;
  bots: BotSeat[];
  managers: ManagerSeat[];
  own?: OwnSeat | null;
  /**
   * The division's 16 clubs as persisted for this league day. When it holds a
   * complete table, exactly these clubs play — a club that joined, was
   * promoted, or moved in this device's AI ladder later in the day cannot
   * change the roster, the fixture list or the records every manager sees.
   */
  roster?: SharedStanding[] | null;
}): LeagueTeam[] {
  const division = clampDivision(opts.division);
  const humanIds = new Set<string>();
  const seats: LeagueTeam[] = [];
  if (opts.managers.length > 16) reportSeatOverflow(division, opts.managers.length);
  // Humans first, sorted by user id: identical seat list on every client.
  [...opts.managers]
    .sort((a, b) => a.userId.localeCompare(b.userId))
    .forEach((manager) => {
      if (seats.length >= 16 || humanIds.has(manager.userId)) return;
      humanIds.add(manager.userId);
      const ovr = Math.max(1, Math.min(99, Math.round(manager.squadOvr) || 50));
      seats.push({
        id: `online-${manager.userId}`,
        userId: manager.userId,
        name: manager.clubName,
        manager: manager.managerName,
        kind: 'human',
        ovr,
        strength: Math.max(1, Math.min(99, Math.round(manager.strength ?? ovr) || ovr)),
        lineup: manager.lineup,
        chemistry: manager.chemistry,
        coachTactical: manager.coachTactical,
        played: 0, wins: 0, losses: 0, draws: 0, roundDiff: 0, points: 0, form: [],
      });
    });
  const own = opts.own;
  if (own && !humanIds.has(own.userId) && seats.length < 16) {
    humanIds.add(own.userId);
    const ovr = Math.max(1, Math.min(99, Math.round(own.ovr) || 50));
    seats.push({
      id: `online-${own.userId}`,
      userId: own.userId,
      name: own.clubName,
      manager: own.managerName,
      kind: 'player',
      ovr,
      strength: Math.max(1, Math.min(99, Math.round(own.strength ?? ovr) || ovr)),
      lineup: own.lineup,
      chemistry: own.chemistry,
      coachTactical: own.coachTactical,
      joinRound: own.joinRound,
      played: 0, wins: 0, losses: 0, draws: 0, roundDiff: 0, points: 0, form: [],
    });
  }
  const used = new Set(seats.map((seat) => seat.id));
  opts.bots.forEach((bot, index) => {
    if (seats.length >= 16) return;
    const seat = emptySeat(bot, division, index, 'bot');
    if (used.has(seat.id)) return;
    used.add(seat.id);
    seats.push(seat);
  });
  // The day's cached table is the roster: seat its clubs, in its order, and let
  // this device's pool only fill in the seat data (cards, chemistry, coach) of a
  // club it already knows. A club without a row in the day's table sits out.
  // A partial roster is still the day's roster: its clubs are seated first and
  // this device's pool fills only the seats it does not name yet.
  const roster = opts.roster && opts.roster.length > 0 ? [...opts.roster] : null;
  if (roster) {
    const byId = new Map(seats.map((seat) => [seat.id, seat]));
    const pinned: LeagueTeam[] = [];
    const seated = new Set<string>();
    // Humans keep their seat first: a division that fell out of sync must never
    // drop a real manager because its cached table holds a stale extra bot.
    roster
      .sort((a, b) => Number(Boolean(b.userId)) - Number(Boolean(a.userId)) || a.clubId.localeCompare(b.clubId))
      .forEach((row) => {
        if (pinned.length >= 16 || seated.has(row.clubId)) return;
        seated.add(row.clubId);
        pinned.push(byId.get(row.clubId) ?? rosterSeat(row));
      });
    // A complete 16-club day roster is locked: no extra manager or registry
    // club can replace one of its seats mid-day. Only a short cached table may
    // be completed from the current manager seats and local pool.
    if (pinned.length < 16) {
      seats
        .filter((seat) => seat.kind !== 'bot')
        .forEach((seat) => {
          if (seated.has(seat.id)) return;
          const lastBot = pinned.map((row) => row.kind === 'bot').lastIndexOf(true);
          if (pinned.length >= 16 && lastBot >= 0) {
            seated.delete(pinned[lastBot].id);
            pinned.splice(lastBot, 1);
          }
          if (pinned.length >= 16) return;
          seated.add(seat.id);
          pinned.push(seat);
        });
    }
    // A cached table that is still short a seat is completed from this device's
    // pool; the next sync writes the full 16 back to the shared record.
    if (pinned.length < 16) {
      seats.forEach((seat) => {
        if (pinned.length >= 16 || seated.has(seat.id)) return;
        seated.add(seat.id);
        pinned.push(seat);
      });
    }
    return pinned.slice(0, 16);
  }
  return seats.slice(0, 16);
}

/**
 * Keep only the cached roster rows whose club still belongs to this division.
 * A club that changed division mid-day leaves a stale row under its old
 * division; that row must never seat it in both divisions.
 */
export const filterRosterForDivision = (
  roster: SharedStanding[] | null | undefined,
  division: number,
  currentDivision: Map<string, number>,
): SharedStanding[] | null => {
  if (!roster) return null;
  const kept = roster.filter((row) => {
    const current = currentDivision.get(row.clubId);
    return current === undefined || current === division;
  });
  return kept.length > 0 ? kept : null;
};

/** A fixture only belongs to a division while both of its clubs do. */
export const fixtureBelongsToDivision = (
  fixture: LockedFixture,
  division: number,
  currentDivision: Map<string, number>,
): boolean => {
  const home = currentDivision.get(fixture.homeId);
  const away = currentDivision.get(fixture.awayId);
  return (home === undefined || home === division) && (away === undefined || away === division);
};

/**
 * The division each club belongs to for today's fixture plan.
 *
 * The day's persisted 16-club tables are the roster: a club listed in one of
 * them plays in that division for the whole day. Local AI seats, the canonical
 * registry and manager seats only fill in clubs that no cached table names.
 * Without the roster step, a stale local division made `lockCompletedRounds`
 * treat one of today's own fixtures as a mid-day move and delete it through
 * `move_club_league_rounds`.
 */
export const dayClubDivisions = (opts: {
  rosters: Map<number, SharedStanding[]>;
  botsByDivision: BotSeat[][];
  managers: ManagerSeat[];
  own?: { userId: string; division: number } | null;
  canonicalBots?: Record<string, number> | null;
}): Map<string, number> => {
  const currentDivision = new Map<string, number>();
  // Divisions with a complete persisted 16-club table are closed rosters.
  // Neither the canonical registry nor local seats may add, drop or move a club
  // there. A club that the registry places in such a division but the roster
  // does not name is excluded (-1), so a stale fixture for it never counts.
  const completeRosters = new Map<number, Set<string>>();
  opts.rosters.forEach((rows, division) => {
    if (rows.length < 16) return;
    const ids = new Set<string>();
    rows.forEach((row) => {
      ids.add(row.clubId);
      if (row.userId) ids.add(`online-${row.userId}`);
    });
    completeRosters.set(clampDivision(division), ids);
  });
  opts.botsByDivision.forEach((bots, division) => {
    const seats = clampDivision(division);
    bots.forEach((bot) => currentDivision.set(bot.id, seats));
  });
  if (opts.canonicalBots) {
    Object.entries(opts.canonicalBots).forEach(([clubId, division]) => {
      const target = clampDivision(division);
      const complete = completeRosters.get(target);
      currentDivision.set(clubId, complete && !complete.has(clubId) ? -1 : target);
    });
  }
  opts.managers.forEach((manager) => currentDivision.set(`online-${manager.userId}`, clampDivision(manager.division)));
  if (opts.own) currentDivision.set(`online-${opts.own.userId}`, clampDivision(opts.own.division));
  // The day's roster wins over every inferred seat.
  opts.rosters.forEach((rows, division) => {
    const target = clampDivision(division);
    rows.forEach((row) => {
      currentDivision.set(row.clubId, target);
      if (row.userId) currentDivision.set(`online-${row.userId}`, target);
    });
  });
  // Anything still pointing at a complete division without being named in its
  // roster sits out that division instead of letting its stale fixture count.
  completeRosters.forEach((ids, division) => {
    [...currentDivision.entries()].forEach(([clubId, seat]) => {
      if (seat === division && !ids.has(clubId)) currentDivision.set(clubId, -1);
    });
  });
  return currentDivision;
};

/** Groups locked fixtures by division, so one read feeds all 15 tables. */
const groupLockedFixtures = (fixtures: LockedFixture[]): Map<number, LockedFixture[]> => {
  const groups = new Map<number, LockedFixture[]>();
  fixtures.forEach((fixture) => {
    const group = groups.get(fixture.division);
    if (group) group.push(fixture); else groups.set(fixture.division, [fixture]);
  });
  return groups;
};

const seatManagerName = (opts: { managers: ManagerSeat[]; own?: OwnSeat | null }): Map<string, string> => {
  const names = new Map<string, string>();
  opts.managers.forEach((manager) => names.set(`online-${manager.userId}`, manager.managerName));
  if (opts.own) names.set(`online-${opts.own.userId}`, opts.own.managerName);
  return names;
};

/** True when a standings row belongs to a real manager, not an AI club. */
export const isHumanStanding = (row: SharedStanding): boolean =>
  Boolean(row.userId) || row.kind !== 'bot' || row.clubId.startsWith('online-');

/** Number of recorded fixtures each club has in the supplied fixture list. */
export const recordedPlayedByClub = (fixtures: Iterable<LeagueFixture>): Map<string, number> => {
  const counts = new Map<string, number>();
  const seen = new Set<string>();
  const add = (clubId: string, round: number): void => {
    const key = `${round}|${clubId}`;
    if (seen.has(key)) return;
    seen.add(key);
    counts.set(clubId, (counts.get(clubId) ?? 0) + 1);
  };
  for (const fixture of fixtures) {
    add(fixture.homeId, fixture.round);
    add(fixture.awayId, fixture.round);
  }
  return counts;
};

/**
 * A human row is safe to persist only when its played count matches the
 * recorded fixtures and its W/D/L and points add up.
 */
export const humanStandingMatchesFixtures = (row: SharedStanding, expectedPlayed: number): boolean =>
  !isHumanStanding(row) || (
    row.played === expectedPlayed
    && row.played === row.wins + row.losses + row.draws
    && row.points === row.wins * 3 + row.draws
  );

/**
 * Build one division's canonical 16-club table. Every fixture comes from the
 * OVR-weighted engine the first time it is played and from the locked
 * `league_rounds` record afterwards, so completed rounds can never be re-rolled
 * by a later card upgrade.
 */
export function buildDivisionStandings(opts: {
  division: number;
  dayKey: string;
  round: number;
  bots: BotSeat[];
  managers: ManagerSeat[];
  own?: OwnSeat | null;
  /** Season the rows belong to (the manager's live `league.season`). */
  season?: number;
  /** Results Supabase already locked for this division. */
  locked?: FixtureLookup;
  /** Exact fixtures recorded for this division day, replayed as-is. */
  lockedFixtures?: LeagueFixture[];
  /** The division's persisted 16 clubs for this league day (see `divisionSeats`). */
  roster?: SharedStanding[] | null;
  /**
   * The exact 16 seats the rounds of this day were locked with. When supplied
   * they are reused instead of re-picking the roster, so the table can never
   * rank a different 16 clubs than the fixtures it is replayed from.
   */
  seats?: LeagueTeam[] | null;
  /** First round that counts; a reset day starts at this round (default 0). */
  fromRound?: number;
}): SharedStanding[] {
  const division = clampDivision(opts.division);
  const season = clampSeason(opts.season);
  const seats = opts.seats && opts.seats.length ? opts.seats : divisionSeats(opts);
  const managerNames = seatManagerName(opts);
  // Every seat publishes the manager name it was seated with, including a club
  // seated straight from the day's cached row.
  seats.forEach((seat) => {
    if (seat.manager) managerNames.set(seat.id, seat.manager);
  });
  // One seeded, strictly paired schedule for the whole division. Every round
  // pairs all 16 seats exactly once, so total wins equal total losses and every
  // 12:12 draw is shared by the two opposing clubs. Stored per-seat records are
  // never patched in: a filled-in seat used to re-roll and unbalance the table.
  const table = simulateLeagueTable(seats, opts.round, opts.dayKey, division, season, opts.locked, opts.lockedFixtures, opts.fromRound ?? 0);
  return table
    .map((team) => rowFromTeam(team, division, opts.dayKey, managerNames.get(team.id) ?? (team.userId ? '' : 'AI MANAGER'), season))
    .map((row) => (row.managerName ? row : { ...row, managerName: 'MANAGER' }));
}

/** A plain stored payload (a `save_data` snapshot, a saved team, ...). */
const recordOf = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;

/** The defaults a trigger-created profile row carries before the club is saved. */
const PLACEHOLDER_CLUB = /^(your club|new club|таны клуб)$/i;
const PLACEHOLDER_MANAGER = /^(manager|new manager|ai manager)$/i;

/**
 * The club identity a manager publishes inside their full `save_data` snapshot.
 *
 * `profiles` rows are created by the sign-up trigger with the default
 * "YOUR CLUB / NEW MANAGER" columns, and some installs only ever receive the
 * real club, crest and division through the snapshot, so the leaderboard reads
 * both instead of dropping or mislabelling those clubs.
 */
const savedIdentity = (value: unknown): { clubName?: string; managerName?: string; emblem?: string; division?: number; ovr?: number } => {
  const save = recordOf(value);
  if (!save) return {};
  const profile = recordOf(save.profile);
  const league = recordOf(save.league);
  const ownSeat = (Array.isArray(league?.teams) ? league.teams : [])
    .map((team) => recordOf(team))
    .find((team) => team?.id === 'user');
  const asText = (candidate: unknown): string | undefined => (typeof candidate === 'string' && candidate.trim() ? candidate.trim() : undefined);
  const asNumber = (candidate: unknown): number | undefined => (typeof candidate === 'number' && Number.isFinite(candidate) ? Math.round(candidate) : undefined);
  return {
    clubName: asText(profile?.teamName),
    managerName: asText(profile?.nickname),
    emblem: asText(profile?.emblem),
    division: asNumber(league?.division),
    ovr: asNumber(ownSeat?.ovr),
  };
};

/** A published club name wins over an empty column or the trigger's default. */
const clubNameOf = (column: unknown, saved?: string): string => {
  const value = text(column);
  return value && !PLACEHOLDER_CLUB.test(value) ? value : saved || value || 'NEW CLUB';
};

const managerNameOf = (column: unknown, saved?: string): string => {
  const value = text(column);
  return value && !PLACEHOLDER_MANAGER.test(value) ? value : saved || value || 'MANAGER';
};

/**
 * One stored `league_standings` row per club for the leaderboard.
 *
 * A row of the club's current division is preferred. When it has none (a row
 * left in an old division after a move), the freshest stored row is used
 * anyway, with the current division stamped on it: the leaderboard must never
 * fall back to the 0/0/0 registry defaults while a record exists.
 */
export const selectLeaderboardStandings = (
  rows: SharedStanding[],
  currentDivision: Map<string, number>,
): Map<string, SharedStanding> => {
  const grouped = new Map<string, SharedStanding[]>();
  rows.forEach((row) => {
    if (!row.userId) return;
    const group = grouped.get(row.userId);
    if (group) group.push(row); else grouped.set(row.userId, [row]);
  });
  const selected = new Map<string, SharedStanding>();
  grouped.forEach((clubRows, userId) => {
    const current = currentDivision.get(userId);
    const byNewest = [...clubRows].sort((a, b) => (b.updatedAt - a.updatedAt) || (b.division - a.division));
    const stored = (current === undefined ? undefined : byNewest.find((row) => row.division === current)) ?? byNewest[0];
    if (!stored) return;
    selected.set(userId, current !== undefined && stored.division !== current
      ? { ...stored, division: current }
      : stored);
  });
  return selected;
};

const leaderboardRowHasRecord = (row: TopClubRow): boolean =>
  row.wins + row.draws + row.losses + row.points !== 0 || row.roundDiff !== 0;
const leaderboardRowPlayed = (row: TopClubRow): number => row.wins + row.draws + row.losses;

/**
 * Decides which leaderboard snapshot stays on screen.
 *
 * `fetchGlobalClubs` hands over the registry first (every record 0/0/0) and
 * the canonical Division Standings rows later. Locking the first snapshot hid
 * every real record, so a later snapshot replaces it as soon as it is more
 * complete (a club has a real record or more played rounds). An empty snapshot
 * never wipes a loaded board, and a club with a real record never drops back
 * to 0/0/0.
 */
export const chooseLeaderboardSnapshot = (
  current: TopClubRow[] | null,
  incoming: TopClubRow[],
): TopClubRow[] => {
  if (!current || !current.length) return incoming;
  if (!incoming.length) return current;
  const known = new Map(current.map((row) => [row.userId, row]));
  if (incoming.some((row) => {
    const previous = known.get(row.userId);
    return Boolean(previous) && leaderboardRowHasRecord(previous as TopClubRow) && !leaderboardRowHasRecord(row);
  })) return current;
  const richer = incoming.some((row) => {
    const previous = known.get(row.userId);
    if (!previous) return true;
    return (leaderboardRowHasRecord(row) && !leaderboardRowHasRecord(previous))
      || leaderboardRowPlayed(row) > leaderboardRowPlayed(previous);
  });
  if (richer) return incoming;
  // Same completeness: keep a newer snapshot (fresh OVR or name) only when it
  // still lists every club the board already has.
  const keepsAll = current.every((row) => incoming.some((next) => next.userId === row.userId));
  return keepsAll ? incoming : current;
};

/** Optional inputs of the Global Top Clubs registry read. */
export type GlobalClubsOptions = {
  /**
   * The signed-in manager's own club, listed even before its row is readable.
   * `strength` is the same effective strength (cards + chemistry + coach) its
   * Division Standings seat is built with, so a recomputed fallback row can
   * never disagree with the persisted one.
   */
  self?: {
    userId: string; clubName: string; managerName: string; division: number; ovr: number;
    strength?: number; joinRound?: number;
  } | null;
  /** Handed every registered club as soon as the registry reads finish. */
  onRegistry?: (rows: TopClubRow[]) => void;
  /** Live season whose canonical rows are read (defaults to the opener). */
  season?: number;
};

export const standingsService = {
  /** True when the shared standings table is in use. */
  get isRemote(): boolean { return isSupabaseConfigured; },

  /**
   * Every real manager seat, across all divisions, from `league_teams`.
   *
   * Each seat's rating is replaced by the club's true Team OVR and effective
   * strength (`registerClubRatings`) before it is used, so a stored 50
   * placeholder can never decide a fixture or appear in either table.
   */
  async fetchManagers(): Promise<ManagerSeat[]> {
    const client = getSupabase();
    if (!client) return [];
    const selects = [
      'user_id, club_name, division, squad_ovr, wins, losses, round_diff, points, profiles(manager_name)',
      'user_id, club_name, division, squad_ovr, wins, losses, round_diff, points',
    ];
    for (const columns of selects) {
      try {
        const { data, error } = await deadlined(
          client.from('league_teams').select(columns).limit(500)
            .then((response) => response as { data: LeagueSeatRow[] | null; error: unknown }),
          { data: null, error: TIMEOUT_ERROR },
        );
        if (error) throw error;
        const seats = ((data ?? []) as LeagueSeatRow[])
          .flatMap((raw) => {
            const userId = text(raw.user_id);
            if (!userId) return [];
            const clubName = text(raw.club_name, 'NEW CLUB');
            const managerName = embeddedManager(raw);
            if (PLACEHOLDER_CLUB.test(clubName) || PLACEHOLDER_MANAGER.test(managerName)) return [];
            return [{
              userId,
              clubName,
              managerName,
              division: clampDivision(raw.division),
              squadOvr: int(raw.squad_ovr, 50) || 50,
              wins: int(raw.wins),
              losses: int(raw.losses),
              draws: drawsFromRecord(raw.points, raw.wins),
              roundDiff: typeof raw.round_diff === 'number' ? Math.floor(raw.round_diff) : 0,
              points: int(raw.points),
            }];
          });
        return withClubRatings(seats);
      } catch (error) {
        report('[league_standings] Could not load the division managers.', error);
      }
    }
    return [];
  },

  /** The canonical table of one division for the current league day. */
  async fetchDivision(division: number, opts: { season?: number; dayKey?: string } = {}): Promise<SharedStanding[]> {
    const client = getSupabase();
    if (!client) return [];
    const season = clampSeason(opts.season);
    const dayKey = opts.dayKey ?? leagueDayKey();
    try {
      const { data, error } = await deadlined(
        client
          .from(TABLE)
          .select(COLUMNS)
          .eq('season', season)
          .eq('day_key', dayKey)
          .eq('division', clampDivision(division))
          .order('points', { ascending: false })
          .order('round_diff', { ascending: false })
          .order('wins', { ascending: false })
          .limit(32)
          .then((response) => response as { data: StandingDbRow[] | null; error: unknown }),
        { data: null, error: TIMEOUT_ERROR },
      );
      if (error) throw error;
      return ((data ?? []) as StandingDbRow[]).flatMap((raw) => {
        const row = standingFromDb(raw);
        return row ? [row] : [];
      });
    } catch (error) {
      report('[league_standings] Could not load the shared division table. Did you run supabase/season-one-standings.sql?', error);
      return [];
    }
  },

  /**
   * Every cached 16-club table of one league day, grouped by division.
   *
   * This is the day's one roster record: whichever client synced the division
   * first wrote its 16 clubs, and `sync_league_standings` keeps exactly those
   * rows (a complete payload replaces a division's cached table wholesale).
   * Reading it before any recompute is what lets every manager watch the same
   * 16 clubs for the whole day instead of each device's own AI ladder.
   */
  async fetchDayTables(dayKey = leagueDayKey(), season = INITIAL_SEASON): Promise<Map<number, SharedStanding[]>> {
    const client = getSupabase();
    const tables = new Map<number, SharedStanding[]>();
    if (!client) return tables;
    try {
      const { data, error } = await deadlined(
        client
          .from(TABLE)
          .select(COLUMNS)
          .eq('season', clampSeason(season))
          .eq('day_key', dayKey)
          .order('division', { ascending: true })
          .order('points', { ascending: false })
          .order('round_diff', { ascending: false })
          .order('wins', { ascending: false })
          .limit(600)
          .then((response) => response as { data: StandingDbRow[] | null; error: unknown }),
        { data: null, error: TIMEOUT_ERROR },
      );
      if (error) throw error;
      ((data ?? []) as StandingDbRow[]).forEach((raw) => {
        const row = standingFromDb(raw);
        if (!row) return;
        const group = tables.get(row.division);
        if (group) group.push(row); else tables.set(row.division, [row]);
      });
    } catch (error) {
      report('[league_standings] Could not read today’s 16-club rosters.', error);
    }
    return tables;
  },

  /**
   * The day's reset markers: division → first round that counts.
   *
   * A reset day (supabase/league-day-2026-12-15-div7-reset.sql) starts at a
   * later round: the client must not generate or lock any earlier round for
   * that division. Other days/divisions have no marker and start at round 0.
   */
  async fetchDayResets(dayKey = leagueDayKey(), season = INITIAL_SEASON): Promise<Map<number, number>> {
    const client = getSupabase();
    const resets = new Map<number, number>();
    if (!client) return resets;
    try {
      const { data, error } = await deadlined(
        client
          .from(DAY_RESET_TABLE)
          .select('division, from_round')
          .eq('season', clampSeason(season))
          .eq('day_key', dayKey)
          .then((response) => response as { data: Array<{ division?: number | null; from_round?: number | null }> | null; error: unknown }),
        { data: null, error: TIMEOUT_ERROR },
      );
      if (error) throw error;
      (data ?? []).forEach((row) => {
        const division = clampDivision(row.division);
        const fromRound = Math.max(0, Math.min(SLOTS_PER_DAY, Math.floor(Number(row.from_round) || 0)));
        if (fromRound > 0) resets.set(division, fromRound);
      });
    } catch (error) {
      // Table not installed yet: every division keeps starting at round 0.
      reportReset('[league_day_resets] Could not read the day reset markers. Did you run supabase/league-day-2026-12-15-div7-reset.sql?', error);
    }
    return resets;
  },

  /**
   * The completed :30 fixtures Supabase already locked for a league day.
   *
   * A locked fixture is the permanent record of that round: it is replayed
   * exactly as stored, so a later card upgrade can never rewrite a played round.
   * Pass a division to read just that table, or read the whole day at once.
   */
  async fetchLockedFixtures(dayKey = leagueDayKey(), division?: number, season = INITIAL_SEASON): Promise<LockedFixture[]> {
    const client = getSupabase();
    if (!client) return [];
    try {
      const rows = await fetchAllPages<RoundDbRow>(async (from, to) => {
        let query = client
          .from(ROUND_TABLE)
          .select(ROUND_COLUMNS)
          .eq('season', clampSeason(season))
          .eq('day_key', dayKey);
        if (division !== undefined) query = query.eq('division', clampDivision(division));
        const { data, error } = await deadlined(
          query
            .order('division', { ascending: true })
            .order('round', { ascending: true })
            .order('home_id', { ascending: true })
            .order('away_id', { ascending: true })
            .range(from, to)
            .then((response) => response as { data: RoundDbRow[] | null; error: unknown }),
          { data: null, error: TIMEOUT_ERROR },
        );
        if (error) throw error;
        return (data ?? []) as RoundDbRow[];
      }, 1000);
      return rows.flatMap((raw) => {
        const homeId = text(raw.home_id);
        const awayId = text(raw.away_id);
        if (!homeId || !awayId) return [];
        return [{
          division: division ?? clampDivision(raw.division),
          round: int(raw.round),
          homeId,
          awayId,
          homeScore: int(raw.home_score),
          awayScore: int(raw.away_score),
        }];
      });
    } catch (error) {
      report('[league_rounds] Could not load the locked fixtures. Did you run supabase/league-round-lock.sql?', error);
      return [];
    }
  },

  /**
   * Every locked `league_rounds` fixture of one club in a season, newest first.
   *
   * The Profile match history reads this so auto-simulated league rounds count
   * as finished matches too. A missing table or a failed read returns no rows.
   */
  async fetchClubLockedFixtures(clubId: string, season = INITIAL_SEASON): Promise<SeasonLockedFixture[]> {
    const client = getSupabase();
    if (!client || !clubId || !/^[A-Za-z0-9_-]+$/.test(clubId)) return [];
    try {
      const { data, error } = await deadlined(
        client
          .from(ROUND_TABLE)
          .select(ROUND_COLUMNS)
          .eq('season', clampSeason(season))
          .or(`home_id.eq.${clubId},away_id.eq.${clubId}`)
          .order('day_key', { ascending: false })
          .order('round', { ascending: false })
          .limit(400)
          .then((response) => response as { data: RoundDbRow[] | null; error: unknown }),
        { data: null, error: TIMEOUT_ERROR },
      );
      if (error) throw error;
      return ((data ?? []) as RoundDbRow[]).flatMap((raw) => {
        const homeId = text(raw.home_id);
        const awayId = text(raw.away_id);
        const dayKey = text(raw.day_key);
        if (!homeId || !awayId || !dayKey) return [];
        return [{
          dayKey,
          division: clampDivision(raw.division),
          round: int(raw.round),
          homeId,
          awayId,
          homeScore: int(raw.home_score),
          awayScore: int(raw.away_score),
        }];
      });
    } catch (error) {
      report('[league_rounds] Could not load the club fixtures.', error);
      return [];
    }
  },

  /**
   * Fetches the server-authoritative replay of one human league fixture.
   *
   * Calls the `league-round-replay` Edge Function: it verifies the JWT and
   * fixture membership, returns the stored replay if one exists, otherwise runs
   * the shared headless engine once and persists it atomically. No local
   * fallback: callers must retry or show the error.
   */
  async requestLeagueRoundReplay(input: LeagueReplayRequest): Promise<LeagueReplayResponse> {
    const client = getSupabase();
    if (!client) throw new Error('Supabase is not configured.');
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('The league replay server did not answer in time.')), 20000);
    });
    try {
      const response = await Promise.race([
        client.functions.invoke('league-round-replay', { body: input }) as unknown as Promise<{ data: unknown; error: unknown }>,
        timeout,
      ]);
      const payload = response.data as (Partial<LeagueReplayResponse> & { error?: { message?: string; code?: string } }) | null;
      if (response.error || !payload || payload.ok !== true) {
        const message = payload?.error?.message
          || (response.error as { message?: string } | null)?.message
          || 'The league replay server rejected the request.';
        throw new Error(message);
      }
      const rounds = payload.rounds as LeagueReplayResponse['rounds'] | undefined;
      if (!Array.isArray(rounds) || rounds.length === 0) {
        throw new Error('The league replay server returned an empty replay.');
      }
      const homeScore = Number(payload.homeScore);
      const awayScore = Number(payload.awayScore);
      if (!Number.isFinite(homeScore) || !Number.isFinite(awayScore)) {
        throw new Error('The league replay server returned an invalid final score.');
      }
      for (let index = 0; index < rounds.length; index += 1) {
        const entry = rounds[index];
        if (!entry || entry.round !== index + 1) {
          throw new Error('The league replay server returned an incomplete round list.');
        }
      }
      const last = rounds[rounds.length - 1];
      if (!last || !last.score || Number(last.score.home) !== homeScore || Number(last.score.away) !== awayScore) {
        throw new Error('The league replay final score does not match its rounds.');
      }
      if (!Number.isFinite(Number(payload.seed)) || !payload.kda || !Array.isArray(payload.kda.home) || !Array.isArray(payload.kda.away)) {
        throw new Error('The league replay server returned incomplete replay data.');
      }
      return payload as LeagueReplayResponse;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  },

  /** Loads every missing human fixture replay, then lets the caller re-lock. */
  async ensureHumanReplays(
    replayNeeded: LockedFixture[],
    opts: { season: number; dayKey: string },
  ): Promise<void> {
    if (!replayNeeded.length) return;
    await Promise.all(replayNeeded.map(async (fixture) => {
      try {
        await this.requestLeagueRoundReplay({
          season: opts.season,
          dayKey: opts.dayKey,
          division: fixture.division,
          round: fixture.round,
          homeId: fixture.homeId,
          awayId: fixture.awayId,
        });
      } catch (error) {
        report('[league_rounds] Could not load the server replay for a human fixture.', error);
      }
    }));
  },

  /**
   * Writes every elapsed :30 fixture that is not locked yet, once, with the
   * OVR-weighted engine of this moment, and returns every locked fixture of the
   * day (recorded + just computed).
   *
   * This is the single place a past round is created: from then on the same
   * fixture is replayed from `league_rounds` in every view, so upgrading a card
   * can only change rounds that have not been played yet. The write is
   * insert-only, so two clients can never rewrite each other's rounds.
   */
  async lockCompletedRounds(opts: {
    botsByDivision: BotSeat[][];
    own?: OwnSeat | null;
    managers?: ManagerSeat[];
    now?: number;
    /** Season the completed rounds belong to. */
    season?: number;
  }): Promise<{ ok: boolean; fixtures: LockedFixture[]; added: number; seats: Map<number, LeagueTeam[]>; resets: Map<number, number>; replayNeeded: LockedFixture[] }> {
    const client = getSupabase();
    const now = opts.now ?? Date.now();
    const dayKey = leagueDayKey(now);
    if (!client) return { ok: false, fixtures: [], added: 0, seats: new Map(), resets: new Map(), replayNeeded: [] };
    const season = clampSeason(opts.season);
    const round = leagueRoundsElapsed(now);
    const managers = opts.managers ?? await this.fetchManagers();
    const rawLocked = await this.fetchLockedFixtures(dayKey, undefined, season);
    // This day's 16 clubs per division, read once. Both the fixture lock below
    // and the caller's table rebuild seat exactly these clubs, so a round is
    // never computed against a roster another manager does not see.
    const rosters = await this.fetchDayTables(dayKey, season);
    // A reset day/division starts at its marker round; no earlier round is
    // generated or locked for it.
    const resets = await this.fetchDayResets(dayKey, season);
    const ownDivision = opts.own ? clampDivision(opts.own.division) : -1;
    // A day with no recorded 16-club table yet is the day the closed day's
    // promotion/relegation takes effect: ranks 1–3 climb, 14–16 drop, everyone
    // else stays. Seat the AI clubs where the server's `finalize_league_day`
    // put them, so the first client to write tomorrow's record writes the same
    // three-up / three-down 16 clubs every manager then reads — never whatever
    // its own local AI ladder happened to roll overnight.
    const flatBots = opts.botsByDivision.flat();
    const needsRoster = Array.from({ length: 15 }, (_, division) => division)
      .some((division) => (rosters.get(division)?.length ?? 0) < 16);
    const canonical = needsRoster && flatBots.length ? await this.fetchClubDivisions(season) : null;
    // `day_key` is the closed day that last wrote a club's destination. It can
    // be older than yesterday when no club moved, so an old date does not make
    // the registry stale: it is still the server's latest canonical layout.
    const canonicalClubs = canonical?.clubs ?? [];
    const canonicalBots = canonical && canonicalClubs.length && Object.keys(canonical.divisions).length
      ? canonical.divisions
      : null;
    const registryByDivision = new Map<number, ClubDivisionClub[]>();
    canonicalClubs.forEach((club) => {
      const group = registryByDivision.get(club.division);
      if (group) group.push(club); else registryByDivision.set(club.division, [club]);
    });
    const localBotById = new Map(flatBots.map((bot) => [bot.id, bot]));
    const localBotByName = new Map(flatBots.map((bot) => [bot.name.trim().toLowerCase(), bot]));
    /**
     * The division's day roster. When the cached table is short of 16 clubs,
     * the canonical registry (`league_club_divisions`) supplies the full club
     * list: every registered club enters the day (for example a registered
     * club that the local AI pool does not hold), so the division always plays
     * with its complete 16-club list instead of discarding a short table.
     */
    const rosterFor = (division: number): SharedStanding[] | null => {
      const cached = rosters.get(division) ?? [];
      // A complete day roster is authoritative: the canonical registry is never
      // mixed into it, so a 17-club registry cannot change today's 16 clubs.
      if (cached.length >= 16) return cached.slice(0, 16);
      const registry = [...(registryByDivision.get(division) ?? [])].sort((a, b) =>
        (b.dayKey ?? '').localeCompare(a.dayKey ?? '')
        || Number(Boolean(b.userId)) - Number(Boolean(a.userId))
        || a.clubId.localeCompare(b.clubId));
      if (!registry.length && !managers.some((manager) => manager.division === division) && !(opts.own && ownDivision === division)) {
        return cached.length ? cached : null;
      }
      const out: SharedStanding[] = [];
      const seen = new Set<string>();
      const add = (row: SharedStanding): void => {
        if (out.length >= 16 || seen.has(row.clubId)) return;
        seen.add(row.clubId);
        out.push(row);
      };
      cached.slice(0, 16).forEach(add);
      const emptyRow = (clubId: string, userId: string | null, clubName: string, managerName: string, kind: TeamKind, ovr: number): SharedStanding => ({
        season, dayKey, division, clubId, userId, clubName, managerName, kind,
        ovr: Math.max(1, Math.min(99, Math.round(ovr) || 50)),
        played: 0, wins: 0, draws: 0, losses: 0, roundDiff: 0, points: 0, form: [], updatedAt: 0,
      });
      // Real managers registered in this division are always seated in a new /
      // short day roster, so a club that joined after today's 16-club roster
      // was locked enters the very next league day instead of being left out by
      // stale registry bots.
      managers.filter((manager) => manager.division === division).forEach((manager) => {
        const clubId = `online-${manager.userId}`;
        if (seen.has(clubId)) return;
        add(emptyRow(clubId, manager.userId, manager.clubName, manager.managerName, 'human', manager.squadOvr));
      });
      if (opts.own && ownDivision === division) {
        const clubId = `online-${opts.own.userId}`;
        if (!seen.has(clubId)) add(emptyRow(clubId, opts.own.userId, opts.own.clubName, opts.own.managerName, 'player', opts.own.ovr));
      }
      registry.forEach((club) => {
        if (seen.has(club.clubId)) return;
        const local = localBotById.get(club.clubId) ?? localBotByName.get(club.clubName.trim().toLowerCase());
        const manager = club.kind !== 'bot'
          ? managers.find((entry) => entry.userId === club.userId || `online-${entry.userId}` === club.clubId)
          : undefined;
        const userId = club.userId ?? (club.clubId.startsWith('online-') ? club.clubId.slice('online-'.length) : null);
        add(emptyRow(
          club.clubId,
          userId,
          club.clubName || local?.name || manager?.clubName || 'CLUB',
          manager?.managerName || (club.kind === 'bot' ? 'AI MANAGER' : 'MANAGER'),
          club.kind,
          local?.ovr ?? manager?.squadOvr ?? 50,
        ));
      });
      return out.length ? out.slice(0, 16) : (cached.length ? cached : null);
    };
    const botsFor = (division: number): BotSeat[] => {
      const local = opts.botsByDivision[division] ?? [];
      if (!canonicalBots) return local;
      const byId = new Map<string, BotSeat>();
      flatBots.forEach((bot) => { if (canonicalBots[bot.id] === division) byId.set(bot.id, bot); });
      // A club the registry does not place today keeps the seat it has locally,
      // so an install without the finalize pass is never short of 16 clubs.
      local.forEach((bot) => { if (canonicalBots[bot.id] === undefined) byId.set(bot.id, bot); });
      return byId.size ? [...byId.values()] : local;
    };
    // A club has exactly one current division. Today's persisted rosters come
    // first (see `dayClubDivisions`), so a stale local/ladder seat can never
    // mark a fixture of today's own 16-club table as a mid-day move.
    const currentDivision = dayClubDivisions({
      rosters,
      botsByDivision: opts.botsByDivision,
      managers,
      own: opts.own ? { userId: opts.own.userId, division: ownDivision } : null,
      canonicalBots,
    });
    // A club that changed division leaves its earlier fixtures under the old
    // division. `league_rounds` is insert-only for clients and the server-only
    // `move_club_league_rounds` cleanup is no longer called from here: division
    // changes belong to `finalize_league_day`. Stale rows stay in the table and
    // every table below ignores them through `fixtureBelongsToDivision`; a
    // stale row never adds a fixture or a result to the club's current division.
    const lockedByDivision = new Map<number, LockedFixture[]>();
    // Any round that already has a row in `league_rounds` is recorded and must
    // stay frozen, even if that row was later filtered out as a stale division
    // row. Only a round with no row at all is generated from the current seats.
    const recordedRoundsByDivision = new Map<number, Set<number>>();
    rawLocked.forEach((fixture) => {
      // A round before the division's reset marker never counts.
      if (fixture.round < (resets.get(fixture.division) ?? 0)) return;
      const rounds = recordedRoundsByDivision.get(fixture.division);
      if (rounds) rounds.add(fixture.round); else recordedRoundsByDivision.set(fixture.division, new Set([fixture.round]));
      if (!fixtureBelongsToDivision(fixture, fixture.division, currentDivision)) return;
      const group = lockedByDivision.get(fixture.division);
      if (group) group.push(fixture); else lockedByDivision.set(fixture.division, [fixture]);
    });
    const seatsByDivision = new Map<number, LeagueTeam[]>();
    const usableByDivision = new Map<number, LockedFixture[]>();
    const added: LockedFixture[] = [];
    const replayNeeded: LockedFixture[] = [];
    let ok = true;
    for (let division = 0; division < 15; division += 1) {
      const fromRound = resets.get(division) ?? 0;
      const dayRoster = rosterFor(division);
      const seats = divisionSeats({
        division,
        bots: botsFor(division),
        managers: managers.filter((manager) => manager.division === division && manager.userId !== opts.own?.userId),
        own: opts.own && ownDivision === division ? opts.own : null,
        roster: filterRosterForDivision(dayRoster, division, currentDivision),
      });
      // The seats of every division are handed back so the caller builds its
      // table from exactly the clubs these rounds are locked with.
      seatsByDivision.set(division, seats);
      if (round <= 0) {
        usableByDivision.set(division, []);
        continue;
      }
      const existing = lockedByDivision.get(division) ?? [];
      // A recorded round is frozen: keep every recorded fixture and add
      // nothing, even if the seat list changed mid-day or the round holds one
      // manually locked result. Only a round with no recorded fixture is
      // generated from the current seats.
      const plan = planLeagueRoundFixtures({
        teams: seats,
        round,
        dayKey,
        division,
        season,
        existing,
        frozenRounds: recordedRoundsByDivision.get(division),
        fromRound,
      });
      const humanClubIds = new Set(seats.filter((seat) => Boolean(seat.userId) || seat.kind !== 'bot').map((seat) => seat.id));
      const involvesHuman = (fixture: { homeId: string; awayId: string }): boolean =>
        humanClubIds.has(fixture.homeId) || humanClubIds.has(fixture.awayId);
      const recordedKeys = new Set<string>();
      existing.forEach((fixture) => {
        recordedKeys.add(`${fixture.round}|${fixture.homeId}|${fixture.awayId}`);
        recordedKeys.add(`${fixture.round}|${fixture.awayId}|${fixture.homeId}`);
      });
      const isRecorded = (fixture: { round: number; homeId: string; awayId: string }): boolean =>
        recordedKeys.has(`${fixture.round}|${fixture.homeId}|${fixture.awayId}`);
      const usable: LockedFixture[] = plan.fixtures
        .filter((fixture) => !involvesHuman(fixture) || isRecorded(fixture))
        .map((fixture) => ({ ...fixture, division }));
      const missing: LockedFixture[] = plan.missing
        .filter((fixture) => !involvesHuman(fixture))
        .map((fixture) => ({ ...fixture, division }));
      const ownSeat = opts.own && ownDivision === division
        ? seats.find((seat) => seat.userId === opts.own?.userId)
        : null;
      const ownClubId = ownSeat?.id ?? (opts.own && ownDivision === division ? `online-${opts.own.userId}` : null);
      if (ownClubId) {
        plan.missing.forEach((fixture) => {
          if (!involvesHuman(fixture) || isRecorded(fixture)) return;
          if (fixture.homeId !== ownClubId && fixture.awayId !== ownClubId) return;
          if (replayNeeded.some((entry) => entry.round === fixture.round && entry.homeId === fixture.homeId && entry.awayId === fixture.awayId)) return;
          replayNeeded.push({ ...fixture, division });
        });
      }
      if (missing.length) {
        added.push(...missing);
        if (!(await this.lockFixtures(missing, dayKey, season))) ok = false;
      }
      usableByDivision.set(division, usable);
    }
    return {
      ok,
      fixtures: [...usableByDivision.values()].flat(),
      added: added.length,
      seats: seatsByDivision,
      resets,
      replayNeeded,
    };
  },

  /**
   * Records the fixtures of newly completed rounds.
   *
   * Each (season, day, division, round) is sent as ONE call to the server
   * function `lock_league_round_fixtures`. The function takes an advisory lock
   * for that key, writes the full round only when the round has no row yet, and
   * rejects rounds before a day reset marker. Direct `league_rounds` INSERT is
   * revoked from clients (supabase/league-day-2026-12-15-div7-reset.sql), so an
   * old tab cannot write a round at all. If the function is not installed yet,
   * the old insert path is kept as a fallback during rollout.
   */
  async lockFixtures(rows: LockedFixture[], dayKey = leagueDayKey(), season = INITIAL_SEASON): Promise<boolean> {
    const client = getSupabase();
    if (!client || !rows.length) return false;
    // Human fixtures are written only by the server replay Edge Function.
    const safeRows = rows.filter((row) => !row.homeId.startsWith('online-') && !row.awayId.startsWith('online-'));
    if (!safeRows.length) return true;
    const seasonNumber = clampSeason(season);
    const groups = new Map<string, LockedFixture[]>();
    safeRows.forEach((row) => {
      const key = `${clampDivision(row.division)}|${row.round}`;
      const group = groups.get(key);
      if (group) group.push(row); else groups.set(key, [row]);
    });
    try {
      for (const group of groups.values()) {
        const division = clampDivision(group[0].division);
        const round = group[0].round;
        const fixtures = group.map((row) => ({
          home_id: row.homeId,
          away_id: row.awayId,
          home_score: row.homeScore,
          away_score: row.awayScore,
          engine: FIXTURE_ENGINE,
        }));
        const { data, error } = await deadlined<{ data: unknown; error: unknown }>(
          client.rpc(LOCK_ROUND_FUNCTION, {
            p_season: seasonNumber,
            p_day_key: dayKey,
            p_division: division,
            p_round: round,
            p_fixtures: fixtures,
          }).then((response) => ({ data: response.data, error: response.error })) as unknown as Promise<{ data: unknown; error: unknown }>,
          { data: null, error: TIMEOUT_ERROR },
          20000,
        );
        if (error) {
          const message = String((error as { message?: string }).message ?? error);
          const missing = (error as { code?: string }).code === 'PGRST202'
            || /could not find the function|does not exist/i.test(message);
          if (!missing) throw error;
          // Rollout fallback: the server lock function is not installed yet, so
          // the round is written directly as before. Once the SQL file is run,
          // this branch stops being reachable because direct INSERT is revoked.
          const payload = group.map((row) => ({
            season: seasonNumber,
            day_key: dayKey,
            division,
            round,
            home_id: row.homeId,
            away_id: row.awayId,
            home_score: row.homeScore,
            away_score: row.awayScore,
            engine: FIXTURE_ENGINE,
            locked_at: new Date().toISOString(),
          }));
          const fallback = await deadlined(
            client
              .from(ROUND_TABLE)
              .upsert(payload, { onConflict: 'season,day_key,division,round,home_id,away_id', ignoreDuplicates: true })
              .then((response) => response as { error: unknown }),
            { error: TIMEOUT_ERROR },
            20000,
          );
          if (fallback.error) throw fallback.error;
          continue;
        }
        const result = (Array.isArray(data) ? data[0] : data) as { ok?: boolean; reason?: string } | null;
        // A rejected round (e.g. before a day reset marker) is a server refusal;
        // the caller must not treat it as a written round.
        if (result?.ok === false) {
          console.warn('[league_rounds] Server rejected the round lock:', result.reason ?? 'rejected');
          return false;
        }
      }
      return true;
    } catch (error) {
      report('[league_rounds] Could not lock the completed rounds. Did you run supabase/league-day-2026-12-15-div7-reset.sql?', error);
      return false;
    }
  },

  /**
   * Freezes the score a manager actually played in the live arena for this :30.
   *
   * `league_rounds` is insert-only and first writer wins, and the hourly pass
   * locks every elapsed round from the deterministic engine. Without this call
   * the engine's score won the race, so a manager could watch a 13–9 win and
   * still be recorded as 9–13 — their own row (and the rival's) disagreed with
   * the match they just played. Writing the played score first makes the live
   * result the canonical one for both clubs.
   */
  async lockPlayedFixture(opts: {
    season?: number;
    dayKey?: string;
    division: number;
    round: number;
    /** Canonical `league_standings.club_id` of the home club. */
    homeId: string;
    awayId: string;
    homeScore: number;
    awayScore: number;
  }): Promise<boolean> {
    if (!opts.homeId || !opts.awayId || opts.homeId === opts.awayId) return false;
    const round = Math.max(0, Math.min(SLOTS_PER_DAY - 1, Math.floor(Number(opts.round) || 0)));
    const homeScore = Math.max(0, Math.min(13, Math.floor(Number(opts.homeScore) || 0)));
    const awayScore = Math.max(0, Math.min(13, Math.floor(Number(opts.awayScore) || 0)));
    // Only a finished MR12 map is a legal lock (13:x or a 12:12 draw), exactly
    // like the `league_rounds_score_shape` constraint in the SQL.
    const legal = (homeScore === 12 && awayScore === 12) || ((homeScore === 13 || awayScore === 13) && homeScore !== awayScore);
    if (!legal) return false;
    const dayKey = opts.dayKey ?? leagueDayKey();
    const division = clampDivision(opts.division);
    const client = getSupabase();
    if (!client) return false;
    // The server function `override_league_round_fixture` takes the same
    // advisory lock as the hourly lock pass and writes this one pairing under
    // `engine = 'live-played'`. A club may only play once in a round: a
    // different pairing already recorded for either club is refused.
    try {
      const { data, error } = await deadlined(
        client.rpc('override_league_round_fixture', {
          p_season: clampSeason(opts.season),
          p_day_key: dayKey,
          p_division: division,
          p_round: round,
          p_home_id: opts.homeId,
          p_away_id: opts.awayId,
          p_home_score: homeScore,
          p_away_score: awayScore,
        }) as unknown as Promise<{ data: unknown; error: unknown }>,
        { data: null, error: TIMEOUT_ERROR },
        15000,
      );
      if (error) throw error;
      const result = (Array.isArray(data) ? data[0] : data) as { ok?: boolean; reason?: string } | null;
      if (result?.ok !== true) {
        console.warn('[league_rounds] Server refused the live fixture override:', result?.reason ?? 'rejected');
        return false;
      }
      return true;
    } catch (error) {
      report('[league_rounds] Could not override the live league fixture. Did you run supabase/league-live-result-override.sql?', error);
      console.warn('[league_rounds] Could not override the live league fixture:', error);
      return false;
    }
  },

  /**
   * Writes a live 16-club division table back to `league_standings`, overwriting
   * any older or mismatched record for the same club (W/D/L, RD, points, OVR).
   *
   * This is the refresh both views run on load. The rows are exactly the
   * deterministic table Division Standings renders, so `Дэлхийн шилдэг клубүүд`
   * cannot show a stale `12/0/1` beside a live `9/1/4`. RLS cannot give a client
   * write access to another manager's row, so the overwrite goes through
   * `sync_league_standings` (supabase/league-standings-sync.sql). Until that
   * function is installed the write falls back to the AI rows and the caller's
   * own row — everything the client could always persist.
   */
  async persistDivisionTable(
    rows: SharedStanding[],
    ownUserId?: string | null,
    season?: number,
    currentDivisions?: Map<string, number>,
    lockedFixtures?: LockedFixture[],
  ): Promise<boolean> {
    const client = getSupabase();
    if (!client || !rows.length) return false;
    const seasonNumber = clampSeason(season ?? rows[0]?.season);
    // One row per club per day: a club has exactly one current division, so a
    // duplicate row in an old division is dropped (keeping the current seat's
    // row when known). The upsert also never touches the same row twice.
    const unique = new Map<string, SharedStanding>();
    rows.forEach((row) => {
      const key = `${row.season}|${row.dayKey}|${row.clubId}`;
      const existing = unique.get(key);
      if (!existing) { unique.set(key, row); return; }
      const wanted = currentDivisions?.get(row.clubId);
      if (wanted !== undefined && row.division === wanted && existing.division !== wanted) unique.set(key, row);
    });
    // Never write a stale/partial human row. The recorded fixtures are the
    // authority; a row whose played count does not match them is skipped.
    const expectedPlayed = lockedFixtures ? recordedPlayedByClub(lockedFixtures) : null;
    const safeRows = [...unique.values()].filter((row) => {
      if (!isHumanStanding(row)) return true;
      if (!expectedPlayed) return false;
      return humanStandingMatchesFixtures(row, expectedPlayed.get(row.clubId) ?? 0);
    });
    if (!safeRows.length) return false;
    const payload = safeRows.map(dbPayload);
    let serverError: unknown = null;
    try {
      const { error } = await deadlined(
        client.rpc(SYNC_FUNCTION, { p_rows: payload, p_season: seasonNumber })
          .then((response) => response as { error: unknown }),
        { error: TIMEOUT_ERROR },
        20000,
      );
      if (!error) return true;
      serverError = error;
    } catch (error) {
      serverError = error;
    }
    reportSync('[league_standings] Could not refresh the shared division table. Did you run supabase/league-standings-sync.sql?', serverError);
    // A roster-lock refusal is final: never bypass it through the direct upsert
    // fallback, which would rewrite AI rows outside the server guard.
    if (/ROSTER_LOCKED/.test(String((serverError as { message?: string } | null)?.message ?? serverError ?? ''))) return false;
    // Fallback: the AI rows plus the signed-in manager's own row are the only
    // rows RLS lets a client write without the refresh function.
    const writable = payload.filter((row) => row.user_id === null || (Boolean(ownUserId) && row.user_id === ownUserId));
    if (!writable.length) return false;
    try {
      const { error } = await deadlined(
        client.from(TABLE).upsert(writable, { onConflict: 'season,day_key,division,club_id' })
          .then((response) => response as { error: unknown }),
        { error: TIMEOUT_ERROR },
        20000,
      );
      if (error) throw error;
      return true;
    } catch (error) {
      report('[league_standings] Could not persist the division table.', error);
      return false;
    }
  },

  /**
   * The canonical division of every club of a season, AI clubs included.
   *
   * `finalize_league_day` writes this registry at 00:00, so the client can seat
   * an AI club exactly where the shared table promoted/relegated it instead of
   * letting each browser's local AI walk decide.
   */
  async fetchClubDivisions(season?: number): Promise<ClubDivisionSnapshot> {
    const client = getSupabase();
    if (!client) return { dayKey: '', divisions: {}, clubs: [] };
    try {
      const { data, error } = await deadlined(
        client
          .from(CLUB_DIVISION_TABLE)
          .select('club_id, division, day_key, club_name, kind, user_id')
          .eq('season', clampSeason(season))
          .limit(1000)
          .then((response) => response as { data: ClubDivisionRow[] | null; error: unknown }),
        { data: null, error: TIMEOUT_ERROR },
      );
      if (error) throw error;
      const divisions: Record<string, number> = {};
      const clubs: ClubDivisionClub[] = [];
      let dayKey = '';
      ((data ?? []) as ClubDivisionRow[]).forEach((raw) => {
        const clubId = text(raw.club_id);
        const closedDay = text(raw.day_key);
        if (closedDay > dayKey) dayKey = closedDay;
        if (!clubId) return;
        const rawKind = text(raw.kind);
        const kind: TeamKind = rawKind === 'human' || rawKind === 'player' ? rawKind : 'bot';
        const division = clampDivision(raw.division);
        divisions[clubId] = division;
        clubs.push({
          clubId,
          division,
          clubName: text(raw.club_name, clubId),
          kind,
          userId: text(raw.user_id) || null,
          dayKey: closedDay,
        });
      });
      return { dayKey, divisions, clubs };
    } catch (error) {
      report('[league_standings] Could not load the canonical club divisions. Did you run supabase/league-day-finalize.sql?', error);
      return { dayKey: '', divisions: {}, clubs: [] };
    }
  },

  /**
   * Moves every club of a closed league day once, server-side.
   *
   * The RPC ranks each division's canonical `league_standings` rows (points →
   * round difference → wins → OVR), promotes ranks 1–3, relegates 14–16 and
   * writes the result to `league_teams` + `profiles` for real managers and to
   * `league_club_divisions` for every club, AI included. Targets are absolute,
   * so replaying the same day never moves a club twice.
   */
  async finalizeLeagueDay(opts: { season?: number; dayKey: string }): Promise<FinalizeDayResult> {
    const season = clampSeason(opts.season);
    const client = getSupabase();
    if (!client) return { ok: false, season, divisions: 0, moved: 0, clubs: 0 };
    try {
      const { data, error } = await deadlined(
        client.rpc(FINALIZE_FUNCTION, {
          p_season: season,
          p_day_key: opts.dayKey,
        }).then((response) => response as { data: unknown; error: unknown }),
        { data: null, error: TIMEOUT_ERROR },
        15000,
      );
      if (error) throw error;
      const row = (Array.isArray(data) ? data[0] : data) as { ok?: boolean; divisions?: number; moved?: number; clubs?: number } | null;
      return {
        ok: row?.ok !== false,
        season,
        divisions: int(row?.divisions),
        moved: int(row?.moved),
        clubs: int(row?.clubs),
      };
    } catch (error) {
      reportSync('[league_standings] Could not finalize the closed day. Did you run supabase/league-day-finalize.sql?', error);
      return { ok: false, season, divisions: 0, moved: 0, clubs: 0 };
    }
  },

  /**
   * Global Top Clubs (`Дэлхийн шилдэг клубүүд`) listing **every registered real
   * manager**, whatever their last login was.
   *
   * The old query read only today's `league_standings` rows, and RLS lets a
   * manager write nothing but their own row, so a club appeared only after its
   * owner opened the app today — every other club vanished even though its seat
   * kept playing the :30 rounds. The club list therefore comes from the
   * registry (`profiles` + `league_teams`, never filtered by any timestamp),
   * while each record is resolved exactly like its Division Standings row:
   *
   *   • the division is rebuilt from the completed :30 rounds with the very same
   *     seed and 16 seats the league table uses, so the leaderboard and the
   *     16-club table always show identical W/D/L, RD and points,
   *   • a persisted row that disagrees with that live table is stale: it is
   *     overwritten in `league_standings` instead of being displayed.
   *
   * AI clubs are never listed. A missing `league_standings` table only costs the
   * persisted half; every registered manager is still returned.
   */
  async fetchGlobalClubs(
    limit = 500,
    dayKey = leagueDayKey(),
    botsByDivision: BotSeat[][] = [],
    options: GlobalClubsOptions = {},
  ): Promise<TopClubRow[]> {
    const client = getSupabase();
    if (!client) return [];
    const season = clampSeason(options.season);
    const round = leagueRoundsElapsed();

    /** One registered club before its record is aligned to the season round. */
    type Registry = {
      userId: string; clubName: string; managerName: string; emblem: string;
      division: number; ovr: number;
      wins: number; losses: number; draws: number; roundDiff: number; points: number;
    };
    const registry = new Map<string, Registry>();
    const mergeSeat = (patch: Partial<Registry> & { userId: string }): void => {
      const known = registry.get(patch.userId);
      registry.set(patch.userId, {
        userId: patch.userId,
        clubName: patch.clubName ?? known?.clubName ?? 'NEW CLUB',
        managerName: patch.managerName ?? known?.managerName ?? 'MANAGER',
        emblem: patch.emblem ?? known?.emblem ?? 'shield',
        division: patch.division ?? known?.division ?? 0,
        ovr: patch.ovr ?? known?.ovr ?? 50,
        wins: patch.wins ?? known?.wins ?? 0,
        losses: patch.losses ?? known?.losses ?? 0,
        draws: patch.draws ?? known?.draws ?? 0,
        roundDiff: patch.roundDiff ?? known?.roundDiff ?? 0,
        points: patch.points ?? known?.points ?? 0,
      });
    };

    /**
     * The canonical Division Standings rows (filled by step 3 below).
     *
     * These are the exact same rows Division Standings reads back from
     * `league_standings` (`fetchDivision`), so a club can never show a different
     * Див / Я-Т-Х / РД / Оноо in the two views. A recompute below only fills in
     * clubs that have no persisted row at all.
     */
    const canonical = new Map<string, SharedStanding>();

    /**
     * The registry rows, ranked division → points → team OVR. Every registered
     * club is listed from the registry alone, so this is a complete leaderboard
     * even when the canonical division tables cannot be read or recomputed.
     */
    const buildRows = (): TopClubRow[] => [...registry.values()]
      .map((manager) => {
        const shared = canonical.get(manager.userId);
        return {
          rank: 0,
          userId: manager.userId,
          clubName: manager.clubName,
          managerName: manager.managerName,
          emblem: manager.emblem,
          // Division, W/D/L, RD and PTS come from the canonical Division
          // Standings row. The team OVR is the club's own published rating
          // (five cards + coach TACTICAL), never a cached placeholder column.
          division: shared?.division ?? manager.division,
          teamOvr: manager.ovr,
          wins: shared?.wins ?? manager.wins,
          draws: Math.max(0, shared?.draws ?? manager.draws),
          losses: shared?.losses ?? manager.losses,
          roundDiff: shared?.roundDiff ?? manager.roundDiff,
          points: shared?.points ?? manager.points,
        };
      })
      // Inside a division this is the exact Division Standings order:
      // points → round difference → wins → team OVR (`sortLeague`).
      .sort((a, b) => b.division - a.division
        || b.points - a.points
        || b.roundDiff - a.roundDiff
        || b.wins - a.wins
        || b.teamOvr - a.teamOvr
        || a.clubName.localeCompare(b.clubName))
      .slice(0, limit)
      .map((row, index) => ({ ...row, rank: index + 1 }));

    // 1. The registry of every registered club: identity, crest and rating.
    // Older installs without the leaderboard columns still list every club.
    const registrySelects = [
      'id, club_name, manager_name, division, emblem, team_ovr, save_data',
      'id, club_name, manager_name, division, emblem, team_ovr',
      'id, club_name, manager_name, division, emblem',
      'id, club_name, manager_name, division',
    ];
    for (const columns of registrySelects) {
      try {
        // Bounded like every other read on this path: a paused project or a
        // dropped connection must not leave the window on "Loading the global
        // leaderboard…" with no clubs and no error.
        const { data, error } = await deadlined(
          client
            .from('profiles')
            .select(columns)
            .order('division', { ascending: false })
            .limit(500)
            .then((response) => response as { data: unknown[] | null; error: unknown }),
          { data: null, error: TIMEOUT_ERROR },
        );
        if (error) throw error;
        ((data ?? []) as Array<{
          id?: string | null; club_name?: string | null; manager_name?: string | null;
          division?: number | null; emblem?: string | null; team_ovr?: number | null;
          save_data?: unknown;
        }>).forEach((row) => {
          const userId = text(row.id);
          if (!userId) return;
          // Columns first, then the club's own snapshot: a row that still holds
          // the trigger defaults is listed under the club it actually saves.
          const saved = savedIdentity(row.save_data);
          const clubName = clubNameOf(row.club_name, saved.clubName);
          const managerName = managerNameOf(row.manager_name, saved.managerName);
          if (PLACEHOLDER_CLUB.test(clubName) || PLACEHOLDER_MANAGER.test(managerName)) return;
          mergeSeat({
            userId,
            clubName,
            managerName,
            emblem: text(row.emblem, saved.emblem ?? 'shield'),
            division: row.division === null || row.division === undefined ? clampDivision(saved.division) : clampDivision(row.division),
            ovr: int(row.team_ovr, saved.ovr ?? 50),
          });
        });
        break;
      } catch (error) {
        report('[league_standings] Could not load the registered clubs. Is profiles readable?', error);
      }
    }

    // The signed-in club is always on the board, even when its own profile row
    // is not readable yet (a fresh sign-up) or has not been saved today.
    if (options.self) mergeSeat({ ...options.self });

    // 1b. The registered clubs are handed over the moment that one read answers.
    // The seat records, canonical rows and true OVRs below only refine the same
    // list, so the window never waits on the league recompute (round locking +
    // 15-division write-back) to show its first club.
    try {
      options.onRegistry?.(buildRows());
    } catch (error) {
      console.warn('[league_standings] Could not hand over the registered clubs.', error);
    }

    // 2. The live seat overrides the registry defaults: division, team OVR and
    // the stored season record always come from `league_teams`, rated with the
    // club's true Team OVR + chemistry strength rather than a stored placeholder.
    // The same seats build the division tables below, so one read and one rating
    // decide every record in both views.
    let managers: ManagerSeat[] = [];
    try {
      managers = await this.fetchManagers();
      managers.forEach((manager) => {
        mergeSeat({
          userId: manager.userId,
          clubName: manager.clubName,
          // A seat row without the profiles join reports the generic MANAGER;
          // only a real name may replace the registry's.
          managerName: manager.managerName && manager.managerName !== 'MANAGER' ? manager.managerName : undefined,
          division: manager.division,
          ovr: manager.squadOvr,
          wins: manager.wins,
          losses: manager.losses,
          draws: manager.draws,
          roundDiff: manager.roundDiff,
          points: manager.points,
        });
      });
    } catch (error) {
      report('[league_standings] Could not load the registered manager seats.', error);
    }

    // 2b. A club registered without a live seat still publishes its lineup, so
    // it is rated too: no placeholder 50 is ever listed in `Дэлхийн шилдэг клубүүд`.
    const rate = rateClub;
    if (rate) {
      const clubs = [...registry.values()];
      for (let index = 0; index < clubs.length; index += RATING_BATCH) {
        const batch = clubs.slice(index, index + RATING_BATCH);
        const ratings = await Promise.all(batch.map(async (club) => {
          // A slow club preview must not hold the whole leaderboard back.
          try { return await deadlined(Promise.resolve(rate(club.userId)), null, 6000); } catch { return null; }
        }));
        ratings.forEach((rating, offset) => {
          if (!rating || rating.ovr <= 0) return;
          mergeSeat({ userId: batch[offset].userId, ovr: Math.max(1, Math.min(99, Math.round(rating.ovr))) });
        });
      }
    }

    // 3. A row the manager's own client wrote today is the most accurate record.
    // A club's current-division row wins; a row left in an old division is still
    // used (with the live division stamped on it) when no current-division row
    // exists, so the board never drops back to 0/0/0.
    const currentManagerDivision = new Map<string, number>();
    managers.forEach((manager) => currentManagerDivision.set(manager.userId, clampDivision(manager.division)));
    if (options.self) currentManagerDivision.set(options.self.userId, clampDivision(options.self.division));
    try {
      const { data, error } = await deadlined(
        client
          .from(TABLE)
          .select(COLUMNS)
          .eq('season', season)
          .eq('day_key', dayKey)
          .not('user_id', 'is', null)
          .limit(500)
          .then((response) => response as { data: StandingDbRow[] | null; error: unknown }),
        { data: null, error: TIMEOUT_ERROR },
      );
      if (error) throw error;
      const storedRows = ((data ?? []) as StandingDbRow[]).flatMap((raw) => {
        const row = standingFromDb(raw);
        return row?.userId ? [row] : [];
      });
      selectLeaderboardStandings(storedRows, currentManagerDivision).forEach((row, userId) => {
        mergeSeat({
          userId,
          clubName: row.clubName,
          managerName: row.managerName,
          division: row.division,
          ovr: row.ovr,
          wins: row.wins,
          losses: row.losses,
          draws: row.draws,
          roundDiff: row.roundDiff,
          points: row.points,
        });
        canonical.set(userId, row);
      });
    } catch (error) {
      // The registry above already lists every club; only the freshest record is missing.
      report('[league_standings] Could not load the persisted leaderboard rows.', error);
    }

    // 5. The canonical division tables. Each registered manager is read from the
    // exact seeded, strictly paired 16-club schedule its Division Standings row
    // uses, so a club's W/D/L cannot differ between the two views. Completed
    // rounds come from the locked fixtures, never from today's ratings. A
    // failure here only keeps the registry records above: it never empties or
    // rejects the leaderboard that is already on screen.
    try {
      // A registry without readable seats cannot be rebuilt safely: writing an
      // AI-only table would prune the real managers out of the cache.
      if (botsByDivision.length && managers.length) {
        // Opening this leaderboard alone must also freeze the elapsed rounds, so
        // the global view can never re-roll a past result for a manager who has
        // not opened the Arena today.
        const self = options.self;
        const selfDivision = self ? clampDivision(self.division) : -1;
        let lock = await this.lockCompletedRounds({
          botsByDivision,
          managers,
          season,
          own: self ? {
            userId: self.userId,
            clubName: self.clubName,
            managerName: self.managerName,
            ovr: self.ovr,
            strength: self.strength,
            joinRound: self.joinRound,
            division: selfDivision,
            wins: 0, losses: 0, roundDiff: 0, points: 0,
          } : null,
        });
        if (lock.replayNeeded.length) {
          await this.ensureHumanReplays(lock.replayNeeded, { season, dayKey });
          lock = await this.lockCompletedRounds({
            botsByDivision,
            managers,
            season,
            own: self ? {
              userId: self.userId,
              clubName: self.clubName,
              managerName: self.managerName,
              ovr: self.ovr,
              strength: self.strength,
              joinRound: self.joinRound,
              division: selfDivision,
              wins: 0, losses: 0, roundDiff: 0, points: 0,
            } : null,
          });
        }
        const lockedByDivision = groupLockedFixtures(lock.fixtures);
        const managersByDivision = new Map<number, ManagerSeat[]>();
        managers.forEach((manager) => {
          const group = managersByDivision.get(manager.division);
          if (group) group.push(manager); else managersByDivision.set(manager.division, [manager]);
        });
        const divisionsWithClubs = new Set([...registry.values()].map((manager) => clampDivision(manager.division)));
        if (self) divisionsWithClubs.add(selfDivision);
        /** Every live 16-club table built on this open, written back below. */
        const live: SharedStanding[] = [];
        divisionsWithClubs.forEach((division) => {
          const table = buildDivisionStandings({
            division,
            dayKey,
            round,
            season,
            fromRound: lock.resets.get(division) ?? 0,
            bots: botsByDivision[division] ?? [],
            // The signed-in club is built from its live seat — the same
            // effective strength its Division Standings row uses — instead of
            // its stored `league_teams` OVR.
            seats: lock.seats.get(division) ?? null,
            managers: (managersByDivision.get(division) ?? []).filter((manager) => manager.userId !== self?.userId),
            own: self && selfDivision === division ? {
              userId: self.userId,
              clubName: self.clubName,
              managerName: self.managerName,
              ovr: self.ovr,
              strength: self.strength,
              joinRound: self.joinRound,
              wins: 0,
              losses: 0,
              roundDiff: 0,
              points: 0,
            } : null,
            locked: fixtureLookup(lockedByDivision.get(division) ?? []),
            lockedFixtures: lockedByDivision.get(division) ?? [],
          });
          // The recompute *is* the live Division Standings table, so it wins over
          // the persisted row instead of the other way round: a club that has not
          // synced since an earlier :30 must not keep showing `12/0/1` while the
          // table shows `9/1/4`. The whole table is then written back below, so
          // the cache every client reads carries these live numbers too.
          table.forEach((row) => {
            live.push(row);
            if (row.userId) canonical.set(row.userId, row);
          });
        });
        const currentDivisions = new Map<string, number>();
        lock.seats.forEach((seats, division) => seats.forEach((seat) => currentDivisions.set(seat.id, division)));
        if (live.length) await this.persistDivisionTable(live, self?.userId, season, currentDivisions, lock.fixtures);
      }
    } catch (error) {
      report('[league_standings] Could not align the global leaderboard to the division tables.', error);
    }

    // Hand the complete list over after the canonical records and
    // true OVRs are in place, so the modal cannot paint a stale table (the old
    // 50 OVR) that a moment later has to be replaced.
    try {
      options.onRegistry?.(buildRows());
    } catch (error) {
      console.warn('[league_standings] Could not hand over the registered clubs.', error);
    }

    return buildRows();
  },

  /**
   * Rebuilds all 15 divisions for the exact completed :30 rounds and persists
   * the canonical rows.
   *
   * Before a completed round counts, its eight fixtures are written once to
   * `league_rounds` with the OVR-weighted engine of that moment. From then on
   * the round is replayed from that locked record, so upgrading a card later
   * changes only the rounds that have not been played yet. Rows are therefore
   * recomputed once (for the elapsed rounds of the live season and for each
   * new :30) and never re-rolled with new ratings. The whole 16-club table is
   * then refreshed in `league_standings` (`persistDivisionTable`), so a manager
   * who has not opened the Arena today cannot leave a stale row behind for the
   * two leaderboards to read.
   */
  async syncSeasonOne(opts: {
    botsByDivision: BotSeat[][];
    own: {
      userId: string; division: number; clubName: string; managerName: string; ovr: number;
      /** Effective strength (OVR + chemistry + coach) the fixtures are weighted by. */
      strength?: number;
      joinRound?: number;
      wins: number; losses: number; roundDiff: number; points: number; draws?: number;
    } | null;
    now?: number;
    /** The manager's live `league.season`; every row and lock is stamped with it. */
    season?: number;
  }): Promise<{ ok: boolean; divisions: number; bots: number; own: boolean; locked: number }> {
    const client = getSupabase();
    const now = opts.now ?? Date.now();
    const dayKey = leagueDayKey(now);
    if (!client) return { ok: false, divisions: 0, bots: 0, own: false, locked: 0 };
    const season = clampSeason(opts.season);
    const round = leagueRoundsElapsed(now);
    // Once the day's first round is recorded, this sync is read-only for the
    // standings: it never rebuilds or persists league_standings again. Missing
    // bot fixtures are still inserted once (insert-only server RPC) and missing
    // human replays are still requested from the server, but the shared tables
    // are refreshed from league_rounds only by the server
    // (`sync_league_day_from_rounds` at :40 and `finalize_league_day`).
    const dayFixturesBefore = await this.fetchLockedFixtures(dayKey, undefined, season);
    const dayStarted = round > 0 && dayFixturesBefore.length > 0;
    // A round that has already been played today is never re-locked or dropped,
    // even when the engine stamp changed: deleting today's locks to "rebuild"
    // the day re-simulated every completed :30 with the ratings of that moment,
    // so the 16-club table jumped mid-day (a 16/0/5 club became 10/2/13 while
    // one round passed) and two clients on different builds overwrote each
    // other's day. `league_rounds` stays the permanent record; a new engine only
    // applies to rounds that have not been played yet.
    const managers = await this.fetchManagers();
    // Freeze every elapsed round that has no record yet, then build the table
    // strictly from those locked fixtures.
    let lock = await this.lockCompletedRounds({ botsByDivision: opts.botsByDivision, own: opts.own, managers, now, season });
    if (lock.replayNeeded.length) {
      await this.ensureHumanReplays(lock.replayNeeded, { season, dayKey });
      lock = await this.lockCompletedRounds({ botsByDivision: opts.botsByDivision, own: opts.own, managers, now, season });
    }
    if (dayStarted) {
      return { ok: lock.ok, divisions: 15, bots: 0, own: false, locked: lock.added };
    }
    const ownDivision = opts.own ? clampDivision(opts.own.division) : -1;
    let botRows: SharedStanding[] = [];
    let ownRows: SharedStanding[] = [];
    /** Every club of every division, the complete cache refresh of this round. */
    let tableRows: SharedStanding[] = [];
    let lockedByDivision = groupLockedFixtures(lock.fixtures);
    let ok = lock.ok;
    const lockedCount = lock.added;
    const buildTables = (current: typeof lock): void => {
      lockedByDivision = groupLockedFixtures(current.fixtures);
      botRows = [];
      ownRows = [];
      tableRows = [];
      for (let division = 0; division < 15; division += 1) {
        const divisionManagers = managers.filter((manager) => manager.division === division && manager.userId !== opts.own?.userId);
        const own = opts.own && ownDivision === division
          ? {
            userId: opts.own.userId,
            clubName: opts.own.clubName,
            managerName: opts.own.managerName,
            ovr: opts.own.ovr,
            strength: opts.own.strength,
            joinRound: opts.own.joinRound,
            wins: opts.own.wins,
            losses: opts.own.losses,
            roundDiff: opts.own.roundDiff,
            points: opts.own.points,
            draws: opts.own.draws,
          }
          : null;
        const rows = buildDivisionStandings({
          division,
          dayKey,
          round,
          season,
          fromRound: current.resets.get(division) ?? 0,
          bots: opts.botsByDivision[division] ?? [],
          managers: divisionManagers,
          own,
          locked: fixtureLookup(lockedByDivision.get(division) ?? []),
          lockedFixtures: lockedByDivision.get(division) ?? [],
          // Exactly the clubs the locked fixtures were computed with: the day's
          // persisted 16, so every table ranks the same clubs all day.
          seats: current.seats.get(division) ?? null,
        });
        rows.forEach((row) => {
          tableRows.push(row);
          if (row.userId && row.userId === opts.own?.userId) ownRows.push(row);
          else if (!row.userId) botRows.push(row);
        });
      }
    };
    // One refresh for the whole season: the AI rows and the caller's own row are
    // rewritten either way, and with `sync_league_standings` installed the stale
    // rows of managers who have not opened the Arena today are corrected too, so
    // Division Standings and `Дэлхийн шилдэг клубүүд` read the same live records.
    const persistTables = async (current: typeof lock): Promise<boolean> => {
      if (!tableRows.length) return false;
      const currentDivisions = new Map<string, number>();
      current.seats.forEach((seats, division) => seats.forEach((seat) => currentDivisions.set(seat.id, division)));
      return this.persistDivisionTable(tableRows, opts.own?.userId, season, currentDivisions, current.fixtures);
    };
    buildTables(lock);
    const persisted = await persistTables(lock);
    if (tableRows.length && !persisted) ok = false;
    // A new league day locks its bot rounds first, while `league_standings` has
    // no row for the day yet. The replay server refuses the human fixtures then
    // (FIXTURE_NOT_FOUND), so the human club would sit at 0/0 until the :40
    // pass. Now that the day table exists, ask the server once more for only
    // the missing human fixtures. Recorded rounds are never rewritten: the
    // re-lock keeps every `league_rounds` row and requests only missing pairs.
    // A day whose human fixtures are all recorded requests and writes nothing.
    if (persisted && lock.replayNeeded.length) {
      await this.ensureHumanReplays(lock.replayNeeded, { season, dayKey });
      const retry = await this.lockCompletedRounds({ botsByDivision: opts.botsByDivision, own: opts.own, managers, now, season });
      // Only a replay that actually added fixtures triggers a second write.
      if (retry.fixtures.length !== lock.fixtures.length) {
        lock = retry;
        ok = ok && retry.ok;
        buildTables(lock);
        if (!(await persistTables(lock))) ok = false;
      }
    }
    return { ok, divisions: 15, bots: botRows.length, own: ownRows.length > 0, locked: lockedCount };
  },
};

/** Seat a persisted standing as the table row the existing UI renders. */
export const standingToLeagueTeam = (row: SharedStanding, ownUserId?: string | null): LeagueTeam => ({
  id: row.userId && ownUserId && row.userId === ownUserId ? 'user' : row.clubId,
  userId: row.userId ?? undefined,
  name: row.clubName,
  manager: row.managerName,
  kind: row.userId && ownUserId && row.userId === ownUserId ? 'player' : row.userId ? 'human' : 'bot',
  ovr: row.ovr,
  played: row.played,
  wins: row.wins,
  draws: row.draws,
  losses: row.losses,
  roundDiff: row.roundDiff,
  points: row.points,
  form: row.form,
});
