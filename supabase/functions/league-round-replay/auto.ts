/**
 * Automatic server-side replay for missed league fixtures.
 *
 * Runs from the `:40` cron call (service-role only) and can also be called to
 * repair a finished day. Each round is processed in order, division by
 * division:
 *
 *   • Every fixture already recorded in `league_rounds` is kept as it is. A
 *     club that already played a round never gets a second fixture.
 *   • AI-vs-AI fixtures use the same light deterministic auto-sim score as the
 *     client (`radar-series-v4`) and are written in one insert-only batch
 *     (`save_league_round_auto_bots`). They store no radar replay row.
 *   • Human fixtures are planned with the same pairing rules (round-robin for
 *     rounds 0–14, ranked two-stage bracket for rounds 15–23) and written only
 *     through `save_league_round_replay_atomic` with the deterministic
 *     `runLeagueReplay` engine.
 *
 * The work is chunked: one invocation runs at most `maxReplays` (default 8)
 * human replays, then stops before the next round and reports `pending > 0`.
 * The next `:40` call resumes from the recorded rounds, so a slow day catches
 * up without hitting the Edge CPU limit or the pg_net timeout.
 */
import {
  AUTO_SLOTS_PER_DAY,
  autoFixtureScore,
  autoLeagueDayKey,
  autoLeagueRoundsElapsed,
  isHumanAutoClub,
  planAutoRoundFixtures,
  type AutoFixtureRow,
  type AutoStandingRow,
} from '../_shared/leagueAutoFixtures.js';
import {
  resolveReplayMatchup,
  runLeagueReplay,
  type LeagueProfileRow,
  type LeagueReplayResult,
} from '../_shared/radarReplay.js';
import type {
  HandlerResult,
  ReplayInput,
  StoredReplayRow,
} from './handler.ts';

export type AutoResetRow = { division: number; fromRound: number };

export type AutoBotFixtureRow = {
  division: number;
  round: number;
  homeId: string;
  awayId: string;
  homeScore: number;
  awayScore: number;
};

export type AutoDeps = {
  getSeason(dayKey: string): Promise<number>;
  getStandings(season: number, dayKey: string): Promise<AutoStandingRow[]>;
  getFixtures(season: number, dayKey: string): Promise<AutoFixtureRow[]>;
  getResets(season: number, dayKey: string): Promise<AutoResetRow[]>;
  getStoredReplay(input: ReplayInput): Promise<StoredReplayRow | null>;
  /** Optional human-club profile lookup for real lineups; missing falls back to neutral. */
  getClubProfile?(userId: string): Promise<LeagueProfileRow | null>;
  saveReplayAtomic(
    input: ReplayInput,
    replay: LeagueReplayResult,
    lockedBy: string | null,
  ): Promise<
    | { ok: true; created: boolean; row: StoredReplayRow | null }
    | { ok: false; reason?: string }
  >;
  /** Insert-only batch writer for AI-vs-AI fixtures (service role only). */
  saveBotFixtures?(input: {
    season: number;
    dayKey: string;
    fixtures: AutoBotFixtureRow[];
  }): Promise<{ ok: boolean; inserted: number; reason?: string }>;
  syncStandings?(season: number, dayKey: string): Promise<boolean>;
  now?(): number;
};

type AutoOptions = {
  dayKey: string | null;
  season: number | null;
  rounds: number[] | null;
  untilRound: number | null;
  maxReplays: number | null;
};

const AUTO_MAX_REPLAYS_PER_CALL = 8;
const AUTO_MAX_REPLAYS_LIMIT = 24;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const toInt = (value: unknown): number => {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof number === 'number' && Number.isFinite(number) ? Math.trunc(number) : NaN;
};

const validDayKey = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
};

export const parseAutoOptions = (raw: unknown): AutoOptions | null => {
  if (raw === null || raw === undefined) return { dayKey: null, season: null, rounds: null, untilRound: null, maxReplays: null };
  if (!isRecord(raw)) return null;
  let dayKey: string | null = null;
  const rawDay = raw.dayKey ?? raw.day_key;
  if (rawDay !== undefined && rawDay !== null && rawDay !== '') {
    if (typeof rawDay !== 'string' || !validDayKey(rawDay.trim())) return null;
    dayKey = rawDay.trim();
  }
  let season: number | null = null;
  const rawSeason = raw.season;
  if (rawSeason !== undefined && rawSeason !== null && rawSeason !== '') {
    const parsed = toInt(rawSeason);
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 99) return null;
    season = parsed;
  }
  let rounds: number[] | null = null;
  if (raw.rounds !== undefined && raw.rounds !== null) {
    if (!Array.isArray(raw.rounds) || raw.rounds.length > AUTO_SLOTS_PER_DAY) return null;
    const parsed = raw.rounds.map(toInt);
    if (parsed.some((round) => !Number.isFinite(round) || round < 0 || round >= AUTO_SLOTS_PER_DAY)) return null;
    rounds = [...new Set(parsed)].sort((a, b) => a - b);
  }
  let untilRound: number | null = null;
  if (raw.untilRound !== undefined && raw.untilRound !== null && raw.untilRound !== '') {
    const parsed = toInt(raw.untilRound);
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > AUTO_SLOTS_PER_DAY) return null;
    untilRound = parsed;
  }
  let maxReplays: number | null = null;
  if (raw.maxReplays !== undefined && raw.maxReplays !== null && raw.maxReplays !== '') {
    const parsed = toInt(raw.maxReplays);
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > AUTO_MAX_REPLAYS_LIMIT) return null;
    maxReplays = parsed;
  }
  return { dayKey, season, rounds, untilRound, maxReplays };
};

const errorResult = (status: number, code: string, message: string): HandlerResult => ({
  status,
  body: { ok: false, error: { code, message } },
});

const fixtureKey = (fixture: { homeId: string; awayId: string }): string =>
  [fixture.homeId, fixture.awayId].sort().join('|');

const replayInputFor = (season: number, dayKey: string, division: number, round: number, homeId: string, awayId: string): ReplayInput => ({
  season,
  dayKey,
  division,
  round,
  homeId,
  awayId,
});

export async function handleLeagueRoundAuto(
  rawBody: unknown,
  deps: AutoDeps,
): Promise<HandlerResult> {
  try {
    const options = parseAutoOptions(rawBody);
    if (!options) return errorResult(400, 'INVALID_REQUEST', 'Invalid auto replay options.');

    const now = deps.now ? deps.now() : Date.now();
    const today = autoLeagueDayKey(now);
    const dayKey = options.dayKey ?? today;
    if (dayKey > today) {
      return {
        status: 200,
        body: { ok: true, season: options.season ?? await deps.getSeason(dayKey), dayKey, rounds: [], created: 0, bots: 0, skipped: 0, failed: 0, pending: 0, complete: true, synced: false, fixtures: [] },
      };
    }
    const season = options.season ?? await deps.getSeason(dayKey);

    let targetRounds: number[];
    if (options.rounds) {
      targetRounds = options.rounds;
    } else if (options.untilRound !== null) {
      targetRounds = Array.from({ length: options.untilRound }, (_, round) => round);
    } else if (dayKey === today) {
      targetRounds = Array.from({ length: autoLeagueRoundsElapsed(now) }, (_, round) => round);
    } else {
      targetRounds = Array.from({ length: AUTO_SLOTS_PER_DAY }, (_, round) => round);
    }

    const [standings, resets] = await Promise.all([
      deps.getStandings(season, dayKey),
      deps.getResets(season, dayKey),
    ]);
    let fixtures = await deps.getFixtures(season, dayKey);

    const teamsByDivision = new Map<number, AutoStandingRow[]>();
    const teamsById = new Map<number, Map<string, AutoStandingRow>>();
    standings.forEach((row) => {
      if (!row.clubId) return;
      const division = Math.max(0, Math.min(14, Math.floor(Number(row.division) || 0)));
      const group = teamsByDivision.get(division);
      if (group) group.push(row); else teamsByDivision.set(division, [row]);
    });
    teamsByDivision.forEach((teams, division) => {
      teamsById.set(division, new Map(teams.map((team) => [team.clubId, team])));
    });
    const resetByDivision = new Map<number, number>();
    resets.forEach((row) => {
      const division = Math.max(0, Math.min(14, Math.floor(Number(row.division) || 0)));
      const fromRound = Math.max(0, Math.min(AUTO_SLOTS_PER_DAY, Math.floor(Number(row.fromRound) || 0)));
      if (fromRound > 0) resetByDivision.set(division, fromRound);
    });

    const results: Array<{
      division: number; round: number; homeId: string; awayId: string;
      created: boolean; homeScore: number; awayScore: number;
    }> = [];
    const warnings: string[] = [];
    const maxReplays = options.maxReplays ?? AUTO_MAX_REPLAYS_PER_CALL;
    const divisions = [...teamsByDivision.keys()].sort((a, b) => a - b);
    const rounds = [...targetRounds].sort((a, b) => a - b);
    let created = 0;
    let bots = 0;
    let skipped = 0;
    let failed = 0;
    let pending = 0;
    let replaysRun = 0;
    let stopped = false;

    for (const round of rounds) {
      if (stopped) break;
      const botBatch: AutoBotFixtureRow[] = [];
      const humanPairs: Array<{ division: number; homeRow: AutoStandingRow; awayRow: AutoStandingRow }> = [];

      for (const division of divisions) {
        const teams = teamsByDivision.get(division) ?? [];
        if (teams.length < 2) continue;
        if (round < (resetByDivision.get(division) ?? 0)) continue;
        const byId = teamsById.get(division);
        if (!byId) continue;
        const recorded = fixtures.filter((row) => row.division === division && row.round === round);
        const used = new Set<string>();
        recorded.forEach((row) => {
          used.add(row.homeId);
          used.add(row.awayId);
        });
        const playedPairs = new Set(recorded.map(fixtureKey));
        const pairs = planAutoRoundFixtures({ teams, fixtures, dayKey, division, round });
        for (const pair of pairs) {
          // A club that already played this round never gets a second fixture.
          if (used.has(pair.homeId) || used.has(pair.awayId)) {
            skipped += 1;
            continue;
          }
          if (playedPairs.has(fixtureKey(pair))) {
            skipped += 1;
            continue;
          }
          const homeRow = byId.get(pair.homeId);
          const awayRow = byId.get(pair.awayId);
          if (!homeRow || !awayRow) continue;
          used.add(pair.homeId);
          used.add(pair.awayId);
          playedPairs.add(fixtureKey(pair));
          if (isHumanAutoClub(homeRow) || isHumanAutoClub(awayRow)) {
            humanPairs.push({ division, homeRow, awayRow });
            continue;
          }
          const score = autoFixtureScore({
            season,
            dayKey,
            division,
            round,
            homeId: pair.homeId,
            awayId: pair.awayId,
            homeOvr: homeRow.ovr,
            awayOvr: awayRow.ovr,
          });
          botBatch.push({
            division,
            round,
            homeId: pair.homeId,
            awayId: pair.awayId,
            homeScore: score.homeScore,
            awayScore: score.awayScore,
          });
        }
      }

      if (botBatch.length) {
        if (!deps.saveBotFixtures) {
          failed += botBatch.length;
          warnings.push(`bot-save-unavailable round ${round}: ${botBatch.length}`);
        } else {
          const saved = await deps.saveBotFixtures({ season, dayKey, fixtures: botBatch });
          if (!saved.ok) {
            failed += botBatch.length;
            warnings.push(`bot-save-failed round ${round}: ${saved.reason ?? 'unknown'}`);
          } else {
            bots += saved.inserted;
            botBatch.forEach((row) => {
              fixtures.push({
                division: row.division, round: row.round,
                homeId: row.homeId, awayId: row.awayId,
                homeScore: row.homeScore, awayScore: row.awayScore,
              });
            });
            if (saved.inserted !== botBatch.length) {
              // Another writer filled part of this round; rank later rounds from
              // the exact record in `league_rounds`.
              fixtures = await deps.getFixtures(season, dayKey);
            }
          }
        }
      }

      for (const pair of humanPairs) {
        if (stopped || replaysRun >= maxReplays) {
          stopped = true;
          pending += 1;
          continue;
        }
        const input = replayInputFor(
          season,
          dayKey,
          pair.division,
          round,
          pair.homeRow.clubId,
          pair.awayRow.clubId,
        );
        const stored = await deps.getStoredReplay(input);
        if (stored) {
          skipped += 1;
          continue;
        }
        const matchup = await resolveReplayMatchup(
          { clubId: pair.homeRow.clubId, userId: pair.homeRow.userId, kind: pair.homeRow.kind, ovr: pair.homeRow.ovr, clubName: pair.homeRow.clubName ?? null },
          { clubId: pair.awayRow.clubId, userId: pair.awayRow.userId, kind: pair.awayRow.kind, ovr: pair.awayRow.ovr, clubName: pair.awayRow.clubName ?? null },
          deps.getClubProfile,
        );
        const replay = runLeagueReplay(input, matchup);
        replaysRun += 1;
        const saved = await deps.saveReplayAtomic(input, replay, null);
        if (!saved.ok) {
          failed += 1;
          warnings.push(`save-refused ${pair.division}/${round}/${pair.homeRow.clubId}|${pair.awayRow.clubId}: ${saved.reason ?? 'unknown'}`);
          continue;
        }
        const row = saved.row;
        const homeScore = Number(row?.home_score ?? replay.homeScore);
        const awayScore = Number(row?.away_score ?? replay.awayScore);
        results.push({
          division: pair.division,
          round,
          homeId: pair.homeRow.clubId,
          awayId: pair.awayRow.clubId,
          created: saved.created,
          homeScore,
          awayScore,
        });
        // Later second-stage rounds rank from every fixture before them,
        // including the fixtures this batch has just saved.
        fixtures.push({
          division: pair.division, round,
          homeId: pair.homeRow.clubId, awayId: pair.awayRow.clubId,
          homeScore, awayScore,
        });
        if (saved.created) {
          created += 1;
        } else {
          skipped += 1;
        }
      }

      if (stopped) break;
    }

    let synced = false;
    if (deps.syncStandings) {
      try {
        synced = await deps.syncStandings(season, dayKey);
      } catch (error) {
        warnings.push(`standings-sync: ${error instanceof Error ? error.message : String(error ?? 'unknown')}`);
      }
    }

    return {
      status: 200,
      body: {
        ok: failed === 0,
        season,
        dayKey,
        rounds: targetRounds,
        created,
        bots,
        skipped,
        failed,
        pending,
        complete: pending === 0 && failed === 0,
        synced,
        fixtures: results,
        warnings,
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error ?? 'Unknown error');
    return errorResult(500, 'SERVER_ERROR', message);
  }
}
