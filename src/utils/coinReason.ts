/** Every reason the client can attach to a coin balance change. */
export const COIN_REASONS = [
  'league_win',
  'league_loss',
  'league_draw',
  'scrim_win',
  'quest_scrim',
  'quest_packs',
  'quest_train',
  'level_reward',
  'streak',
  'achievement',
  'album_milestone',
  'pack_buy',
  'market_buy',
  'market_sell',
  'quick_sell',
  'trade_up',
  'promotion',
  'season_prize',
  'other',
] as const;

export type CoinReason = typeof COIN_REASONS[number];

export const coinReasonForQuest = (id: 'packs' | 'train' | 'scrim'): CoinReason => {
  if (id === 'packs') return 'quest_packs';
  if (id === 'train') return 'quest_train';
  return 'quest_scrim';
};
