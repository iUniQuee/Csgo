/**
 * Manager achievements, the trophy room state and the 7-day login streak.
 * Pure data + helpers so the App only wires state and coins.
 */

export type AchievementContext = {
  level: number;
  wins: number;
  matches: number;
  bestOvr: number;
  ownedCount: number;
  /** Current collection cards rated 85+ and 90–92, used by the elite milestones. */
  eliteOwned: number;
  mythicOwned: number;
  albumCards: number;
  albumTeams: number;
  coaches: number;
  packsOpened: number;
  marketSales: number;
  trades: number;
  divisionRank: number;
  bestStreak: number;
};

export type AchievementDef = {
  id: string;
  icon: string;
  name: string;
  description: string;
  target: number;
  reward: number;
  title?: string;
  value: (ctx: AchievementContext) => number;
};

/** The 15 milestones of the trophy room, in display order. */
export const ACHIEVEMENTS: AchievementDef[] = [
  { id: 'wins-25', icon: '🎯', name: 'Win 25 Matches', description: 'Win twenty-five matches across league, arena and friendlies.', target: 25, reward: 1_000, value: (c) => c.wins },
  { id: 'wins-100', icon: '🏆', name: 'Win 100 Matches', description: 'Win one hundred matches across every game mode.', target: 100, reward: 3_000, title: 'Win Machine', value: (c) => c.wins },
  { id: 'matches-100', icon: '📈', name: 'Play 100 Matches', description: 'Complete one hundred matches with your club.', target: 100, reward: 1_500, value: (c) => c.matches },
  { id: 'market-sale-15', icon: '🏷️', name: 'Market Seller', description: 'Sell fifteen cards on the Transfer Market and claim the payouts.', target: 15, reward: 800, value: (c) => c.marketSales },
  { id: 'trade-5', icon: '🤝', name: 'P2P Trade Master', description: 'Complete five direct card trades with real managers.', target: 5, reward: 1_000, value: (c) => c.trades },
  { id: 'pack-100', icon: '🎁', name: 'Pack Opener', description: 'Open one hundred packs.', target: 100, reward: 1_500, value: (c) => c.packsOpened },
  { id: 'coaches-8', icon: '🧠', name: 'Coach Collector', description: 'Own eight different head coaches.', target: 8, reward: 1_000, value: (c) => c.coaches },
  { id: 'mythic-3', icon: '🌟', name: 'Mythic Hunter', description: 'Own three Mythic cards rated 90–92.', target: 3, reward: 2_500, title: 'Mythic Hunter', value: (c) => c.mythicOwned },
  { id: 'elite-10', icon: '💎', name: '85+ Elite Puller', description: 'Pull or own ten cards rated 85 or higher.', target: 10, reward: 1_500, title: 'Elite Scout', value: (c) => c.eliteOwned },
  { id: 'album-team', icon: '📚', name: 'Complete a 5/5 Team Set', description: 'Lock all five players of one pro team in the album.', target: 1, reward: 2_000, title: 'Set Architect', value: (c) => c.albumTeams },
  { id: 'album-25', icon: '🗂️', name: 'Album Curator', description: 'Lock twenty-five cards into the sticker album.', target: 25, reward: 1_500, title: 'Curator', value: (c) => c.albumCards },
  { id: 'level-10', icon: '📊', name: 'Reach Manager LV 10', description: 'Reach manager level ten.', target: 10, reward: 1_000, title: 'Rising Manager', value: (c) => c.level },
  { id: 'level-25', icon: '👑', name: 'Reach Manager LV 25', description: 'Reach manager level twenty-five.', target: 25, reward: 3_000, title: 'Club Titan', value: (c) => c.level },
  { id: 'top-three', icon: '🥉', name: 'Reach Top 3 in Division', description: 'Sit in the promotion zone (Top 3) of your division.', target: 1, reward: 2_500, title: 'Podium Finisher', value: (c) => (c.divisionRank > 0 && c.divisionRank <= 3 ? 1 : 0) },
  { id: 'streak-seven', icon: '📅', name: 'Seven-Day Streak', description: 'Check in seven days in a row.', target: 7, reward: 1_200, title: 'Loyal Manager', value: (c) => c.bestStreak },
];

export type AchievementStats = {
  bestOvr: number;
  packsOpened: number;
  marketSales: number;
  trades: number;
  bestStreak: number;
};

/** Exclusive launch-week title kept by every manager who played the Beta. */
export const BETA_TESTER_TITLE = '🧪 BETA TESTER';
/** Cosmetic title unlocked only by completing the full sticker album. */
export const GRAND_COLLECTOR_TITLE = '👑 GRAND COLLECTOR';

export type AchievementState = {
  claimed: string[];
  stats: AchievementStats;
  /** Beta participants keep the exclusive 🧪 BETA TESTER profile title. */
  betaTester?: boolean;
};

export const createAchievements = (): AchievementState => ({
  claimed: [],
  stats: { bestOvr: 0, packsOpened: 0, marketSales: 0, trades: 0, bestStreak: 0 },
  betaTester: false,
});

export const normalizeAchievements = (value: unknown): AchievementState => {
  const raw = value && typeof value === 'object' ? value as Partial<AchievementState> : {};
  const stats = raw.stats && typeof raw.stats === 'object' ? raw.stats as Partial<AchievementStats> : {};
  const int = (v: unknown): number => Math.max(0, Math.floor(Number(v) || 0));
  return {
    claimed: Array.isArray(raw.claimed) ? raw.claimed.filter((id): id is string => typeof id === 'string' && ACHIEVEMENTS.some((def) => def.id === id)) : [],
    stats: {
      bestOvr: Math.min(99, int(stats.bestOvr)),
      packsOpened: int(stats.packsOpened),
      marketSales: int(stats.marketSales),
      trades: int(stats.trades),
      bestStreak: Math.min(7, int(stats.bestStreak)),
    },
    betaTester: raw.betaTester === true,
  };
};

/** Progress capped at the target, so every bar reads 0–target. */
export const achievementProgress = (def: AchievementDef, ctx: AchievementContext): number => {
  const raw = Number(def.value((ctx ?? {}) as AchievementContext));
  const value = Number.isFinite(raw) ? Math.floor(raw) : 0;
  return Math.min(def.target, Math.max(0, value));
};

/* ---------------------------------------------------------------- streak -- */

export const STREAK_COINS = [500, 750, 1_000, 1_250, 1_500, 2_000, 3_000] as const;
export const STREAK_REWARDS = STREAK_COINS.map((coins, index) => ({
  day: index + 1,
  coins,
  pack: index === 6 ? 'prime' : null,
}));

export type StreakState = { count: number; lastDay: string; best: number };

export const createStreak = (): StreakState => ({ count: 0, lastDay: '', best: 0 });

export const normalizeStreak = (value: unknown): StreakState => {
  const raw = value && typeof value === 'object' ? value as Partial<StreakState> : {};
  const count = Math.max(0, Math.min(7, Math.floor(Number(raw.count) || 0)));
  return {
    count,
    lastDay: typeof raw.lastDay === 'string' ? raw.lastDay : '',
    best: Math.max(count, Math.min(7, Math.floor(Number(raw.best) || 0))),
  };
};

/**
 * Which day (1–7) today's check-in claims. Returns 0 when today is already
 * claimed. Claiming day 7 starts the next cycle at day 1.
 */
export const streakClaimDay = (streak: StreakState, today: string, yesterday: string): number => {
  if (streak.lastDay === today) return 0;
  if (streak.lastDay === yesterday) return (streak.count % 7) + 1;
  return 1;
};
