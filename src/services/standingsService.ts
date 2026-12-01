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
 * the same records. Bots are written by whoever syncs (they are identical), and
 * a manager only ever writes their own row, which RLS also enforces. Readers
 * always read this persisted table, so Division Standings and the Global Top
 * Clubs leaderboard cannot drift apart.
 *
 * Everything degrades to an empty result when Supabase is not configured or
 * `supabase/season-one-standings.sql` has not been applied; the app then keeps
 * its local, deterministic division fallback.
 */
import { getSupabase, isSupabaseConfigured } from './supabase';
import type { TopClubRow } from './leagueService';
import {
  alignTeamRecord,
  leagueDayKey,
  leagueRoundsElapsed,
  SEASON_NUMBER,
  simulateLeagueTable,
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
  wins: number;
  losses: number;
  draws: number;
  roundDiff: number;
  points: number;
};

export type BotSeat = { id: string; name: string; ovr: number };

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

const TABLE = 'league_standings';
const COLUMNS = 'season, day_key, division, club_id, user_id, club_name, manager_name, kind, ovr, played, wins, draws, losses, round_diff, points, form, updated_at';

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

const embeddedManager = (row: LeagueSeatRow): string => {
  const profile = Array.isArray(row.profiles) ? row.profiles[0] ?? null : row.profiles ?? null;
  return text(profile?.manager_name, 'MANAGER');
};

/** Draws of a legacy seat: points already encode wins × 3 + draws. */
const drawsFromRecord = (points: unknown, wins: unknown): number =>
  Math.max(0, int(points) - int(wins) * 3);

const emptySeat = (seat: BotSeat, division: number, index: number, kind: TeamKind): LeagueTeam => ({
  id: seat.id || `ai-d${division + 1}-${index + 1}`,
  name: seat.name,
  ovr: Math.max(1, Math.min(99, Math.round(Number(seat.ovr) || 50))),
  kind,
  played: 0,
  wins: 0,
  losses: 0,
  draws: 0,
  roundDiff: 0,
  points: 0,
  form: [],
});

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

/**
 * Build one division's canonical 16-club table. Only this division's seats are
 * ever passed in, so Div 1 clubs can never face Div 2 clubs.
 */
export function buildDivisionStandings(opts: {
  division: number;
  dayKey: string;
  round: number;
  bots: BotSeat[];
  managers: ManagerSeat[];
  own?: { userId: string; clubName: string; managerName: string; ovr: number; wins: number; losses: number; roundDiff: number; points: number; draws?: number } | null;
}): SharedStanding[] {
  const division = clampDivision(opts.division);
  const humanIds = new Set<string>();
  const seats: LeagueTeam[] = [];
  const managerNames = new Map<string, string>();
  // Humans first, sorted by user id: identical seat list on every client.
  [...opts.managers]
    .sort((a, b) => a.userId.localeCompare(b.userId))
    .forEach((manager) => {
      if (seats.length >= 16 || humanIds.has(manager.userId)) return;
      humanIds.add(manager.userId);
      managerNames.set(`online-${manager.userId}`, manager.managerName);
      seats.push({
        id: `online-${manager.userId}`,
        userId: manager.userId,
        name: manager.clubName,
        manager: manager.managerName,
        kind: 'human',
        ovr: Math.max(1, Math.min(99, Math.round(manager.squadOvr) || 50)),
        played: 0, wins: 0, losses: 0, draws: 0, roundDiff: 0, points: 0, form: [],
      });
    });
  const own = opts.own;
  if (own && !humanIds.has(own.userId) && seats.length < 16) {
    humanIds.add(own.userId);
    managerNames.set(`online-${own.userId}`, own.managerName);
    seats.push({
      id: `online-${own.userId}`,
      userId: own.userId,
      name: own.clubName,
      manager: own.managerName,
      kind: 'player',
      ovr: Math.max(1, Math.min(99, Math.round(own.ovr) || 50)),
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

  const seed = `${opts.dayKey}|d${division + 1}`;
  const table = simulateLeagueTable(seats.slice(0, 16), opts.round, seed);
  // A real manager's own played results are authoritative: align their seat to
  // the shared round and keep their actual W/D/L instead of the simulated one.
  const merged = table.map((team) => {
    const managerSeat = opts.managers.find((manager) => `online-${manager.userId}` === team.id);
    if (managerSeat) {
      return alignTeamRecord({
        ...team,
        wins: managerSeat.wins,
        losses: managerSeat.losses,
        draws: managerSeat.draws,
        roundDiff: managerSeat.roundDiff,
        points: managerSeat.points,
      }, opts.round, `${seed}|human`);
    }
    if (own && `online-${own.userId}` === team.id) {
      return alignTeamRecord({
        ...team,
        wins: own.wins,
        losses: own.losses,
        roundDiff: own.roundDiff,
        points: own.points,
        ...(typeof own.draws === 'number' ? { draws: own.draws } : {}),
      }, opts.round, `${seed}|human`);
    }
    return team;
  });
  return merged
    .map((team) => rowFromTeam(team, division, opts.dayKey, managerNames.get(team.id) ?? (team.userId ? '' : 'AI MANAGER')))
    .map((row) => (row.managerName ? row : { ...row, managerName: 'MANAGER' }));
}

export const standingsService = {
  /** True when the shared Season 1 table is in use. */
  get isRemote(): boolean { return isSupabaseConfigured; },

  /** Every real manager seat, across all divisions, from `league_teams`. */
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
        return ((data ?? []) as LeagueSeatRow[])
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
   *   • a row the manager's own client persisted today wins,
   *   • otherwise the stored seat is aligned to the completed :30 rounds with the
   *     very same division seed the league table uses, so the leaderboard and
   *     the 16-club table always show identical W/D/L, RD and points.
   *
   * AI clubs are never listed. A missing `league_standings` table only costs the
   * persisted half; every registered manager is still returned.
   */
  async fetchGlobalClubs(limit = 500, dayKey = leagueDayKey()): Promise<TopClubRow[]> {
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
        }>).forEach((row) => {
          const userId = text(row.id);
          if (!userId) return;
          mergeSeat({
            userId,
            clubName: text(row.club_name, 'NEW CLUB'),
            managerName: text(row.manager_name, 'MANAGER'),
            emblem: text(row.emblem, 'shield'),
            division: clampDivision(row.division),
            ovr: int(row.team_ovr, 50),
          });
        });
        break;
      } catch (error) {
        report('[league_standings] Could not load the registered clubs. Is profiles readable?', error);
      }
    }

    // 2. The live seat overrides the registry defaults: division, team OVR and
    // the stored season record always come from `league_teams`.
    for (const columns of [
      'user_id, club_name, division, squad_ovr, wins, losses, round_diff, points, profiles(manager_name)',
      'user_id, club_name, division, squad_ovr, wins, losses, round_diff, points',
    ]) {
      try {
        const { data, error } = await client.from('league_teams').select(columns).limit(500);
        if (error) throw error;
        ((data ?? []) as LeagueSeatRow[]).forEach((raw) => {
          const userId = text(raw.user_id);
          if (!userId) return;
          // Only a real embedded name may override the registry; the seat query
          // without the profiles join has none.
          const profile = Array.isArray(raw.profiles) ? raw.profiles[0] ?? null : raw.profiles ?? null;
          const managerName = text(profile?.manager_name, '');
          mergeSeat({
            userId,
            clubName: text(raw.club_name, 'NEW CLUB'),
            managerName: managerName || undefined,
            division: clampDivision(raw.division),
            ovr: int(raw.squad_ovr, 50),
            wins: int(raw.wins),
            losses: int(raw.losses),
            draws: drawsFromRecord(raw.points, raw.wins),
            roundDiff: typeof raw.round_diff === 'number' ? Math.floor(raw.round_diff) : 0,
            points: int(raw.points),
          });
        });
        break;
      } catch (error) {
        report('[league_standings] Could not load the registered manager seats.', error);
      }
    }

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
      });
    } catch (error) {
      // The registry above already lists every club; only the freshest record is missing.
      report('[league_standings] Could not load the persisted leaderboard rows.', error);
    }

    const rows: TopClubRow[] = [...registry.values()].map((manager) => {
      // Aligned with the exact seed `buildDivisionStandings` uses for a human
      // seat, so this club's row is byte-identical to its Division Standings row.
      const seat: LeagueTeam = {
        id: `online-${manager.userId}`,
        userId: manager.userId,
        name: manager.clubName,
        manager: manager.managerName,
        kind: 'human',
        ovr: manager.ovr,
        played: 0,
        wins: manager.wins,
        losses: manager.losses,
        draws: manager.draws,
        roundDiff: manager.roundDiff,
        points: manager.points,
        form: [],
      };
      const aligned = alignTeamRecord(seat, round, `${dayKey}|d${manager.division + 1}|human`);
      return {
        rank: 0,
        userId: manager.userId,
        clubName: manager.clubName,
        managerName: manager.managerName,
        emblem: manager.emblem,
        division: manager.division,
        teamOvr: aligned.ovr,
        wins: aligned.wins,
        draws: Math.max(0, aligned.draws ?? 0),
        losses: aligned.losses,
        roundDiff: aligned.roundDiff,
        points: aligned.points,
      };
    });
    return rows
      .sort((a, b) => b.division - a.division
        || b.points - a.points
        || b.teamOvr - a.teamOvr
        || b.wins - a.wins
        || a.clubName.localeCompare(b.clubName))
      .slice(0, limit)
      .map((row, index) => ({ ...row, rank: index + 1 }));
  },

  /**
   * Recompute all 15 divisions for the exact completed :30 rounds and persist
   * the canonical rows. Bots are deterministic (any client writes the same
   * values); a manager only writes their own row, so no client can overwrite
   * another manager's season record.
   */
  async syncSeasonOne(opts: {
    botsByDivision: BotSeat[][];
    own: {
      userId: string; division: number; clubName: string; managerName: string; ovr: number;
      wins: number; losses: number; roundDiff: number; points: number; draws?: number;
    } | null;
    now?: number;
  }): Promise<{ ok: boolean; divisions: number; bots: number; own: boolean }> {
    const client = getSupabase();
    const now = opts.now ?? Date.now();
    const dayKey = leagueDayKey(now);
    if (!client) return { ok: false, divisions: 0, bots: 0, own: false };
    const round = leagueRoundsElapsed(now);
    const managers = await this.fetchManagers();
    const ownDivision = opts.own ? clampDivision(opts.own.division) : -1;
    const botRows: SharedStanding[] = [];
    const ownRows: SharedStanding[] = [];
    for (let division = 0; division < 15; division += 1) {
      const divisionManagers = managers.filter((manager) => manager.division === division && manager.userId !== opts.own?.userId);
      const own = opts.own && ownDivision === division
        ? {
          userId: opts.own.userId,
          clubName: opts.own.clubName,
          managerName: opts.own.managerName,
          ovr: opts.own.ovr,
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
      });
      rows.forEach((row) => {
        if (row.userId && row.userId === opts.own?.userId) ownRows.push(row);
        else if (!row.userId) botRows.push(row);
      });
    }
    let ok = true;
    if (botRows.length) {
      const { error } = await client.from(TABLE).upsert(botRows.map(dbPayload), { onConflict: 'season,day_key,division,club_id' });
      if (error) { ok = false; report('[league_standings] Could not persist the AI division tables.', error); }
    }
    if (ok && ownRows.length) {
      const { error } = await client.from(TABLE).upsert(ownRows.map(dbPayload), { onConflict: 'season,day_key,division,club_id' });
      if (error) { ok = false; report('[league_standings] Could not persist your season row.', error); }
    }
    return { ok, divisions: 15, bots: botRows.length, own: ownRows.length > 0 };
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
