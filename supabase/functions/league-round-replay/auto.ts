/**
 * Automatic server-side replay for missed human league fixtures.
 *
 * Runs from the `:40` cron call (service-role only). For each completed round
 * it derives the canonical fixture pairs from the day's 16-club roster, picks
 * every fixture that involves a real manager club, and runs the exact same
 * deterministic `runLeagueReplay` engine as `league-round-replay`. Fixtures
 * already recorded in `league_rounds` (live result, client replay, AI result)
 * are left untouched, and `save_league_round_replay_atomic` stays the single
 * first-writer-wins store, so repeated calls are idempotent.
 */
import {
  AUTO_SLOTS_PER_DAY,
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
  syncStandings?(season: number, dayKey: string): Promise<boolean>;
  now?(): number;
};

type AutoOptions = {
  dayKey: string | null;
  season: number | null;
  rounds: number[] | null;
  untilRound: number | null;
};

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
  if (raw === null || raw === undefined) return { dayKey: null, season: null, rounds: null, untilRound: null };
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
  return { dayKey, season, rounds, untilRound };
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
        body: { ok: true, season: options.season ?? await deps.getSeason(dayKey), dayKey, rounds: [], created: 0, skipped: 0, synced: false, fixtures: [] },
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
    standings.forEach((row) => {
      if (!row.clubId) return;
      const division = Math.max(0, Math.min(14, Math.floor(Number(row.division) || 0)));
      const group = teamsByDivision.get(division);
      if (group) group.push(row); else teamsByDivision.set(division, [row]);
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
    let created = 0;
    let skipped = 0;
    let failed = 0;

    const existingByRound = (rows: AutoFixtureRow[]): Map<string, AutoFixtureRow[]> => {
      const map = new Map<string, AutoFixtureRow[]>();
      rows.forEach((row) => {
        const key = `${row.division}|${row.round}`;
        const group = map.get(key);
        if (group) group.push(row); else map.set(key, [row]);
      });
      return map;
    };

    const processRounds = async (rounds: number[]): Promise<number> => {
      if (!rounds.length) return 0;
      const existing = existingByRound(fixtures);
      let createdInBatch = 0;
      const divisions = [...teamsByDivision.keys()].sort((a, b) => a - b);
      for (const division of divisions) {
        const teams = teamsByDivision.get(division) ?? [];
        if (teams.length < 2) continue;
        const humanIds = new Set(teams.filter(isHumanAutoClub).map((team) => team.clubId));
        if (!humanIds.size) continue;
        const fromRound = resetByDivision.get(division) ?? 0;
        for (const round of rounds) {
          if (round < fromRound) continue;
          const rows = existing.get(`${division}|${round}`) ?? [];
          const used = new Set<string>();
          rows.forEach((row) => {
            used.add(row.homeId);
            used.add(row.awayId);
          });
          const playedPairs = new Set(rows.map(fixtureKey));
          const pairs = planAutoRoundFixtures({ teams, fixtures, dayKey, division, round });
          for (const pair of pairs) {
            if (!humanIds.has(pair.homeId) && !humanIds.has(pair.awayId)) continue;
            // A club that already played this round never gets a second fixture.
            if (used.has(pair.homeId) || used.has(pair.awayId)) {
              skipped += 1;
              continue;
            }
            if (playedPairs.has(fixtureKey(pair))) {
              skipped += 1;
              continue;
            }
            const input = replayInputFor(season, dayKey, division, round, pair.homeId, pair.awayId);
            const stored = await deps.getStoredReplay(input);
            if (stored) {
              skipped += 1;
              continue;
            }
            const homeRow = teams.find((team) => team.clubId === pair.homeId);
            const awayRow = teams.find((team) => team.clubId === pair.awayId);
            const matchup = homeRow && awayRow
              ? await resolveReplayMatchup(
                { clubId: homeRow.clubId, userId: homeRow.userId, kind: homeRow.kind, ovr: homeRow.ovr, clubName: homeRow.clubName ?? null },
                { clubId: awayRow.clubId, userId: awayRow.userId, kind: awayRow.kind, ovr: awayRow.ovr, clubName: awayRow.clubName ?? null },
                deps.getClubProfile,
              )
              : undefined;
            const replay = runLeagueReplay(input, matchup);
            const saved = await deps.saveReplayAtomic(input, replay, null);
            if (!saved.ok) {
              failed += 1;
              warnings.push(`save-refused ${division}/${round}/${pair.homeId}|${pair.awayId}: ${saved.reason ?? 'unknown'}`);
              continue;
            }
            used.add(pair.homeId);
            used.add(pair.awayId);
            playedPairs.add(fixtureKey(pair));
            const row = saved.row;
            const homeScore = Number(row?.home_score ?? replay.homeScore);
            const awayScore = Number(row?.away_score ?? replay.awayScore);
            results.push({
              division,
              round,
              homeId: pair.homeId,
              awayId: pair.awayId,
              created: saved.created,
              homeScore,
              awayScore,
            });
            // Later second-stage rounds rank from every fixture before them,
            // including the rounds this batch has just saved.
            fixtures.push({
              division, round, homeId: pair.homeId, awayId: pair.awayId, homeScore, awayScore,
            });
            if (saved.created) {
              created += 1;
              createdInBatch += 1;
            } else {
              skipped += 1;
            }
          }
        }
      }
      return createdInBatch;
    };

    const earlyRounds = targetRounds.filter((round) => round < 15);
    const lateRounds = targetRounds.filter((round) => round >= 15);
    const earlyCreated = await processRounds(earlyRounds);
    if (earlyCreated > 0 && lateRounds.length) {
      // Newly backfilled first-stage results change the rounds 16–24 ranking.
      fixtures = await deps.getFixtures(season, dayKey);
    }
    await processRounds(lateRounds);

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
        skipped,
        failed,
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
