/**
 * The one card stat line of CS Manager.
 *
 * A card's four stats (AIM, RFL, SNS, CLT) come from three inputs only: its
 * OVR, its role, and a stable identity seed (the player's name). The line is
 * deterministic — the same card always shows the same four numbers, after any
 * reload, on any device — and it is role-shaped: an AWPer leads on AIM, an IGL
 * on SNS and CLT, an Entry on AIM and RFL, a Support/Lurker on SNS.
 *
 * A flat line such as 90/90/90/90 is not a card. Every line spans at least
 * `MIN_STAT_SPREAD` points, so a role's stats stay readable on the radar.
 */

export type CardRole = 'AWPer' | 'Entry' | 'IGL' | 'Rifler' | 'Lurker';
export type CardStatAxis = 'aim' | 'rfl' | 'sns' | 'clt';
export type CardStatLine = Record<CardStatAxis, number>;

export const CARD_STAT_AXES: CardStatAxis[] = ['aim', 'rfl', 'sns', 'clt'];
/** The minimum distance between a card's best and worst stat. */
export const MIN_STAT_SPREAD = 12;
const MIN_STAT = 1;
const MAX_STAT = 99;

/**
 * Each role's offset from the card's OVR, per axis. Every profile sums to zero,
 * so the four numbers still average to the OVR, and every profile spans enough
 * points that the hash jitter below can never flatten it.
 *
 * AIM = aim, RFL = firepower/movement, SNS = game sense/utility, CLT = clutch.
 */
const ROLE_PROFILE: Record<CardRole, Record<CardStatAxis, number>> = {
  AWPer: { aim: 10, rfl: -11, sns: -4, clt: 5 },
  Entry: { aim: 9, rfl: 6, sns: -8, clt: -7 },
  IGL: { aim: -9, rfl: -7, sns: 10, clt: 6 },
  Rifler: { aim: 8, rfl: 5, sns: -7, clt: -6 },
  Lurker: { aim: -7, rfl: 6, sns: 8, clt: -7 },
};

/** The catalog's ecosystem labels a Support exactly like a Lurker. */
export const normalizeCardRole = (role: string | undefined): CardRole =>
  (role === 'Support' ? 'Lurker' : role === 'AWPer' || role === 'Entry' || role === 'IGL' || role === 'Rifler' || role === 'Lurker'
    ? role
    : 'Rifler');

const profileFor = (role: string | undefined): Record<CardStatAxis, number> =>
  ROLE_PROFILE[normalizeCardRole(role)];

/** Stable 32-bit FNV-1a hash, so one identity seed always yields one jitter. */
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

const clampStat = (value: number): number => Math.max(MIN_STAT, Math.min(MAX_STAT, Math.round(value)));
const spreadOf = (values: number[]): number => Math.max(...values) - Math.min(...values);
const indexOfMax = (values: number[]): number => values.indexOf(Math.max(...values));
const indexOfMin = (values: number[]): number => values.indexOf(Math.min(...values));

/**
 * Builds one card's role-shaped stat line.
 *
 * `seed` is the card's stable identity: pass the player name (or another
 * permanent key), never a random number, so a pulled card keeps its numbers.
 */
export const roleSubStats = (ovr: number, role: string | undefined, seed: number | string): CardStatLine => {
  const base = clampStat(Number(ovr) || 1);
  const profile = profileFor(role);
  const key = `${typeof seed === 'number' ? 'n' : 's'}:${seed}`;
  // ±3 per axis keeps two cards of one role from sharing an identical line.
  const offsets = CARD_STAT_AXES.map((axis) => profile[axis] + ((hash32(`${key}#${axis}`) >>> 11) % 7) - 3);
  // The profiles sum to zero; the jitter does not, so centre it before use.
  const drift = Math.round(offsets.reduce((sum, value) => sum + value, 0) / offsets.length);
  const wanted = offsets.map((offset) => base + offset - drift);
  // Slide the whole line instead of clamping one stat: a clamped stat lands on
  // 99 next to another 99, which is exactly the look this module removes.
  const slide = Math.min(0, MAX_STAT - Math.max(...wanted)) + Math.max(0, MIN_STAT - Math.min(...wanted));
  const values = wanted.map((value) => clampStat(value + slide));

  // 1. A line never collapses: lift the best stat, or drop the worst one.
  for (let guard = 0; guard < 4 * MAX_STAT && spreadOf(values) < MIN_STAT_SPREAD; guard += 1) {
    const high = indexOfMax(values);
    const low = indexOfMin(values);
    if (values[high] < MAX_STAT) values[high] += 1;
    else if (values[low] > MIN_STAT) values[low] -= 1;
    else break;
  }

  // 2. Put the average back on the OVR, strongest axis first, without
  //    flattening the line (an OVR near 99 can accept only a partial fit).
  const priority = CARD_STAT_AXES
    .map((_, index) => index)
    .sort((left, right) => profile[CARD_STAT_AXES[right]] - profile[CARD_STAT_AXES[left]]);
  const fits = (next: number[]): boolean => spreadOf(next) >= MIN_STAT_SPREAD && new Set(next).size === next.length;
  let difference = 4 * base - values.reduce((sum, value) => sum + value, 0);
  while (difference !== 0) {
    let changed = false;
    for (const index of priority) {
      if (difference > 0 && values[index] < MAX_STAT) {
        const next = [...values];
        next[index] += 1;
        if (!fits(next)) continue;
        values[index] += 1;
        difference -= 1;
        changed = true;
      } else if (difference < 0 && values[index] > MIN_STAT) {
        const next = [...values];
        next[index] -= 1;
        if (!fits(next)) continue;
        values[index] -= 1;
        difference += 1;
        changed = true;
      }
      if (difference === 0) break;
    }
    if (!changed) break;
  }

  // 3. Last resort against a rounding tie: nudge the weakest stat by one, so
  //    no card can ever print the same number twice.
  for (let guard = 0; guard < 2 * MAX_STAT && new Set(values).size < values.length; guard += 1) {
    const index = [...priority].reverse()
      .find((axis) => values.some((value, other) => other !== axis && value === values[axis]));
    if (index === undefined) break;
    let moved = false;
    for (const delta of [-1, 1]) {
      const candidate = values[index] + delta;
      if (candidate < MIN_STAT || candidate > MAX_STAT) continue;
      if (values.some((value, other) => other !== index && value === candidate)) continue;
      const next = [...values];
      next[index] = candidate;
      if (spreadOf(next) < MIN_STAT_SPREAD) continue;
      values[index] = candidate;
      moved = true;
      break;
    }
    if (!moved) break;
  }

  return { aim: values[0], rfl: values[1], sns: values[2], clt: values[3] };
};

/** True when a card shows one number four times, the bug this module prevents. */
export const isFlatStatLine = (line: Partial<CardStatLine> | undefined | null): boolean => {
  if (!line) return true;
  const values = CARD_STAT_AXES.map((axis) => Number(line[axis]));
  return values.some((value) => !Number.isFinite(value)) || new Set(values).size === 1;
};
