import type { LiveDrop } from '../services/liveSocialService';

/** A local pull and its server echo are written seconds apart. */
const ECHO_WINDOW_MS = 5 * 60 * 1000;

const textKey = (value: unknown): string => String(value ?? '').trim().toLowerCase();

const instanceIdOf = (drop: LiveDrop): string => {
  const card = drop.card;
  return card && typeof card.instanceId === 'string' ? card.instanceId.trim() : '';
};

const playerKey = (drop: LiveDrop): string => textKey(drop.playerName || drop.cardName);

/** Empty for a Standard card; the stamped serial otherwise. */
const serialKey = (drop: LiveDrop): string => {
  const serial = String(drop.serial ?? '').trim().toUpperCase();
  return serial === 'STANDARD' || serial === 'BASE' ? '' : serial;
};

const ovrOf = (drop: LiveDrop): number => {
  const card = drop.card;
  const value = Number(card?.ovr ?? drop.ovr);
  return Number.isFinite(value) ? Math.round(value) : 0;
};

const timeOf = (drop: LiveDrop): number => {
  const value = Number(drop.createdAt);
  return Number.isFinite(value) && value > 0 ? value : 0;
};

/**
 * True when two history rows describe the same pull.
 *
 * - The same saved `instanceId` is the same card copy.
 * - A numbered serial is unique per card in a season, so it matches even when
 *   the server echo lost the puller name or card snapshot.
 * - A Standard card has no serial; a saved copy and its anonymous server echo
 *   match only when the card, OVR and time are close. Two distinct saved
 *   copies (different `instanceId`) stay separate pulls.
 */
export const isSameLiveDrop = (left: LiveDrop, right: LiveDrop): boolean => {
  if (!left || !right) return false;
  if (left.id && right.id && left.id === right.id) return true;

  const leftInstance = instanceIdOf(left);
  const rightInstance = instanceIdOf(right);
  if (leftInstance && rightInstance && leftInstance === rightInstance) return true;

  const samePlayer = Boolean(playerKey(left)) && playerKey(left) === playerKey(right);
  const leftSerial = serialKey(left);
  const rightSerial = serialKey(right);
  if (samePlayer && leftSerial && leftSerial === rightSerial) return true;

  if (leftInstance && rightInstance) return false;
  if (!samePlayer || leftSerial !== rightSerial || ovrOf(left) !== ovrOf(right)) return false;
  if (leftSerial) return true;

  const leftTime = timeOf(left);
  const rightTime = timeOf(right);
  return Boolean(leftInstance || rightInstance)
    && leftTime > 0
    && rightTime > 0
    && Math.abs(leftTime - rightTime) <= ECHO_WINDOW_MS;
};

/** Prefer the row that carries the saved card snapshot and real manager name. */
const richness = (drop: LiveDrop): number => {
  let score = 0;
  if (instanceIdOf(drop)) score += 4;
  const puller = textKey(drop.puller);
  if (puller && puller !== 'a manager' && puller !== 'manager') score += 2;
  const club = textKey(drop.clubName);
  if (club && club !== 'club') score += 1;
  return score;
};

/** Newest first, one row per pull, capped to the ticker length. */
export const mergeUniqueLiveDrops = (drops: LiveDrop[], limit: number): LiveDrop[] => {
  const kept: LiveDrop[] = [];
  for (const drop of drops) {
    const index = kept.findIndex((existing) => isSameLiveDrop(existing, drop));
    if (index === -1) {
      kept.push(drop);
      continue;
    }
    if (richness(drop) > richness(kept[index])) kept[index] = drop;
  }
  return kept.sort((left, right) => timeOf(right) - timeOf(left)).slice(0, limit);
};
