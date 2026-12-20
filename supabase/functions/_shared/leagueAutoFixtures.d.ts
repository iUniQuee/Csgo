export const AUTO_SLOTS_PER_DAY: number;
export const AUTO_TWO_STAGE_START_DAY_KEY: string;
export const AUTO_TWO_STAGE_START_SLOT: number;
export type AutoStandingRow = {
  division: number;
  clubId: string;
  userId: string | null;
  kind: string | null;
  ovr: number;
  clubName?: string | null;
};
export type AutoFixtureRow = {
  division: number;
  round: number;
  homeId: string;
  awayId: string;
  homeScore: number;
  awayScore: number;
};
export type AutoPair = {
  division: number;
  round: number;
  homeId: string;
  awayId: string;
};
export function isHumanAutoClub(row: AutoStandingRow): boolean;
export function autoLeagueDayKey(now?: number): string;
export function autoLeagueRoundsElapsed(now?: number): number;
export function isTwoStageAutoSlot(dayKey: string, slot: number): boolean;
export function buildAutoSchedule(teamIds: string[]): [string, string][][];
export function planAutoRoundFixtures(opts: {
  teams: AutoStandingRow[];
  fixtures: AutoFixtureRow[];
  dayKey: string;
  division: number;
  round: number;
}): AutoPair[];
