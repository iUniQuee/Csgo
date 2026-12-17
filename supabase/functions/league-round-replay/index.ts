/**
 * Supabase Edge Function: league-round-replay
 *
 * Verifies the caller's JWT, proves the caller's club plays the requested
 * day/division/round fixture, then returns its stored replay or runs the shared
 * headless engine once and persists replay + `league_rounds` atomically.
 *
 * Deploy only after running supabase/league-round-replay.sql in the SQL editor.
 */
import { createClient } from 'npm:@supabase/supabase-js@2';
import {
  handleLeagueRoundReplay,
  type ReplayInput,
  type ReplayStanding,
  type StoredReplayRow,
} from './handler.ts';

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

  const userClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: authHeader } },
  });
  const { data: userData, error: userError } = await userClient.auth.getUser();
  const userId = userData?.user?.id ?? null;
  if (userError || !userId) return json({ ok: false, error: { code: 'UNAUTHORIZED', message: 'Sign in required.' } }, 401);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: { code: 'INVALID_REQUEST', message: 'Request body must be valid JSON.' } }, 400);
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const result = await handleLeagueRoundReplay(body, userId, {
    async getStanding(input: ReplayInput, clubId: string): Promise<ReplayStanding | null> {
      const { data, error } = await admin
        .from('league_standings')
        .select('season, day_key, division, club_id, user_id, kind')
        .eq('season', input.season)
        .eq('day_key', input.dayKey)
        .eq('division', input.division)
        .eq('club_id', clubId)
        .maybeSingle();
      if (error) throw error;
      return (data as ReplayStanding | null) ?? null;
    },
    async getStoredReplay(input: ReplayInput): Promise<StoredReplayRow | null> {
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
    },
    async saveReplayAtomic(input: ReplayInput, replay, lockedBy: string) {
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
    },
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
