export const REPLAY_ENGINE: string;
export const REPLAY_ROLES: string[];
export const REPLAY_TACTICS: string[];
export type LeagueReplayInput = { season: number; dayKey: string; division: number; round: number; homeId: string; awayId: string };
export type ReplayLineupSource = 'profile' | 'bot' | 'neutral';
export type ReplaySideSnapshot = {
  source: ReplayLineupSource;
  players: Array<{ name: string; role: string; slot: string; ovr: number; aim: number; rfl: number; sns: number; clt: number }>;
  chemistry: number;
  coachTactical: number;
};
export type ReplayMatchup = { home: ReplaySideSnapshot; away: ReplaySideSnapshot };
export type LeagueProfileRow = {
  id?: string | null;
  active_squad?: unknown;
  owned_cards?: unknown;
  save_data?: unknown;
  perks?: unknown;
  level?: unknown;
  team_ovr?: unknown;
};
export type LeagueSideStanding = { clubId: string; userId?: string | null; kind?: string | null; ovr?: number | null };
export type ReplayKill = {
  id: string; killer: string; victim: string;
  killerTeam: 'home' | 'away'; victimTeam: 'home' | 'away';
  killerIndex: number; victimIndex: number; killerSlot: string; victimSlot: string;
  killerSide: 'ct' | 't'; victimSide: 'ct' | 't'; weapon: string; at: number;
  trade?: boolean; assist?: { name: string; team: 'home' | 'away'; index: number; slot: string; side: 'ct' | 't' };
};
export type ReplayRound = {
  round: number; homeSide: 'ct' | 't'; homeWon: boolean; homeAlive: number; awayAlive: number;
  mvp: string; mvpTeam: 'home' | 'away'; mvpIndex: number; event: string; kills: ReplayKill[];
  score: { home: number; away: number }; elapsedMs: number;
};
export type ReplayKdaLine = { index: number; slot: number; name: string; role: string; kills: number; deaths: number; assists: number };
export type ReplayKda = { home: ReplayKdaLine[]; away: ReplayKdaLine[] };
export type LeagueReplayResult = {
  engine: string; matchId: string; seed: number; map: 'Mirage' | 'Dust2' | 'Ancient' | 'Anubis';
  tactic: 'Aggressive' | 'Balanced' | 'Defensive';
  season: number; dayKey: string; division: number; round: number; homeId: string; awayId: string;
  homeScore: number; awayScore: number; winnerId: string; elapsedMs: number;
  rounds: ReplayRound[]; kda: ReplayKda; matchups?: ReplayMatchup;
};
export function leagueReplaySeed(input: LeagueReplayInput): number;
export function replayMapFor(seed: number): LeagueReplayResult['map'];
export function replayTacticFor(seed: number): LeagueReplayResult['tactic'];
export function neutralReplaySide(prefix: 'H' | 'A'): ReplaySideSnapshot;
export function botReplaySide(ovr: number, prefix: 'H' | 'A', clubName?: string | null): ReplaySideSnapshot | null;
export function profileReplaySide(row: LeagueProfileRow, prefix: 'H' | 'A'): ReplaySideSnapshot | null;
export function resolveReplaySide(standing: LeagueSideStanding, prefix: 'H' | 'A', getProfile?: (userId: string) => Promise<LeagueProfileRow | null>): Promise<ReplaySideSnapshot>;
export function resolveReplayMatchup(home: LeagueSideStanding, away: LeagueSideStanding, getProfile?: (userId: string) => Promise<LeagueProfileRow | null>): Promise<ReplayMatchup>;
export function runLeagueReplay(input: LeagueReplayInput, matchup?: ReplayMatchup): LeagueReplayResult;
