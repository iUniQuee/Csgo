/**
 * league-round-replay request handler (pure, injectable dependencies).
 *
 * index.ts wires this to Supabase Auth, `league_standings`,
 * `league_round_replay` and the atomic `save_league_round_replay_atomic` RPC.
 * Tests wire it to in-memory doubles.
 */
import {
  REPLAY_ENGINE,
  leagueReplaySeed,
  replayMapFor,
  replayTacticFor,
  resolveReplayMatchup,
  runLeagueReplay,
  type LeagueProfileRow,
  type LeagueReplayResult,
  type ReplayKda,
  type ReplayRound,
} from '../_shared/radarReplay.js';

export type ReplayStanding = {
  season: number;
  day_key: string;
  division: number;
  club_id: string;
  user_id: string | null;
  kind: string | null;
  ovr?: number | null;
  club_name?: string | null;
};

export type ReplayInput = {
  season: number;
  dayKey: string;
  division: number;
  round: number;
  homeId: string;
  awayId: string;
};

export type StoredReplayRow = {
  season: number;
  day_key: string;
  division: number;
  round: number;
  home_id: string;
  away_id: string;
  match_id: string;
  seed: number | string;
  home_score: number;
  away_score: number;
  winner_id: string;
  replay_data: unknown;
  kda: unknown;
  engine: string | null;
  locked_at?: string | null;
  locked_by?: string | null;
};

export type LeagueReplayResponse = LeagueReplayResult & {
  ok: true;
  created: boolean;
};

export type HandlerDeps = {
  getStanding(input: ReplayInput, clubId: string): Promise<ReplayStanding | null>;
  /** Optional human-club profile lookup for real lineups; missing falls back to neutral. */
  getClubProfile?(userId: string): Promise<LeagueProfileRow | null>;
  getStoredReplay(input: ReplayInput): Promise<StoredReplayRow | null>;
  saveReplayAtomic(
    input: ReplayInput,
    replay: LeagueReplayResult,
    userId: string,
  ): Promise<
    | { ok: true; created: boolean; row: StoredReplayRow | null }
    | { ok: false; reason?: string }
  >;
};

export type HandlerResult = { status: number; body: Record<string, unknown> };

const errorResult = (status: number, code: string, message: string): HandlerResult => ({
  status,
  body: { ok: false, error: { code, message } },
});

const toInt = (value: unknown): number => {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof number === 'number' && Number.isFinite(number) ? Math.trunc(number) : NaN;
};

const toText = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

export const parseReplayInput = (raw: unknown): ReplayInput | null => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const body = raw as Record<string, unknown>;
  const season = toInt(body.season ?? body.p_season);
  const division = toInt(body.division ?? body.p_division);
  const round = toInt(body.round ?? body.p_round);
  const dayKey = toText(body.dayKey ?? body.day_key ?? body.p_day_key);
  const homeId = toText(body.homeId ?? body.home_id ?? body.p_home_id);
  const awayId = toText(body.awayId ?? body.away_id ?? body.p_away_id);
  if (!Number.isFinite(season) || !Number.isFinite(division) || !Number.isFinite(round)) return null;
  if (season < 1 || season > 99) return null;
  if (division < 0 || division > 14) return null;
  if (round < 0 || round > 23) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) return null;
  const [year, month, day] = dayKey.split('-').map(Number);
  const parsedDay = new Date(Date.UTC(year, month - 1, day));
  if (parsedDay.getUTCFullYear() !== year || parsedDay.getUTCMonth() !== month - 1 || parsedDay.getUTCDate() !== day) return null;
  if (!homeId || !awayId || homeId === awayId) return null;
  if (homeId.length > 120 || awayId.length > 120) return null;
  return { season, dayKey, division, round, homeId, awayId };
};

export const isHumanStanding = (row: ReplayStanding | null): boolean =>
  Boolean(row && (row.user_id || row.kind === 'human' || row.kind === 'player' || row.club_id.startsWith('online-')));

export const ownsFixture = (rows: ReplayStanding[], userId: string): boolean => {
  if (!userId) return false;
  const club = `online-${userId}`;
  return rows.some((row) => row.user_id === userId || row.club_id === club);
};

const normalizeKda = (value: unknown, fallback: ReplayKda | undefined): ReplayKda => {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const typed = value as Partial<ReplayKda>;
    if (Array.isArray(typed.home) && Array.isArray(typed.away)) return { home: typed.home, away: typed.away };
  }
  return fallback ?? { home: [], away: [] };
};

/** Maps one stored `league_round_replay` row to the client response shape. */
export const replayFromRow = (row: StoredReplayRow, created: boolean): LeagueReplayResponse => {
  const data = row.replay_data && typeof row.replay_data === 'object' && !Array.isArray(row.replay_data)
    ? row.replay_data as Partial<LeagueReplayResult>
    : {};
  const seed = Number(row.seed) >>> 0;
  const input: ReplayInput = {
    season: Number(row.season),
    dayKey: String(row.day_key),
    division: Number(row.division),
    round: Number(row.round),
    homeId: String(row.home_id),
    awayId: String(row.away_id),
  };
  const rounds: ReplayRound[] = Array.isArray(data.rounds) ? data.rounds as ReplayRound[] : [];
  return {
    ok: true,
    created,
    engine: row.engine || data.engine || REPLAY_ENGINE,
    matchId: String(row.match_id),
    seed,
    map: data.map || replayMapFor(seed),
    tactic: data.tactic || replayTacticFor(seed),
    season: input.season,
    dayKey: input.dayKey,
    division: input.division,
    round: input.round,
    homeId: input.homeId,
    awayId: input.awayId,
    homeScore: Number(row.home_score),
    awayScore: Number(row.away_score),
    winnerId: String(row.winner_id),
    elapsedMs: Number(data.elapsedMs) || 0,
    rounds,
    kda: normalizeKda(row.kda, data.kda),
    ...(data.matchups ? { matchups: data.matchups } : {}),
  };
};

export async function handleLeagueRoundReplay(
  rawBody: unknown,
  userId: string,
  deps: HandlerDeps,
): Promise<HandlerResult> {
  try {
    if (!userId) return errorResult(401, 'UNAUTHORIZED', 'Sign in required.');
    const input = parseReplayInput(rawBody);
    if (!input) return errorResult(400, 'INVALID_REQUEST', 'season, dayKey, division, round, homeId and awayId are required.');

    const [homeStanding, awayStanding] = await Promise.all([
      deps.getStanding(input, input.homeId),
      deps.getStanding(input, input.awayId),
    ]);
    if (!homeStanding || !awayStanding) {
      return errorResult(404, 'FIXTURE_NOT_FOUND', 'The fixture is not part of this day/division.');
    }
    const rows = [homeStanding, awayStanding];
    if (!isHumanStanding(homeStanding) && !isHumanStanding(awayStanding)) {
      return errorResult(422, 'AI_FIXTURE', 'AI vs AI fixtures use the light auto-sim and store no replay.');
    }
    if (!ownsFixture(rows, userId)) {
      return errorResult(403, 'NOT_FIXTURE_PARTICIPANT', 'Your club does not play this fixture.');
    }

    // Stored replay is authoritative: refresh/duplicate calls never re-run.
    const stored = await deps.getStoredReplay(input);
    if (stored) return { status: 200, body: replayFromRow(stored, false) as unknown as Record<string, unknown> };

    const matchup = await resolveReplayMatchup(
      { clubId: homeStanding.club_id, userId: homeStanding.user_id, kind: homeStanding.kind, ovr: homeStanding.ovr, clubName: homeStanding.club_name },
      { clubId: awayStanding.club_id, userId: awayStanding.user_id, kind: awayStanding.kind, ovr: awayStanding.ovr, clubName: awayStanding.club_name },
      deps.getClubProfile,
    );
    const replay = runLeagueReplay(input, matchup);
    const saved = await deps.saveReplayAtomic(input, replay, userId);
    if (!saved.ok) {
      return errorResult(409, 'SAVE_REFUSED', saved.reason || 'The replay could not be saved.');
    }
    const row = saved.row ?? {
      season: replay.season,
      day_key: replay.dayKey,
      division: replay.division,
      round: replay.round,
      home_id: replay.homeId,
      away_id: replay.awayId,
      match_id: replay.matchId,
      seed: replay.seed,
      home_score: replay.homeScore,
      away_score: replay.awayScore,
      winner_id: replay.winnerId,
      replay_data: replay,
      kda: replay.kda,
      engine: replay.engine,
    };
    return { status: 200, body: replayFromRow(row, saved.created) as unknown as Record<string, unknown> };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error ?? 'Unknown error');
    return errorResult(500, 'SERVER_ERROR', message);
  }
}

export { leagueReplaySeed };
