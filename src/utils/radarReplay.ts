/**
 * Shared server/client league replay engine.
 *
 * Pure: no React, DOM, storage, timers or browser APIs. The Edge Function
 * bundles this file into `supabase/functions/_shared/radarReplay.js` and runs
 * it headlessly exactly once per human fixture. Both clients then read that
 * stored replay instead of resolving the match locally.
 */
import {
  advanceRadar,
  createRadarRound,
  radarMapById,
  radarRngFor,
  slotKey,
  type Kill,
  type RadarDuelist,
  type RadarMapId,
  type RadarRoundResult,
  type RadarTactic,
  type RadarState,
  type Side,
} from '../radarEngine';
import { matchSeed, type SimRole } from '../matchEngine';
import { roundMvp } from '../services/matchStats';
import { slotPower } from './tacticalPower';
import { isLiveMatchDecided } from './liveMatchPlan';
import { LEAGUE_ROLES, neutralReplaySide, resolveReplayMatchup, resolveReplaySide, botReplaySide, profileReplaySide } from './leagueLineup';
import type { LeagueProfileRow, LeagueSideStanding, ReplayLineupSource, ReplayMatchup, ReplaySideSnapshot } from './leagueLineup';

export { LEAGUE_ROLES, neutralReplaySide, resolveReplayMatchup, resolveReplaySide, botReplaySide, profileReplaySide };
export type { LeagueProfileRow, LeagueSideStanding, ReplayLineupSource, ReplayMatchup, ReplaySideSnapshot };

export const REPLAY_ENGINE = 'radar-replay-v2';
export const REPLAY_ROLES: SimRole[] = ['Entry', 'AWPer', 'IGL', 'Rifler', 'Lurker'];
export const REPLAY_TACTICS: RadarTactic[] = ['Aggressive', 'Balanced', 'Defensive'];
const RADAR_MAPS: RadarMapId[] = ['Mirage', 'Dust2', 'Ancient', 'Anubis'];

export type LeagueReplayInput = {
  season: number;
  dayKey: string;
  division: number;
  round: number;
  homeId: string;
  awayId: string;
};

export type ReplayKill = {
  id: string;
  killer: string;
  victim: string;
  killerTeam: 'home' | 'away';
  victimTeam: 'home' | 'away';
  killerIndex: number;
  victimIndex: number;
  killerSlot: string;
  victimSlot: string;
  killerSide: Side;
  victimSide: Side;
  weapon: string;
  at: number;
  headshot?: boolean;
  trade?: boolean;
  assist?: { name: string; team: 'home' | 'away'; index: number; slot: string; side: Side };
};

export type ReplayRound = {
  round: number;
  homeSide: Side;
  homeWon: boolean;
  homeAlive: number;
  awayAlive: number;
  mvp: string;
  mvpTeam: 'home' | 'away';
  mvpIndex: number;
  event: string;
  kills: ReplayKill[];
  score: { home: number; away: number };
  elapsedMs: number;
};

export type ReplayKdaLine = {
  index: number;
  slot: number;
  name: string;
  role: SimRole;
  kills: number;
  deaths: number;
  assists: number;
};

export type ReplayKda = {
  home: ReplayKdaLine[];
  away: ReplayKdaLine[];
};

export type LeagueReplayResult = {
  engine: string;
  matchId: string;
  seed: number;
  map: RadarMapId;
  tactic: RadarTactic;
  season: number;
  dayKey: string;
  division: number;
  round: number;
  homeId: string;
  awayId: string;
  homeScore: number;
  awayScore: number;
  winnerId: string;
  elapsedMs: number;
  rounds: ReplayRound[];
  kda: ReplayKda;
  /** v2 lineup snapshot used by the live radar animation. Absent on old v1 rows. */
  matchups?: ReplayMatchup;
};

export type LeagueReplayRequest = LeagueReplayInput;
export type LeagueReplayResponse = LeagueReplayResult & { ok: true; created: boolean };

/** Stable canonical match id of one fixture. */
export const leagueReplayMatchId = (input: LeagueReplayInput): string =>
  `league:${Math.max(1, Math.floor(Number(input.season) || 1))}:${Math.max(0, Math.floor(Number(input.division) || 0))}:${input.dayKey}:${Math.floor(Number(input.round) || 0)}:${input.homeId}:${input.awayId}`;

/** Stable seed from the canonical fixture + season + round + match id. */
export const leagueReplaySeed = (input: LeagueReplayInput): number => {
  const matchId = leagueReplayMatchId(input);
  return matchSeed(
    matchId,
    Math.max(1, Math.floor(Number(input.season) || 1)),
    Math.floor(Number(input.round) || 0),
    `${input.dayKey}|d${input.division}|${input.homeId}|${input.awayId}`,
  );
};

export const replayMapFor = (seed: number): RadarMapId => RADAR_MAPS[Math.abs(Math.floor(seed)) % RADAR_MAPS.length];
export const replayTacticFor = (seed: number): RadarTactic => REPLAY_TACTICS[(seed >>> 0) % REPLAY_TACTICS.length];

/** Canonical neutral five: both sides and both clients use these exact stats. */
export const canonicalReplayLineup = (prefix: 'H' | 'A'): RadarDuelist[] =>
  neutralReplaySide(prefix).players;

/** Engine roster: real stats/roles but stable H1..H5 / A1..A5 names for localization. */
const engineRoster = (side: ReplaySideSnapshot, prefix: 'H' | 'A'): RadarDuelist[] => {
  const players = Array.isArray(side.players) ? side.players.slice(0, 5) : [];
  return LEAGUE_ROLES.map((role, index) => {
    const player = players[index];
    return {
      name: `${prefix}${index + 1}`,
      role: (player?.role ?? role) as SimRole,
      slot: (player?.slot ?? player?.role ?? role) as SimRole,
      ovr: Number.isFinite(Number(player?.ovr)) ? Number(player?.ovr) : 70,
      aim: Number.isFinite(Number(player?.aim)) ? Number(player?.aim) : 70,
      rfl: Number.isFinite(Number(player?.rfl)) ? Number(player?.rfl) : 70,
      sns: Number.isFinite(Number(player?.sns)) ? Number(player?.sns) : 70,
      clt: Number.isFinite(Number(player?.clt)) ? Number(player?.clt) : 70,
    };
  });
};
const normalizeSide = (side: ReplaySideSnapshot | undefined, prefix: 'H' | 'A'): ReplaySideSnapshot => {
  if (!side || !Array.isArray(side.players) || side.players.length < 5) return neutralReplaySide(prefix);
  return {
    source: side.source ?? 'neutral',
    players: side.players.slice(0, 5).map((player, index) => {
      const role = LEAGUE_ROLES[index];
      const clampStat = (value: unknown, fallback: number): number => {
        const number = Number(value);
        return Number.isFinite(number) ? Math.max(1, Math.min(99, Math.round(number))) : fallback;
      };
      return {
        name: typeof player.name === 'string' && player.name.trim() ? player.name.trim() : `${prefix}${index + 1}`,
        role: (player.role ?? role) as SimRole,
        slot: (player.slot ?? player.role ?? role) as SimRole,
        ovr: clampStat(player.ovr, 70),
        aim: clampStat(player.aim, 70),
        rfl: clampStat(player.rfl, 70),
        sns: clampStat(player.sns, 70),
        clt: clampStat(player.clt, 70),
      };
    }),
    chemistry: Math.max(0, Math.min(100, Math.round(Number(side.chemistry) || 0))),
    coachTactical: Math.max(0, Math.min(20, Math.round(Number(side.coachTactical) || 0))),
  };
};

type EconomyRound = 'Pistol' | 'Eco' | 'Force Buy' | 'Full Buy';
export const replayEconomyForRound = (round: number): { ours: EconomyRound; theirs: EconomyRound } => {
  const cycle = ((Math.max(1, round) - 1) % 8) + 1;
  if (cycle === 1) return { ours: 'Pistol', theirs: 'Pistol' };
  if (cycle === 2) return { ours: 'Eco', theirs: 'Full Buy' };
  if (cycle === 3) return { ours: 'Force Buy', theirs: 'Full Buy' };
  if (cycle === 6) return { ours: 'Full Buy', theirs: 'Eco' };
  if (cycle === 7) return { ours: 'Full Buy', theirs: 'Force Buy' };
  return { ours: 'Full Buy', theirs: 'Full Buy' };
};

const decided = (home: number, away: number): boolean => isLiveMatchDecided({ us: home, them: away });

const teamFromSlot = (slot: string | undefined, name: string, home: RadarDuelist[], away: RadarDuelist[]): { team: 'home' | 'away'; index: number; slot: string } => {
  const raw = slot ?? '';
  const parsed = /^(us|them)#(\d+)$/.exec(raw);
  if (parsed) {
    const team = parsed[1] === 'us' ? 'home' as const : 'away' as const;
    const index = Math.max(0, Math.min(4, Number(parsed[2]) || 0));
    return { team, index, slot: slotKey(team === 'home' ? 'us' : 'them', index) };
  }
  const homeIndex = home.findIndex((player) => player.name === name);
  if (homeIndex >= 0) return { team: 'home', index: homeIndex, slot: slotKey('us', homeIndex) };
  const awayIndex = away.findIndex((player) => player.name === name);
  return { team: 'away', index: Math.max(0, awayIndex), slot: slotKey('them', Math.max(0, awayIndex)) };
};

/**
 * Runs one human league fixture headlessly, round by round, with the exact
 * step function, seed and canonical inputs the live radar uses.
 */
export function runLeagueReplay(input: LeagueReplayInput, matchup?: ReplayMatchup): LeagueReplayResult {
  const seed = leagueReplaySeed(input);
  const matchId = leagueReplayMatchId(input);
  const mapId = replayMapFor(seed);
  const map = radarMapById(mapId);
  const tactic = replayTacticFor(seed);
  const homeSnap = normalizeSide(matchup?.home, 'H');
  const awaySnap = normalizeSide(matchup?.away, 'A');
  const home = engineRoster(homeSnap, 'H');
  const away = engineRoster(awaySnap, 'A');
  const rounds: ReplayRound[] = [];
  const kda: ReplayKda = {
    home: REPLAY_ROLES.map((role, index) => ({ index, slot: index, name: `H${index + 1}`, role, kills: 0, deaths: 0, assists: 0 })),
    away: REPLAY_ROLES.map((role, index) => ({ index, slot: index, name: `A${index + 1}`, role, kills: 0, deaths: 0, assists: 0 })),
  };
  let homeScore = 0;
  let awayScore = 0;
  let elapsedMs = 0;
  let memory: RadarState['memory'] | undefined;
  let ctAdaptation: RadarState['ctAdaptation'] | undefined;
  let round = 1;

  let wallet = undefined as import('../radarEngine').RadarWallet | undefined;
  while (!decided(homeScore, awayScore) && round <= 80) {
    // Home owns CT in rounds 1-12 and T from round 13 (same halftime rule as App).
    const homeSide: Side = round <= 12 ? 'ct' : 't';
    const swapSides = homeSide === 't';
    const economy = replayEconomyForRound(round);
    const powerContext = {
      opponentTactic: tactic,
      ourSide: homeSide,
      ourCounter: false,
      theirCounter: false,
      chemistry: homeSnap.chemistry,
      coachTactical: homeSnap.coachTactical,
      opponentChemistry: awaySnap.chemistry,
      opponentCoachTactical: awaySnap.coachTactical,
    };
    const rng = radarRngFor(seed, round);
    // The T side's head coach drives its execute selection; the home side is T after half-time.
    const tCoachTactical = homeSide === 't' ? homeSnap.coachTactical : awaySnap.coachTactical;
    let state = createRadarRound(map, home, away, swapSides, round, { memory, ctAdaptation, coachTactical: tCoachTactical, economy, wallet });
    let now = 0;
    for (let step = 0; step < 6000 && state.respawnAt === null; step += 1) {
      state = advanceRadar(state, map, home, away, economy, tactic, swapSides, 250, rng, powerContext, now);
      now += 250;
    }
    if (state.respawnAt === null) throw new Error(`Replay round ${round} did not settle.`);
    memory = state.memory;
    ctAdaptation = state.ctAdaptation;
    wallet = state.wallet;

    const winnerSide: Side = state.winner
      ?? (state.agents.some((agent) => agent.side === 'ct' && agent.alive) ? 'ct' : 't');
    const homeWon = winnerSide === homeSide;
    const homeAlive = state.agents.filter((agent) => agent.side === homeSide && agent.alive).length;
    const awayAlive = state.agents.filter((agent) => agent.side !== homeSide && agent.alive).length;
    const winningAgents = state.agents.filter((agent) => agent.side === winnerSide);
    const mvp = roundMvp(
      state.kills.map((kill) => ({
        killer: kill.killer,
        victim: kill.victim,
        killerSide: kill.killerSide === winnerSide ? 'us' : 'them',
        victimSide: kill.victimSide === winnerSide ? 'us' : 'them',
      })),
      'us',
      winningAgents.map((agent) => ({ name: agent.name, role: agent.role as SimRole, skill: slotPower(agent, agent.slot) })),
    ).name;
    const mvpAgent = state.agents.find((agent) => agent.name === mvp);
    const mvpSlot = teamFromSlot(mvpAgent?.id, mvp, home, away);

    if (homeWon) homeScore += 1; else awayScore += 1;
    const replayKills: ReplayKill[] = state.kills.map((kill) => {
      const killer = teamFromSlot(kill.killerSlot, kill.killer, home, away);
      const victim = teamFromSlot(kill.victimSlot, kill.victim, home, away);
      const assist = kill.assist
        ? (() => {
          const slot = teamFromSlot(kill.assist.slot, kill.assist.name, home, away);
          return { name: kill.assist.name, team: slot.team, index: slot.index, slot: slot.slot, side: kill.assist.side };
        })()
        : undefined;
      return {
        id: kill.id,
        killer: kill.killer,
        victim: kill.victim,
        killerTeam: killer.team,
        victimTeam: victim.team,
        killerIndex: killer.index,
        victimIndex: victim.index,
        killerSlot: killer.slot,
        victimSlot: victim.slot,
        killerSide: kill.killerSide,
        victimSide: kill.victimSide,
        weapon: kill.weapon,
        at: kill.at,
        ...(kill.headshot ? { headshot: true } : {}),
        ...(typeof kill.trade === 'boolean' ? { trade: kill.trade } : {}),
        ...(assist ? { assist } : {}),
      };
    });
    replayKills.forEach((kill) => {
      kda[kill.killerTeam][kill.killerIndex].kills += 1;
      kda[kill.victimTeam][kill.victimIndex].deaths += 1;
      if (kill.assist) kda[kill.assist.team][kill.assist.index].assists += 1;
    });
    const roundElapsed = Math.max(0, Math.round(state.roundElapsed));
    elapsedMs += roundElapsed;
    rounds.push({
      round,
      homeSide,
      homeWon,
      homeAlive,
      awayAlive,
      mvp,
      mvpTeam: mvpSlot.team,
      mvpIndex: mvpSlot.index,
      event: state.event,
      kills: replayKills,
      score: { home: homeScore, away: awayScore },
      elapsedMs: roundElapsed,
    });
    round += 1;
  }
  if (!decided(homeScore, awayScore)) throw new Error('Replay did not reach a final score.');
  const winnerId = homeScore > awayScore ? input.homeId : input.awayId;
  return {
    engine: REPLAY_ENGINE,
    matchId,
    seed,
    map: mapId,
    tactic,
    season: input.season,
    dayKey: input.dayKey,
    division: input.division,
    round: input.round,
    homeId: input.homeId,
    awayId: input.awayId,
    homeScore,
    awayScore,
    winnerId,
    elapsedMs,
    rounds,
    kda,
    matchups: { home: homeSnap, away: awaySnap },
  };
}

/** Local us/them final score of a stored replay. */
export const localReplayScore = (replay: LeagueReplayResult, weAreHome: boolean): { us: number; them: number } =>
  weAreHome
    ? { us: replay.homeScore, them: replay.awayScore }
    : { us: replay.awayScore, them: replay.homeScore };

/** Local per-round plan (`true` = our club won round) from a stored replay. */
export const localPlanFromReplay = (replay: LeagueReplayResult, weAreHome: boolean): boolean[] =>
  replay.rounds.map((round) => (weAreHome ? round.homeWon : !round.homeWon));

const opposite = (side: Side): Side => (side === 'ct' ? 't' : 'ct');

/**
 * Maps one stored round to the local client's perspective and roster names.
 * Both sides therefore show the same kills, score and K/D/A in the same order.
 */
export const localizeReplayRound = (
  replay: LeagueReplayResult,
  roundNumber: number,
  opts: { weAreHome: boolean; oursNames: string[]; theirsNames: string[] },
): RadarRoundResult | null => {
  const stored = replay.rounds.find((entry) => entry.round === roundNumber);
  if (!stored) return null;
  const { weAreHome, oursNames, theirsNames } = opts;
  const localUsTeam: 'home' | 'away' = weAreHome ? 'home' : 'away';
  const localUsSide: Side = weAreHome ? stored.homeSide : opposite(stored.homeSide);
  const nameFor = (team: 'home' | 'away', index: number): string => {
    const roster = team === localUsTeam ? oursNames : theirsNames;
    const fallback = team === 'home' ? `H${index + 1}` : `A${index + 1}`;
    return roster[index] || fallback;
  };
  const slotFor = (team: 'home' | 'away', index: number): string => {
    const localTeam = team === localUsTeam ? 'us' : 'them';
    return slotKey(localTeam, index);
  };
  const renameEvent = (text: string): string => {
    let next = text;
    for (let index = 0; index < 5; index += 1) {
      next = next.split(`H${index + 1}`).join(nameFor('home', index)).split(`A${index + 1}`).join(nameFor('away', index));
    }
    return next;
  };
  const kills: Kill[] = stored.kills.map((kill) => ({
    id: kill.id,
    killer: nameFor(kill.killerTeam, kill.killerIndex),
    victim: nameFor(kill.victimTeam, kill.victimIndex),
    killerSide: kill.killerSide,
    victimSide: kill.victimSide,
    killerSlot: slotFor(kill.killerTeam, kill.killerIndex),
    victimSlot: slotFor(kill.victimTeam, kill.victimIndex),
    weapon: kill.weapon as Kill['weapon'],
    at: kill.at,
    ...(kill.trade ? { trade: true } : {}),
    ...(kill.assist ? {
      assist: {
        name: nameFor(kill.assist.team, kill.assist.index),
        side: kill.assist.side,
        slot: slotFor(kill.assist.team, kill.assist.index),
      },
    } : {}),
  }));
  const usWon = weAreHome ? stored.homeWon : !stored.homeWon;
  return {
    round: stored.round,
    ourSide: localUsSide,
    usWon,
    usAlive: weAreHome ? stored.homeAlive : stored.awayAlive,
    themAlive: weAreHome ? stored.awayAlive : stored.homeAlive,
    mvp: nameFor(stored.mvpTeam, stored.mvpIndex),
    event: renameEvent(stored.event),
    kills,
  };
};

export const localizeReplayRounds = (
  replay: LeagueReplayResult,
  opts: { weAreHome: boolean; oursNames: string[]; theirsNames: string[] },
): RadarRoundResult[] => replay.rounds
  .map((entry) => localizeReplayRound(replay, entry.round, opts))
  .filter((entry): entry is RadarRoundResult => Boolean(entry));

/** Every round's local win/loss from the stored replay (never recalculated). */
export const localRoundLogFromReplay = (
  replay: LeagueReplayResult,
  weAreHome: boolean,
): Array<{ round: number; usWon: boolean; us: number; them: number }> => replay.rounds.map((entry) => {
  const usWon = weAreHome ? entry.homeWon : !entry.homeWon;
  return {
    round: entry.round,
    usWon,
    us: weAreHome ? entry.score.home : entry.score.away,
    them: weAreHome ? entry.score.away : entry.score.home,
  };
});
