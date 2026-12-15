/**
 * Season 1 epoch marker carried by a save that already belongs to Season 1.
 * A pre-season (Beta) save has epoch 0.
 */
export const SEASON_ONE_EPOCH = 1;

/**
 * Repairs the display number of a live Season 1 save.
 *
 * `normalizeSavedSeason` intentionally turns an old unmigrated Season 1 save
 * into Season 0 once. A save that already carries `seasonEpoch === 1` is past
 * that migration, so while Season 1 is live its league season must read 01,
 * not 00. Only the number 0 -> 1 changes: no other field, clock, table or
 * record is touched. Other seasons and pre-season saves keep their value.
 */
export const repairSeasonNumber = (season: number, seasonEpoch: number, live: boolean): number => {
  const value = Math.max(0, Math.floor(Number(season) || 0));
  return live && Number(seasonEpoch) === SEASON_ONE_EPOCH && value === 0 ? SEASON_ONE_EPOCH : value;
};
