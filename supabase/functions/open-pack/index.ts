/**
 * Supabase Edge Function: open-pack
 *
 * Verifies the caller's JWT, rolls the pack with the shared server engine and
 * commits the purchase through the open_pack_atomic RPC (one transaction:
 * balance, cards, save_data, live_drops, idempotency row).
 *
 * Deploy only after running supabase/pack-server.sql in the SQL editor.
 */
import { createClient } from 'npm:@supabase/supabase-js@2';
import { handleOpenPack } from './handler.ts';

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

const codeFromMessage = (message: string): string => {
  const match = /(INSUFFICIENT_COINS|DAILY_ALREADY_CLAIMED|FREE_PACK_NOT_AVAILABLE|INVALID_PACK|INVALID_QUANTITY|INVALID_SOURCE|INVALID_REQUEST|PROFILE_NOT_FOUND|REQUEST_ID_CONFLICT)/.exec(message);
  return match?.[1] ?? 'SERVER_ERROR';
};

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: { code: 'METHOD_NOT_ALLOWED', message: 'Use POST.' } }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!supabaseUrl || !anonKey || !serviceKey) {
    return json({ error: { code: 'CONFIG_MISSING', message: 'Supabase function secrets are missing.' } }, 500);
  }
  const authHeader = req.headers.get('Authorization') ?? '';
  if (!authHeader) return json({ error: { code: 'UNAUTHORIZED', message: 'Sign in required.' } }, 401);

  const userClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: authHeader } },
  });
  const { data: userData, error: userError } = await userClient.auth.getUser();
  const userId = userData?.user?.id ?? null;
  if (userError || !userId) return json({ error: { code: 'UNAUTHORIZED', message: 'Sign in required.' } }, 401);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: { code: 'INVALID_REQUEST', message: 'Request body must be valid JSON.' } }, 400);
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const result = await handleOpenPack(body, userId, {
    async getProfile(id) {
      const { data, error } = await admin
        .from('profiles')
        .select('id, coins, level, xp, manager_name, club_name, save_data, free_packs, daily_claim_at, icon_pity')
        .eq('id', id)
        .maybeSingle();
      if (error) throw error;
      return data ?? null;
    },
    async findPurchase(_id, requestId) {
      const { data, error } = await admin
        .from('pack_purchases')
        .select('user_id, result')
        .eq('request_id', requestId)
        .maybeSingle();
      if (error) throw error;
      return data ?? null;
    },
    async callAtomic(input) {
      const { data, error } = await admin.rpc('open_pack_atomic', {
        p_user_id: input.userId,
        p_request_id: input.requestId,
        p_pack_id: input.packId,
        p_quantity: input.quantity,
        p_source: input.source,
        p_client_pity: input.clientPity,
        p_roll: input.rolls,
      });
      if (error) {
        const message = error.message ?? 'Pack transaction failed.';
        return { ok: false, code: codeFromMessage(message), message };
      }
      return { ok: true, result: data };
    },
  });

  let status = result.status;
  let responseBody = result.body;
  const errorBody = responseBody?.error as { code?: string; message?: string } | undefined;
  if (errorBody?.message && /open_pack_atomic|pack_purchases|relation .* does not exist|schema cache/i.test(errorBody.message)) {
    status = 500;
    responseBody = {
      error: {
        code: 'CONFIG_MISSING',
        message: 'Run supabase/pack-server.sql in the Supabase SQL editor first.',
      },
    };
  }
  return json(responseBody, status);
});
