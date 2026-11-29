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
  { id: 'first-win', icon: '🎯', name: 'First Blood', description: 'Win your first match.', target: 1, reward: 500, title: 'First Blood', value: (c) => c.wins },
  { id: 'ten-wins', icon: '🔥', name: 'Win 10 Matches', description: 'Win ten matches across any mode.', target: 10, reward: 1_500, title: 'Win Machine', value: (c) => c.wins },
  { id: 'fifty-wins', icon: '🏅', name: 'Win 50 Matches', description: 'Win fifty matches across any mode.', target: 50, reward: 4_000, title: 'Veteran', value: (c) => c.wins },
  { id: 'elite-pull', icon: '💎', name: 'First 85+ Pull', description: 'Pull or own a card rated 85 or higher.', target: 1, reward: 1_000, title: 'Elite Scout', value: (c) => (c.bestOvr >= 85 ? 1 : 0) },
  { id: 'mythic-pull', icon: '🌟', name: 'Mythic 90+', description: 'Pull or own a card rated 90 or higher.', target: 1, reward: 2_500, title: 'Mythic Hunter', value: (c) => (c.bestOvr >= 90 ? 1 : 0) },
  { id: 'album-team', icon: '📚', name: 'Complete a 5/5 Team Set', description: 'Lock all five players of one pro team in the album.', target: 1, reward: 2_000, title: 'Set Architect', value: (c) => c.albumTeams },
  { id: 'album-25', icon: '🗂️', name: 'Album Curator', description: 'Lock 25 cards into the sticker album.', target: 25, reward: 1_500, title: 'Curator', value: (c) => c.albumCards },
  { id: 'level-10', icon: '📈', name: 'Reach Manager LV 10', description: 'Reach manager level 10.', target: 10, reward: 1_000, title: 'Rising Star', value: (c) => c.level },
  { id: 'level-25', icon: '👑', name: 'Reach Manager LV 25', description: 'Reach manager level 25.', target: 25, reward: 3_000, title: 'Club Icon', value: (c) => c.level },
  { id: 'first-trade', icon: '🤝', name: 'Complete a P2P Trade', description: 'Finish a direct trade with another manager.', target: 1, reward: 1_200, title: 'Deal Maker', value: (c) => c.trades },
  { id: 'market-sale', icon: '🏷️', name: 'Market Seller', description: 'Sell a card on the Transfer Market and claim the payout.', target: 1, reward: 1_500, title: 'Market Mogul', value: (c) => c.marketSales },
  { id: 'pack-50', icon: '🎁', name: 'Pack Opener', description: 'Open 50 packs.', target: 50, reward: 2_000, title: 'Pack Addict', value: (c) => c.packsOpened },
  { id: 'coaches-3', icon: '🧠', name: 'Headhunter', description: 'Own three head coaches.', target: 3, reward: 1_500, title: 'Headhunter', value: (c) => c.coaches },
  { id: 'top-three', icon: '🥉', name: 'Reach Top 3 in Division', description: 'Sit in the promotion zone (Top 3) of your division.', target: 1, reward: 2_500, title: 'Podium Finisher', value: (c) => (c.divisionRank > 0 && c.divisionRank <= 3 ? 1 : 0) },
  { id: 'streak-seven', icon: '📅', name: 'Seven-Day Streak', description: 'Check in seven days in a row.', target: 7, reward: 2_000, title: 'Loyal Manager', value: (c) => c.bestStreak },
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
export const achievementProgress = (def: AchievementDef, ctx: AchievementContext): number => Math.min(def.target, Math.max(0, Math.floor(def.value(ctx))));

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
