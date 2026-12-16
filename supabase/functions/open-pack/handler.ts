/**
 * open-pack request handler (pure, injectable dependencies).
 *
 * index.ts wires this to Supabase Auth, the profiles table and the atomic
 * open_pack_atomic RPC. Tests wire it to an in-memory store to prove that a
 * duplicate request id returns the stored result and an insufficient balance
 * changes nothing.
 */
import { isDailyClaimedToday, packIds, planPackOpen } from '../_shared/packEngine.js';

export type PackProfileRow = {
  id?: string;
  coins?: number | null;
  level?: number | null;
  xp?: number | null;
  manager_name?: string | null;
  club_name?: string | null;
  save_data?: Record<string, unknown> | null;
  /** Server-only pack state columns (see supabase/profile-server.sql). */
  free_packs?: unknown;
  daily_claim_at?: number | null;
  icon_pity?: number | null;
};

export type ExistingPurchase = {
  user_id?: string;
  result: unknown;
};

export type AtomicPackInput = {
  userId: string;
  requestId: string;
  packId: string;
  quantity: number;
  source: string;
  clientPity: number;
  rolls: Record<string, unknown>;
};

export type AtomicPackResult =
  | { ok: true; result: unknown }
  | { ok: false; code: string; message: string };

export type OpenPackDeps = {
  getProfile: (userId: string) => Promise<PackProfileRow | null>;
  findPurchase: (userId: string, requestId: string) => Promise<ExistingPurchase | null>;
  callAtomic: (input: AtomicPackInput) => Promise<AtomicPackResult>;
  now?: () => number;
};

export type HandlerResult = {
  status: number;
  body: Record<string, unknown>;
};

const errorResult = (status: number, code: string, message: string): HandlerResult => ({
  status,
  body: { error: { code, message } },
});

const errorStatus = (code: string): number => {
  if (code === 'INSUFFICIENT_COINS') return 402;
  if (code === 'DAILY_ALREADY_CLAIMED' || code === 'FREE_PACK_NOT_AVAILABLE' || code === 'REQUEST_ID_CONFLICT') return 409;
  if (code === 'INVALID_PACK' || code === 'INVALID_QUANTITY' || code === 'INVALID_SOURCE' || code === 'INVALID_REQUEST') return 400;
  return 500;
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const parseStoredResult = (value: unknown): Record<string, unknown> | null => {
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : null;
    } catch {
      return null;
    }
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
};

const readSaveData = (profile: PackProfileRow): Record<string, unknown> =>
  profile.save_data && typeof profile.save_data === 'object' && !Array.isArray(profile.save_data)
    ? profile.save_data as Record<string, unknown>
    : {};

export async function handleOpenPack(
  body: unknown,
  userId: string | null,
  deps: OpenPackDeps,
): Promise<HandlerResult> {
  if (!userId) return errorResult(401, 'UNAUTHORIZED', 'Sign in required.');
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return errorResult(400, 'INVALID_REQUEST', 'Request body must be a JSON object.');
  }
  const input = body as Record<string, unknown>;
  const requestId = typeof input.requestId === 'string' ? input.requestId.trim() : '';
  if (!UUID_PATTERN.test(requestId)) return errorResult(400, 'INVALID_REQUEST', 'requestId must be a UUID.');
  const packId = typeof input.packId === 'string' ? input.packId : '';
  if (!packIds.includes(packId as never)) return errorResult(400, 'INVALID_PACK', 'Unknown pack.');
  const quantityRaw = input.quantity ?? input.times ?? 1;
  const quantity = Number(quantityRaw);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 5) {
    return errorResult(400, 'INVALID_QUANTITY', 'Pack quantity must be between 1 and 5.');
  }
  const source = typeof input.source === 'string' ? input.source : '';
  if (source !== 'paid' && source !== 'daily' && source !== 'reward') {
    return errorResult(400, 'INVALID_SOURCE', 'Unknown pack source.');
  }
  const clientPity = Math.max(0, Math.min(30, Math.floor(Number(input.clientPity) || 0)));

  try {
    // Idempotency: a request id that already completed returns its first result
    // before rolling anything or touching the balance.
    const existing = await deps.findPurchase(userId, requestId);
    if (existing) {
      if (existing.user_id && existing.user_id !== userId) {
        return errorResult(409, 'REQUEST_ID_CONFLICT', 'This request id belongs to another club.');
      }
      const stored = parseStoredResult(existing.result);
      if (stored) return { status: 200, body: stored };
    }

    const profile = await deps.getProfile(userId);
    if (!profile) return errorResult(404, 'PROFILE_NOT_FOUND', 'Club profile not found.');
    const saveData = readSaveData(profile);
    const now = deps.now ? deps.now() : Date.now();
    // Pack state lives in server columns only; save_data is never trusted.
    const dailyClaimAt = Math.max(0, Math.floor(Number(profile.daily_claim_at) || 0));
    const storedPity = profile.icon_pity;
    const pity = typeof storedPity === 'number' && Number.isFinite(storedPity)
      ? Math.max(0, Math.min(30, Math.floor(storedPity)))
      : clientPity;
    const league = saveData.league && typeof saveData.league === 'object' && !Array.isArray(saveData.league)
      ? saveData.league as Record<string, unknown>
      : {};
    const ownedCoaches = Array.isArray(saveData.ownedCoaches) ? saveData.ownedCoaches : [];
    const ownedCoachIds = ownedCoaches
      .map((coach) => (coach && typeof coach === 'object' ? String((coach as { id?: unknown }).id ?? '') : String(coach ?? '')))
      .filter(Boolean);
    const freePacks = Array.isArray(profile.free_packs)
      ? profile.free_packs.filter((entry): entry is string => typeof entry === 'string')
      : [];

    const plan = planPackOpen(
      {
        coins: Math.max(0, Math.floor(Number(profile.coins) || 0)),
        level: Number(profile.level) || 1,
        managerXp: typeof saveData.managerXp === 'number' ? saveData.managerXp : Number(profile.xp) || 0,
        season: Math.max(1, Math.floor(Number(league.season) || 1)),
        pity,
        ownedCoachIds,
        managerName: String(profile.manager_name ?? 'Manager'),
        clubName: String(profile.club_name ?? 'Club'),
        dailyClaimedToday: isDailyClaimedToday(dailyClaimAt, now),
        freePacks,
      },
      { requestId, packId: packId as never, quantity, source },
      { now },
    );
    if (!plan.ok) return errorResult(errorStatus(plan.error.code), plan.error.code, plan.error.message);

    const atomic = await deps.callAtomic({
      userId,
      requestId,
      packId: plan.packId,
      quantity: plan.quantity,
      source: plan.source,
      clientPity,
      rolls: {
        cards: plan.cards,
        coaches: plan.coaches,
        pity: plan.pity,
        pityHit: plan.pityHit,
        xpGain: plan.xpGain,
      },
    });
    if (!atomic.ok) return errorResult(errorStatus(atomic.code), atomic.code, atomic.message);
    const stored = parseStoredResult(atomic.result);
    if (!stored) return errorResult(500, 'SERVER_ERROR', 'The pack server returned an empty result.');
    return { status: 200, body: stored };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error ?? 'Unknown error');
    return errorResult(500, 'SERVER_ERROR', message);
  }
}
