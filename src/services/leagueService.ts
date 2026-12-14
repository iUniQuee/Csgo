/**
 * Live division service, backed by `public.league_teams`.
 *
 * One row per real manager. The row carries the seat (division + zone) and the
 * season record, while `profiles` carries the club identity, so a zone read can
 * embed the manager name and avatar. When Supabase is not configured every call
 * degrades to an empty result and the app keeps using its AI-only rooms.
 */
import { getSupabase, isSupabaseConfigured } from './supabase';

export type OnlineTeamRow = {
  userId: string;
  clubName: string;
  managerName: string;
  avatar: string;
  division: number;
  zone: number;
  squadOvr: number;
  wins: number;
  losses: number;
  roundDiff: number;
  points: number;
  updatedAt: number;
};

export type MyTeamRow = {
  userId: string;
  clubName: string;
  division: number;
  zone: number;
  squadOvr: number;
  wins: number;
  losses: number;
  roundDiff: number;
  points: number;
};

export type TopClubRow = {
  rank: number;
  userId: string;
  clubName: string;
  managerName: string;
  emblem: string;
  division: number;
  teamOvr: number;
  wins: number;
  /** 12:12 draws; points = wins × 3 + draws. */
  draws: number;
  losses: number;
  roundDiff: number;
  points: number;
};

type ProfileEmbed = { manager_name?: string | null; avatar?: string | null } | null;

type TeamRow = {
  user_id?: string | null;
  club_name?: string | null;
  division?: number | null;
  zone?: number | null;
  squad_ovr?: number | null;
  wins?: number | null;
  losses?: number | null;
  round_diff?: number | null;
  points?: number | null;
  updated_at?: string | null;
  profiles?: ProfileEmbed | ProfileEmbed[];
};

const number = (value: unknown, fallback = 0): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
const text = (value: unknown, fallback = ''): string => (typeof value === 'string' && value.trim() ? value.trim() : fallback);

/** `profiles(...)` comes back as an object, or an array on older PostgREST versions. */
const embeddedProfile = (row: TeamRow): ProfileEmbed => {
  if (Array.isArray(row.profiles)) return row.profiles[0] ?? null;
  return row.profiles ?? null;
};

/** Reported once, so a missing table does not spam the console every minute. */
let reported = false;
let reportedEmpty = false;
const report = (message: string, error: unknown): void => {
  if (reported) return;
  reported = true;
  console.warn(message, error);
};

export const leagueService = {
  /** True when the live division table is in use. */
  get isRemote(): boolean { return isSupabaseConfigured; },

  /**
   * Every real manager registered in one division, across all its zones.
   *
   * The division is one shared 16-seat table: `league_teams` rows carry the live
   * record, and `profiles` fills in managers who registered but have not written
   * a seat yet. The caller adds AI clubs only for the remaining seats, so two
   * managers in Division 5 see each other instead of two separate bot rooms.
   */
  async fetchDivision(division: number): Promise<OnlineTeamRow[]> {
    const client = getSupabase();
    if (!client) return [];
    const seats = new Map<string, OnlineTeamRow>();
    const divisionFilter = division === 0 ? 'division.eq.0,division.is.null' : `division.eq.${division}`;

    // 1. Every registered manager in the division, seat record or not. This is
    // what keeps a brand-new account in the same room as the managers who were
    // already there: each real player is returned exactly once.
    try {
      const { data, error } = await client
        .from('profiles')
        .select('id, club_name, manager_name, avatar, division, zone, updated_at')
        .or(divisionFilter)
        .order('updated_at', { ascending: true })
        .limit(64);
      if (error) throw error;
      (data ?? []).forEach((raw) => {
        const row = raw as { id?: string | null; club_name?: string | null; manager_name?: string | null; avatar?: string | null; updated_at?: string | null };
        const userId = text(row.id);
        if (!userId) return;
        seats.set(userId, {
          userId,
          clubName: text(row.club_name, 'NEW CLUB'),
          managerName: text(row.manager_name, 'MANAGER'),
          avatar: text(row.avatar, 'falcon'),
          division,
          zone: 0,
          squadOvr: 50,
          wins: 0,
          losses: 0,
          roundDiff: 0,
          points: 0,
          updatedAt: row.updated_at ? Date.parse(row.updated_at) : 0,
        });
      });
    } catch (error) {
      report('[profiles] Could not load the division managers.', error);
    }

    // 2. The live seat record overrides the profile defaults: wins, losses,
    // round difference and points always come from `league_teams`, so existing
    // managers keep their season record. Older schemas without the profiles
    // relationship still work through the plain select.
    const selects = [
      'user_id, club_name, division, zone, squad_ovr, wins, losses, round_diff, points, updated_at, profiles(manager_name, avatar)',
      'user_id, club_name, division, zone, squad_ovr, wins, losses, round_diff, points, updated_at',
    ];
    for (const columns of selects) {
      try {
        const { data, error } = await client
          .from('league_teams')
          .select(columns)
          .or(divisionFilter)
          .order('updated_at', { ascending: true })
          .limit(64);
        if (error) throw error;
        (data ?? []).forEach((raw) => {
          const row = raw as TeamRow;
          const userId = text(row.user_id);
          if (!userId) return;
          const profile = embeddedProfile(row);
          const known = seats.get(userId);
          seats.set(userId, {
            userId,
            clubName: text(row.club_name, known?.clubName ?? 'NEW CLUB'),
            managerName: text(profile?.manager_name, known?.managerName ?? 'MANAGER'),
            avatar: text(profile?.avatar, known?.avatar ?? 'falcon'),
            division,
            // One shared table per division: every real manager joins Zone A
            // until the room is full, whatever zone column an old row carries.
            zone: 0,
            squadOvr: number(row.squad_ovr, known?.squadOvr ?? 50),
            wins: number(row.wins, known?.wins ?? 0),
            losses: number(row.losses, known?.losses ?? 0),
            roundDiff: number(row.round_diff, known?.roundDiff ?? 0),
            points: number(row.points, known?.points ?? 0),
            updatedAt: row.updated_at ? Date.parse(row.updated_at) : known?.updatedAt ?? 0,
          });
        });
        break;
      } catch (error) {
        report('[league_teams] Could not load the division table. Did you run the SQL script?', error);
      }
    }

    if (seats.size === 0 && !reportedEmpty) {
      // RLS denies reads by returning zero rows rather than an error, so this
      // is the only reliable client-side signal that the public SELECT policy
      // or table grant is missing in the deployed project.
      reportedEmpty = true;
      console.warn(`[league_teams] Division ${division + 1} returned no managers. If accounts exist, run supabase/fix-division-room.sql so profiles and league_teams have public SELECT policies and grants.`);
    }

    // Ranked exactly like the table: points, then round difference, then the
    // manager who has held the seat longest.
    return [...seats.values()]
      .sort((a, b) => b.points - a.points || b.roundDiff - a.roundDiff || a.updatedAt - b.updatedAt)
      .slice(0, 16);
  },

  /**
   * The signed-in manager's division, as the server records it.
   *
   * `league_teams` is the live seat and `profiles` mirrors it, so the seat wins
   * and the profile is read only when no seat row exists yet. A browser save is
   * never consulted here: the server value is the only division a client shows.
   */
  async fetchMyDivision(userId: string): Promise<number | null> {
    const client = getSupabase();
    if (!client || !userId) return null;
    const read = async (table: 'league_teams' | 'profiles', column: string): Promise<number | null> => {
      try {
        const { data, error } = await client.from(table).select('division').eq(column, userId).maybeSingle();
        if (error) throw error;
        const value = Number((data as { division?: number | null } | null)?.division);
        return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : null;
      } catch (error) {
        report(`[${table}] Could not read your league division.`, error);
        return null;
      }
    };
    const seat = await read('league_teams', 'user_id');
    if (seat !== null) return seat;
    return read('profiles', 'id');
  },

  /**
   * Monthly season reset: every real manager drops 4 divisions, whatever the
   * division and whatever their rank (Division 15 → 11, Division 5 → 1).
   *
   * `apply_monthly_human_relegation` runs on the server so every browser reads
   * the same seat. It is keyed by the closed month, so replaying it moves
   * nobody; AI clubs keep their division and Division 1 is the floor.
   */
  async applyMonthlyHumanRelegation(monthKey: string): Promise<{ ok: boolean; moved: number }> {
    const client = getSupabase();
    if (!client || !monthKey) return { ok: false, moved: 0 };
    try {
      const { data, error } = await client.rpc('apply_monthly_human_relegation', { p_month_key: monthKey });
      if (error) throw error;
      const row = (Array.isArray(data) ? data[0] : data) as { ok?: boolean; moved?: number } | null;
      return {
        ok: row?.ok !== false,
        moved: Math.max(0, Math.floor(Number(row?.moved) || 0)),
      };
    } catch (error) {
      report('[league_teams] Could not apply the monthly relegation. Did you run supabase/league-monthly-relegation.sql?', error);
      return { ok: false, moved: 0 };
    }
  },

  /** Upsert the signed-in manager's seat after every result / zone change. */
  async saveMyTeam(row: MyTeamRow): Promise<boolean> {
    const client = getSupabase();
    if (!client) return false;
    try {
      const { error } = await client.from('league_teams').upsert({
        user_id: row.userId,
        club_name: row.clubName,
        division: Math.max(0, Math.floor(Number(row.division) || 0)),
        // Zone A is the only room per division; old NULL/zone-B rows converge here.
        zone: 0,
        squad_ovr: row.squadOvr,
        wins: row.wins,
        losses: row.losses,
        round_diff: row.roundDiff,
        points: row.points,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id' });
      if (error) throw error;
      return true;
    } catch (error) {
      report('[league_teams] Could not save your league seat. Did you run the SQL script?', error);
      return false;
    }
  },
};
