/**
 * Supabase Edge Function: league-round-replay
 *
 * Two modes:
 *   • Signed-in manager (`Authorization: Bearer <user JWT>`): verifies the
 *     caller, proves the caller's club plays the requested day/division/round
 *     fixture, then returns its stored replay or runs the shared headless
 *     engine once and persists replay + `league_rounds` atomically.
 *   • Automatic cron (`Authorization: Bearer <service role key>`, body
 *     `{ "auto": true }`): fills every missed human fixture of completed
 *     rounds on the current league day (or an explicit day for repair) with the
 *     exact same deterministic replay and refreshes the cached standings.
 *
 * Deploy only after running supabase/league-round-replay.sql and
 * supabase/league-round-auto.sql in the SQL editor.
 */
import { createClient } from 'npm:@supabase/supabase-js@2';
import {
  handleLeagueRoundReplay,
  type ReplayInput,
  type ReplayStanding,
  type StoredReplayRow,
} from './handler.ts';
import {
  handleLeagueRoundAuto,
  type AutoDeps,
} from './auto.ts';
import type { LeagueProfileRow } from '../_shared/radarReplay.js';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8' },
  });

const fetchAllPages = async <T>(fetchPage: (from: number, to: number) => Promise<T[]>, pageSize = 1000): Promise<T[]> => {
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

const toNumber = (value: unknown, fallback = 0): number => {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof number === 'number' && Number.isFinite(number) ? number : fallback;
};

const toText = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: 'Use POST.' } }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!supabaseUrl || !anonKey || !serviceKey) {
    return json({ ok: false, error: { code: 'CONFIG_MISSING', message: 'Supabase function secrets are missing.' } }, 500);
  }
  const authHeader = req.headers.get('Authorization') ?? '';
  if (!authHeader) return json({ ok: false, error: { code: 'UNAUTHORIZED', message: 'Sign in required.' } }, 401);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: { code: 'INVALID_REQUEST', message: 'Request body must be valid JSON.' } }, 400);
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const getStoredReplay = async (input: ReplayInput): Promise<StoredReplayRow | null> => {
    const { data, error } = await admin
      .from('league_round_replay')
      .select('*')
      .eq('season', input.season)
      .eq('day_key', input.dayKey)
      .eq('division', input.division)
      .eq('round', input.round)
      .eq('home_id', input.homeId)
      .eq('away_id', input.awayId)
      .maybeSingle();
    if (error) throw error;
    if (data) return data as StoredReplayRow;
    // Accept a stored row written with the opposite orientation of the pair.
    const reversed = await admin
      .from('league_round_replay')
      .select('*')
      .eq('season', input.season)
      .eq('day_key', input.dayKey)
      .eq('division', input.division)
      .eq('round', input.round)
      .eq('home_id', input.awayId)
      .eq('away_id', input.homeId)
      .maybeSingle();
    if (reversed.error) throw reversed.error;
    return (reversed.data as StoredReplayRow | null) ?? null;
  };

  // Real club lineups: the service role reads the saved five, coach and perks.
  // Any lookup failure returns null so the resolver falls back to neutral 70.
  const getClubProfile = async (userId: string): Promise<LeagueProfileRow | null> => {
    const id = toText(userId);
    if (!id) return null;
    for (const columns of [
      'id, active_squad, owned_cards, save_data, perks, level',
      'id, active_squad, owned_cards, save_data',
      'id, active_squad, owned_cards',
    ]) {
      try {
        const { data, error } = await admin.from('profiles').select(columns).eq('id', id).maybeSingle();
        if (!error) return (data as LeagueProfileRow | null) ?? null;
      } catch {
        // Try the next column set; the fixture still plays with neutral fallback.
      }
    }
    return null;
  };

  const saveReplayAtomic = async (input: ReplayInput, replay, lockedBy: string | null) => {
    const { data, error } = await admin.rpc('save_league_round_replay_atomic', {
      p_season: input.season,
      p_day_key: input.dayKey,
      p_division: input.division,
      p_round: input.round,
      p_home_id: input.homeId,
      p_away_id: input.awayId,
      p_match_id: replay.matchId,
      p_seed: replay.seed,
      p_home_score: replay.homeScore,
      p_away_score: replay.awayScore,
      p_winner_id: replay.winnerId,
      p_replay_data: replay,
      p_kda: replay.kda,
      p_engine: replay.engine,
      p_locked_by: lockedBy,
    });
    if (error) {
      const message = error.message ?? 'Replay transaction failed.';
      if (/save_league_round_replay_atomic|league_round_replay|relation .* does not exist|schema cache/i.test(message)) {
        throw new Error('Run supabase/league-round-replay.sql in the Supabase SQL editor first.');
      }
      throw error;
    }
    const payload = (Array.isArray(data) ? data[0] : data) as { ok?: boolean; created?: boolean; reason?: string; replay?: StoredReplayRow } | null;
    if (!payload || payload.ok !== true) {
      return { ok: false as const, reason: payload?.reason ?? 'save-failed' };
    }
    return { ok: true as const, created: payload.created === true, row: payload.replay ?? null };
  };

  // Automatic mode: the service-role key is never available to browser users.
  const bearer = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (bearer === serviceKey) {
    const autoDeps: AutoDeps = {
      async getSeason(dayKey: string): Promise<number> {
        const { data, error } = await admin
          .from('league_standings')
          .select('season')
          .eq('day_key', dayKey)
          .order('season', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (error) throw error;
        return Math.max(1, Math.trunc(toNumber((data as { season?: unknown } | null)?.season, 1)));
      },
      async getStandings(season: number, dayKey: string) {
        const rows = await fetchAllPages(async (from, to) => {
          const { data, error } = await admin
            .from('league_standings')
            .select('division, club_id, club_name, user_id, kind, ovr')
            .eq('season', season)
            .eq('day_key', dayKey)
            .order('division', { ascending: true })
            .order('club_id', { ascending: true })
            .range(from, to);
          if (error) throw error;
          return (data ?? []) as Array<Record<string, unknown>>;
        });
        return rows.flatMap((row) => {
          const clubId = toText(row.club_id);
          if (!clubId) return [];
          return [{
            division: Math.max(0, Math.min(14, Math.trunc(toNumber(row.division)))),
            clubId,
            clubName: toText(row.club_name) || null,
            userId: toText(row.user_id) || null,
            kind: toText(row.kind) || null,
            ovr: Math.max(1, Math.min(99, Math.round(toNumber(row.ovr, 50)) || 50)),
          }];
        });
      },
      async getFixtures(season: number, dayKey: string) {
        const rows = await fetchAllPages(async (from, to) => {
          const { data, error } = await admin
            .from('league_rounds')
            .select('division, round, home_id, away_id, home_score, away_score')
            .eq('season', season)
            .eq('day_key', dayKey)
            .order('division', { ascending: true })
            .order('round', { ascending: true })
            .order('home_id', { ascending: true })
            .order('away_id', { ascending: true })
            .range(from, to);
          if (error) throw error;
          return (data ?? []) as Array<Record<string, unknown>>;
        });
        return rows.flatMap((row) => {
          const homeId = toText(row.home_id);
          const awayId = toText(row.away_id);
          if (!homeId || !awayId) return [];
          return [{
            division: Math.max(0, Math.min(14, Math.trunc(toNumber(row.division)))),
            round: Math.trunc(toNumber(row.round)),
            homeId,
            awayId,
            homeScore: Math.trunc(toNumber(row.home_score)),
            awayScore: Math.trunc(toNumber(row.away_score)),
          }];
        });
      },
      async getResets(season: number, dayKey: string) {
        try {
          const { data, error } = await admin
            .from('league_day_resets')
            .select('division, from_round')
            .eq('season', season)
            .eq('day_key', dayKey);
          if (error) throw error;
          return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
            division: Math.trunc(toNumber(row.division)),
            fromRound: Math.trunc(toNumber(row.from_round)),
          }));
        } catch (error) {
          // Optional table: without it every division starts at round 0.
          console.warn('league-round-auto: league_day_resets not readable', error);
          return [];
        }
      },
      getStoredReplay,
      getClubProfile,
      saveReplayAtomic,
      async saveBotFixtures(input) {
        const p_fixtures = input.fixtures.map((row) => ({
          division: row.division,
          round: row.round,
          home_id: row.homeId,
          away_id: row.awayId,
          home_score: row.homeScore,
          away_score: row.awayScore,
          engine: 'radar-series-v4',
        }));
        const { data, error } = await admin.rpc('save_league_round_auto_bots', {
          p_season: input.season,
          p_day_key: input.dayKey,
          p_fixtures,
        });
        if (error) {
          const message = error.message ?? 'Bot fixture save failed.';
          if (/save_league_round_auto_bots|does not exist|schema cache/i.test(message)) {
            return { ok: false as const, reason: 'run supabase/league-round-auto.sql' };
          }
          throw error;
        }
        const payload = (Array.isArray(data) ? data[0] : data) as { ok?: boolean; inserted?: number; reason?: string } | null;
        if (!payload || payload.ok !== true) {
          return { ok: false as const, reason: payload?.reason ?? 'save-failed' };
        }
        return { ok: true as const, inserted: Math.max(0, Math.trunc(toNumber(payload.inserted))) };
      },
      async syncStandings(season: number, dayKey: string): Promise<boolean> {
        const { error } = await admin.rpc('sync_league_day_from_rounds', {
          p_season: season,
          p_day_key: dayKey,
        });
        if (error) {
          const message = error.message ?? '';
          if (/sync_league_day_from_rounds|does not exist|schema cache/i.test(message)) {
            console.warn('league-round-auto: run supabase/league-round-auto.sql to install sync_league_day_from_rounds.');
            return false;
          }
          throw error;
        }
        return true;
      },
    };
    const result = await handleLeagueRoundAuto(body, autoDeps);
    return json(result.body, result.status);
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: authHeader } },
  });
  const { data: userData, error: userError } = await userClient.auth.getUser();
  const userId = userData?.user?.id ?? null;
  if (userError || !userId) return json({ ok: false, error: { code: 'UNAUTHORIZED', message: 'Sign in required.' } }, 401);

  const result = await handleLeagueRoundReplay(body, userId, {
    async getStanding(input: ReplayInput, clubId: string): Promise<ReplayStanding | null> {
      const { data, error } = await admin
        .from('league_standings')
        .select('season, day_key, division, club_id, club_name, user_id, kind, ovr')
        .eq('season', input.season)
        .eq('day_key', input.dayKey)
        .eq('division', input.division)
        .eq('club_id', clubId)
        .maybeSingle();
      if (error) throw error;
      return (data as ReplayStanding | null) ?? null;
    },
    getStoredReplay,
    getClubProfile,
    saveReplayAtomic,
  });

  let status = result.status;
  let responseBody = result.body;
  const errorBody = responseBody?.error as { code?: string; message?: string } | undefined;
  if (errorBody?.message && /league_round_replay|save_league_round_replay_atomic|relation .* does not exist|schema cache/i.test(errorBody.message)) {
    status = 500;
    responseBody = {
      ok: false,
      error: {
        code: 'CONFIG_MISSING',
        message: 'Run supabase/league-round-replay.sql in the Supabase SQL editor first.',
      },
    };
  }
  return json(responseBody, status);
});
