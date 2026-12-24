import { useEffect, useMemo, useRef, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { isSoundMuted, setSoundMuted, subscribeSoundMuted } from '../utils/sound';
import {
  addLedgerKill,
  clearTabLedger,
  createTabLedger,
  ledgerFromTotals,
  ledgerTotals,
  readTabLedger,
  writeTabLedger,
  type TabLedger,
  type TabStatLine,
} from '../utils/radarTabLedger';
import type { Rng, SimRole } from '../matchEngine';
import { adrFromDamage, roundMvp } from '../services/matchStats';
import { proPortraitFor } from '../data/playerPhotos';
import { slotPower } from '../utils/tacticalPower';
import {
  playRadarAwpShot,
  playRadarC4Beep,
  playRadarCrackle,
  playRadarDefuse,
  playRadarDetonation,
  playRadarFire,
  playRadarGunfire,
  playRadarPlant,
  playRadarSmoke,
} from '../utils/radarSound';
import {
  advanceRadar,
  createRadarRound,
  C4_FUSE_MS,
  formatClock,
  MAX_KILLS,
  padRoster,
  radarHudLoadout,
  radarMapById,
  radarRngFor,
  ROUND_MS,
  slotKey,
  stanceBeats,
  type Agent,
  type RadarDuelist,
  type RadarEconomy,
  type RadarHudGrenade,
  type RadarMapId,
  type RadarPowerContext,
  type RadarRoundResult,
  type RadarState,
  type RadarTactic,
  type Side,
  type Weapon,
} from '../radarEngine';

export type { RadarDuelist, RadarEconomy, RadarMapId, RadarRoundResult, RadarTactic } from '../radarEngine';


const KILLFEED_ICONS: Partial<Record<Weapon, string>> = {
  AWP: '/killfeed/awp.png',
  'AK-47': '/killfeed/ak47.png',
  'M4A1-S': '/killfeed/m4a1s.png',
  'Galil AR': '/killfeed/galil.png',
  FAMAS: '/killfeed/famas.png',
  'MAC-10': '/killfeed/mac10.png',
  MP9: '/killfeed/mp9.png',
  'Desert Eagle': '/killfeed/deagle.png',
  'USP-S': '/killfeed/usps.png',
  'Glock-18': '/killfeed/glock18.png',
  Knife: '/killfeed/knife.png',
};

function WeaponGlyph({ weapon }: { weapon: Weapon }) {
  if (weapon === 'Knife') return <svg viewBox="0 0 24 12" aria-hidden="true"><path d="M3 9l12-6 5 1-8 5z" /><path d="M3 9l3 2" /></svg>;
  if (weapon === 'AWP') return <svg viewBox="0 0 24 12" aria-hidden="true"><path d="M2 6h15" /><path d="M13 3v6" /><path d="M18 6h4" /><path d="M7 6v3" /></svg>;
  if (weapon === 'Desert Eagle' || weapon === 'USP-S' || weapon === 'Glock-18') return <svg viewBox="0 0 24 12" aria-hidden="true"><path d="M3 4h11v3H9l-2 4H4z" /><path d="M14 5h4" /></svg>;
  return <svg viewBox="0 0 24 12" aria-hidden="true"><path d="M2 4h14l3 2-2 3h-5l-2 2H7L6 8H2z" /><path d="M8 8v3" /><path d="M18 6h4" /></svg>;
}

const ArmorGlyph = () => (
  <img className="radar-hud-icon" src="/icons/hud/kevlar.svg" alt="" aria-hidden="true" draggable={false} />
);
const HelmetGlyph = () => (
  <img className="radar-hud-icon" src="/icons/hud/armor_helmet.svg" alt="" aria-hidden="true" draggable={false} />
);
const GrenadeGlyph = ({ kind }: { kind: RadarHudGrenade }) => (
  <img
    className="radar-hud-icon"
    src={kind === 'Flash' ? '/icons/hud/flashbang.svg' : kind === 'Smoke' ? '/icons/hud/smokegrenade.svg' : '/icons/hud/hegrenade.svg'}
    alt={kind}
    aria-hidden="true"
    draggable={false}
  />
);
const RADAR_MAP_ICONS: Record<RadarMapId, string> = {
  Mirage: '/icons/maps/map_icon_de_mirage.svg',
  Dust2: '/icons/maps/map_icon_de_dust2.svg',
  Ancient: '/icons/maps/map_icon_de_ancient.svg',
  Anubis: '/icons/maps/map_icon_de_anubis.svg',
};
function HudWeapon({ weapon }: { weapon: Weapon }) {
  const src = KILLFEED_ICONS[weapon];
  return <span className="radar-hud-weapon-icon" title={weapon}>{src ? <img src={src} alt={weapon} draggable={false} /> : <WeaponGlyph weapon={weapon} />}</span>;
}
function HudAvatar({ name }: { name: string }) {
  const [failed, setFailed] = useState(false);
  const src = failed ? undefined : proPortraitFor(name);
  const initial = name.trim().charAt(0).toUpperCase() || '?';
  return (
    <span className="radar-hud-avatar" aria-hidden="true">
      {src ? <img src={src} alt="" draggable={false} onError={() => setFailed(true)} /> : initial}
    </span>
  );
}
type RadarHudRow = {
  agent: Agent;
  hp: number;
  money: number;
  weapon: Weapon;
  armor: boolean;
  helmet: boolean;
  grenades: RadarHudGrenade[];
};
const HUD_WEAPONS: Weapon[] = ['AWP', 'AK-47', 'M4A1-S', 'Galil AR', 'FAMAS', 'MAC-10', 'MP9', 'Desert Eagle', 'USP-S', 'Glock-18', 'Knife'];


const conePath = (range = 18, halfAngle = 33): string => {
  const half = (halfAngle * Math.PI) / 180;
  const left = { x: range * Math.cos(-half), y: range * Math.sin(-half) };
  const right = { x: range * Math.cos(half), y: range * Math.sin(half) };
  return `M0 0L${left.x.toFixed(2)} ${left.y.toFixed(2)}A${range} ${range} 0 0 1 ${right.x.toFixed(2)} ${right.y.toFixed(2)}Z`;
};


/**
 * The live round's own state, so a page reload continues it instead of starting
 * the map over: the same map, the same round, the same survivors, the same
 * clock. The parent snapshot carries the score; this carries the round itself.
 */
/**
 * Reads the saved Tab totals. An older save has no `tab` field, so a missing or
 * broken block is not an error: the table simply starts empty again.
 */
const parseSavedTab = (raw: unknown): Map<string, TabStatLine> | null => {
  if (!raw || typeof raw !== 'object') return null;
  const lines = new Map<string, TabStatLine>();
  Object.entries(raw as Record<string, unknown>).forEach(([key, value]) => {
    if (!value || typeof value !== 'object') return;
    const line = value as Partial<TabStatLine>;
    const kills = Number(line.kills);
    const deaths = Number(line.deaths);
    const assists = Number(line.assists);
    if (![kills, deaths, assists].every(Number.isFinite)) return;
    lines.set(key, { kills, deaths, assists });
  });
  return lines.size ? lines : null;
};

/**
 * Older saves keyed the table by player name. A name can change in the middle of
 * a match, which is exactly how a whole early period of kills went missing, so
 * every line is moved onto its team slot here. A name that is on neither roster
 * anymore is dropped, the same way the live table cannot show it.
 */
const migrateSavedTab = (tab: Map<string, TabStatLine> | null, ours: RadarDuelist[], theirs: RadarDuelist[]): Map<string, TabStatLine> | null => {
  if (!tab) return null;
  const slotOf = (team: 'us' | 'them', name: string): string | null => {
    const index = padRoster(team === 'us' ? ours : theirs).findIndex((player) => player.name === name);
    return index >= 0 ? slotKey(team, index) : null;
  };
  const next = new Map<string, TabStatLine>();
  tab.forEach((line, key) => {
    if (/^(us|them)#[0-4]$/.test(key)) {
      next.set(key, line);
      return;
    }
    const split = key.indexOf(':');
    if (split < 0) return;
    const team = key.slice(0, split);
    if (team !== 'us' && team !== 'them') return;
    const slot = slotOf(team, key.slice(split + 1));
    if (!slot) return;
    const existing = next.get(slot);
    next.set(slot, existing ? {
      kills: existing.kills + line.kills,
      deaths: existing.deaths + line.deaths,
      assists: existing.assists + line.assists,
    } : line);
  });
  return next;
};

const readSavedRadarState = (key: string | undefined, mapId: RadarMapId, round: number): { state: RadarState; tab: Map<string, TabStatLine> | null } | null => {
  if (!key || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const saved = JSON.parse(raw) as { mapId?: RadarMapId; round?: number; state?: RadarState; tab?: unknown } | null;
    const state = saved?.state;
    if (!saved || saved.mapId !== mapId || saved.round !== round || !state) return null;
    if (!Array.isArray(state.agents) || state.agents.length !== 10) return null;
    if (state.round !== round || state.respawnAt !== null) return null;
    return { state, tab: parseSavedTab(saved.tab) };
  } catch {
    return null;
  }
};

/**
 * Name-only sync for a radar state. Older saved rounds and late-arriving
 * opponent rosters kept placeholder H1..H5 / A1..A5 or old names; every
 * display name is moved onto the current roster of the same team slot while
 * positions, clock, kills and ratings stay byte-for-byte the same.
 */
const syncRadarNames = (state: RadarState, ours: RadarDuelist[], theirs: RadarDuelist[]): RadarState => {
  const rosters: Record<'us' | 'them', RadarDuelist[]> = { us: padRoster(ours), them: padRoster(theirs) };
  const slotName = (slot: string | undefined, fallback: string): string => {
    const match = /^(us|them)#([0-4])$/.exec(slot ?? '');
    if (!match) return fallback;
    return rosters[match[1] as 'us' | 'them'][Number(match[2])]?.name?.trim() || fallback;
  };
  const oldNameBySide = new Map<string, string>();
  let changed = false;
  const agents = state.agents.map((agent, index) => {
    const slot = agent.slotId ?? (index < 5 ? slotKey('us', index) : slotKey('them', index - 5));
    const name = slotName(slot, agent.name);
    if (name === agent.name) return agent;
    changed = true;
    if (agent.name) oldNameBySide.set(`${agent.side}|${agent.name}`, name);
    return { ...agent, name };
  });
  const sideName = (side: Side, name: string): string => oldNameBySide.get(`${side}|${name}`) ?? name;
  const kills = state.kills.map((kill) => {
    const killer = kill.killerSlot ? slotName(kill.killerSlot, kill.killer) : sideName(kill.killerSide, kill.killer);
    const victim = kill.victimSlot ? slotName(kill.victimSlot, kill.victim) : sideName(kill.victimSide, kill.victim);
    const assistName = kill.assist ? (kill.assist.slot ? slotName(kill.assist.slot, kill.assist.name) : sideName(kill.assist.side, kill.assist.name)) : undefined;
    if (killer === kill.killer && victim === kill.victim && assistName === kill.assist?.name) return kill;
    changed = true;
    return {
      ...kill,
      killer,
      victim,
      ...(kill.assist && assistName !== undefined ? { assist: { ...kill.assist, name: assistName } } : {}),
    };
  });
  const markers = state.markers.map((marker) => {
    const name = sideName(marker.side, marker.name);
    if (name === marker.name) return marker;
    changed = true;
    return { ...marker, name };
  });
  const clutch = state.clutch ? { ...state.clutch, name: sideName(state.clutch.side, state.clutch.name) } : state.clutch;
  if (state.clutch && clutch && clutch.name !== state.clutch.name) changed = true;
  let event = state.event;
  const replacements = new Map<string, string>();
  state.agents.forEach((agent, index) => {
    const slot = agent.slotId ?? (index < 5 ? slotKey('us', index) : slotKey('them', index - 5));
    const next = slotName(slot, agent.name);
    if (agent.name && next !== agent.name) replacements.set(agent.name, next);
  });
  [...replacements.entries()].sort((a, b) => b[0].length - a[0].length).forEach(([from, to]) => {
    if (!event.includes(from)) return;
    event = event.split(from).join(to);
    changed = true;
  });
  if (!changed) return state;
  return { ...state, agents, kills, markers, clutch, event };
};

export function TacticalRadar({ mapId, ours, theirs, opponentName, round, score, paused, speed, broadcast, economy, tactic, opponentTactic = 'Balanced',   coachTactical = 0, chemistry = 0, opponentChemistry, opponentCoachTactical, swapSides = false, seed, storageKey, onRoundEnd }: {
  mapId: RadarMapId;
  ours: RadarDuelist[];
  theirs: RadarDuelist[];
  opponentName: string;
  round: number;
  /** Live match score from our side, shown beside the round on the map. */
  score?: { us: number; them: number };
  paused: boolean;
  speed: number;
  broadcast?: boolean;
  economy: RadarEconomy;
  tactic: RadarTactic;
  opponentTactic?: RadarTactic;
  /** Equipped head coach TACT: +0.8 power per point for every player. */
  coachTactical?: number;
  /** Team chemistry 0–100: +1 power per 25 points for every player. */
  chemistry?: number;
  /** Opponent chemistry when both sides carry their own value (league replay). */
  opponentChemistry?: number;
  /** Opponent coach TACTICAL when both sides carry their own value (league replay). */
  opponentCoachTactical?: number;
  swapSides?: boolean;
  /** Shared deterministic match seed: both clients replay the same radar beats. */
  seed?: number;
  /** Fires exactly once when this radar round resolves (elimination, defuse or C4). */
  onRoundEnd?: (result: RadarRoundResult) => void;
  /** Where the live round is saved, so a reload resumes it. */
  storageKey?: string;
}) {
  const map = radarMapById(mapId);
  const foeStance = opponentTactic;
  const ourCounter = stanceBeats(tactic, foeStance);
  const theirCounter = stanceBeats(foeStance, tactic);
  const ourSide: Side = swapSides ? 't' : 'ct';
  const teamForSide = (side: Side): 'us' | 'them' => side === ourSide ? 'us' : 'them';
  // Stance, chemistry and coach stay out of the roster data: they are read per
  // duel from the shared power model, so the same five always score the same.
  const powerContext: RadarPowerContext = useMemo(() => ({
    opponentTactic: foeStance,
    ourSide,
    ourCounter,
    theirCounter,
    chemistry: chemistry ?? 0,
    coachTactical,
    ...(opponentChemistry !== undefined ? { opponentChemistry } : {}),
    ...(opponentCoachTactical !== undefined ? { opponentCoachTactical } : {}),
  }), [foeStance, ourSide, ourCounter, theirCounter, chemistry, coachTactical, opponentChemistry, opponentCoachTactical]);
  const powerRef = useRef(powerContext);
  powerRef.current = powerContext;
  const tCoachTactical = swapSides ? coachTactical : (opponentCoachTactical ?? coachTactical);
  const tCoachRef = useRef(tCoachTactical);
  tCoachRef.current = tCoachTactical;
  const ourRoster = ours;
  const theirRoster = theirs;
  const rosterKey = `${ours.map((player) => player.name).join('|')}::${theirs.map((player) => player.name).join('|')}::${swapSides ? 'swap' : 'normal'}::${tactic}::${foeStance}::${coachTactical}::${chemistry ?? 0}::${opponentCoachTactical ?? ''}::${opponentChemistry ?? ''}`;
  const rosterRef = useRef({ ours: ourRoster, theirs: theirRoster });
  rosterRef.current = { ours: ourRoster, theirs: theirRoster };
  const economyRef = useRef(economy);
  economyRef.current = economy;
  const tacticRef = useRef(tactic);
  tacticRef.current = tactic;
  // League/challenge pass a shared seed; friendlies keep organic randomness.
  const rngFor = (nextRound: number): Rng => radarRngFor(seed, nextRound);
  const rngRef = useRef<Rng>(rngFor(round));
  useEffect(() => { rngRef.current = rngFor(round); }, [seed, round]);
  // The saved round comes back with its Tab totals, so a reload keeps the whole
  // match's K/D/A instead of only the round that is still live.
  const initial = useRef<{ state: RadarState; tab: Map<string, TabStatLine> | null; ledger: TabLedger } | null>(null);
  if (!initial.current) {
    const saved = readSavedRadarState(storageKey, mapId, round);
    let storedLedger: TabLedger | null = null;
    if (storageKey && typeof window !== 'undefined') {
      try {
        storedLedger = readTabLedger(window.localStorage, storageKey);
      } catch { storedLedger = null; }
    }
    const savedTab = saved ? migrateSavedTab(saved.tab, ourRoster, theirRoster) : null;
    const hasStoredLedger = Boolean(storedLedger && Object.keys(storedLedger.rounds).length);
    const ledger = hasStoredLedger
      ? (storedLedger as TabLedger)
      : savedTab && savedTab.size
        ? ledgerFromTotals(savedTab)
        : createTabLedger();
    const totals = ledgerTotals(ledger);
    const restoredTab = totals.size ? totals : savedTab;
    initial.current = {
      state: saved ? syncRadarNames(saved.state, ourRoster, theirRoster) : createRadarRound(map, ourRoster, theirRoster, swapSides, round, { economy: economyRef.current }),
      tab: restoredTab && restoredTab.size ? restoredTab : null,
      ledger,
    };
  }
  const [state, setState] = useState<RadarState>(() => (initial.current as { state: RadarState }).state);
  const stateRef = useRef(state);
  stateRef.current = state;

  // A round is created by the round number, the map and the seed only. Stance,
  // chemistry, coach and a roster refresh are read through refs, so none of them
  // can restart a round that is already running.
  const roundKeyRef = useRef(`${mapId}|${seed ?? 'free'}|${round}`);
  useEffect(() => {
    const key = `${mapId}|${seed ?? 'free'}|${round}`;
    const sameRound = roundKeyRef.current === key;
    if (sameRound) {
      // Same round: only a lineup that arrives before the first tick may replace
      // the board, so a late roster fetch can never rewind a live round.
      if (stateRef.current.tick !== 0) {
        // A late opponent roster must still replace placeholder H1..H5 /
        // A1..A5 names in the running round, without touching its simulation.
        const renamed = syncRadarNames(stateRef.current, rosterRef.current.ours, rosterRef.current.theirs);
        if (renamed !== stateRef.current) {
          stateRef.current = renamed;
          setState(renamed);
        }
        return;
      }
    }
    const previousKey = roundKeyRef.current;
    const previous = stateRef.current;
    roundKeyRef.current = key;
    // Match Memory and CT adaptation carry from the last settled round on this
    // map, so the next round remembers the previous two executes and adapts.
    // A saved state restored at tick 0 is the same round, so it keeps them too.
    const carry = previous && previousKey.startsWith(`${mapId}|`) && (previous.round < round || sameRound)
      ? { memory: previous.memory, ctAdaptation: previous.ctAdaptation, wallet: previous.wallet, coachTactical: tCoachRef.current }
      : { coachTactical: tCoachRef.current };
    const fresh = createRadarRound(radarMapById(mapId), rosterRef.current.ours, rosterRef.current.theirs, swapSides, round, { ...carry, economy: economyRef.current });
    stateRef.current = fresh;
    setState(fresh);
  }, [mapId, round, seed, swapSides, rosterKey]);

  // Exactly one radar clock may exist. Recreating the effect or unmounting
  // always clears the previous timer, so a finished/closed match cannot leave
  // a ghost simulation ticking in the background.
  const radarTimerRef = useRef<number | null>(null);
  const radarActiveRef = useRef(false);
  // Closing the radar (exit, navigation, unmount) stops the simulation for good.
  useEffect(() => () => {
    radarActiveRef.current = false;
    if (radarTimerRef.current !== null) {
      window.clearInterval(radarTimerRef.current);
      radarTimerRef.current = null;
    }
  }, []);
  useEffect(() => {
    if (paused) {
      radarActiveRef.current = false;
      if (radarTimerRef.current !== null) {
        window.clearInterval(radarTimerRef.current);
        radarTimerRef.current = null;
      }
      return;
    }
    const interval = speed >= 4 ? 50 : speed === 2 ? 100 : 200;
    // The headless server replay advances exactly 250 ms per step. Keep the
    // simulation step fixed at every speed so live and stored replays agree.
    const gameStep = 250;
    radarActiveRef.current = true;
    const timer = window.setInterval(() => {
      if (!radarActiveRef.current) return;
      const next = advanceRadar(stateRef.current, radarMapById(mapId), rosterRef.current.ours, rosterRef.current.theirs, economyRef.current, tacticRef.current, swapSides, gameStep, rngRef.current, powerRef.current, Date.now());
      stateRef.current = next;
      setState(next);
    }, interval);
    radarTimerRef.current = timer;
    return () => {
      radarActiveRef.current = false;
      window.clearInterval(timer);
      if (radarTimerRef.current === timer) radarTimerRef.current = null;
    };
  }, [mapId, paused, speed, swapSides, round]);

  // Live Tab scoreboard: K/D/A come from the radar's own kill feed, one kill =
  // one K + one D, plus the utility assist carried by the kill event. Nothing
  // here reads a clock or invents a number, so the table only ever moves when
  // something actually happens on the map. Every number is keyed on the team
  // slot, never on a name: the opponent roster arrives a moment after the
  // match starts, sides swap at half-time and cards can change, and none of
  // that may move a line or leave a kill uncounted.
  const tabStatsRef = useRef<Map<string, TabStatLine>>(initial.current?.tab ?? new Map());
  const tabLedgerRef = useRef<TabLedger>((initial.current as { ledger: TabLedger }).ledger);
  // Every kill already inside the restored totals is marked as counted, so the
  // first effect pass can never count the restored round twice.
  const seenKillsRef = useRef<Set<string>>(new Set(
    (initial.current?.tab ? initial.current.state.kills.map((kill) => kill.id) : []),
  ));
  const lastRoundRef = useRef(round);
  const lastStorageKeyRef = useRef(storageKey);
  useEffect(() => {
    // A user id that becomes available after mount changes the storage key:
    // restore the ledger saved under the new key instead of showing zeros.
    if (storageKey === lastStorageKeyRef.current) return;
    lastStorageKeyRef.current = storageKey;
    if (!storageKey || typeof window === 'undefined') return;
    try {
      const stored = readTabLedger(window.localStorage, storageKey);
      if (stored && Object.keys(stored.rounds).length) {
        tabLedgerRef.current = stored;
        tabStatsRef.current = ledgerTotals(stored);
        seenKillsRef.current = new Set(stateRef.current.kills.map((kill) => kill.id));
      }
    } catch { /* storage unavailable */ }
  }, [storageKey]);
  useEffect(() => {
    // A new map restarts at round 1; a roster update mid-match keeps the totals.
    if (round < lastRoundRef.current) {
      tabLedgerRef.current = createTabLedger();
      tabStatsRef.current = new Map();
      seenKillsRef.current = new Set();
      if (storageKey && typeof window !== 'undefined') {
        try { clearTabLedger(window.localStorage, storageKey); } catch { /* storage unavailable */ }
      }
    }
    lastRoundRef.current = round;
  }, [round, storageKey]);
  useEffect(() => {
    const lines = tabStatsRef.current;
    const bump = (slot: string, metric: keyof TabStatLine): void => {
      const line = lines.get(slot) ?? { kills: 0, deaths: 0, assists: 0 };
      line[metric] += 1;
      lines.set(slot, line);
    };
    // A kill arrives with the two slots that own it. An older saved round has no
    // slot on its kills, so the name on the kill is matched against that team's
    // roster instead. Both rows always resolve, so the table's total kills and
    // total deaths stay exactly equal.
    const slotOf = (side: Side, slot: string | undefined, name: string): string => {
      if (slot) return slot;
      const team = teamForSide(side);
      const roster = padRoster(team === 'us' ? rosterRef.current.ours : rosterRef.current.theirs);
      const index = roster.findIndex((player) => player.name === name);
      return slotKey(team, index >= 0 ? index : 0);
    };
    let changed = false;
    state.kills.forEach((kill) => {
      if (seenKillsRef.current.has(kill.id)) return;
      seenKillsRef.current.add(kill.id);
      const killerSlot = slotOf(kill.killerSide, kill.killerSlot, kill.killer);
      const victimSlot = slotOf(kill.victimSide, kill.victimSlot, kill.victim);
      const assistSlot = kill.assist ? slotOf(kill.assist.side, kill.assist.slot, kill.assist.name) : undefined;
      bump(killerSlot, 'kills');
      bump(victimSlot, 'deaths');
      if (assistSlot) bump(assistSlot, 'assists');
      addLedgerKill(tabLedgerRef.current, state.round, killerSlot, victimSlot, assistSlot);
      changed = true;
    });
    // Save the per-round ledger right away: a refresh during the settled round
    // still shows the whole match's K/D/A, even before the next round starts.
    if (changed && storageKey && typeof window !== 'undefined') {
      try { writeTabLedger(window.localStorage, storageKey, tabLedgerRef.current); } catch { /* storage unavailable */ }
    }
  }, [state.kills, state.round, ourSide, storageKey]);

  // Persist the live round so a reload continues it instead of replaying R1.
  // A settled round is never stored: the parent scores it and advances the
  // round, and a reload must not replay a round that is already on the board.
  const lastRadarSaveRef = useRef(0);
  useEffect(() => {
    if (!storageKey || state.respawnAt !== null) return;
    const at = Date.now();
    if (at - lastRadarSaveRef.current < 800) return;
    lastRadarSaveRef.current = at;
    try {
      // The running Tab totals are saved beside the round: the round state alone
      // only knows its own kills, so without them a reload resets K/D/A to 0.
      const tab: Record<string, TabStatLine> = {};
      tabStatsRef.current.forEach((line, key) => { tab[key] = { ...line }; });
      window.localStorage.setItem(storageKey, JSON.stringify({ mapId, round, at, state, tab }));
    } catch { /* storage unavailable */ }
  }, [state, mapId, round, storageKey]);

  // The scoreboard is driven by the radar, never by a separate match timer.
  const settledRound = useRef<number | null>(null);
  useEffect(() => { settledRound.current = null; }, [mapId, round, seed]);
  useEffect(() => {
    if (state.respawnAt === null || settledRound.current === round) return;
    // A state object belongs to exactly one round. This guard blocks the
    // stale respawn state from firing a second callback after the parent has
    // already advanced to the next round.
    if (state.round !== round) return;
    settledRound.current = round;
    const ourSide: Side = swapSides ? 't' : 'ct';
    const ourAlive = state.agents.filter((agent) => agent.side === ourSide && agent.alive).length;
    const theirAlive = state.agents.filter((agent) => agent.side !== ourSide && agent.alive).length;
    // The radar resolves the winner exactly once, at the moment the round ends.
    // The round MVP is the highest HLTV Rating 2.1 line on that winning side,
    // built from the same kill feed the post-match scoreboard uses.
    const winnerSide: Side = state.winner
      ?? (state.agents.some((agent) => agent.side === 'ct' && agent.alive) ? 'ct' : 't');
    const winningAgents = state.agents.filter((agent) => agent.side === winnerSide);
    const mvp = roundMvp(
      state.kills.map((kill) => ({
        killer: kill.killer,
        victim: kill.victim,
        killerSide: kill.killerSide === winnerSide ? 'us' : 'them',
        victimSide: kill.victimSide === winnerSide ? 'us' : 'them',
      })),
      'us',
      winningAgents.map((agent) => ({ name: agent.name, role: agent.role as SimRole, skill: slotPower(agent, agent.slot) })),
    ).name;
    onRoundEnd?.({
      round,
      ourSide,
      usWon: winnerSide === ourSide,
      usAlive: ourAlive,
      themAlive: theirAlive,
      mvp,
      event: state.event,
      kills: state.kills,
    });
  }, [state.respawnAt, state.round, state.winner, round, onRoundEnd, swapSides, state.agents, state.event, state.kills]);

  // Keep the radar header toggle in sync with the app-wide mute flag.
  const [muted, setMuted] = useState(isSoundMuted);
  useEffect(() => subscribeSoundMuted(setMuted), []);
  const toggleRadarMute = (): void => {
    const next = !isSoundMuted();
    setSoundMuted(next);
    setMuted(next);
  };

  // Synthesized cues driven by the simulation state rather than the render pass:
  // new tracers = gunfire, new utility = whoosh / ignition, C4 = accelerating beep,
  // and the end-of-round outcome = defuse chime or detonation boom.
  const seenTracers = useRef<Set<string>>(new Set());
  const seenSmokes = useRef<Set<string>>(new Set());
  const seenFires = useRef<Set<string>>(new Set());
  const lastEvent = useRef(state.event);

  useEffect(() => {
    if (!paused) {
      const fresh = state.tracers.filter((tracer) => !seenTracers.current.has(tracer.id));
      const awpShots = fresh.filter((tracer) => tracer.weapon === 'AWP').length;
      const rifleShots = fresh.length - awpShots;
      if (rifleShots) playRadarGunfire(rifleShots);
      if (awpShots) playRadarAwpShot();
    }
    seenTracers.current = new Set(state.tracers.map((tracer) => tracer.id));
  }, [state.tracers, paused]);

  useEffect(() => {
    if (!paused) {
      if (state.smokes.some((smoke) => !seenSmokes.current.has(smoke.id))) playRadarSmoke();
      if (state.fires.some((fire) => !seenFires.current.has(fire.id))) playRadarFire();
    }
    seenSmokes.current = new Set(state.smokes.map((smoke) => smoke.id));
    seenFires.current = new Set(state.fires.map((fire) => fire.id));
  }, [state.smokes, state.fires, paused]);

  useEffect(() => {
    if (paused || state.fires.length === 0) return;
    const timer = window.setInterval(() => playRadarCrackle(), 1000);
    return () => window.clearInterval(timer);
  }, [paused, state.fires.length]);

  const c4At = state.c4?.at ?? null;
  const c4Site = state.c4?.site ?? null;
  const c4Key = state.c4 ? `${state.c4.site}:${state.c4.at}` : null;
  const lastC4Key = useRef<string | null>(null);
  useEffect(() => {
    if (!paused && c4Key && lastC4Key.current !== c4Key) playRadarPlant();
    lastC4Key.current = c4Key;
  }, [c4Key, paused]);
  useEffect(() => {
    if (c4At === null || paused || state.respawnAt !== null) return;
    let stopped = false;
    let timer = 0;
    const schedule = (): void => {
      if (stopped) return;
      const remaining = Math.max(0, c4At + C4_FUSE_MS - Date.now());
      playRadarC4Beep();
      // Tempo climbs from ~1.1s down to ~0.14s as the timer runs out.
      const interval = Math.max(140, Math.min(1100, remaining / 32));
      timer = window.setTimeout(schedule, interval);
    };
    schedule();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [c4At, c4Site, paused, state.respawnAt]);

  useEffect(() => {
    if (!paused && state.event !== lastEvent.current) {
      if (state.event.includes('DEFUSED')) playRadarDefuse();
      else if (state.event.includes('DETONATED')) playRadarDetonation();
    }
    lastEvent.current = state.event;
  }, [state.event, paused, map.name, state.round]);

  // ADR divides the damage the radar itself recorded (100 per kill, 40 per
  // utility assist) by the rounds completed so far — the same function the
  // post-match report uses, so the two tables always agree.
  const roundsPlayed = Math.max(1, round - 1);
  const aliveBySlot = new Map<string, boolean>();
  const aliveByName = new Map(state.agents.map((agent) => [`${agent.side}:${agent.name}`, agent.alive]));
  state.agents.forEach((agent) => {
    if (agent.slotId) aliveBySlot.set(agent.slotId, agent.alive);
  });
  const tabRows = (roster: RadarDuelist[], side: Side): Array<{ slot: string; name: string; role: string; alive: boolean; line: TabStatLine; adr: number }> =>
    padRoster(roster).map((player, index) => {
      const slot = slotKey(teamForSide(side), index);
      const line = tabStatsRef.current.get(slot) ?? { kills: 0, deaths: 0, assists: 0 };
      return {
        slot,
        name: player.name,
        role: player.role,
        alive: aliveBySlot.get(slot) ?? aliveByName.get(`${side}:${player.name}`) ?? true,
        line,
        adr: adrFromDamage(line.kills, line.assists, roundsPlayed),
      };
    });
  const tabTeams = [
    { key: 'us', label: 'YOUR FIVE', side: ourSide, rows: tabRows(ourRoster, ourSide) },
    { key: 'them', label: opponentName, side: (swapSides ? 'ct' : 't') as Side, rows: tabRows(theirRoster, swapSides ? 'ct' : 't') },
  ];

  // Display-only side HUD rows: HP, money, weapon, armor and grenades.
  const hudRows = (side: Side): RadarHudRow[] => state.agents
    .filter((agent) => agent.side === side)
    .sort((first, second) => String(first.slotId ?? first.id).localeCompare(String(second.slotId ?? second.id)))
    .map((agent, index) => {
      const fallback = radarHudLoadout(side, agent.role, side === ourSide ? economy.ours : economy.theirs, index);
      const alive = Boolean(agent.alive);
      const savedWeapon = agent.weapon as Weapon | undefined;
      const savedGrenades = agent.grenades as RadarHudGrenade[] | undefined;
      return {
        agent,
        hp: alive ? (Number.isFinite(Number(agent.hp)) ? Math.max(0, Math.min(100, Math.round(Number(agent.hp)))) : 100) : 0,
        money: Number.isFinite(Number(agent.money)) ? Math.max(0, Math.round(Number(agent.money))) : fallback.money,
        weapon: savedWeapon && HUD_WEAPONS.includes(savedWeapon) ? savedWeapon : fallback.weapon,
        armor: typeof agent.armor === 'boolean' ? agent.armor : fallback.armor,
        helmet: typeof agent.helmet === 'boolean' ? agent.helmet : fallback.helmet,
        grenades: Array.isArray(savedGrenades) ? savedGrenades : fallback.grenades,
      };
    });
  const hudCard = (row: RadarHudRow, side: Side) => {
    const alive = Boolean(row.agent.alive);
    const name = row.agent.name;
    return (
      <div key={row.agent.id} className={`radar-hud-card ${side}${alive ? '' : ' is-dead'}`}>
        <div className="radar-hud-top">
          {side === 'ct' ? <>
            <span className="radar-hud-who"><HudAvatar key={name} name={name} /><span className="radar-hud-name" title={name}>{name}</span></span>
            <span className="radar-hud-vitals"><b className="radar-hud-hp">{row.hp}</b><span className="radar-hud-money">${row.money}</span></span>
          </> : <>
            <span className="radar-hud-vitals"><span className="radar-hud-money">${row.money}</span><b className="radar-hud-hp">{row.hp}</b></span>
            <span className="radar-hud-who"><span className="radar-hud-name" title={name}>{name}</span><HudAvatar key={name} name={name} /></span>
          </>}
        </div>
        <div className="radar-hud-bar" aria-hidden="true"><i style={{ width: `${row.hp}%` }} /></div>
        <div className="radar-hud-bottom">
          {!alive ? <span className="radar-hud-eliminated">eliminated</span> : side === 'ct' ? <>
            <HudWeapon weapon={row.weapon} />
            <span className="radar-hud-gear">
              {row.armor && <span title="Kevlar"><ArmorGlyph /></span>}
              {row.helmet && <span title="Helmet"><HelmetGlyph /></span>}
            </span>
          </> : <>
            <span className="radar-hud-gear">
              {row.armor && <span title="Kevlar"><ArmorGlyph /></span>}
              {row.helmet && <span title="Helmet"><HelmetGlyph /></span>}
              {row.grenades.map((grenade, grenadeIndex) => <span key={`${grenade}-${grenadeIndex}`} title={grenade}><GrenadeGlyph kind={grenade} /></span>)}
            </span>
            <HudWeapon weapon={row.weapon} />
          </>}
        </div>
      </div>
    );
  };
  const now = Date.now();
  const roundRemaining = Math.max(0, ROUND_MS - state.roundElapsed);
  const c4Remaining = state.c4 ? Math.max(0, C4_FUSE_MS - (state.roundElapsed - state.c4.plantedElapsed)) : 0;
  return (
    <div className="radar-shell">
      <div className="radar-topline">
        <span className="radar-live-tag"><i /> {broadcast ? 'LIVE BROADCAST RADAR' : 'LIVE TACTICAL RADAR'}</span>
        <strong className="radar-map-name"><img className="radar-map-icon" src={RADAR_MAP_ICONS[mapId]} alt="" draggable={false} />{map.name.toUpperCase()}</strong>
        <span className={`radar-economy ${economy.ours.toLowerCase().replace(/\s+/g, '-')}`}>{economy.ours} · {economy.theirs}</span>
        <span className="radar-tactic radar-stance"><span className="stance-tag">{tactic}</span><span className="stance-tag foe">{foeStance}</span>{ourCounter ? <span className="stance-counter">+3% COUNTER</span> : theirCounter ? <span className="stance-counter foe">−3%</span> : null}</span>
        <button className="sound-toggle radar-sound-toggle" onClick={toggleRadarMute} title={muted ? 'Radar sound off – click to unmute' : 'Radar sound on – click to mute'} aria-label={muted ? 'Unmute radar sound' : 'Mute radar sound'} aria-pressed={muted}>{muted ? <VolumeX size={13} /> : <Volume2 size={13} />}</button>
      </div>
      <div className="radar-stage">
        <aside className="radar-hud radar-hud-ct" aria-label="Counter-Terrorist players">
          <div className="radar-hud-head"><i className="legend-dot ct" /> CT</div>
          {hudRows('ct').map((row) => hudCard(row, 'ct'))}
        </aside>
        <div className="radar-center">
      <div className="radar-map-wrap">
        <div className="radar-map-hud" aria-live="off">
          <span>ROUND {Math.min(round, 24)}</span>
          {score && <b>{score.us} : {score.them}</b>}
        </div>
        <div className={`radar-clock ${state.c4 ? 'is-c4' : ''}`} role="timer" aria-live="off">
          {state.c4
            ? <b>💣 C4 · {formatClock(c4Remaining)}</b>
            : <><span>ROUND</span><b>{formatClock(roundRemaining)}</b></>}
        </div>
        <div className="radar-kill-feed" aria-live="polite">
          {state.kills.slice(0, MAX_KILLS).map((kill) => (
            <div className={`radar-feed-kill from-${kill.killerSide}`} key={kill.id}>
              <span className={`radar-feed-player killer ${kill.killerSide}`} title={kill.killer}>{kill.killer}</span>
              <span className={`radar-feed-weapon ${kill.weapon === 'AWP' ? 'is-awp' : ''}`} title={kill.weapon}>
                {KILLFEED_ICONS[kill.weapon]
                  ? <img src={KILLFEED_ICONS[kill.weapon]} alt={kill.weapon} draggable={false} />
                  : <WeaponGlyph weapon={kill.weapon} />}
                {kill.headshot ? <i className="radar-feed-hs" title="Headshot">HS</i> : null}
              </span>
              <span className={`radar-feed-player victim ${kill.victimSide}`} title={kill.victim}>{kill.victim}</span>
            </div>
          ))}
        </div>
        <svg className={`radar-svg${map.image ? ' radar-svg--square' : ''}`} viewBox="0 0 100 100" role="img" aria-label={`${map.name} tactical radar${map.image ? ' · official map image' : ''}`}>
          <defs>
            <radialGradient id="radar-vignette" cx="50%" cy="50%" r="72%">
              <stop offset="0%" stopColor="#0b1a24" stopOpacity="0" />
              <stop offset="100%" stopColor="#020617" stopOpacity="0.78" />
            </radialGradient>
            <pattern id="radar-grid" width="5" height="5" patternUnits="userSpaceOnUse">
              <path d="M5 0H0V5" fill="none" stroke="rgba(94,234,212,.07)" strokeWidth="0.18" />
            </pattern>
            <filter id="radar-glow" x="-40%" y="-40%" width="180%" height="180%">
              <feGaussianBlur stdDeviation="0.55" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>
          <rect className="radar-bg" x="0" y="0" width="100" height="100" />
          {map.image && (
            <image
              className="radar-map-image"
              href={map.image}
              x="0"
              y="0"
              width="100"
              height="100"
              preserveAspectRatio="none"
            />
          )}
          <rect x="0" y="0" width="100" height="100" fill="url(#radar-grid)" />
          {!map.image && <rect x="0" y="0" width="100" height="100" fill="url(#radar-vignette)" />}
          {!map.image && (
            <g className="radar-floor">
              {map.areas.map((area, index) => <path key={`area-${index}`} className={`radar-area ${area.kind ?? 'room'}`} d={area.d} />)}
              {map.walls.map((wall, index) => <path key={`wall-${index}`} className="radar-wall" d={wall} />)}
            </g>
          )}
          <g className="radar-labels">
            {map.labels.map((label) => (
              <text
                key={label.text}
                className={`radar-label ${label.tone ?? 'muted'}`}
                x={label.x}
                y={label.y}
                textAnchor="middle"
                transform={label.rotate ? `rotate(${label.rotate} ${label.x} ${label.y})` : undefined}
              >
                {label.text}
              </text>
            ))}
          </g>
          <g className="radar-sites">
            {(['A', 'B'] as const).map((site) => {
              const point = map.sites[site];
              return <g key={site} className={`radar-site ${site.toLowerCase()}`} transform={`translate(${point.x} ${point.y})`}><circle r="4.2" /><text textAnchor="middle" y="1.25">{site}</text></g>;
            })}
          </g>
          <g className="radar-rings">
            {state.rings.map((ring) => <circle key={ring.id} className={`radar-sound ${ring.side}`} cx={ring.x} cy={ring.y} r="5" />)}
          </g>
          <g className="radar-cones">
            {state.agents.filter((agent) => agent.alive && state.roundElapsed >= agent.blindUntil).map((agent) => (
              <g key={`cone-${agent.id}`} className="radar-cone-unit" style={{ transform: `translate(${agent.x}px, ${agent.y}px)` }}>
                <g transform={`rotate(${agent.angle})`}>
                  <path className={`radar-cone ${agent.side} ${agent.role === 'AWPer' ? 'awp' : ''}`} d={conePath(Math.min(agent.range, agent.role === 'AWPer' ? 14 : 11), agent.halfAngle)} />
                </g>
              </g>
            ))}
          </g>
          <g className="radar-flashes">
            {state.flashes.map((flash) => (
              <g key={flash.id} className="radar-flash-burst" transform={`translate(${flash.x} ${flash.y})`}>
                <circle r="4.8" />
                <path d="M0 -5L1.1 -1.1L5 0L1.1 1.1L0 5L-1.1 1.1L-5 0L-1.1 -1.1Z" />
              </g>
            ))}
          </g>
          <g className="radar-utility">
            {state.smokes.map((smoke) => (
              <g key={smoke.id} className="radar-smoke-group" transform={`translate(${smoke.x} ${smoke.y})`}>
                <circle className="radar-smoke" r={smoke.radius} />
                <circle className="radar-smoke-ring" r={smoke.radius} />
                <text textAnchor="middle" y="-0.5">SMOKE</text>
              </g>
            ))}
            {state.fires.map((fire) => (
              <g key={fire.id} className="radar-fire-group" transform={`translate(${fire.x} ${fire.y})`}>
                <circle className="radar-fire" r={fire.radius} />
                {[0, 1, 2, 3, 4].map((index) => (
                  <path
                    key={index}
                    className="radar-flame"
                    d="M0 -1.7L1.15 1.35L-1.15 1.35Z"
                    transform={`rotate(${index * 72}) translate(0 -${(fire.radius * 0.62).toFixed(2)})`}
                  />
                ))}
                <text textAnchor="middle" y="-0.4">FIRE</text>
              </g>
            ))}
          </g>
          <g className="radar-tracers">
            {state.tracers.map((tracer) => (
              <g key={tracer.id} className={`radar-tracer ${tracer.side} ${tracer.type} ${tracer.miss ? 'miss' : ''}`} filter="url(#radar-glow)">
                <line x1={tracer.from.x} y1={tracer.from.y} x2={tracer.to.x} y2={tracer.to.y} />
                {!tracer.miss && <circle className="radar-muzzle" cx={tracer.from.x} cy={tracer.from.y} r="1.1" />}
              </g>
            ))}
          </g>
          {state.c4 && (
            <g className="radar-c4" transform={`translate(${state.c4.x} ${state.c4.y})`}>
              <circle className="c4-pulse" r="5.5" />
              <circle className="c4-core" r="2.4" />
              <text textAnchor="middle" y="-5.4">C4</text>
            </g>
          )}
          {state.bombDrop && !state.c4 && (
            <g className="radar-c4 radar-c4-drop" transform={`translate(${state.bombDrop.x} ${state.bombDrop.y})`}>
              <circle className="c4-pulse" r="4.6" />
              <rect className="c4-drop-core" x="-1.9" y="-1.4" width="3.8" height="2.8" rx="0.55" />
              <text textAnchor="middle" y="-5">C4 DROPPED</text>
            </g>
          )}
          <g className="radar-markers">
            {state.markers.map((marker) => (
              <g key={marker.id} className={`radar-kill ${marker.side}`} transform={`translate(${marker.x} ${marker.y})`}>
                <path d="M-1.8 -1.8L1.8 1.8M1.8 -1.8L-1.8 1.8" />
                <text textAnchor="middle" y="3.7">{marker.name}</text>
              </g>
            ))}
          </g>
          <g className="radar-agents">
            {state.agents.filter((agent) => agent.alive).map((agent) => (
              <g key={agent.id} className={`radar-agent ${agent.side}`} style={{ transform: `translate(${agent.x}px, ${agent.y}px)` }}>
                <circle className="radar-agent-glow" r="3.1" />
                <circle className="radar-dot" r="1.45" />
                {agent.carrier && !state.c4 && (
                  <g className="radar-c4-badge" transform="translate(2.7 2.1)">
                    <rect x="-1.9" y="-1.45" width="3.9" height="2.9" rx="0.6" />
                    <text textAnchor="middle" y="0.72">C4</text>
                  </g>
                )}
                <text className={`radar-name ${agent.side}`} textAnchor="middle" y="-2.8">{agent.name}</text>
                {state.roundElapsed < agent.blindUntil && (
                  <g className="radar-blind" transform="translate(0 -4.5)">
                    <circle r="1.7" />
                    <text textAnchor="middle" y="0.7">✦</text>
                  </g>
                )}
              </g>
            ))}
          </g>
          <g className="radar-compass" transform="translate(5 8)">
            <path d="M0 -3L1.6 2H-1.6Z" />
            <text textAnchor="middle" y="5.4">N</text>
          </g>
        </svg>
      </div>
        </div>
        <aside className="radar-hud radar-hud-t" aria-label="Terrorist players">
          <div className="radar-hud-head">T <i className="legend-dot t" /></div>
          {hudRows('t').map((row) => hudCard(row, 't'))}
        </aside>
      </div>
      <div className="radar-foot">
        <div className="radar-legend">
          <span><i className={`legend-dot ${swapSides ? 't' : 'ct'}`} /> YOUR FIVE · {swapSides ? 'T' : 'CT'}</span>
          <span><i className={`legend-dot ${swapSides ? 'ct' : 't'}`} /> {opponentName.toUpperCase()} · {swapSides ? 'CT' : 'T'}</span>
          <span><i className="legend-cone" /> VISION</span>
          <span><i className="legend-ring" /> FOOTSTEPS</span>
          <span><i className="legend-smoke" /> SMOKE</span>
          <span><i className="legend-fire" /> FIRE</span>
          <span><i className="legend-flash" /> FLASH</span>
          <span><i className="legend-c4" /> C4</span>
        </div>
        <div className="radar-event">{state.event}</div>
        <a
          href="https://setpos.gg"
          target="_blank"
          rel="noopener noreferrer"
          style={{
            flexShrink: 0,
            fontSize: '.48rem',
            fontWeight: 700,
            letterSpacing: '.08em',
            color: '#64748b',
            textDecoration: 'none',
            borderBottom: '1px dotted rgba(148, 163, 184, .35)',
            whiteSpace: 'nowrap',
          }}
        >Minimaps by setpos.gg</a>
      </div>
      <div className="radar-tab-board" aria-label="Live scoreboard">
        {tabTeams.map((team) => (
          <div className={`radar-tab-team ${team.side}`} key={team.key}>
            <div className="radar-tab-row radar-tab-head">
              <span className="radar-tab-state" aria-hidden="true" />
              <span className="radar-tab-name">{team.label}</span>
              <span>K</span>
              <span>D</span>
              <span>A</span>
              <span>ADR</span>
            </div>
            {team.rows.map((row) => (
              <div key={`${team.side}-${row.slot}`} className={`radar-tab-row${row.alive ? '' : ' is-dead'}`}>
                <span
                  className={`radar-tab-state ${row.alive ? 'is-alive' : 'is-down'}`}
                  title={row.alive ? 'Alive' : 'Eliminated'}
                  aria-label={row.alive ? 'Alive' : 'Eliminated'}
                >{row.alive ? '\u25CF' : '\u2620'}</span>
                <span className="radar-tab-name" title={`${row.name} \u00B7 ${row.role}`}>{row.name}</span>
                <b>{row.line.kills}</b>
                <b>{row.line.deaths}</b>
                <b>{row.line.assists}</b>
                <b className="radar-tab-adr">{row.adr}</b>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}


/**
 * The radar's pure simulation surface, shared with the parity checks. The
 * simulation itself lives in `src/radarEngine.ts`.
 */
export { advanceRadar, createRadarRound, radarMapById } from '../radarEngine';
