/**
 * The one place a card's tag comes from: its OVR, plus the edition it carries.
 *
 * Eight tags, eight colors. A rating band owns the name and the color, so an
 * edition can never invent a new color or push a card into a rating band it
 * does not have. 97–98 are deliberately empty: no card is printed there.
 */
export type CardTagName =
  | 'Common'
  | 'Uncommon'
  | 'Rare'
  | 'Legendary'
  | 'Mythic'
  | 'Wonderkid'
  | 'OTW'
  | '1 of 1';

/** The three editions a 90–96 card prints: same OVR, different tag and color. */
export type CardVariant = 'Mythic' | 'Wonderkid' | 'OTW';

export type CardTag = {
  name: CardTagName;
  color: string;
  /** The same color at 15% alpha, for plates and glows. */
  soft: string;
  slug: string;
  min: number;
  max: number;
};

const tag = (name: CardTagName, color: string, min: number, max: number): CardTag => ({
  name,
  color,
  soft: `${color}26`,
  slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
  min,
  max,
});

/** Lowest OVR first. The order is the ladder a manager climbs. */
export const CARD_TAGS: readonly CardTag[] = [
  tag('Common', '#b5703a', 40, 59),
  tag('Uncommon', '#c3cbd9', 60, 69),
  tag('Rare', '#4ade80', 70, 79),
  tag('Legendary', '#f5c451', 80, 89),
  tag('Mythic', '#ec4899', 90, 96),
  tag('Wonderkid', '#3b82f6', 90, 96),
  tag('OTW', '#ef4444', 90, 96),
  tag('1 of 1', '#f8fafc', 99, 99),
];

const TAG_BY_NAME = new Map<CardTagName, CardTag>(CARD_TAGS.map((entry) => [entry.name, entry]));
const tagNamed = (name: CardTagName): CardTag => TAG_BY_NAME.get(name) ?? CARD_TAGS[0];

/** Three variants of every 90–96 star exist, one per edition tag. */
export const CARD_VARIANTS: readonly CardVariant[] = ['Mythic', 'Wonderkid', 'OTW'];

export const isCardVariant = (value: unknown): value is CardVariant =>
  typeof value === 'string' && (CARD_VARIANTS as readonly string[]).includes(value);

/** A 90–96 card with no edition prints Mythic. */
export const variantTag = (variant?: string | null): CardTag =>
  isCardVariant(variant) ? tagNamed(variant) : tagNamed('Mythic');

/**
 * The tag for a rating. 90–96 read the edition; 97–98 are empty, so they take
 * the top real band instead of printing a tag no card may show.
 */
export const cardTagFor = (ovr: number, variant?: string | null): CardTag => {
  const rating = Number.isFinite(ovr) ? Math.round(ovr) : CARD_TAGS[0].min;
  if (rating >= 99) return tagNamed('1 of 1');
  if (rating >= 90) return variantTag(variant);
  if (rating >= 80) return tagNamed('Legendary');
  if (rating >= 70) return tagNamed('Rare');
  if (rating >= 60) return tagNamed('Uncommon');
  return tagNamed('Common');
};

export type TaggedCard = {
  ovr: number;
  variant?: string | null;
  oneOfOne?: boolean;
  rarity?: string;
  serial?: string;
};

/** 1 OF 1 is the seven champion cards only: never a rating that reaches 99. */
export const isOneOfOneCard = (card: Pick<TaggedCard, 'oneOfOne' | 'rarity' | 'serial'>): boolean =>
  Boolean(card.oneOfOne) ||
  card.rarity === '1 of 1' ||
  String(card.serial ?? '').toUpperCase() === '1 OF 1';

/**
 * The tag of a whole card. Only a real 1 OF 1 keeps the white tag; any other
 * card that reaches 99 prints the top real band instead.
 */
export const cardTagForCard = (card: TaggedCard): CardTag => {
  if (isOneOfOneCard(card)) return tagNamed('1 of 1');
  const rating = Number.isFinite(card.ovr) ? Math.round(card.ovr) : 40;
  return cardTagFor(rating >= 97 ? 96 : rating, card.variant);
};

/** Filters read best-first: 1 of 1 down to Common. */
export const CARD_TAG_FILTER_ORDER: readonly CardTag[] = [...CARD_TAGS].reverse();
