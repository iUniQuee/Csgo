/**
 * The one place a card's tier, color and serial come from: its OVR alone.
 *
 * Nine tiers, nine colors. 97–98 are deliberately empty: no card is printed
 * there, and 99 is the exclusive 1 OF 1 edition (seven official champions).
 * Legendary–OTW cards drop Standard (unnumbered) by default; a lucky pull is
 * numbered in its tier's print run: 85–89 /149, 90–92 /99, 93–94 /75, 95–96 /25.
 * The serial chance is Legendary 25%, Mythic 20%, Wonderkid 15%, OTW 10%.
 * 1 OF 1 always prints "1 OF 1" — one copy per champion, never unnumbered.
 * Everything below 85 is unnumbered.
 */
export type CardTagName =
  | 'Common'
  | 'Uncommon'
  | 'Rare'
  | 'Legendary'
  | 'Epic'
  | 'Mythic'
  | 'Wonderkid'
  | 'OTW'
  | '1 of 1';

export type CardTag = {
  name: CardTagName;
  /** The frame, plaque and filter color of this tier. */
  color: string;
  /** Secondary trim color (the gold trim of the 1 OF 1 Dark Matter card). */
  accent?: string;
  /** The same color at 15% alpha, for plates and glows. */
  soft: string;
  slug: string;
  min: number;
  max: number;
  /** The finish name of the tier, e.g. Bronze, Emerald, Dark Matter. */
  gem: string;
  /** Number of copies in this tier's print run; undefined when unnumbered. */
  serialTotal?: number;
};

const tag = (
  name: CardTagName,
  color: string,
  min: number,
  max: number,
  gem: string,
  serialTotal?: number,
  accent?: string,
  slug?: string,
): CardTag => ({
  name,
  color,
  ...(accent ? { accent } : {}),
  soft: `${color}26`,
  // The slug is the CSS look of the OVR band, not the display name. The
  // 80–84 gold look stays `legendary` and the 85–89 ruby look stays `epic`
  // after the two names swapped, so every existing frame rule keeps its band.
  slug: slug ?? name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
  min,
  max,
  gem,
  ...(serialTotal ? { serialTotal } : {}),
});

/** Lowest OVR first. The order is the ladder a manager climbs. */
export const CARD_TAGS: readonly CardTag[] = [
  tag('Common', '#b5703a', 40, 54, 'Bronze'),
  tag('Uncommon', '#c3cbd9', 55, 69, 'Silver'),
  tag('Rare', '#4ade80', 70, 79, 'Emerald'),
  tag('Epic', '#f5c451', 80, 84, 'Gold', undefined, undefined, 'legendary'),
  tag('Legendary', '#b91c1c', 85, 89, 'Ruby', 149, undefined, 'epic'),
  tag('Mythic', '#a855f7', 90, 92, 'Amethyst', 99),
  tag('Wonderkid', '#3b82f6', 93, 94, 'Diamond', 75),
  tag('OTW', '#ef4444', 95, 96, 'Pink Diamond', 25),
  tag('1 of 1', '#f8fafc', 99, 99, 'Dark Matter', undefined, '#fbbf24'),
];

const TAG_BY_NAME = new Map<CardTagName, CardTag>(CARD_TAGS.map((entry) => [entry.name, entry]));
const tagNamed = (name: CardTagName): CardTag => TAG_BY_NAME.get(name) ?? CARD_TAGS[0];

/** Tag lookup by name, for CSS classes and stored tier buckets. */
export const cardTagNamed = (name: string): CardTag => tagNamed(name as CardTagName);

/**
 * The tag of an OVR. Only the rating decides the tier: there are no variants
 * or special editions. 97–98 have no card; they read as the top real band so
 * no screen can print a blank tag.
 */
export const cardTagFor = (ovr: number): CardTag => {
  const rating = Number.isFinite(ovr) ? Math.round(ovr) : CARD_TAGS[0].min;
  if (rating >= 99) return tagNamed('1 of 1');
  if (rating >= 97) return tagNamed('OTW');
  if (rating >= 95) return tagNamed('OTW');
  if (rating >= 93) return tagNamed('Wonderkid');
  if (rating >= 90) return tagNamed('Mythic');
  if (rating >= 85) return tagNamed('Legendary');
  if (rating >= 80) return tagNamed('Epic');
  if (rating >= 70) return tagNamed('Rare');
  if (rating >= 55) return tagNamed('Uncommon');
  return tagNamed('Common');
};

export type TaggedCard = {
  ovr: number;
  oneOfOne?: boolean;
  rarity?: string;
  serial?: string;
  myPro?: boolean;
};

/** 1 OF 1 is the seven champion cards only: never a plain rating that reaches 99. */
export const isOneOfOneCard = (card: Pick<TaggedCard, 'oneOfOne' | 'rarity' | 'serial'>): boolean =>
  Boolean(card.oneOfOne) ||
  card.rarity === '1 of 1' ||
  String(card.serial ?? '').toUpperCase() === '1 OF 1';

/**
 * The tag of a whole card. Only a real 1 OF 1 keeps the white tag; a MY PRO
 * card grows to 99 without becoming the exclusive champion edition.
 */
export const cardTagForCard = (card: TaggedCard): CardTag => {
  const rating = Number.isFinite(card.ovr) ? Math.round(card.ovr) : 40;
  if (card.myPro) return cardTagFor(Math.min(96, rating));
  if (isOneOfOneCard(card)) return tagNamed('1 of 1');
  // A levelled regular card can show 97–99, but only a champion is 1 OF 1:
  // it stays on the top regular band.
  if (rating >= 97) return tagNamed('OTW');
  return cardTagFor(rating);
};

/** Total print run for an OVR tier; undefined when the tier is unnumbered. */
export const serialTotalForOvr = (ovr: number): number | undefined => {
  const rating = Number.isFinite(ovr) ? Math.round(ovr) : 0;
  if (rating >= 85 && rating <= 89) return 149;
  if (rating >= 90 && rating <= 92) return 99;
  if (rating >= 93 && rating <= 94) return 75;
  if (rating >= 95 && rating <= 96) return 25;
  return undefined;
};

/**
 * Print run of a whole card. A Major MVP card carries its own maxSupply (5),
 * independent of the 85–96 OVR print runs; everything else uses its OVR tier.
 */
export const serialTotalForCard = (card: { ovr?: number; majorMvp?: boolean; maxSupply?: number }): number | undefined => {
  if (card.majorMvp) {
    const supply = Math.floor(Number(card.maxSupply));
    if (Number.isFinite(supply) && supply > 0) return supply;
    return 5;
  }
  return card.ovr === undefined ? undefined : serialTotalForOvr(Number(card.ovr));
};

/** `01/149`, `07/99`, `12/75`, `03/25`: two digits, slash, print run total. */
export const formatSerial = (value: number, total: number): string => {
  const safeTotal = Math.max(1, Math.floor(total));
  const safeValue = Math.max(1, Math.min(safeTotal, Math.floor(value) || 1));
  // Both parts print two digits (`01/05`, `01/25`, `01/149`) so every serial,
  // including the 5-copy Major MVP run, keeps the NN/NN format the server validates.
  return `${String(safeValue).padStart(2, '0')}/${String(safeTotal).padStart(2, '0')}`;
};

/** Pulls the copy number out of an old or new serial (`#07/50`, `07/99`, …). */
export const serialNumberFrom = (serial?: string | null): number | undefined => {
  const match = /#?\s*(\d{1,3})\s*\/\s*\d{1,3}/.exec(String(serial ?? '').trim());
  if (!match) return undefined;
  const value = Number(match[1]);
  return Number.isFinite(value) && value >= 1 ? Math.floor(value) : undefined;
};

const hash32 = (value: string): number => {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  hash ^= hash >>> 15;
  hash = Math.imul(hash, 2246822507);
  hash ^= hash >>> 13;
  return hash >>> 0;
};

/** Chance that a fresh Legendary–OTW card is numbered instead of Standard. */
export const SERIAL_CHANCE: Readonly<Partial<Record<CardTagName, number>>> = {
  Legendary: 0.25,
  Mythic: 0.20,
  Wonderkid: 0.15,
  OTW: 0.10,
};

/** Serial chance for an OVR: Legendary 25%, Mythic 20%, Wonderkid 15%, OTW 10%. */
export const serialChanceForOvr = (ovr: number): number => {
  const rating = Number.isFinite(ovr) ? Math.round(ovr) : 0;
  if (rating >= 99) return 1;
  return SERIAL_CHANCE[cardTagFor(rating).name] ?? 0;
};

/**
 * A fresh pack serial roll: most Legendary–OTW cards are Standard (undefined).
 * 1 OF 1 always returns `1 OF 1`. The value is uniform across the tier's run.
 */
export const rollSerialForOvr = (ovr: number, roll = Math.random(), pick = Math.random()): string | undefined => {
  const rating = Number.isFinite(ovr) ? Math.round(ovr) : 0;
  if (rating >= 99) return '1 OF 1';
  const total = serialTotalForOvr(rating);
  if (!total) return undefined;
  const chance = serialChanceForOvr(rating);
  if (!chance || roll >= chance) return undefined;
  const value = Math.min(total, Math.max(1, Math.floor(pick * total) + 1));
  return formatSerial(value, total);
};

/**
 * Picks one random serial that is not in `used` from `01` to `total`.
 * Returns undefined once the player's whole print run is claimed.
 */
export const pickUnusedSerial = (used: Iterable<string | null | undefined>, total: number, random = Math.random): string | undefined => {
  const safeTotal = Math.max(0, Math.floor(total));
  if (!safeTotal) return undefined;
  const taken = new Set<number>();
  for (const value of used) {
    const number = serialNumberFrom(value);
    if (number !== undefined && number >= 1 && number <= safeTotal) taken.add(number);
  }
  if (taken.size >= safeTotal) return undefined;
  const remaining: number[] = [];
  for (let number = 1; number <= safeTotal; number += 1) {
    if (!taken.has(number)) remaining.push(number);
  }
  const index = Math.min(remaining.length - 1, Math.max(0, Math.floor(random() * remaining.length)));
  return formatSerial(remaining[index], safeTotal);
};

/** A stable deterministic serial for a fresh 85+ card. 1 OF 1 prints `1 OF 1`. */
export const serialForOvr = (ovr: number, seed: number | string): string | undefined => {
  const rating = Number.isFinite(ovr) ? Math.round(ovr) : 0;
  if (rating >= 99) return '1 OF 1';
  const total = serialTotalForOvr(rating);
  if (!total) return undefined;
  const value = (hash32(String(seed)) % total) + 1;
  return formatSerial(value, total);
};

/**
 * Moves any stored serial to the current format for the card's OVR and keeps
 * it stable across reloads: a valid new-format serial for the same band is
 * returned unchanged; an old `#07/50` or `07/100` keeps its number inside the
 * new print run. A Standard card with no serial stays unnumbered.
 * Cards below 85 have no serial.
 */
export const normalizeSerialForOvr = (ovr: number, serial?: string | null, _seed: number | string = ''): string | undefined => {
  const rating = Number.isFinite(ovr) ? Math.round(ovr) : 0;
  if (rating >= 99) return '1 OF 1';
  const total = serialTotalForOvr(rating);
  if (!total) return undefined;
  const text = String(serial ?? '').trim();
  if (!text) return undefined;
  const existing = /^(\d{2,3})\/(\d{2,3})$/.exec(text);
  if (existing && Number(existing[2]) === total) {
    const value = Number(existing[1]);
    if (value >= 1 && value <= total && `${String(value).padStart(2, '0')}/${total}` === text) return text;
  }
  const number = serialNumberFrom(text);
  if (number !== undefined) return formatSerial(Math.min(total, number), total);
  return undefined;
};

/** True when a serial has the exact new format and belongs to the OVR band. */
export const isValidSerialForOvr = (ovr: number, serial?: string | null): boolean => {
  const rating = Number.isFinite(ovr) ? Math.round(ovr) : 0;
  if (rating >= 99) return String(serial ?? '').trim().toUpperCase() === '1 OF 1';
  const total = serialTotalForOvr(rating);
  if (!total) return !serial;
  const match = /^(\d{2,3})\/(\d{2,3})$/.exec(String(serial ?? '').trim());
  if (!match || Number(match[2]) !== total) return false;
  const value = Number(match[1]);
  return value >= 1 && value <= total;
};

/** Filters read best-first: 1 of 1 down to Common. */
export const CARD_TAG_FILTER_ORDER: readonly CardTag[] = [...CARD_TAGS].reverse();
