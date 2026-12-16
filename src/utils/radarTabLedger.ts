/**
 * Persistent Tab-scoreboard ledger for one radar match.
 *
 * K/D/A is stored per round and per team slot, then summed for the live table.
 * The ledger lives in its own localStorage key, so a page refresh restores the
 * match totals even when the current round has just settled. Starting a new
 * match clears the key.
 */
export type TabStatLine = { kills: number; deaths: number; assists: number };
export type TabLedger = { rounds: Record<string, Record<string, TabStatLine>> };
export type TabStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

const finiteCount = (value: unknown): number => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0;
};

export const tabLedgerKey = (radarKey: string): string => `${radarKey}:tab`;

export const createTabLedger = (): TabLedger => ({ rounds: {} });

export const parseTabLedger = (raw: unknown): TabLedger | null => {
  let value: unknown = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw) as unknown;
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const roundsRaw = (value as { rounds?: unknown }).rounds;
  if (!roundsRaw || typeof roundsRaw !== 'object' || Array.isArray(roundsRaw)) return null;
  const rounds: Record<string, Record<string, TabStatLine>> = {};
  Object.entries(roundsRaw as Record<string, unknown>).forEach(([round, linesRaw]) => {
    if (!linesRaw || typeof linesRaw !== 'object' || Array.isArray(linesRaw)) return;
    const lines: Record<string, TabStatLine> = {};
    Object.entries(linesRaw as Record<string, unknown>).forEach(([slot, lineRaw]) => {
      if (!lineRaw || typeof lineRaw !== 'object' || Array.isArray(lineRaw)) return;
      const line = lineRaw as Partial<TabStatLine>;
      lines[slot] = {
        kills: finiteCount(line.kills),
        deaths: finiteCount(line.deaths),
        assists: finiteCount(line.assists),
      };
    });
    if (Object.keys(lines).length) rounds[String(round)] = lines;
  });
  return { rounds };
};

export const readTabLedger = (storage: TabStorage, radarKey: string): TabLedger | null => {
  const raw = storage.getItem(tabLedgerKey(radarKey));
  if (!raw) return null;
  return parseTabLedger(raw);
};

export const writeTabLedger = (storage: TabStorage, radarKey: string, ledger: TabLedger): void => {
  storage.setItem(tabLedgerKey(radarKey), JSON.stringify(ledger));
};

export const clearTabLedger = (storage: TabStorage, radarKey: string): void => {
  storage.removeItem(tabLedgerKey(radarKey));
};

const bump = (
  lines: Record<string, TabStatLine>,
  slot: string,
  metric: keyof TabStatLine,
): void => {
  const line = lines[slot] ?? { kills: 0, deaths: 0, assists: 0 };
  line[metric] += 1;
  lines[slot] = line;
};

/** Adds one kill to that round's player lines. */
export const addLedgerKill = (
  ledger: TabLedger,
  round: number,
  killerSlot: string,
  victimSlot: string,
  assistSlot?: string,
): void => {
  const roundKey = String(round);
  const lines = ledger.rounds[roundKey] ?? (ledger.rounds[roundKey] = {});
  bump(lines, killerSlot, 'kills');
  bump(lines, victimSlot, 'deaths');
  if (assistSlot) bump(lines, assistSlot, 'assists');
};

/** Sums every saved round into the live table's per-player totals. */
export const ledgerTotals = (ledger: TabLedger): Map<string, TabStatLine> => {
  const totals = new Map<string, TabStatLine>();
  Object.values(ledger.rounds).forEach((lines) => {
    Object.entries(lines).forEach(([slot, line]) => {
      const total = totals.get(slot) ?? { kills: 0, deaths: 0, assists: 0 };
      total.kills += line.kills;
      total.deaths += line.deaths;
      total.assists += line.assists;
      totals.set(slot, total);
    });
  });
  return totals;
};

/** Converts the older cumulative-tab save shape into one restored round. */
export const ledgerFromTotals = (tab: Map<string, TabStatLine>): TabLedger => {
  const lines: Record<string, TabStatLine> = {};
  tab.forEach((line, slot) => {
    lines[slot] = { ...line };
  });
  return Object.keys(lines).length ? { rounds: { restored: lines } } : createTabLedger();
};
