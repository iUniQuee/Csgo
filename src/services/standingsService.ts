/**
 * Shared Season 1 league standings — the single canonical table every manager
 * reads.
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
import {
  fixtureLookup,
  leagueDayKey,
  leagueRoundFixtures,
  leagueRoundsElapsed,
  SEASON_NUMBER,
  simulateLeagueTable,
  type FixtureLookup,
  type LeagueFixture,
} from '../utils/leagueTable';
import type { LeagueTeam, TeamKind } from '../utils/matchmakingEngine';

/** One persisted club row of the canonical Season 1 table. */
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
  wins: number;
  losses: number;
  draws: number;
  roundDiff: number;
  points: number;
};

export type BotSeat = { id: string; name: string; ovr: number; strength?: number };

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
 * Stamped on every lock so a strength-weighted fixture is identifiable. v3 is
 * the true-Team-OVR engine: every seat, real managers included, is weighted by
 * its five-card average + coach TACTICAL + chemistry instead of a stored
 * placeholder. 
 */
const FIXTURE_ENGINE = 'ovr-weighted-v3';

/** Refreshes today's shared standings cache (see supabase/league-standings-sync.sql). */
const SYNC_FUNCTION = 'sync_league_standings';
/** One-time clean recompute of today's table (supabase/league-standings-sync.sql). */
const RESET_FUNCTION = 'reset_league_day';

/** A rival club's true Team OVR and the strength its fixtures are weighted by. */
export type ClubRating = { ovr: number; strength: number };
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
      try { return await resolve(seat.userId); } catch { return null; }
    }));
    ratings.forEach((rating, offset) => {
      if (!rating || rating.ovr <= 0) return;
      const seat = rated[index + offset];
      rated[index + offset] = {
        ...seat,
        squadOvr: Math.max(1, Math.min(99, Math.round(rating.ovr))),
        strength: Math.max(1, Math.min(99, Math.round(rating.strength || rating.ovr))),
      };
    });
  }
  return rated;
};

const int = (value: unknown, fallback = 0): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : fallback;
const text = (value: unknown, fallback = ''): string => (typeof value === 'string' && value.trim() ? value.trim() : fallback);
const clampDivision = (value: unknown): number => Math.max(0, Math.min(14, Math.floor(Number(value) || 0)));

let reported = false;
const report = (message: string, error: unknown): void => {
  if (reported) return;
  reported = true;
  console.warn(message, error);
};

/** League day whose one-time clean recompute already ran in this session. */
let dayResetKey = '';

/** Same once-per-session logging, kept apart from the read warnings. */
let syncReported = false;
const reportSync = (message: string, error: unknown): void => {
  if (syncReported) return;
  syncReported = true;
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

const rowFromTeam = (team: LeagueTeam, division: number, dayKey: string, managerName: string): SharedStanding => ({
  season: SEASON_NUMBER,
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
    season: int(raw.season, SEASON_NUMBER) || SEASON_NUMBER,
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
  wins: number; losses: number; roundDiff: number; points: number; draws?: number;
};

/**
 * Builds one division's 16 seats, sorted deterministically (humans by user id,
 * then the division's AI clubs) so every client derives the same fixture list.
 * Only this division's seats are ever used, so Div 1 clubs never face Div 2
 * clubs.
 */
export function divisionSeats(opts: {
  division: number;
  bots: BotSeat[];
  managers: ManagerSeat[];
  own?: OwnSeat | null;
}): LeagueTeam[] {
  const division = clampDivision(opts.division);
  const humanIds = new Set<string>();
  const seats: LeagueTeam[] = [];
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
  return seats.slice(0, 16);
}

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
  /** Results Supabase already locked for this division. */
  locked?: FixtureLookup;
}): SharedStanding[] {
  const division = clampDivision(opts.division);
  const seats = divisionSeats(opts);
  const managerNames = seatManagerName(opts);
  // One seeded, strictly paired schedule for the whole division. Every round
  // pairs all 16 seats exactly once, so total wins equal total losses and every
  // 12:12 draw is shared by the two opposing clubs. Stored per-seat records are
  // never patched in: a filled-in seat used to re-roll and unbalance the table.
  const table = simulateLeagueTable(seats, opts.round, opts.dayKey, division, SEASON_NUMBER, opts.locked);
  return table
    .map((team) => rowFromTeam(team, division, opts.dayKey, managerNames.get(team.id) ?? (team.userId ? '' : 'AI MANAGER')))
    .map((row) => (row.managerName ? row : { ...row, managerName: 'MANAGER' }));
}

/** A plain stored payload (a `save_data` snapshot, a saved team, ...). */
const recordOf = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;

/** The defaults a trigger-created profile row carries before the club is saved. */
const PLACEHOLDER_CLUB = /^(your club|new club)$/i;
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
    strength?: number;
  } | null;
  /** Handed every registered club as soon as the registry reads finish. */
  onRegistry?: (rows: TopClubRow[]) => void;
};

export const standingsService = {
  /** True when the shared Season 1 table is in use. */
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
        const { data, error } = await client.from('league_teams').select(columns).limit(500);
        if (error) throw error;
        const seats = ((data ?? []) as LeagueSeatRow[])
          .flatMap((raw) => {
            const userId = text(raw.user_id);
            if (!userId) return [];
            return [{
              userId,
              clubName: text(raw.club_name, 'NEW CLUB'),
              managerName: embeddedManager(raw),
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
  async fetchDivision(division: number, dayKey = leagueDayKey()): Promise<SharedStanding[]> {
    const client = getSupabase();
    if (!client) return [];
    try {
      const { data, error } = await client
        .from(TABLE)
        .select(COLUMNS)
        .eq('season', SEASON_NUMBER)
        .eq('day_key', dayKey)
        .eq('division', clampDivision(division))
        .order('points', { ascending: false })
        .order('round_diff', { ascending: false })
        .order('wins', { ascending: false })
        .limit(32);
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
   * The completed :30 fixtures Supabase already locked for a league day.
   *
   * A locked fixture is the permanent record of that round: it is replayed
   * exactly as stored, so a later card upgrade can never rewrite a played round.
   * Pass a division to read just that table, or read the whole day at once.
   */
  async fetchLockedFixtures(dayKey = leagueDayKey(), division?: number): Promise<LockedFixture[]> {
    const client = getSupabase();
    if (!client) return [];
    try {
      let query = client
        .from(ROUND_TABLE)
        .select(ROUND_COLUMNS)
        .eq('season', SEASON_NUMBER)
        .eq('day_key', dayKey);
      if (division !== undefined) query = query.eq('division', clampDivision(division));
      const { data, error } = await query.order('round', { ascending: true }).limit(4000);
      if (error) throw error;
      return ((data ?? []) as RoundDbRow[]).flatMap((raw) => {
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
  }): Promise<{ ok: boolean; fixtures: LockedFixture[]; added: number }> {
    const client = getSupabase();
    const now = opts.now ?? Date.now();
    const dayKey = leagueDayKey(now);
    if (!client) return { ok: false, fixtures: [], added: 0 };
    const round = leagueRoundsElapsed(now);
    const managers = opts.managers ?? await this.fetchManagers();
    const lockedByDivision = groupLockedFixtures(await this.fetchLockedFixtures(dayKey));
    const ownDivision = opts.own ? clampDivision(opts.own.division) : -1;
    const added: LockedFixture[] = [];
    let ok = true;
    for (let division = 0; division < 15 && round > 0; division += 1) {
      const seats = divisionSeats({
        division,
        bots: opts.botsByDivision[division] ?? [],
        managers: managers.filter((manager) => manager.division === division && manager.userId !== opts.own?.userId),
        own: opts.own && ownDivision === division ? opts.own : null,
      });
      const alreadyLocked = fixtureLookup(lockedByDivision.get(division) ?? []);
      const missing: LockedFixture[] = [];
      for (let slot = 0; slot < round; slot += 1) {
        leagueRoundFixtures(seats, slot, dayKey, division).forEach((fixture) => {
          if (alreadyLocked(fixture.round, fixture.homeId, fixture.awayId)) return;
          missing.push({ ...fixture, division });
        });
      }
      if (!missing.length) continue;
      added.push(...missing);
      if (!(await this.lockFixtures(missing, dayKey))) ok = false;
    }
    return { ok, fixtures: [...[...lockedByDivision.values()].flat(), ...added], added: added.length };
  },

  /**
   * Records the fixtures of newly completed rounds. Insert-only (`on conflict do
   * nothing`): whichever client writes a round first owns it, and no client can
   * overwrite or delete a round afterwards — RLS has no update/delete policy.
   */
  async lockFixtures(rows: LockedFixture[], dayKey = leagueDayKey()): Promise<boolean> {
    const client = getSupabase();
    if (!client || !rows.length) return false;
    const payload = rows.map((row) => ({
      season: SEASON_NUMBER,
      day_key: dayKey,
      division: clampDivision(row.division),
      round: row.round,
      home_id: row.homeId,
      away_id: row.awayId,
      home_score: row.homeScore,
      away_score: row.awayScore,
      engine: FIXTURE_ENGINE,
      locked_at: new Date().toISOString(),
    }));
    try {
      const { error } = await client
        .from(ROUND_TABLE)
        .upsert(payload, { onConflict: 'season,day_key,division,round,home_id,away_id', ignoreDuplicates: true });
      if (error) throw error;
      return true;
    } catch (error) {
      report('[league_rounds] Could not lock the completed rounds. Did you run supabase/league-round-lock.sql?', error);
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
  async persistDivisionTable(rows: SharedStanding[], ownUserId?: string | null): Promise<boolean> {
    const client = getSupabase();
    if (!client || !rows.length) return false;
    // One row per cache key: a batch that named the same club twice would make
    // the upsert touch the same row in a single statement, which Postgres rejects.
    const unique = new Map<string, SharedStanding>();
    rows.forEach((row) => unique.set(`${row.season}|${row.dayKey}|${row.division}|${row.clubId}`, row));
    const payload = [...unique.values()].map(dbPayload);
    let serverError: unknown = null;
    try {
      const { error } = await client.rpc(SYNC_FUNCTION, { p_rows: payload });
      if (!error) return true;
      serverError = error;
    } catch (error) {
      serverError = error;
    }
    reportSync('[league_standings] Could not refresh the shared division table. Did you run supabase/league-standings-sync.sql?', serverError);
    // Fallback: the AI rows plus the signed-in manager's own row are the only
    // rows RLS lets a client write without the refresh function.
    const writable = payload.filter((row) => row.user_id === null || (Boolean(ownUserId) && row.user_id === ownUserId));
    if (!writable.length) return false;
    try {
      const { error } = await client.from(TABLE).upsert(writable, { onConflict: 'season,day_key,division,club_id' });
      if (error) throw error;
      return true;
    } catch (error) {
      report('[league_standings] Could not persist the division table.', error);
      return false;
    }
  },

  /**
   * One-time clean recompute of a league day: deletes today's locked fixtures
   * that an older engine produced, plus today's cached table, so the next
   * `syncSeasonOne` re-locks every elapsed :30 with the true-Team-OVR engine and
   * rewrites `league_standings` (see supabase/league-standings-sync.sql).
   *
   * The server only accepts the current league day and only rows whose `engine`
   * differs from the current one, so this can never rewrite history that was
   * already played under this engine. Afterwards it is a no-op.
   */
  async resetLeagueDay(dayKey = leagueDayKey()): Promise<{ ok: boolean; cleared: boolean; rounds: number; rows: number }> {
    const client = getSupabase();
    if (!client) return { ok: false, cleared: false, rounds: 0, rows: 0 };
    try {
      const { data, error } = await client.rpc(RESET_FUNCTION, { p_day_key: dayKey, p_engine: FIXTURE_ENGINE });
      if (error) throw error;
      const row = (Array.isArray(data) ? data[0] : data) as { rounds?: number; rows?: number; cleared?: boolean } | null;
      return { ok: true, cleared: Boolean(row?.cleared), rounds: int(row?.rounds), rows: int(row?.rows) };
    } catch (error) {
      reportSync('[league_standings] Could not reset today\'s locked rounds. Did you run supabase/league-standings-sync.sql?', error);
      return { ok: false, cleared: false, rounds: 0, rows: 0 };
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
        const { data, error } = await client
          .from('profiles')
          .select(columns)
          .order('division', { ascending: false })
          .limit(500);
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
          mergeSeat({
            userId,
            clubName: clubNameOf(row.club_name, saved.clubName),
            managerName: managerNameOf(row.manager_name, saved.managerName),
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
          try { return await rate(club.userId); } catch { return null; }
        }));
        ratings.forEach((rating, offset) => {
          if (!rating || rating.ovr <= 0) return;
          mergeSeat({ userId: batch[offset].userId, ovr: Math.max(1, Math.min(99, Math.round(rating.ovr))) });
        });
      }
    }

    /**
     * The canonical Season 1 Division Standings rows.
     *
     * These are the exact same rows Division Standings reads back from
     * `league_standings` (`fetchDivision`), so a club can never show a different
     * Див / Я-Т-Х / РД / Оноо in the two views. A recompute below only fills in
     * clubs that have no persisted row at all.
     */
    const canonical = new Map<string, SharedStanding>();

    // 3. A row the manager's own client wrote today is the most accurate record.
    try {
      const { data, error } = await client
        .from(TABLE)
        .select(COLUMNS)
        .eq('season', SEASON_NUMBER)
        .eq('day_key', dayKey)
        .not('user_id', 'is', null)
        .limit(500);
      if (error) throw error;
      ((data ?? []) as StandingDbRow[]).forEach((raw) => {
        const row = standingFromDb(raw);
        if (!row?.userId) return;
        mergeSeat({
          userId: row.userId,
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
        canonical.set(row.userId, row);
      });
    } catch (error) {
      // The registry above already lists every club; only the freshest record is missing.
      report('[league_standings] Could not load the persisted leaderboard rows.', error);
    }

    // 4. The signed-in club is always on the board, even when its own profile
    // row is not readable yet (a fresh sign-up) or has not been saved today.
    if (options.self) mergeSeat({ ...options.self });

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
          // Division, W/D/L, RD and PTS come from the canonical Season 1 Division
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
        const lock = await this.lockCompletedRounds({ botsByDivision, managers });
        const lockedByDivision = groupLockedFixtures(lock.fixtures);
        const managersByDivision = new Map<number, ManagerSeat[]>();
        managers.forEach((manager) => {
          const group = managersByDivision.get(manager.division);
          if (group) group.push(manager); else managersByDivision.set(manager.division, [manager]);
        });
        const self = options.self;
        const selfDivision = self ? clampDivision(self.division) : -1;
        const divisionsWithClubs = new Set([...registry.values()].map((manager) => clampDivision(manager.division)));
        if (self) divisionsWithClubs.add(selfDivision);
        /** Every live 16-club table built on this open, written back below. */
        const live: SharedStanding[] = [];
        divisionsWithClubs.forEach((division) => {
          const table = buildDivisionStandings({
            division,
            dayKey,
            round,
            bots: botsByDivision[division] ?? [],
            // The signed-in club is built from its live seat — the same
            // effective strength its Division Standings row uses — instead of
            // its stored `league_teams` OVR.
            managers: (managersByDivision.get(division) ?? []).filter((manager) => manager.userId !== self?.userId),
            own: self && selfDivision === division ? {
              userId: self.userId,
              clubName: self.clubName,
              managerName: self.managerName,
              ovr: self.ovr,
              strength: self.strength,
              wins: 0,
              losses: 0,
              roundDiff: 0,
              points: 0,
            } : null,
            locked: fixtureLookup(lockedByDivision.get(division) ?? []),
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
        if (live.length) await this.persistDivisionTable(live, self?.userId);
      }
    } catch (error) {
      report('[league_standings] Could not align the global leaderboard to the division tables.', error);
    }

    // Hand the first complete list over only after the canonical records and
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
   * recomputed once (for the elapsed Season 1 rounds and for each new :30) and
   * never re-rolled with new ratings. The whole 16-club table is then refreshed
   * in `league_standings` (`persistDivisionTable`), so a manager who has not
   * opened the Arena today cannot leave a stale row behind for the two
   * leaderboards to read.
   */
  async syncSeasonOne(opts: {
    botsByDivision: BotSeat[][];
    own: {
      userId: string; division: number; clubName: string; managerName: string; ovr: number;
      /** Effective strength (OVR + chemistry + coach) the fixtures are weighted by. */
      strength?: number;
      wins: number; losses: number; roundDiff: number; points: number; draws?: number;
    } | null;
    now?: number;
  }): Promise<{ ok: boolean; divisions: number; bots: number; own: boolean; locked: number }> {
    const client = getSupabase();
    const now = opts.now ?? Date.now();
    const dayKey = leagueDayKey(now);
    if (!client) return { ok: false, divisions: 0, bots: 0, own: false, locked: 0 };
    const round = leagueRoundsElapsed(now);
    // The one-time clean recompute: rounds recorded by an older engine are
    // dropped once per league day so the refreeze below weights every elapsed
    // :30 by the true Team OVR of the clubs that played it. Installed through
    // supabase/league-standings-sync.sql; without it the call is a no-op and the
    // stored rounds stay authoritative.
    if (dayResetKey !== dayKey) {
      dayResetKey = dayKey;
      const reset = await this.resetLeagueDay(dayKey);
      if (reset.cleared) {
        console.info(`[league_standings] Rebuilt today with true Team OVR · ${reset.rounds} rounds re-locked.`);
      }
    }
    const managers = await this.fetchManagers();
    // Freeze every elapsed round that has no record yet, then build the table
    // strictly from those locked fixtures.
    const lock = await this.lockCompletedRounds({ botsByDivision: opts.botsByDivision, own: opts.own, managers, now });
    const lockedByDivision = groupLockedFixtures(lock.fixtures);
    const ownDivision = opts.own ? clampDivision(opts.own.division) : -1;
    const botRows: SharedStanding[] = [];
    const ownRows: SharedStanding[] = [];
    /** Every club of every division, the complete cache refresh of this round. */
    const tableRows: SharedStanding[] = [];
    let ok = lock.ok;
    const lockedCount = lock.added;
    for (let division = 0; division < 15; division += 1) {
      const divisionManagers = managers.filter((manager) => manager.division === division && manager.userId !== opts.own?.userId);
      const own = opts.own && ownDivision === division
        ? {
          userId: opts.own.userId,
          clubName: opts.own.clubName,
          managerName: opts.own.managerName,
          ovr: opts.own.ovr,
          strength: opts.own.strength,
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
        bots: opts.botsByDivision[division] ?? [],
        managers: divisionManagers,
        own,
        locked: fixtureLookup(lockedByDivision.get(division) ?? []),
      });
      rows.forEach((row) => {
        tableRows.push(row);
        if (row.userId && row.userId === opts.own?.userId) ownRows.push(row);
        else if (!row.userId) botRows.push(row);
      });
    }
    // One refresh for the whole season: the AI rows and the caller's own row are
    // rewritten either way, and with `sync_league_standings` installed the stale
    // rows of managers who have not opened the Arena today are corrected too, so
    // Division Standings and `Дэлхийн шилдэг клубүүд` read the same live records.
    if (tableRows.length && !(await this.persistDivisionTable(tableRows, opts.own?.userId))) ok = false;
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
