/**
 * Removes duplicate copies of the same saved card instance.
 *
 * Two rows with the same `instanceId` are the same physical card, so only the
 * first one is kept. Cards without an id stay untouched, and distinct copies
 * of the same player (different `instanceId`) are all kept.
 */
export const dedupeOwnedCards = <T extends { instanceId?: string }>(cards: T[]): T[] => {
  const seen = new Set<string>();
  let changed = false;
  const next: T[] = [];
  for (const card of cards) {
    const id = typeof card.instanceId === 'string' ? card.instanceId.trim() : '';
    if (id) {
      if (seen.has(id)) {
        changed = true;
        continue;
      }
      seen.add(id);
    }
    next.push(card);
  }
  return changed ? next : cards;
};
