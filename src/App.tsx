import { Fragment, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { matchSeed, mulberry32, simulateRound, type Duelist, type FeedLine } from './matchEngine';
import {
  createHumanTeam,
  createZone,
  divisionOutcome,
  joinZone,
  promotionSlots,
  squadOvr,
  teamKind,
  ZONE_SIZE,
  zoneLabel,
  type BotSeed,
  type LeagueTeam,
  type SquadCard,
} from './utils/matchmakingEngine';
import { leagueService, type OnlineTeamRow, type TopClubRow } from './services/leagueService';
import { chooseLeaderboardSnapshot, registerClubRatings, standingsService, standingToLeagueTeam, type ClubRating, type LockedFixture, type SeasonLockedFixture, type SharedStanding } from './services/standingsService';
import {
  alignDivisionTable,
  buildSchedule,
  emptyTeamStats,
  fixtureSeed,
  hashSeed,
  isTwoStageSlot,
  leagueDayKey,
  leagueDayStart,
  leagueFixtureScores,
  leaguePoints,
  leagueRoundFixtures,
  leagueRoundsElapsed,
  planLeagueRoundFixtures,
  rankLeagueTeams,
  LEAGUE_DRAW_CHANCE,
  seededRandom,
  simulateLeagueTable,
  SLOTS_PER_DAY,
  SLOT_OFFSET_MIN,
  SLOT_WINDOW_MIN,
  sortLeague,
  teamDraws,
  teamStrength,
  withForm,
  type LeagueFixture,
} from './utils/leagueTable';
import { ROLE_EDGE, chemistryPower, lineupPower, slotForRole, teamPower, type PowerPlayer } from './utils/tacticalPower';
import { roleSubStats } from './utils/cardStats';
import { PACK_NAMES } from './services/packEngine';
import { radarRoundPlan } from './utils/radarSeries';
import { localPlanFromReplay, localizeReplayRound, localizeReplayRounds, localReplayScore, localRoundLogFromReplay, type LeagueReplayResult } from './utils/radarReplay';
import { skipScoreFromPlan } from './utils/liveMatchPlan';
import { isSoundMuted, playSound, setSoundMuted, subscribeSoundMuted } from './utils/sound';
import { playRadarDefeatChime, playRadarFanfare, playRadarRoundWin, stopRadarAudio } from './utils/radarSound';
import { repairSeasonNumber } from './utils/seasonNumber';
import { dedupeOwnedCards } from './utils/cardCollection';
import { tabLedgerKey } from './utils/radarTabLedger';
import { coinReasonForQuest, type CoinReason } from './utils/coinReason';
import { broadcastMarketEvent, buyListing, cancelListing, claimSale, createListing, fetchMyListings, fetchOpenListings, fetchSavedListings, makeLocalListing, marketPayout, normalizeSavedListings, subscribeMarket, MARKET_TAX, type MarketEvent, type MarketListing } from './services/marketService';
import { broadcastMatchEvent, subscribeMatchSync, type MatchSyncEvent } from './services/matchSyncService';
import { challengeService, fetchClubPreview, type ChallengeManager, type ChallengeRosterSpot, type ClubPreview, type ClubPreviewPlayer } from './services/challengeService';
import { buildScoreboard, buildScoreboardFromRounds, MVP_BONUS, type MatchScoreboard, type MatchRoundEvent, type ScoreboardRow } from './services/matchStats';
import { TacticalRadar, type RadarDuelist, type RadarMapId, type RadarRoundResult } from './components/TacticalRadar';
import { AchievementsPanel } from './components/AchievementsPanel';
import { ErrorBoundary } from './components/ErrorBoundary';
import { DailyStreakBar } from './components/DailyStreakBar';
import type { TradeTarget } from './components/TradeCenter';
// Trade UI is only needed after the manager opens it, so it loads on demand.
const TradeComposer = lazy(() => import('./components/TradeCenter').then((module) => ({ default: module.TradeComposer })));
const TradeInbox = lazy(() => import('./components/TradeCenter').then((module) => ({ default: module.TradeInbox })));
import {
  ACHIEVEMENTS,
  achievementProgress,
  BETA_TESTER_TITLE,
  GRAND_COLLECTOR_TITLE,
  createAchievements,
  createStreak,
  normalizeAchievements,
  normalizeStreak,
  STREAK_REWARDS,
  streakClaimDay,
  type AchievementContext,
  type AchievementState,
  type StreakState,
} from './achievements';
import {
  broadcastTrade,
  createTrade,
  fetchTrades,
  markTradeApplied,
  respondTrade,
  subscribeTrades,
  type P2PTrade,
  type TradeBundle,
  type TradeEvent,
} from './services/tradeService';
import { CountryFlag, PlayerSilhouette } from './components/CountryFlag';
import { LiveDropsTicker } from './components/LiveDropsTicker';
import { GlobalChat } from './components/GlobalChat';
import { isServerRareDrop, isTickerRareDrop, publishLiveDrop, type LiveDrop } from './services/liveSocialService';
import { claimCardSerial, claimNumberedSerial, fetchOneOfOnePullers, fetchSerialClaims, ONE_OF_ONE_SERIAL, reconcileSerialCards, type OneOfOnePuller } from './services/cardSerialService';
import { createRequestId, openPackOnServer } from './services/packService';
import { PACK_ODDS, rollPackBand, type PackId } from './data/packOdds';
import { useI18n } from './i18n';
const RARITY_RANK = Object.fromEntries(CARD_TAGS.map((tag, index) => [tag.name, index])) as Record<Tier, number>;
// Only the four authentic CS2 minimap artworks are played; the legacy vector
// Inferno floorplan is gone.
const RADAR_MAPS: RadarMapId[] = ['Mirage', 'Dust2', 'Ancient', 'Anubis'];
/** The fixture's map. It comes from the shared match seed, so every reload and
 * every client of the same fixture plays the same map. */
const pickRadarMap = (seed: number): RadarMapId => RADAR_MAPS[Math.abs(Math.floor(seed)) % RADAR_MAPS.length];
/**
 * A manager-vs-manager fixture is replayed from the shared seed, so both clients
 * must feed the radar the exact same duelists: same roles, same stats, same
 * slot order. Only the names differ, and each screen maps its own five to the
 * home/away slot they actually occupy. A bot fixture keeps its real roster.
 */
const CANONICAL_RADAR_ROLES: Role[] = ['Entry', 'AWPer', 'IGL', 'Rifler', 'Lurker'];
const canonicalRadarRoster = (names: string[]): RadarDuelist[] => CANONICAL_RADAR_ROLES.map((role, index) => ({
  name: names[index] || `Stand-in ${index + 1}`,
  role,
  slot: role,
  ovr: 70,
  aim: 70,
  rfl: 70,
  sns: 70,
  clt: 70,
}));
/** The replay engine's neutral slot placeholders: H1..H5 for home, A1..A5 for away. */
const isPlaceholderReplayName = (name: string): boolean => /^[HA]\d$/.test(name.trim());
/** A real stored name wins; a placeholder (or empty) name falls back to the slot's real roster name. */
const realReplayName = (stored: string, rosterName?: string): string => {
  const value = stored.trim();
  if (value && !isPlaceholderReplayName(value)) return value;
  return rosterName?.trim() || value;
};
/** Old saved reports kept H1..H5 / A1..A5 slot names; show the real roster names instead. */
const remapReportBoard = (board: MatchScoreboard, names: { ours: string[]; theirs: string[] }): MatchScoreboard => {
  const rename = (row: ScoreboardRow): ScoreboardRow => {
    if (!isPlaceholderReplayName(row.name)) return row;
    const index = Number(row.name.trim().slice(1)) - 1;
    const real = (row.team === 'us' ? names.ours : names.theirs)[index]?.trim();
    return real && !isPlaceholderReplayName(real) ? { ...row, name: real } : row;
  };
  if (!board.rows.some((row) => isPlaceholderReplayName(row.name))) return board;
  return { ...board, rows: board.rows.map(rename), mvp: rename(board.mvp) };
};
/**
 * An old saved round event can still carry neutral H1..H5 / A1..A5 names.
 * Map those home/away slots onto real roster names; never change score or kills.
 */
const remapRoundPlaceholders = (round: RadarRoundResult, names: { home: string[]; away: string[] }): RadarRoundResult => {
  const realName = (team: 'home' | 'away', index: number): string | null => {
    const value = names[team][index]?.trim();
    return value && !isPlaceholderReplayName(value) ? value : null;
  };
  const mapName = (name: string): string => {
    if (!isPlaceholderReplayName(name)) return name;
    const trimmed = name.trim();
    const team: 'home' | 'away' = trimmed.startsWith('H') ? 'home' : 'away';
    const index = Number(trimmed.slice(1)) - 1;
    return realName(team, index) ?? name;
  };
  const mapText = (text: string): string => {
    let next = text;
    for (let index = 0; index < 5; index += 1) {
      const home = realName('home', index);
      const away = realName('away', index);
      if (home) next = next.split(`H${index + 1}`).join(home);
      if (away) next = next.split(`A${index + 1}`).join(away);
    }
    return next;
  };
  const kills = round.kills.map((kill) => {
    const killer = mapName(kill.killer);
    const victim = mapName(kill.victim);
    const assistName = kill.assist ? mapName(kill.assist.name) : undefined;
    if (killer === kill.killer && victim === kill.victim && assistName === kill.assist?.name) return kill;
    return {
      ...kill,
      killer,
      victim,
      ...(kill.assist && assistName !== undefined ? { assist: { ...kill.assist, name: assistName } } : {}),
    };
  });
  const mvp = mapName(round.mvp);
  const event = mapText(round.event);
  if (mvp === round.mvp && event === round.event && kills.every((kill, index) => kill === round.kills[index])) return round;
  return { ...round, mvp, event, kills };
};
/** Local display names for a stored replay: v2 uses the stored lineup snapshot. */
const replayLocalNames = (
  replay: LeagueReplayResult,
  weAreHome: boolean,
  ours: Array<{ name: string }>,
  theirs: Array<{ name: string }>,
): { oursNames: string[]; theirsNames: string[] } => {
  const matchups = replay.matchups;
  if (!matchups) {
    return { oursNames: ours.map((player) => player.name), theirsNames: theirs.map((player) => player.name) };
  }
  const local = weAreHome ? matchups.home : matchups.away;
  const other = weAreHome ? matchups.away : matchups.home;
  return {
    oursNames: local.players.map((player, index) => realReplayName(player.name, ours[index]?.name) || `Stand-in ${index + 1}`),
    theirsNames: other.players.map((player, index) => realReplayName(player.name, theirs[index]?.name) || `Stand-in ${index + 1}`),
  };
};
/**
 * A live map that is on screen survives a page reload. The snapshot carries the
 * fixture (enemy, seed, map, stance), the scoreboard (round, score, round log,
 * survivors) and the plan, while the radar stores its own round state under
 * `liveRadarKey`. Finishing the map or leaving the arena clears both.
 */
const LIVE_MATCH_KEY = 'cs2-ultimate-team:live-match';
const liveMatchKey = (userId: string | null): string => `${LIVE_MATCH_KEY}:${userId ?? 'local'}`;
const liveRadarKey = (userId: string | null): string => `${LIVE_MATCH_KEY}:radar:${userId ?? 'local'}`;
const LIVE_RESULT_KEY = 'cs2-ultimate-team:live-result';
const liveResultKey = (userId: string | null): string => `${LIVE_RESULT_KEY}:${userId ?? 'local'}`;
type MatchPlan = { matchId: string; seed: number; localPlan: boolean[]; weAreHome: boolean; homeId: string; season: number; canonical?: boolean; replay?: LeagueReplayResult | null };
type ChallengeBo3Series = {
  active: boolean;
  opponent: ChallengeManager;
  map: number;
  us: number;
  them: number;
  rounds: Array<{ round: number; usWon: boolean; usAlive: number; themAlive: number; mvp: string }>;
};
type LiveMatchSnapshot = {
  userId: string | null;
  at: number;
  kind: 'quick' | 'league' | 'scrim' | 'challenge';
  opponentId: string;
  opponentStance: Tactic;
  scrimOpponent: { id: string; name: string; ovr: number; reward: number; color: string; ecoName: string } | null;
  challengeOpponent: ChallengeManager | null;
  challengePractice: boolean;
  challengeBo3?: ChallengeBo3Series | null;
  matchPlan: MatchPlan | null;
  fixture: { ownClubId: string; rivalClubId: string; weAreHome: boolean } | null;
  radarMap: RadarMapId;
  round: number;
  score: { us: number; them: number };
  alive: { us: number; them: number };
  roundLog: Array<{ round: number; usWon: boolean; us: number; them: number }>;
  paused: boolean;
  /** The :30 slot this live league match owns, kept so a reload still settles it. */
  slotStart?: number | null;
  /** Finished radar rounds, so a reload keeps the match's K/D/A totals. */
  roundEvents?: RadarRoundResult[];
};
type LiveResultSnapshot = {
  userId: string | null;
  at: number;
  kind: 'quick' | 'league' | 'scrim' | 'challenge';
  outcome: 'win' | 'loss' | 'draw';
  score: { us: number; them: number };
  round: number;
  roundLog: Array<{ round: number; usWon: boolean; us: number; them: number }>;
  resultNote: string;
  opponent: { name: string; ovr: number; reward: number };
  radarMap: RadarMapId;
  seed?: number;
  matchPlan: MatchPlan | null;
  board: MatchScoreboard | null;
  alive: { us: number; them: number };
};
/** A map left alone for this long is stale: the arena starts a fresh fixture. */
const LIVE_MATCH_TTL_MS = 3 * 60 * 60 * 1000;
/** A finished result stays on disk so a refresh shows the same screen again. */
const LIVE_RESULT_TTL_MS = 24 * 60 * 60 * 1000;
const readLiveMatch = (userId: string | null): LiveMatchSnapshot | null => {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(liveMatchKey(userId));
    if (!raw) return null;
    const snapshot = JSON.parse(raw) as LiveMatchSnapshot | null;
    if (!snapshot || snapshot.userId !== userId) return null;
    if (!Number.isFinite(snapshot.at) || Date.now() - snapshot.at > LIVE_MATCH_TTL_MS) return null;
    if (!Number.isFinite(snapshot.round) || snapshot.round < 1 || snapshot.round > 80) return null;
    if (!Array.isArray(snapshot.roundLog)) return null;
    return snapshot;
  } catch {
    return null;
  }
};
const clearLiveMatch = (userId: string | null): void => {
  try {
    window.localStorage.removeItem(liveMatchKey(userId));
    window.localStorage.removeItem(tabLedgerKey(liveRadarKey(userId)));
    window.localStorage.removeItem(liveRadarKey(userId));
  } catch { /* storage unavailable */ }
};
const readLiveResult = (userId: string | null): LiveResultSnapshot | null => {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(liveResultKey(userId));
    if (!raw) return null;
    const snapshot = JSON.parse(raw) as LiveResultSnapshot | null;
    if (!snapshot || snapshot.userId !== userId) return null;
    if (!Number.isFinite(snapshot.at) || Date.now() - snapshot.at > LIVE_RESULT_TTL_MS) return null;
    if (snapshot.outcome !== 'win' && snapshot.outcome !== 'loss' && snapshot.outcome !== 'draw') return null;
    if (!snapshot.score || !snapshot.opponent || !Array.isArray(snapshot.roundLog)) return null;
    return snapshot;
  } catch {
    return null;
  }
};
const writeLiveResult = (userId: string | null, snapshot: LiveResultSnapshot): void => {
  try {
    window.localStorage.setItem(liveResultKey(userId), JSON.stringify(snapshot));
  } catch { /* storage unavailable */ }
};
const clearLiveResult = (userId: string | null): void => {
  try {
    window.localStorage.removeItem(liveResultKey(userId));
  } catch { /* storage unavailable */ }
};
import { DEFAULT_ACCENT, EMBLEM_ACCENTS, EMBLEMS, TeamEmblem, type EmblemId } from './emblems';
import { loadCloudProfile, saveCloudProfile } from './services/profileService';
import { absorbMyProOnServer, claimEliteBonusOnServer, claimRewardOnServer, claimScrimWinOnServer, claimSeasonPrizeOnServer, evolveCardOnServer, evolveCoachOnServer, marketBuyBotOnServer, marketBuyOnServer, marketCancelOnServer, marketClaimOnServer, marketListOnServer, quickSellCardOnServer, quickSellCoachOnServer, tradeEscrowCoinsOnServer, tradeSettleCoinsOnServer } from './services/coinService';
import { isSupabaseConfigured } from './services/supabase';
import { fetchMonthlyRoster, fallbackRosterSync, monthYearLabel, syncStateFromRoster, type MonthlyRoster, type RosterSyncState } from './services/rosterService';
import { authErrorMessage, authService, type AuthSession } from './services/authService';
import { advanceEcoState, BRONZE_DB, ecoCoachTactical, ecoLineup, ecoTeamById, ecoTeamsInDivision, ECO_CHEMISTRY, REAL_DB, readEcoState, saveEcoState, SILVER_DB, teamAvgOvr, teamRoster, teamTier, WORLD_PLAYERS, type EcoState, type EcoPlayer, type EcoTeam, type OvrRange } from './ecosystem';
import { HLTV_NUMBER_ONE_CHAMPIONS, PRO_PLAYERS_2026, championPortraitFor, coachPortraitFor, forOvr, hltvChampionFor, hltvChampionYear, isTier1Star, proOverrideFor, proPortraitFor, rarityForOvr, scaleLegacyOvr, type RarityBand } from './data/playerPhotos';
import { FEMALE_PLAYERS, FEMALE_TEAM_NAMES, REPLACED_FEMALE_TEAM_NAMES } from './data/femalePlayers';
import { championBaseCard, legacyNigmaCardPatch } from './data/legacyNigma';
import { MAJOR_MVP_CARDS, MAJOR_MVP_MAX_SUPPLY, isMajorMvpCard, isMajorMvpId, majorMvpBaseCard, majorMvpById, majorMvpByName, majorMvpOriginLabel, majorMvpSerialShort, normalizeMajorMvpSerial, rollMajorMvpSerial } from './data/majorMvp';
import { CARD_TAGS, CARD_TAG_FILTER_ORDER, cardTagFor, cardTagForCard, cardTagNamed, isOneOfOneCard, normalizeSerialForOvr, rollSerialForOvr, type CardTag, type CardTagName } from './data/cardTags';
import {
  ArrowLeftRight,
  BadgeCheck,
  Box,
  Calendar,
  ChevronRight,
  CircleHelp,
  Coins,
  Crosshair,
  Crown,
  Filter,
  Flame,
  Gem,
  Gift,
  Globe,
  Grid2X2,
  Headphones,
  LayoutGrid,
  Lock,
  Bell,
  LockKeyhole,
  LogOut,
  Mail,
  Medal,
  PawPrint,
  Pencil,
  Percent,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  Sparkles,
  Star,
  Store,
  Swords,
  Tag,
  Target,
  Timer,
  TrendingUp,
  Trophy,
  Zap,
  UserRound,
  Users,
  X,
  Plus,
  Check,
  Volume2,
  VolumeX,
} from 'lucide-react';

type Page = 'squad' | 'store' | 'club' | 'market' | 'arena' | 'profile';
/** The nine OVR-only tiers of `cardTags.ts`; no edition or variant exists. */
type Tier = CardTagName;
type Role = 'AWPer' | 'Entry' | 'IGL' | 'Rifler' | 'Lurker';
type Perk = 'Tactical Genius' | 'Aim Coach' | 'Scout Master' | 'Clutch Master' | 'Match Prize Booster' | 'Coin Boost';
type Avatar = 'falcon' | 'wolf' | 'visor' | 'tiger' | 'ghost' | 'sentinel';
type PlayerCard = {
  id: string;
  name: string;
  team: string;
  country: string;
  role: Role;
  ovr: number;
  aim: number;
  rfl: number;
  sns: number;
  clt: number;
  tier: Tier;
  /** Catalogue category: main male pool, women's pool or coach. */
  category?: 'male' | 'female' | 'coach';
  /** Verified pro portrait; the card falls back to its silhouette when absent. */
  portrait?: string;
  /** Collectible stamp such as 42/149, 07/99 or 1 OF 1. */
  serial?: string;
  rarity?: RarityBand;
  oneOfOne?: boolean;
  /** Marks the exclusive 1 OF 1 HLTV #1 champion edition. */
  champion?: 'HLTV #1';
  /** Certificate: the manager who originally pulled the card (kept through trades). */
  pulledBy?: string;
  /** Certificate: when the card was first pulled. */
  pulledAt?: number;
  /** Certificate: the pack (or source) the card came from. */
  packSource?: string;
  /** Card career log: matches played while in a starting five. */
  matches?: number;
  /** Card career log: match MVP awards. */
  mvps?: number;
  /** HLTV #1 championship passport (1 OF 1 champion editions). */
  realName?: string;
  hltvYears?: string;
  hltvAdr?: number;
  hltvKast?: number;
  hltvMajors?: number;
  hltvMajorsNote?: string;
  hltvTop20?: number;
  hltvMvps?: number;
  careerSummary?: string;
  /** Major MVP collection card: 98 OVR, 5-copy serial run. */
  majorMvp?: boolean;
  tournament?: string;
  majorStats?: { rating: string; kd: string; adr: string };
  majorMvpRole?: string;
  maxSupply?: number;
};
type MyProDrillState = { day: string; scrimWins: number; kills: number; rewarded: boolean; resetAt?: number };
type MyProTrait = 'Clutch Master' | 'Entry Demon' | 'Tactical Genius' | 'Deadeye';
/** Permanent MY PRO mastery bonuses, awarded once each counter reaches its cap. */
const MY_PRO_TRAIT_BONUS: Record<MyProTrait, { aim: number; rfl: number; sns: number; clt: number; chem: number }> = {
  'Tactical Genius': { aim: 0, rfl: 0, sns: 0, clt: 0, chem: 5 },
  'Clutch Master': { aim: 0, rfl: 0, sns: 0, clt: 3, chem: 0 },
  'Entry Demon': { aim: 0, rfl: 3, sns: 0, clt: 0, chem: 0 },
  Deadeye: { aim: 3, rfl: 0, sns: 0, clt: 0, chem: 0 },
};
const myProTraitBonuses = (traits?: MyProTrait[]): { aim: number; rfl: number; sns: number; clt: number; chem: number } => (traits ?? []).reduce((sum, trait) => {
  const bonus = MY_PRO_TRAIT_BONUS[trait];
  if (!bonus) return sum;
  return { aim: sum.aim + bonus.aim, rfl: sum.rfl + bonus.rfl, sns: sum.sns + bonus.sns, clt: sum.clt + bonus.clt, chem: sum.chem + bonus.chem };
}, { aim: 0, rfl: 0, sns: 0, clt: 0, chem: 0 });
type OwnedCard = PlayerCard & {
  instanceId: string;
  level: number;
  xp?: number;
  kills?: number;
  wins?: number;
  /** The one permanent, non-tradable MY PRO card owned by this manager. */
  myPro?: boolean;
  /** Lifetime MY PRO match XP (10/kill, 4/assist, 25/MVP, 40/win). */
  myProXp?: number;
  /** Portrait style chosen when the card was created. */
  myProStyle?: Avatar;
  /** Club name + crest stamped onto the card at creation. */
  myProClub?: string;
  myProCrest?: EmblemId;
  /** Client-compressed 256×256 data URL uploaded by the manager. */
  myProPhoto?: string;
  myProDrill?: MyProDrillState;
  /** Starter cards keep their deliberate 40–45 OVR Common ratings across reloads. */
  starter?: boolean;
  myProClutches?: number;
  myProPicks?: number;
  myProTraits?: MyProTrait[];
};
/** Supabase connection state shown in the header: live cloud save, syncing, or local mode. */
type CloudSync = 'off' | 'idle' | 'synced' | 'error';
type CardPower = { ovr: number; aim: number; rfl: number; sns: number; clt: number };
const CARD_MAX_LEVEL = 5;
const SCRIM_CARD_XP = 25;
const cardLevel = (level?: number): number => Math.min(CARD_MAX_LEVEL, Math.max(1, level || 1));
const cardXp = (xp?: number): number => Math.max(0, Math.floor(xp || 0));
const cardKills = (kills?: number): number => Math.max(0, Math.floor(kills || 0));
const cardWins = (wins?: number): number => Math.max(0, Math.floor(wins || 0));
/** Match XP is now a lifetime record only; stars are earned through career milestones. */
const grantCardXp = (card: OwnedCard, amount: number): OwnedCard => {
  return { ...card, xp: cardXp(card.xp) + Math.max(0, Math.floor(amount)) };
};
/** ★1 is the base card and adds no OVR; each further star adds +1 (★5 = +4). */
const cardBonus = (level?: number): number => cardLevel(level) - 1;
const cardPower = (card: { ovr: number; aim: number; rfl: number; sns: number; clt: number; level?: number; myPro?: boolean; myProTraits?: MyProTrait[]; wins?: number; kills?: number; myProClutches?: number; myProPicks?: number }): CardPower => {
  // MY PRO has 50 ranks of its own; the five regular-card stars must not add OVR.
  const bonus = card.myPro ? 0 : cardBonus(card.level);
  // Mastery perks are permanent and stack on the stored MY PRO stats. Old
  // saves whose counters already hit the cap unlock the bonus on first render.
  const traits = card.myPro ? [...new Set([...(card.myProTraits ?? []), ...myProTraitsFor(card)])] : [];
  const mastery = card.myPro ? myProTraitBonuses(traits) : { aim: 0, rfl: 0, sns: 0, clt: 0 };
  const aim = Math.min(99, card.aim + bonus + mastery.aim);
  const rfl = Math.min(99, card.rfl + bonus + mastery.rfl);
  const sns = Math.min(99, card.sns + bonus + mastery.sns);
  const clt = Math.min(99, card.clt + bonus + mastery.clt);
  return {
    // A MY PRO card's OVR is the average of its four displayed stats.
    ovr: card.myPro ? Math.min(99, Math.round((aim + rfl + sns + clt) / 4)) : Math.min(99, card.ovr + bonus),
    aim,
    rfl,
    sns,
    clt,
  };
};
/** The tag an owned card shows, read from the rating on its face. */
const ownedCardTag = (card: OwnedCard): CardTag =>
  cardTagForCard({ ovr: cardPower(card).ovr, myPro: card.myPro, oneOfOne: card.oneOfOne, rarity: card.rarity, serial: card.serial });
const MY_PRO_MIN_LEVEL = 5;
const MARKET_MIN_LEVEL = 6;
const MY_PRO_MAX_RANK = 49;
const MY_PRO_COUNTRIES = ['MN', 'SE', 'DK', 'FI', 'NO', 'GB', 'FR', 'DE', 'PL', 'CZ', 'SK', 'UA', 'RU', 'KZ', 'TR', 'ES', 'PT', 'BR', 'US', 'CA', 'AU', 'CN'];
const MY_PRO_BASE: Record<Role, Pick<CardPower, 'aim' | 'rfl' | 'sns' | 'clt'>> = {
  AWPer: { aim: 55, rfl: 51, sns: 47, clt: 47 },
  Entry: { aim: 52, rfl: 55, sns: 47, clt: 46 },
  IGL: { aim: 46, rfl: 47, sns: 55, clt: 52 },
  Rifler: { aim: 51, rfl: 51, sns: 49, clt: 49 },
  Lurker: { aim: 47, rfl: 47, sns: 55, clt: 51 },
};
/** Rank N costs 1,200 + N×200 XP, so 49 ranks need 303,800 XP (~15,000 kills + 1,800 wins + assists/MVPs). */
const myProRankCost = (rank: number): number => 1200 + Math.max(1, rank) * 200;
const myProRankForXp = (xp?: number): number => {
  let remaining = Math.max(0, Math.floor(Number(xp) || 0));
  let rank = 0;
  while (rank < MY_PRO_MAX_RANK && remaining >= myProRankCost(rank + 1)) {
    remaining -= myProRankCost(rank + 1);
    rank += 1;
  }
  return rank;
};
const myProXpInRank = (xp?: number): number => {
  let remaining = Math.max(0, Math.floor(Number(xp) || 0));
  let rank = 0;
  while (rank < MY_PRO_MAX_RANK && remaining >= myProRankCost(rank + 1)) {
    remaining -= myProRankCost(rank + 1);
    rank += 1;
  }
  return remaining;
};
const myProStatOrder: Record<Role, Array<keyof Pick<CardPower, 'aim' | 'rfl' | 'sns' | 'clt'>>> = {
  AWPer: ['aim', 'rfl', 'sns', 'clt'],
  Entry: ['rfl', 'aim', 'clt', 'sns'],
  IGL: ['sns', 'clt', 'aim', 'rfl'],
  Rifler: ['aim', 'rfl', 'sns', 'clt'],
  Lurker: ['sns', 'clt', 'aim', 'rfl'],
};
/**
 * Balanced growth: every rank first adds +1 to AIM, RFL, SNS and CLT. If a stat
 * is already capped, that point is redirected to the lowest remaining stat, so
 * no level can be exploited by pumping a single sub-stat.
 */
const myProStatsFor = (role: Role, rank: number): Pick<CardPower, 'aim' | 'rfl' | 'sns' | 'clt'> => {
  const stats = { ...MY_PRO_BASE[role] };
  const order = myProStatOrder[role];
  const levels = Math.max(0, Math.min(MY_PRO_MAX_RANK, Math.floor(rank)));
  for (let level = 0; level < levels; level += 1) {
    let overflow = 0;
    (['aim', 'rfl', 'sns', 'clt'] as const).forEach((key) => {
      if (stats[key] < 99) stats[key] += 1;
      else overflow += 1;
    });
    while (overflow > 0) {
      const next = [...order].sort((left, right) => stats[left] - stats[right] || order.indexOf(left) - order.indexOf(right))[0];
      if (!next || stats[next] >= 99) break;
      stats[next] += 1;
      overflow -= 1;
    }
  }
  return stats;
};
/** The drill is a daily goal: it resets at local 00:00, not 24h after the reward. */
const myProDrillFor = (card: Pick<OwnedCard, 'myProDrill'>): MyProDrillState => {
  const today = dayKeyOf(Date.now());
  const drill = card.myProDrill;
  return drill && drill.day === today ? drill : { day: today, scrimWins: 0, kills: 0, rewarded: false };
};
const MY_PRO_DRILL_SCRIMS = 2;
const MY_PRO_DRILL_KILLS = 20;
const MY_PRO_DRILL_XP = 250;
const MY_PRO_FODDER_MIN = 40;
const MY_PRO_FODDER_MAX = 67;
const MY_PRO_PHOTO_SIZE = 256;
const MY_PRO_PHOTO_MAX_BYTES = 12 * 1024 * 1024;
/** Crop to a square and re-encode locally; the saved string is a small WebP/JPEG data URL. */
const compressMyProPhoto = (file: File): Promise<string> => new Promise((resolve, reject) => {
  if (!file.type.startsWith('image/')) { reject(new Error('image')); return; }
  if (file.size > MY_PRO_PHOTO_MAX_BYTES) { reject(new Error('size')); return; }
  const objectUrl = URL.createObjectURL(file);
  const image = new Image();
  image.onload = () => {
    try {
      const side = Math.min(image.naturalWidth, image.naturalHeight);
      const sourceX = Math.max(0, (image.naturalWidth - side) / 2);
      const sourceY = Math.max(0, (image.naturalHeight - side) / 2);
      const canvas = document.createElement('canvas');
      canvas.width = MY_PRO_PHOTO_SIZE;
      canvas.height = MY_PRO_PHOTO_SIZE;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('canvas');
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      context.drawImage(image, sourceX, sourceY, side, side, 0, 0, MY_PRO_PHOTO_SIZE, MY_PRO_PHOTO_SIZE);
      const webp = canvas.toDataURL('image/webp', 0.82);
      resolve(webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/jpeg', 0.84));
    } catch (error) {
      reject(error);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  };
  image.onerror = () => { URL.revokeObjectURL(objectUrl); reject(new Error('decode')); };
  image.src = objectUrl;
});
type MyProPhotoChange = (photo: string | null) => void;
const myProFodderXp = (ovr: number): number => 60 + (Math.max(MY_PRO_FODDER_MIN, Math.min(MY_PRO_FODDER_MAX, ovr)) - MY_PRO_FODDER_MIN) * 9;
const myProTraitRules: Array<{ id: MyProTrait; field: 'wins' | 'myProClutches' | 'kills' | 'myProPicks'; target: number }> = [
  { id: 'Tactical Genius', field: 'wins', target: 100 },
  { id: 'Clutch Master', field: 'myProClutches', target: 50 },
  { id: 'Entry Demon', field: 'myProPicks', target: 250 },
  { id: 'Deadeye', field: 'kills', target: 500 },
];
/** Mastery counters keep counting with no upper limit; a trait unlocks once its target is reached. */
const myProTraitCap = (_field: 'wins' | 'myProClutches' | 'kills' | 'myProPicks', value: number): number =>
  Math.max(0, Math.floor(Number(value) || 0));
const myProTraitsFor = (card: Pick<OwnedCard, 'wins' | 'kills' | 'myProClutches' | 'myProPicks'>): MyProTrait[] => myProTraitRules
  .filter((rule) => Math.max(0, Math.floor(Number(card[rule.field]) || 0)) >= rule.target)
  .map((rule) => rule.id);
const withMyProXp = (card: OwnedCard, amount: number, patch: Partial<OwnedCard> = {}): { card: OwnedCard; rank: number; gained: number; newTraits: MyProTrait[] } => {
  const next = { ...card, ...patch };
  const gained = Math.max(0, Math.floor(amount));
  const xp = Math.max(0, Math.floor(Number(card.myProXp) || 0)) + gained;
  const rank = myProRankForXp(xp);
  const unlocked = myProTraitsFor(next);
  const ownedTraits = Array.isArray(card.myProTraits) ? card.myProTraits : [];
  const newTraits = unlocked.filter((trait) => !ownedTraits.includes(trait));
  return {
    card: { ...next, myProXp: xp, ovr: 50 + rank, ...myProStatsFor(next.role, rank), myProTraits: [...ownedTraits, ...newTraits] },
    rank,
    gained,
    newTraits,
  };
};
type EvolutionProfile = 'standard' | 'epic' | 'legendary' | 'mythic' | 'oneOfOne';
/**
 * Career gates per collectible class. The expensive Mythic (90+) and Legendary
 * (87–89) upgrades start at 120 kills / 15 wins, while Rare/Epic/Common/
 * Uncommon start at 150 / 20; every later star scales from that base.
 * The class reads the rating only, so a new tag can never move a card into a
 * cheaper evolution track.
 */
// Keyed by the TARGET star: index 2 is the first upgrade (★1 → ★2).
const STAR_MILESTONES: Record<EvolutionProfile, Record<number, { kills: number; wins: number }>> = {
  standard: { 2: { kills: 150, wins: 20 }, 3: { kills: 300, wins: 45 }, 4: { kills: 600, wins: 90 }, 5: { kills: 1000, wins: 150 } },
  epic: { 2: { kills: 150, wins: 20 }, 3: { kills: 320, wins: 48 }, 4: { kills: 650, wins: 96 }, 5: { kills: 1100, wins: 160 } },
  legendary: { 2: { kills: 120, wins: 15 }, 3: { kills: 260, wins: 35 }, 4: { kills: 520, wins: 70 }, 5: { kills: 900, wins: 120 } },
  mythic: { 2: { kills: 120, wins: 15 }, 3: { kills: 240, wins: 32 }, 4: { kills: 480, wins: 64 }, 5: { kills: 800, wins: 110 } },
  oneOfOne: { 2: { kills: 120, wins: 15 }, 3: { kills: 220, wins: 30 }, 4: { kills: 440, wins: 60 }, 5: { kills: 720, wins: 100 } },
};
type EvolutionCardLike = { ovr?: number; rarity?: string; serial?: string; oneOfOne?: boolean };
const evolutionProfileFor = (card?: EvolutionCardLike): EvolutionProfile => {
  if (!card) return 'standard';
  const serial = String(card.serial ?? '').toUpperCase();
  if (card.oneOfOne || card.rarity === '1 of 1' || serial === '1 OF 1') return 'oneOfOne';
  const ovr = Number.isFinite(Number(card.ovr)) ? Number(card.ovr) : 70;
  if (ovr >= 90) return 'mythic';
  if (ovr >= 87) return 'legendary';
  if (ovr >= 80) return 'epic';
  return 'standard';
};
/** Coins and same-tier fodder scale with collectible rarity, not only star level. */
const EVOLUTION_COSTS: Record<EvolutionProfile, { coins: number[]; fodder: number[] }> = {
  standard: { coins: [0, 5_000, 15_000, 35_000, 75_000], fodder: [0, 1, 2, 3, 4] },
  epic: { coins: [0, 9_000, 24_000, 50_000, 90_000], fodder: [0, 2, 3, 4, 5] },
  legendary: { coins: [0, 15_000, 40_000, 70_000, 120_000], fodder: [0, 3, 3, 4, 5] },
  mythic: { coins: [0, 50_000, 75_000, 100_000, 125_000], fodder: [0, 3, 4, 4, 5] },
  oneOfOne: { coins: [0, 75_000, 100_000, 125_000, 150_000], fodder: [0, 4, 4, 5, 5] },
};
const nextStarRequirement = (level?: number, card?: EvolutionCardLike): { star: number; kills: number; wins: number; coins: number; fodder: number } | null => {
  const star = cardLevel(level) + 1;
  const profile = evolutionProfileFor(card);
  const requirement = STAR_MILESTONES[profile][star];
  if (!requirement) return null;
  const costs = EVOLUTION_COSTS[profile];
  return { star, ...requirement, coins: costs.coins[star - 1], fodder: costs.fodder[star - 1] };
};
const SLOT1_PERKS: Perk[] = ['Tactical Genius', 'Aim Coach', 'Scout Master'];
const SLOT2_PERKS: Perk[] = ['Clutch Master', 'Match Prize Booster', 'Coin Boost'];
/**
 * A saved profile can carry a perk this build no longer offers. 'Pack Luck
 * Boost' promised Star / Icon odds that the pack roll never applied, so it is
 * converted to the coin perk it becomes instead of being thrown away.
 */
const LEGACY_PERKS: Record<string, Perk> = { 'Pack Luck Boost': 'Coin Boost' };
const legacyPerk = (perk?: string): Perk | undefined => {
  if (!perk) return undefined;
  const migrated = LEGACY_PERKS[perk] ?? perk;
  return SLOT1_PERKS.includes(migrated as Perk) || SLOT2_PERKS.includes(migrated as Perk) ? migrated as Perk : undefined;
};
const savedSlot1Perk = (perk?: string): Perk => { const migrated = legacyPerk(perk); return migrated && SLOT1_PERKS.includes(migrated) ? migrated : 'Tactical Genius'; };
const savedSlot2Perk = (perk?: string): Perk | undefined => { const migrated = legacyPerk(perk); return migrated && SLOT2_PERKS.includes(migrated) ? migrated : undefined; };
/** Slot 1 scales at LVL 15 / LVL 30, Slot 2 unlocks at LVL 5 and scales at LVL 20 / LVL 40. */
const perkTier = (level: number, slot: 1 | 2): 1 | 2 | 3 => slot === 1 ? (level >= 30 ? 3 : level >= 15 ? 2 : 1) : (level >= 40 ? 3 : level >= 20 ? 2 : 1);
const perkScale = (level: number, slot: 1 | 2, values: [number, number, number]): number => values[perkTier(level, slot) - 1];
const PLACEHOLDER_CLUB = /^(the\s*mongolz|tmz|your club)$/i;
const clubLabel = (teamName?: string): string => { const trimmed = (teamName ?? '').trim(); if (!trimmed || PLACEHOLDER_CLUB.test(trimmed)) return document.documentElement.lang === 'mn' ? 'ТАНЫ КЛУБ' : 'YOUR CLUB'; return trimmed; };
const clubMonogram = (teamName?: string): string => { const letters = clubLabel(teamName).replace(/[^a-z0-9]/gi, ''); return letters.slice(0, 3).toUpperCase() || 'MON'; };
const roleLabel = (role: string): string => role === 'Lurker' ? 'SUPPORT' : role === 'AWPer' ? 'AWPER' : role.toUpperCase();
/** Short badge for the power a card gains in its own slot, e.g. "+4 AWP". */
const roleEdgeLabel = (role: string): string => {
  const edge = ROLE_EDGE[slotForRole(role)];
  const name = slotForRole(role) === 'Lurker' ? 'SUPPORT' : slotForRole(role) === 'AWPer' ? 'AWP' : slotForRole(role).toUpperCase();
  return `+${edge} ${name}`;
};
const roleBonusLabel: Record<Role, string> = {
  Entry: 'OPENING PRESSURE',
  AWPer: 'AWP COVERAGE',
  IGL: 'MID-ROUND CALLS',
  Rifler: 'TRADE PRESSURE',
  Lurker: 'LATE-ROUND IMPACT',
};
type Profile = { nickname: string; teamName: string; avatar: Avatar; perk: Perk; perk2?: Perk; badge?: string; emblem?: EmblemId; accent?: string; title?: string };
type Tactic = 'Aggressive' | 'Balanced' | 'Defensive';
type EconomyRound = 'Pistol' | 'Eco' | 'Force Buy' | 'Full Buy';
type RoundEconomy = { ours: EconomyRound; theirs: EconomyRound };
type MatchHighlight = { kind: 'thrifty' | 'clutch'; title: string; note: string } | null;
const TACTICS: Tactic[] = ['Aggressive', 'Balanced', 'Defensive'];
/** Stance bonuses applied inside the 2D radar simulation. */
const STANCE_BONUS: Record<Tactic, string> = {
  Aggressive: '+4% ENTRY / AIM',
  Balanced: 'STANDARD',
  Defensive: '+4% CLUTCH / SUPPORT',
};
/** Rock-paper-scissors: this stance counters the named one. */
const STANCE_COUNTERS: Record<Tactic, Tactic> = {
  Aggressive: 'Balanced',
  Balanced: 'Defensive',
  Defensive: 'Aggressive',
};
const ALBUM_TEAM_COIN_BONUS = 1500;
const economyForRound = (round: number): RoundEconomy => {
  const cycle = ((Math.max(1, round) - 1) % 8) + 1;
  if (cycle === 1) return { ours: 'Pistol', theirs: 'Pistol' };
  if (cycle === 2) return { ours: 'Eco', theirs: 'Full Buy' };
  if (cycle === 3) return { ours: 'Force Buy', theirs: 'Full Buy' };
  if (cycle === 6) return { ours: 'Full Buy', theirs: 'Eco' };
  if (cycle === 7) return { ours: 'Full Buy', theirs: 'Force Buy' };
  return { ours: 'Full Buy', theirs: 'Full Buy' };
};
const economyPower = (round: EconomyRound): number => round === 'Eco' ? -8 : round === 'Force Buy' ? -3 : round === 'Pistol' ? -2 : 0;
const withEconomy = (value: number, delta: number): number => Math.max(50, Math.min(99, value + delta));
type PackDefinition = { id: PackId; name: string; price: number; tier: Tier; art: string; tagline: string; description: string; odds: string; count: number; badge?: string; color?: string; soft?: string; bulk?: boolean };
type MatchForm = { result: 'W' | 'L' | 'D'; us: number; them: number; opponent: string; at?: number };
type CareerStats = { matches: number; wins: number; mapCounts: Record<string, number>; recent: MatchForm[] };
const createCareer = (): CareerStats => ({ matches: 0, wins: 0, mapCounts: {}, recent: [] });
const normalizeForm = (value: unknown): MatchForm[] => Array.isArray(value)
  ? value
      .filter((entry) => Boolean(entry) && typeof entry === 'object' && ((entry as MatchForm).result === 'W' || (entry as MatchForm).result === 'L' || (entry as MatchForm).result === 'D'))
      .map((entry) => {
        const row = entry as MatchForm;
        const at = Number(row.at);
        return {
          result: row.result,
          us: Math.max(0, Math.floor(Number(row.us) || 0)),
          them: Math.max(0, Math.floor(Number(row.them) || 0)),
          opponent: typeof row.opponent === 'string' && row.opponent.trim() ? row.opponent : 'Unknown club',
          ...(Number.isFinite(at) && at > 0 ? { at } : {}),
        };
      })
      .slice(-5)
  : [];
const normalizeCareer = (value?: Partial<CareerStats>): CareerStats => ({
  matches: Math.max(0, Math.floor(Number(value?.matches) || 0)),
  wins: Math.max(0, Math.floor(Number(value?.wins) || 0)),
  mapCounts: value?.mapCounts && typeof value.mapCounts === 'object'
    ? Object.fromEntries(Object.entries(value.mapCounts).filter((entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1])).map(([map, count]) => [map, Math.max(0, Math.floor(count))]))
    : {},
  recent: normalizeForm(value?.recent),
});
/** Old saves and cloud rows can miss the trophy shelf entirely; Profile reads it directly. */
const normalizeTrophies = (value: unknown): LeagueTrophy[] => Array.isArray(value)
  ? value
      .filter((entry): entry is LeagueTrophy => Boolean(entry) && typeof entry === 'object')
      .map((entry) => ({
        season: Math.max(0, Math.floor(Number(entry.season) || 0)),
        division: typeof entry.division === 'string' && entry.division.trim() ? entry.division : 'Division',
        place: Math.max(1, Math.floor(Number(entry.place) || 1)),
      }))
  : [];
const normalizeMatchReport = (value?: Partial<SavedMatchReport> | null): SavedMatchReport | null => {
  if (!value || !value.board || !Array.isArray(value.board.rows) || !value.score) return null;
  return {
    id: typeof value.id === 'string' ? value.id : `report-${Number(value.at) || Date.now()}`,
    at: Number(value.at) || Date.now(),
    kind: value.kind === 'league' || value.kind === 'challenge' ? value.kind : 'scrim',
    division: typeof value.division === 'number' && Number.isFinite(value.division)
      ? Math.max(0, Math.min(divisions.length - 1, Math.floor(value.division)))
      : undefined,
    opponent: String(value.opponent ?? value.board.opponentName ?? 'Opponent'),
    map: value.map ?? 'Mirage',
    score: { us: Math.max(0, Number(value.score.us) || 0), them: Math.max(0, Number(value.score.them) || 0) },
    won: Boolean(value.won),
    draw: Boolean(value.draw),
    board: value.board,
  };
};

type SaveData = { profile: Profile; coins: number; owned: OwnedCard[]; squad: Record<Role, string>; albumLocks?: AlbumLocks; albumBonusClubs?: string[]; albumCoachBonusClubs?: string[]; albumMilestoneClaims?: number[]; freePacks?: PackId[]; coachCard?: string; /** Equipped coach id, for older clients and the remote club preview. */ coachId?: string; /** One entry per owned coach copy; old saves hold plain coach ids. */ ownedCoaches?: Array<string | OwnedCoach>; coachStars?: Record<string, number>; coachWins?: Record<string, number>; /** League round keys that already counted as coach wins. */ coachWinLeagueKeys?: string[]; /** League round keys that already counted for card matches/wins/kills. */ cardLeagueKeys?: string[]; tactic?: Tactic; page: Page; newCardIds: string[]; managerXp: number; league?: LeagueState; dailyClaimAt?: number; rewardedLevel?: number; lastActiveAt?: number; quests?: QuestState; dailyQuiz?: QuizState; claimedClubs?: string[]; career?: CareerStats; myProCard?: OwnedCard | null; seasonZero?: boolean; /** 1 once the save belongs to Season 1 (the launch wipe already ran). */ seasonEpoch?: number;   /** 1 once the club's one-time Season 1 pull restore has run. */
  pullsRestored?: boolean;
  /** 1 once the club's one-time LV 15 / MY PRO / coach restore has run. */
  progressRestored?: boolean; streak?: StreakState; achievements?: AchievementState; marketListings?: MarketListing[]; /** Last completed league/challenge report, replayed verbatim on other devices. */   lastMatchReport?: SavedMatchReport | null; /** Newest 20 finished matches, for the Profile history. */ matchHistory?: SavedMatchReport[];   /** Who obtained each coach and when, for the coach card back. */ coachPulls?: Record<string, { by: string; at: number }>; /** Coaches kept safe: hidden from quick sell and coach evolution fodder. */ savedCoaches?: string[]; savedAt?: number };
type PackCard = OwnedCard & { revealed?: boolean };
type SavedMatchReport = {
  id: string;
  at: number;
  kind: 'league' | 'scrim' | 'challenge';
  /** Division index at kick-off of a league match (older reports have none). */
  division?: number;
  opponent: string;
  map: RadarMapId;
  score: { us: number; them: number };
  won: boolean;
  /** A 12:12 league draw: no winner, both clubs took 1 point. */
  draw?: boolean;
  board: MatchScoreboard;
};
/** The Profile match history keeps the last 20 reports, newest first. */
const normalizeMatchHistory = (value?: Array<Partial<SavedMatchReport>> | null): SavedMatchReport[] => (Array.isArray(value) ? value : [])
  .map((item) => normalizeMatchReport(item))
  .filter((item): item is SavedMatchReport => Boolean(item))
  .slice(0, 20);
/** One auto-simulated league round (recorded or seeded) for the Profile history. */
type LeagueAutoMatch = {
  id: string;
  at: number;
  division: number;
  opponent: string;
  map: RadarMapId;
  score: { us: number; them: number };
  won: boolean;
  draw: boolean;
};
type LeagueHistoryData = {
  season: number;
  dayKey: string;
  division: number;
  clubId: string;
  seasonFixtures: SeasonLockedFixture[];
  todayFixtures: LockedFixture[];
  divisionRows: SharedStanding[];
  clubNames: Record<string, string>;
};
/** Match-history dedupe key of a league day round (live report and auto row share it). */
const leagueRoundKey = (dayKey: string, slot: number): string => `league|${dayKey}|${slot}`;
/** Best-effort day and slot of an older live league report without a league match id. */
const liveLeagueRound = (report: SavedMatchReport): { dayKey: string; slot: number } | null => {
  const match = /^league:\d+:\d+:([^:]+):(\d+):/.exec(report.id);
  if (match) return { dayKey: match[1], slot: Number(match[2]) };
  if (!Number.isFinite(report.at)) return null;
  const dayKey = leagueDayKey(report.at);
  const date = new Date(report.at + 8 * 60 * 60 * 1000);
  const hour = date.getUTCHours();
  const slot = date.getUTCMinutes() >= SLOT_OFFSET_MIN ? hour : (hour + 23) % SLOTS_PER_DAY;
  return { dayKey, slot };
};
type Division = { name: string; ovr: number; ovrMin: number; ovrMax: number; reward: number };
type LeagueTrophy = { season: number; division: string; place: number };
type LeagueMatchLog = { dayKey: string; slot: number; opponent: string; won: boolean; draw?: boolean; us: number; them: number; coins: number };
const leagueCoinReason = (matches: LeagueMatchLog[], promoted = false): CoinReason => {
  if (matches.length) {
    if (matches.some((match) => match.won)) return 'league_win';
    if (matches.some((match) => match.draw)) return 'league_draw';
    return 'league_loss';
  }
  return promoted ? 'promotion' : 'other';
};
type LeagueDayResult = { dayKey: string; division: number; rank: number; promoted: boolean; relegated: boolean; coins: number; wins: number; losses: number };
/** The shared table of the day being closed: the authority for its movement. */
type CanonicalDay = { season: number; dayKey: string; division: number; userId: string | null; rows: SharedStanding[] };
/** Division Standings order: points → round difference → wins → OVR. */
const compareSharedStandings = (a: SharedStanding, b: SharedStanding): number =>
  b.points - a.points || b.roundDiff - a.roundDiff || b.wins - a.wins || b.ovr - a.ovr || a.clubName.localeCompare(b.clubName);
type LeagueState = { division: number; season: number; monthKey?: string; matchday: number; teams: LeagueTeam[]; trophies: LeagueTrophy[]; dayKey?: string; slot?: number; lastSlotAt?: number; /** First :30 slot of the day a new club counts; earlier rounds are skipped. */ joinRound?: number; dayResult?: LeagueDayResult | null; movementNotice?: LeagueDayResult | null; zone?: number; zoneCount?: number };
type QuestId = 'packs' | 'train' | 'scrim';
type QuestState = { day: string; packs: number; scrim: number; train: number; claimed: QuestId[]; scrimWins: number; scrims: number };

const monthKeyOf = (timestamp: number): string => { const date = new Date(timestamp); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`; };
const monthEndAt = (timestamp: number): number => { const date = new Date(timestamp); return new Date(date.getFullYear(), date.getMonth() + 1, 1).getTime(); };
const monthStartAt = (timestamp: number): number => { const date = new Date(timestamp); return new Date(date.getFullYear(), date.getMonth(), 1).getTime(); };
const monthIndex = (key: string): number => { const [year, month] = key.split('-').map(Number); return Number.isFinite(year) && Number.isFinite(month) ? year * 12 + month - 1 : Number.NaN; };
/**
 * The league clock is UTC+8, exactly like the SQL function
 * `apply_monthly_human_relegation`, so a browser in another time zone cannot
 * open a month on the wrong day.
 */
const leagueClockUtc8 = (timestamp: number): { dayKey: string; monthKey: string; day: number } => {
  const date = new Date(timestamp + 8 * 60 * 60 * 1000);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  const pad = (value: number): string => String(value).padStart(2, '0');
  return { dayKey: `${year}-${pad(month)}-${pad(day)}`, monthKey: `${year}-${pad(month)}`, day };
};
/** The `YYYY-MM` key of a month index from `monthIndex`. */
const monthKeyOfIndex = (index: number): string => (Number.isFinite(index) ? `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}` : '');
const monthsBetween = (from: string, to: string): number => { const diff = monthIndex(to) - monthIndex(from); return Number.isFinite(diff) ? Math.min(12, Math.max(0, diff)) : 0; };
const seasonCountdown = (now: number): string => { const remaining = Math.max(0, monthEndAt(now) - now); const days = Math.floor(remaining / 86400000); const hours = Math.floor((remaining % 86400000) / 3600000); return document.documentElement.lang === 'mn' ? `${days}ө ${hours}ц` : `${days}d ${hours}h`; };

const divisionMeta: { name: string; reward: number }[] = [
  { name: 'Silver IV', reward: 1500 },
  { name: 'Silver Elite', reward: 2500 },
  { name: 'Silver Elite Master', reward: 3500 },
  { name: 'Gold Nova I', reward: 5000 },
  { name: 'Gold Nova II', reward: 7000 },
  { name: 'Gold Nova III', reward: 9500 },
  { name: 'Gold Nova Master', reward: 12000 },
  { name: 'Master Guardian I', reward: 15000 },
  { name: 'Master Guardian II', reward: 19000 },
  { name: 'Master Guardian Elite', reward: 24000 },
  { name: 'Distinguished Master Guardian', reward: 30000 },
  { name: 'Legendary Eagle', reward: 38000 },
  { name: 'Legendary Eagle Master', reward: 48000 },
  { name: 'Supreme Master First Class', reward: 60000 },
  { name: 'The Global Elite', reward: 100000 },
];

// OVR bands mirror the real 1,195-player database, so every division's clubs
// (real or filler) sit in one coherent, monotonic strength ladder.
const divisions: Division[] = divisionMeta.map((meta, index) => {
  // Smooth 40–46 (Division 1) to 92–96 (Division 15) ladder.
  const ovrMin = index === 0 ? 40 : Math.round(42 + (index * 50) / 14);
  const ovrMax = index === 0 ? 46 : Math.min(96, ovrMin + 4);
  return { ...meta, ovrMin, ovrMax, ovr: Math.round((ovrMin + ovrMax) / 2) };
});

const ecoRanges: OvrRange[] = divisions.map((item) => ({ min: item.ovrMin, max: item.ovrMax }));
const divisionBand = (division: number): [number, number] => {
  const item = divisions[Math.max(0, Math.min(divisions.length - 1, division))];
  return [item.ovrMin, item.ovrMax];
};
/** Rescales saved/seed ecosystem clubs onto the 42–96 ladder and seeds live records for all 15 divisions. */
const normalizeEcoTeams = (teams: EcoTeam[], now = Date.now()): EcoTeam[] => {
  const seasonSeed = `eco-${monthKeyOf(now)}`;
  // A new day starts genuinely 0/0: no fake pre-00:30 matchday is seeded.
  const seededNow = now;
  const rankedByDivision = new Map<number, EcoTeam[]>();
  teams.forEach((team) => {
    const group = rankedByDivision.get(team.division);
    if (group) group.push(team); else rankedByDivision.set(team.division, [team]);
  });
  rankedByDivision.forEach((group) => group.sort((left, right) => right.ovr - left.ovr || left.id.localeCompare(right.id)));
  return teams.map((team) => {
    const [min, max] = divisionBand(team.division);
    const group = rankedByDivision.get(team.division) ?? [team];
    // Spread the division's real strength order across the full band. This also
    // repairs old saves whose clubs were all clamped to the same ceiling.
    const rank = Math.max(0, group.findIndex((entry) => entry.id === team.id));
    const span = Math.max(1, group.length - 1);
    // Division 1 keeps its bronze floor; every other table carries the same
    // display OVR as its scouting modal (roster average + coach power).
    const ovr = team.division === 0
      ? Math.max(min, Math.min(max, max - Math.round((rank / span) * (max - min))))
      : ecoTeamOvr(team);
    const [seeded] = seedBotStats([{ ...team, kind: 'bot' as const, ovr }], team.division, seededNow, seasonSeed);
    // `EcoTeam.form` is the legacy W/L display strip: the 12:12 badge lives on
    // the league tables, so draws are dropped here instead of widening the type.
    const form = (seeded.form ?? team.form).filter((entry): entry is 'W' | 'L' => entry === 'W' || entry === 'L');
    return { ...team, ovr, played: seeded.played, wins: seeded.wins, losses: seeded.losses, points: seeded.points, roundDiff: seeded.roundDiff, form };
  });
};
/**
 * Applies the server's canonical destinations to the AI pool, so every browser
 * seats the same AI clubs after a promotion/relegation day.
 */
const overlayAiDivisions = (teams: EcoTeam[], destinations: Record<string, number>): EcoTeam[] => {
  if (!Object.keys(destinations).length) return teams;
  return teams.map((team) => {
    const division = destinations[team.id];
    return division === undefined || division === team.division ? team : { ...team, division };
  });
};
let ecoSnapshot: EcoTeam[] = readEcoState(ecoRanges).teams;

const ecoIdOf = (team: LeagueTeam): string => team.id.replace(/-d\d+-z\d+$/, '');

const RIVAL_HANDLES = ['V1PER', 'N0VA', 'KrypTic', 'Ashborne', 'Zephyr', 'Mako', 'Riven', 'Sable', 'Onyx', 'Halcyon', 'Draco', 'Echo', 'Frost', 'Kairo', 'Lumen', 'Nyx'];
const RIVAL_CLUBS = ['Viper Syndicate', 'Nova Order', 'KrypTic Esports', 'Ashborne', 'Zephyr Nine', 'Mako Five', 'Riven Collective', 'Sable Legion', 'Onyx Pact', 'Team Halcyon', 'Draco Prime', 'Echo Division', 'Frostline', 'Kairo Club', 'Lumen 5', 'Nyx Union'];
const RIVAL_AVATARS: string[] = ['falcon', 'wolf', 'visor', 'tiger', 'ghost', 'sentinel'];
const RIVAL_PERKS: Perk[] = [...SLOT1_PERKS, ...SLOT2_PERKS];
const ECO_ROLES = ['Entry', 'AWPer', 'IGL', 'Rifler', 'Support'];

/**
 * Deterministic real-manager rivals for the local fallback. They carry a 5-card squad,
 * card levels and a manager perk so PLAYER badges and the Team Roster Modal are real.
 * Once Supabase keys exist these are replaced by the live manager rows.
 */
function buildRivals(divisionIndex: number): LeagueTeam[] {
  const division = divisions[divisionIndex];
  const count = divisionIndex === 0 ? 0 : divisionIndex >= divisions.length - 2 ? 3 : 2;
  const band = WORLD_PLAYERS.filter((player) => player.ovr >= division.ovrMin - 4 && player.ovr <= division.ovrMax + 4);
  const pool = (band.length >= 10 ? band : WORLD_PLAYERS).slice().sort((a, b) => b.ovr - a.ovr);
  return Array.from({ length: count }, (_, index) => {
    const seed = divisionIndex * 41 + index * 7;
    const squad: SquadCard[] = ECO_ROLES.map((role, slot) => {
      const candidates = pool.filter((player) => player.role === role);
      const player = candidates.length ? candidates[(seed + slot * 3) % candidates.length] : pool[(seed + slot) % pool.length];
      return {
        name: player.name,
        role: role === 'Support' ? 'Lurker' : role,
        level: 1 + ((index + slot) % 3),
        ovr: player.ovr,
        team: player.team,
        country: player.country,
      };
    });
    return createHumanTeam({
      id: `human-d${divisionIndex + 1}-${index + 1}`,
      name: RIVAL_CLUBS[(divisionIndex * 3 + index) % RIVAL_CLUBS.length],
      manager: RIVAL_HANDLES[(divisionIndex * 5 + index) % RIVAL_HANDLES.length],
      avatar: RIVAL_AVATARS[(divisionIndex + index) % RIVAL_AVATARS.length],
      perk: RIVAL_PERKS[(divisionIndex + index) % RIVAL_PERKS.length],
      perk2: index % 2 === 0 ? RIVAL_PERKS[(divisionIndex + index + 2) % RIVAL_PERKS.length] : undefined,
      squad,
    });
  });
}

const BRONZE_DIVISION_MIN = 41;
const BRONZE_DIVISION_MAX = 46;
/** One stable 41–46 target per Division 1 club, shared by the table and its roster. */
const bronzeDivisionOvr = (name: string): number => {
  let hash = 0;
  for (let index = 0; index < name.length; index += 1) hash = (hash * 31 + name.charCodeAt(index)) >>> 0;
  return BRONZE_DIVISION_MIN + (hash % (BRONZE_DIVISION_MAX - BRONZE_DIVISION_MIN + 1));
};
/** Division 1 is the bronze floor: its AI clubs never inherit academy OVR bands. */
const normalizeBronzeEcoTeam = (team: EcoTeam): EcoTeam => team.division === 0
  ? { ...team, ovr: bronzeDivisionOvr(team.name) }
  : team;
/**
 * Div 12–15 head coaches add a small tactical edge to the club's table OVR.
 * 90+ elite coaches (hally, XTQZZZ, B1ad3, zonic) add +6; any other top-division
 * coach adds +4. Real player card ratings never change — only the club-level
 * display value used by the standings and the scouting modal.
 */
const ecoCoachPower = (team: EcoTeam): number => {
  if (team.division < 11) return 0;
  const coach = coachForClub(team.name, teamAvgOvr(team));
  return coach.ovr >= 90 ? 6 : 4;
};
/** The single AI-club OVR shown by both the exterior table and scout modal. */
const ecoTeamOvr = (team: EcoTeam): number => {
  if (team.division === 0) return Math.max(BRONZE_DIVISION_MIN, Math.min(BRONZE_DIVISION_MAX, Math.round(team.ovr) || teamAvgOvr(team)));
  return Math.min(99, Math.round(teamAvgOvr(team) + ecoCoachPower(team)));
};
const displayEcoTeam = (team: EcoTeam): EcoTeam => {
  const normalized = normalizeBronzeEcoTeam(team);
  return { ...normalized, ovr: ecoTeamOvr(normalized) };
};

function divisionBots(divisionIndex: number): BotSeed[] {
  const division = divisions[divisionIndex];
  const pool = ecoTeamsInDivision(ecoSnapshot, divisionIndex).map(displayEcoTeam);
  if (pool.length) return pool.map((team) => ({
    id: team.id,
    name: team.name,
    ovr: team.ovr,
    lineup: ecoLineup(team),
    chemistry: ECO_CHEMISTRY,
    coachTactical: ecoCoachTactical(team),
  }));
  return Array.from({ length: ZONE_SIZE }, (_, index) => ({ id: `ai-d${divisionIndex + 1}-${index + 1}`, name: `AI Club ${index + 1}`, ovr: division.ovrMax }));
}
/**
 * A read-only 16-seat table for a division the manager is only browsing: the
 * seeded AI clubs keep a plausible record and every fetched real manager takes
 * the lowest AI seat, so viewers see real clubs with their live points.
 */
function divisionPreviewRoom(divisionIndex: number, online: LeagueTeam[], round = leagueRoundsElapsed()): LeagueTeam[] {
  const room: LeagueTeam[] = divisionBots(divisionIndex).map((seed) => ({
    id: `${seed.id}-d${divisionIndex + 1}-z1`,
    name: seed.name,
    ovr: seed.ovr,
    lineup: seed.lineup,
    chemistry: seed.chemistry,
    coachTactical: seed.coachTactical,
    kind: 'bot' as const,
    played: 0, wins: 0, losses: 0, roundDiff: 0, points: 0,
  }));
  const seen = new Set(room.map((team) => team.id));
  online.forEach((rival) => {
    const id = rival.userId ? `online-${rival.userId}` : rival.id;
    if (seen.has(id)) return;
    const seat = { ...rival, id, kind: rival.kind === 'player' ? 'player' as const : 'human' as const };
    const victim = room.length >= ZONE_SIZE ? sortLeague(room.filter((team) => teamKind(team) === 'bot')).pop() : undefined;
    if (victim) room[room.indexOf(victim)] = seat;
    else if (room.length < ZONE_SIZE) room.push(seat);
    seen.add(id);
  });
  // Only this division's own 16 clubs are on the pitch, and every seat plays
  // the same number of rounds through the division-local schedule.
  return simulateLeagueTable(room.slice(0, ZONE_SIZE), round, leagueDayKey(), divisionIndex);
}

/**
 * A fresh 16-seat room for a division. Real managers keep their seats, the lowest-ranked
 * bot is replaced by the local player, and every other seat is an AI pro team.
 */
function createLeagueTeams(divisionIndex: number): LeagueTeam[] {
  const bots = divisionBots(divisionIndex);
  // Division 1 is the shared entry room: only the fixed AI pool fills it, so
  // every newly registered account starts from the same 15-club table and each
  // real manager simply replaces one BOT seat.
  const rivals = divisionIndex === 0 ? [] : buildRivals(divisionIndex);
  const user = createHumanTeam({ id: 'user', name: 'YOUR CLUB', manager: 'YOU', kind: 'player' });
  const room = createZone({ division: divisionIndex, bots, humans: rivals });
  const join = joinZone(room, user);
  // Every seat starts 0/0/0. AI clubs earn their points from the same hourly
  // slots as real managers instead of being pre-seeded with a full day's table.
  return (join ? join.teams : room).slice(0, ZONE_SIZE).map(emptyTeamStats);
}

/**
 * Keep the live league room in sync with the ecosystem. Older saves can still
 * list clubs from a previous pyramid (for example elite sides parked in
 * Division 1), so every bot seat is re-seeded from the current division pool
 * while the local club and real managers keep their seats.
 */
function reconcileLeagueTeams(league: LeagueState, ecoTeams: EcoTeam[]): LeagueState {
  const zone = league.zone ?? 0;
  const pool = ecoTeamsInDivision(ecoTeams, league.division).map(displayEcoTeam);
  const poolById = new Map(pool.map((team) => [team.id, team]));
  // Division 1 is the bronze floor: the local club sits with 15 real bronze
  // clubs, so the synthetic fallback rivals do not take seats there.
  const humans = league.teams
    .filter((team) => teamKind(team) !== 'bot' && (league.division > 0 || !team.id.startsWith('human-d')))
    .slice(0, ZONE_SIZE);
  if (!humans.some((team) => team.id === 'user')) {
    humans.unshift(createHumanTeam({ id: 'user', name: 'YOUR CLUB', manager: 'YOU', kind: 'player' }));
  }
  const bots: LeagueTeam[] = [];
  const used = new Set<string>();
  league.teams.forEach((team) => {
    if (teamKind(team) !== 'bot') return;
    const eco = poolById.get(ecoIdOf(team));
    if (!eco || used.has(eco.id)) return;
    used.add(eco.id);
    // Keep the seat object stable, but make sure the AI five, chemistry and
    // coach ride along so its fixtures use the shared lineup power.
    const rated = { name: eco.name, ovr: eco.ovr, lineup: ecoLineup(eco), chemistry: ECO_CHEMISTRY, coachTactical: ecoCoachTactical(eco) };
    const same = team.name === rated.name && team.ovr === rated.ovr && Boolean(team.lineup);
    bots.push(same ? team : { ...team, ...rated });
  });
  const free = Math.max(0, ZONE_SIZE - humans.length - bots.length);
  pool.filter((eco) => !used.has(eco.id)).slice(0, free).forEach((eco) => {
    bots.push({ id: `${eco.id}-d${league.division + 1}-z${zone + 1}`, name: eco.name, ovr: eco.ovr, lineup: ecoLineup(eco), chemistry: ECO_CHEMISTRY, coachTactical: ecoCoachTactical(eco), kind: 'bot', played: 0, wins: 0, losses: 0, roundDiff: 0, points: 0 });
  });
  const teams = [...humans, ...bots].slice(0, ZONE_SIZE);
  const unchanged = teams.length === league.teams.length && teams.every((team, index) => team === league.teams[index]);
  return unchanged ? league : { ...league, teams };
}

/**
 * Seat the real managers fetched from `league_teams` in the live room.
 *
 * Seat order is preserved so the day's schedule never reshuffles on a refresh:
 * existing seats are updated in place, a newcomer takes the lowest-ranked AI
 * club's seat, a departed manager frees one for the division's AI pool, and the
 * local club always keeps its own seat.
 */
function mergeOnlineRivals(league: LeagueState, online: LeagueTeam[]): LeagueState {
  const incoming = new Map(online.filter((team) => team.id !== 'user').map((team) => [team.id, team]));
  const room: LeagueTeam[] = [];
  league.teams.forEach((team) => {
    if (team.id === 'user') { room.push(team); return; }
    const fresh = incoming.get(team.id);
    if (fresh) { room.push(fresh); incoming.delete(team.id); return; }
    // A manager who left the zone frees their seat for an AI club below.
    if (teamKind(team) === 'bot') room.push(team);
  });
  [...incoming.values()].forEach((rival) => {
    const victim = room.length >= ZONE_SIZE
      ? sortLeague(room.filter((team) => teamKind(team) === 'bot')).pop()
      : undefined;
    if (victim) room[room.indexOf(victim)] = rival;
    else if (room.length < ZONE_SIZE) room.push(rival);
  });
  const bots = divisionBots(league.division);
  const used = new Set(room.map((team) => team.id));
  for (let index = 0; room.length < ZONE_SIZE && index < bots.length * 2; index += 1) {
    const seed = bots[index % bots.length];
    if (!seed) break;
    const id = `${seed.id}-d${league.division + 1}-z${(league.zone ?? 0) + 1}`;
    if (used.has(id)) continue;
    used.add(id);
    room.push({ id, name: seed.name, ovr: seed.ovr, kind: 'bot', played: 0, wins: 0, losses: 0, roundDiff: 0, points: 0 });
  }
  for (let filler = 1; room.length < ZONE_SIZE; filler += 1) {
    room.push({ id: `ai-fill-d${league.division + 1}-${filler}`, name: `AI Club ${filler}`, ovr: divisions[league.division].ovrMax, kind: 'bot', played: 0, wins: 0, losses: 0, roundDiff: 0, points: 0 });
  }
  const teams = room.slice(0, ZONE_SIZE);
  const unchanged = teams.length === league.teams.length && teams.every((team, index) => team === league.teams[index]);
  return unchanged ? league : { ...league, teams };
}

function createSeason(divisionIndex: number, season: number, trophies: LeagueTrophy[], monthKey = monthKeyOf(Date.now())): LeagueState {
  // New clubs join the day's shared table at the slot the clock is already on,
  // so their schedule and the seeded AI records line up with every other account.
  const now = Date.now();
  const elapsed = seasonRoundsElapsed(now);
  return {
    division: divisionIndex, season, monthKey, matchday: elapsed,
    teams: createLeagueTeams(divisionIndex), trophies,
    zone: 0, zoneCount: 1, slot: elapsed,
    lastSlotAt: elapsed > 0 ? slotStartOfDay(dayStartOf(now), elapsed - 1) : dayStartOf(now),
  };
}

/**
 * Last-five form for every table row. Saved user form is trimmed to matches
 * actually played; AI rows without a stored form derive a plausible sequence
 * from their record so no club ever shows an impossible badge count.
 */
const formForTeam = (team: LeagueTeam): Array<'W' | 'L' | 'D'> => {
  const wins = Math.max(0, Math.floor(Number(team.wins) || 0));
  const losses = Math.max(0, Math.floor(Number(team.losses) || 0));
  const draws = teamDraws(team);
  const totalMatches = wins + losses + draws;
  const played = Math.min(5, totalMatches);
  if (!played) return [];
  const saved = Array.isArray(team.form) ? team.form.filter((entry): entry is 'W' | 'L' | 'D' => entry === 'W' || entry === 'L' || entry === 'D') : [];
  const trimmed = saved.slice(-played);
  const savedWins = trimmed.filter((entry) => entry === 'W').length;
  const savedDraws = trimmed.filter((entry) => entry === 'D').length;
  const savedLosses = trimmed.length - savedWins - savedDraws;
  // A saved sequence is only usable when it has one badge per league result and
  // its W/D/L counts fit the league record (this rejects old scrimmage corruption).
  if (trimmed.length === played && savedWins <= wins && savedDraws <= draws && savedLosses <= losses) return trimmed;
  const winsShown = Math.max(0, Math.min(played, Math.round((wins / Math.max(1, totalMatches)) * played)));
  const drawsShown = Math.max(0, Math.min(played - winsShown, Math.round((draws / Math.max(1, totalMatches)) * played)));
  const lossesShown = played - winsShown - drawsShown;
  const sequence: Array<'W' | 'L' | 'D'> = [
    ...Array.from({ length: winsShown }, () => 'W' as const),
    ...Array.from({ length: drawsShown }, () => 'D' as const),
    ...Array.from({ length: lossesShown }, () => 'L' as const),
  ];
  const random = seededRandom(hashSeed(`${team.id}|${team.wins}|${team.losses}|${draws}`));
  for (let index = sequence.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [sequence[index], sequence[swap]] = [sequence[swap], sequence[index]];
  }
  return sequence;
};

/** Hourly :30 match slots already completed today (0–24). */
const completedSlotsToday = (now: number): number => {
  const minutes = (now - dayStartOf(now)) / 60000;
  return Math.max(0, Math.min(SLOTS_PER_DAY, Math.floor((minutes - SLOT_OFFSET_MIN) / 60) + 1));
};

/**
 * Ecosystem display only: the world-ranking clubs keep a seeded season record
 * so the 15-division ladder is populated. League rooms never use this — every
 * seat there starts 0/0/0 and earns points from the hourly slots.
 */
function seedBotStats(teams: LeagueTeam[], divisionIndex: number, now = Date.now(), seasonSeed = monthKeyOf(now)): LeagueTeam[] {
  const played = seasonRoundsElapsed(now);
  const dayKey = dayKeyOf(now);
  const midOvr = divisions[Math.max(0, Math.min(divisions.length - 1, divisionIndex))]?.ovr ?? 60;
  return teams.map((team) => {
    if (teamKind(team) !== 'bot') return team;
    const random = seededRandom(hashSeed(`${seasonSeed}|${dayKey}|d${divisionIndex + 1}|${ecoIdOf(team)}`));
    let wins = 0;
    let draws = 0;
    let roundDiff = 0;
    const form: Array<'W' | 'L' | 'D'> = [];
    for (let slot = 0; slot < played; slot += 1) {
      const opponentOvr = midOvr + (random() * 6 - 3);
      const chance = 1 / (1 + Math.pow(10, (opponentOvr - team.ovr) / 6));
      const drew = random() < LEAGUE_DRAW_CHANCE;
      const won = !drew && random() < chance;
      const margin = 13 - (4 + Math.floor(random() * 8));
      wins += won ? 1 : 0;
      draws += drew ? 1 : 0;
      roundDiff += drew ? 0 : won ? margin : -margin;
      form.push(drew ? 'D' : won ? 'W' : 'L');
    }
    const nextForm = form.slice(-5);
    const losses = played - wins - draws;
    const points = leaguePoints(wins, draws);
    const same = team.played === played && team.wins === wins && team.losses === losses
      && teamDraws(team) === draws && team.points === points && team.roundDiff === roundDiff
      && (team.form ?? []).join('') === nextForm.join('');
    return same ? team : { ...team, played, wins, losses, draws, points, roundDiff, form: nextForm };
  });
}


/** End-of-season prize money is Top-3 only: 100% / 65% / 40%, everyone else earns match coins. */
function seasonPayout(reward: number, place: number): number {
  if (place === 1) return reward;
  if (place === 2) return Math.round(reward * 0.65);
  if (place === 3) return Math.round(reward * 0.4);
  return 0;
}

const LEAGUE_WIN_COINS = 150;
const LEAGUE_DRAW_COINS = 60;
const LEAGUE_LOSS_COINS = 0;
const SCRIM_WIN_COINS = 200;
const SCRIM_OPPONENT_REWARDS: Record<string, number> = {
  tier2: 500,
  g2: 750,
  faze: 1000,
  vitality: 1600,
  spirit: 2000,
};
const SCRIM_WIN_CAP = 5;
const SCRIM_DAILY_LIMIT = 5;
const DAY_MS = 86400000;

const dayKeyOf = (timestamp: number): string => { const date = new Date(timestamp); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; };
const dayStartOf = (timestamp: number): number => { const date = new Date(timestamp); return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime(); };
/** Local midnight that ends the day of `timestamp`: every daily reset uses this. */
const dayStartAfter = (timestamp: number): number => { const date = new Date(timestamp); return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime(); };
const dayKeyAfter = (key: string): string => { const [year, month, day] = key.split('-').map(Number); return dayKeyOf(new Date(year, month - 1, day + 1).getTime()); };
const slotStartOfDay = (dayStart: number, hour: number): number => dayStart + hour * 3600000 + SLOT_OFFSET_MIN * 60000;
const slotClockLabel = (hour: number): string => `${String(hour).padStart(2, '0')}:30`;
const slotBoundaryAfter = (timestamp: number): number => {
  const dayStart = dayStartOf(timestamp);
  for (let hour = 0; hour < SLOTS_PER_DAY; hour += 1) {
    const start = slotStartOfDay(dayStart, hour);
    if (start > timestamp) return start;
  }
  return slotStartOfDay(dayStart + DAY_MS, 0);
};
const liveSlotHour = (timestamp: number): number | null => {
  const minutes = (timestamp - dayStartOf(timestamp)) / 60000;
  const hour = Math.floor(minutes / 60);
  const offset = minutes - hour * 60;
  return hour >= 0 && hour < SLOTS_PER_DAY && offset >= SLOT_OFFSET_MIN && offset < SLOT_OFFSET_MIN + SLOT_WINDOW_MIN ? hour : null;
};
const nextSlotAt = (timestamp: number): number => {
  const dayStart = dayStartOf(timestamp);
  const liveHour = liveSlotHour(timestamp);
  if (liveHour !== null) return slotStartOfDay(dayStart, liveHour);
  for (let hour = 0; hour < SLOTS_PER_DAY; hour += 1) {
    const start = slotStartOfDay(dayStart, hour);
    if (start > timestamp) return start;
  }
  return slotStartOfDay(dayStart + DAY_MS, 0);
};
/**
 * The one canonical round count every division shows. The :30–:40 window is
 * still live, so it is not counted as completed until it settles at :40;
 * outside that window this is the number of :30 boundaries passed today.
 */
const seasonRoundsElapsed = (now: number): number => {
  const completed = completedSlotsToday(now);
  return liveSlotHour(now) !== null ? Math.max(0, completed - 1) : completed;
};
/** First :30 slot whose match starts after `now`; a new club counts from it. */
const joinLeagueRound = (now: number): number => {
  const minutes = (now - dayStartOf(now)) / 60000;
  const hour = Math.floor(minutes / 60);
  const offset = minutes - hour * 60;
  return Math.min(SLOTS_PER_DAY, hour + (offset >= SLOT_OFFSET_MIN ? 1 : 0));
};
const clockCountdown = (ms: number): string => { const total = Math.max(0, Math.floor(ms / 1000)); return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`; };

type QuestDefinition = { id: QuestId; title: string; note: string; reward: number; target: number };
const dailyQuests: QuestDefinition[] = [
  { id: 'scrim', title: 'Play 1 Scrimmage', note: 'Finish a friendly match in the Arena', reward: 100, target: 1 },
  { id: 'packs', title: 'Open 1 Card Pack', note: 'Open any pack from the Store', reward: 100, target: 1 },
  { id: 'train', title: 'Play 3 Arena matches', note: 'Finish 3 friendly matches in the Arena', reward: 100, target: 3 },
];
const createQuestState = (day = dayKeyOf(Date.now())): QuestState => ({ day, packs: 0, scrim: 0, train: 0, claimed: [], scrimWins: 0, scrims: 0 });
const questDef = (id: QuestId): QuestDefinition => dailyQuests.find((quest) => quest.id === id) ?? dailyQuests[0];
const questValue = (quests: QuestState, id: QuestId): number => quests[id];
const promotionCoins = (divisionIndex: number): number => Math.round(divisions[Math.max(0, Math.min(divisions.length - 1, divisionIndex))].reward * 0.15);
/** Global Elite (Division 15) top-3 bonus: a separate daily reward, not a promotion. */
const ELITE_DIVISION_BONUS = 22500;

function leagueSlotPairs(league: LeagueState, own?: OwnLineup, teamRating = 0, earlier: Iterable<LeagueFixture> = []): [string, string][] {
  const slot = league.slot ?? 0;
  const dayKey = league.dayKey ?? leagueDayKey();
  if (isTwoStageSlot(dayKey, slot)) {
    // Rounds 16–24: rank only from the day's recorded rounds before the slot.
    const rated = league.teams.map((team) => {
      if (team.id !== 'user') return team;
      const next = own
        ? { ...team, lineup: own.lineup, chemistry: own.chemistry, coachTactical: own.coachTactical }
        : team;
      return teamRating > 0 ? { ...next, ovr: teamRating, strength: teamRating } : next;
    });
    const pairs = leagueRoundFixtures(rated, slot, dayKey, league.division, league.season, earlier)
      .map(({ homeId, awayId }): [string, string] => [homeId, awayId]);
    return slot < (league.joinRound ?? 0) ? pairs.filter(([home, away]) => home !== 'user' && away !== 'user') : pairs;
  }
  const schedule = buildSchedule(league.teams.map((team) => team.id));
  const pairs = schedule[slot % schedule.length] ?? [];
  return slot < (league.joinRound ?? 0) ? pairs.filter(([home, away]) => home !== 'user' && away !== 'user') : pairs;
}

/**
 * Applies one round's eight fixtures. Every score is the seeded
 * `leagueFixtureScores` result for this Season + day + Division + Round + pair,
 * so replaying the same round (a reload, a catch-up, another client) can never
 * change a past result. The two seats of a fixture always share its outcome, so
 * every 12:12 draw is symmetric and total wins equal total losses.
 */
function applyLeaguePairs(teams: LeagueTeam[], pairs: [string, string][], ctx: { season: number; dayKey: string; division: number; round: number; own?: OwnLineup }): { userWon: boolean; us: number; them: number } {
  let userWon = false;
  let us = 0;
  let them = 0;
  // The signed-in club is measured by its published five, chemistry and coach;
  // every other seat by its own lineup (or its Team OVR when it has none).
  const ownPower = ownLineupPower(ctx.own);
  pairs.forEach(([homeId, awayId]) => {
    if (homeId === 'bye' || awayId === 'bye') return;
    const home = teams.find((team) => team.id === homeId);
    const away = teams.find((team) => team.id === awayId);
    if (!home || !away) return;
    const outcome = leagueFixtureScores({
      season: ctx.season,
      dayKey: ctx.dayKey,
      division: ctx.division,
      round: ctx.round,
      homeId,
      awayId,
      homeStrength: home.strength ?? home.ovr,
      awayStrength: away.strength ?? away.ovr,
      // The signed-in club plays with its own published five, the seats with
      // theirs: every fixture round is the same 5v5 card duel.
      homeLineup: homeId === 'user' ? ctx.own?.lineup : home.lineup,
      awayLineup: awayId === 'user' ? ctx.own?.lineup : away.lineup,
      homeChemistry: homeId === 'user' ? ctx.own?.chemistry : home.chemistry,
      awayChemistry: awayId === 'user' ? ctx.own?.chemistry : away.chemistry,
      homeCoachTactical: homeId === 'user' ? ctx.own?.coachTactical : home.coachTactical,
      awayCoachTactical: awayId === 'user' ? ctx.own?.coachTactical : away.coachTactical,
      homePower: homeId === 'user' && ownPower !== null ? ownPower : undefined,
      awayPower: awayId === 'user' && ownPower !== null ? ownPower : undefined,
    });
    const drew = outcome.homeScore === outcome.awayScore;
    const homeWon = outcome.homeScore > outcome.awayScore;
    const homeResult: 'W' | 'L' | 'D' = drew ? 'D' : homeWon ? 'W' : 'L';
    home.played += 1; away.played += 1;
    home.wins += homeResult === 'W' ? 1 : 0; home.losses += homeResult === 'L' ? 1 : 0;
    home.draws = teamDraws(home) + (homeResult === 'D' ? 1 : 0);
    away.wins += homeResult === 'L' ? 1 : 0; away.losses += homeResult === 'W' ? 1 : 0;
    away.draws = teamDraws(away) + (homeResult === 'D' ? 1 : 0);
    home.points += homeResult === 'W' ? 3 : homeResult === 'D' ? 1 : 0;
    away.points += homeResult === 'L' ? 3 : homeResult === 'D' ? 1 : 0;
    withForm(home, homeResult); withForm(away, homeResult === 'W' ? 'L' : homeResult === 'L' ? 'W' : 'D');
    home.roundDiff += outcome.homeScore - outcome.awayScore;
    away.roundDiff += outcome.awayScore - outcome.homeScore;
    if (homeId === 'user') { userWon = homeWon; us = outcome.homeScore; them = outcome.awayScore; }
    if (awayId === 'user') { userWon = !homeWon; us = outcome.awayScore; them = outcome.homeScore; }
  });
  return { userWon, us, them };
}

function playLeagueSlot(league: LeagueState, teamRating: number, own?: OwnLineup): { league: LeagueState; log: LeagueMatchLog; coins: number } {
  const slot = league.slot ?? 0;
  const pairs = leagueSlotPairs(league, own, teamRating);
  const teams = league.teams.map((team) => ({ ...team }));
  const user = teams.find((team) => team.id === 'user');
  if (user) {
    user.ovr = teamRating || user.ovr || 60;
    user.strength = teamRating || user.strength || user.ovr;
  }
  const userActive = pairs.some((pair) => pair.includes('user'));
  const opponentId = pairs.find((pair) => pair.includes('user'))?.find((id) => id !== 'user');
  const opponentTeam = league.teams.find((team) => team.id === opponentId);
  const outcome = applyLeaguePairs(teams, pairs, { season: league.season, dayKey: league.dayKey ?? leagueDayKey(), division: league.division, round: slot, own });
  const done = slot + 1;
  const draw = userActive && outcome.us === outcome.them;
  const coins = !userActive ? 0 : outcome.userWon ? LEAGUE_WIN_COINS : draw ? LEAGUE_DRAW_COINS : LEAGUE_LOSS_COINS;
  return {
    league: { ...league, teams, slot: done, matchday: done, dayResult: null },
    coins,
    log: { dayKey: league.dayKey ?? dayKeyOf(Date.now()), slot, opponent: userActive ? opponentTeam?.name ?? 'BYE WEEK' : 'BYE WEEK', won: userActive && outcome.userWon, draw, us: outcome.us, them: outcome.them, coins },
  };
}

function finalizeLeagueDay(
  league: LeagueState,
  teamRating: number,
  canonical?: CanonicalDay | null,
): { league: LeagueState; dayResult: LeagueDayResult; coins: number } {
  const zoneCount = league.zoneCount ?? 1;
  // The day's shared 16-club table is the authority: its points, W/D/L, round
  // difference and OVR decide every rank. The local room is only the offline
  // fallback for a manager with no synced canonical row.
  const canonicalRows = canonical
    && canonical.dayKey === (league.dayKey ?? '')
    && canonical.season === league.season
    && canonical.division === league.division
    && canonical.rows.length >= ZONE_SIZE
    && Boolean(canonical.userId)
    ? [...canonical.rows].sort(compareSharedStandings).slice(0, ZONE_SIZE)
    : null;
  const canonicalIndex = canonicalRows
    ? canonicalRows.findIndex((row) => row.userId === canonical?.userId)
    : -1;
  const canonicalRow = canonicalRows && canonicalIndex >= 0 ? canonicalRows[canonicalIndex] : null;
  const table = canonicalRow
    ? []
    : sortLeague(league.teams.map((team) => (team.id === 'user' ? { ...team, ovr: teamRating || team.ovr } : team)));
  const userRow = canonicalRow ?? table.find((team) => team.id === 'user');
  const rank = canonicalRow ? canonicalIndex + 1 : Math.max(1, table.findIndex((team) => team.id === 'user') + 1);
  // Every 16-club division moves exactly three clubs: ranks 1–3 promote and
  // ranks 14–16 relegate, regardless of how many human zones it needed.
  const movement = divisionOutcome(league.division, rank, 1);
  const promoted = movement.promoted;
  const relegated = movement.relegated;
  const nextDivision = movement.next;
  const eliteTop3 = !promoted && league.division === divisions.length - 1 && rank <= promotionSlots(league.division, 1);
  const coins = promoted ? promotionCoins(nextDivision) : eliteTop3 ? ELITE_DIVISION_BONUS : 0;
  const dayKey = league.dayKey ?? dayKeyOf(Date.now());
  const dayResult: LeagueDayResult = { dayKey, division: league.division, rank, promoted, relegated, coins, wins: userRow?.wins ?? 0, losses: userRow?.losses ?? 0 };
  // Same division: wipe records for the new day, humans keep their Zone A seat.
  // Moved up/down: rebuild the room, seeding real managers into Zone A before the bots.
  const teams = nextDivision === league.division
    ? league.teams.map(emptyTeamStats)
    : createLeagueTeams(nextDivision).map(emptyTeamStats);
  const trophies = rank <= promotionSlots(league.division, 1) ? [...normalizeTrophies(league.trophies), { season: league.season, division: divisions[league.division].name, place: rank }] : normalizeTrophies(league.trophies);
  return {
    league: {
      ...league,
      division: nextDivision,
      teams,
      trophies,
      slot: 0,
      matchday: 0,
      joinRound: 0,
      dayResult,
      movementNotice: dayResult,
      dayKey: dayKeyAfter(dayKey),
      zone: nextDivision === league.division ? league.zone ?? 0 : 0,
      zoneCount: nextDivision === league.division ? zoneCount : 1,
    },
    dayResult,
    coins,
  };
}

/**
 * The offline recap rebuilt from the server's locked `league_rounds` fixtures.
 *
 * The local catch-up simulates the missed :30 rounds itself, so its scores can
 * differ from the ones another client froze first: the recap then showed
 * `2W — 2L` while the 16-club table ranked the very same rounds as four wins.
 * Reading the fixtures `league_standings` is built from keeps the recap and the
 * table on the identical W/D/L, score and reward.
 */
const lockedRecapMatches = (
  rows: SharedStanding[],
  fixtures: LockedFixture[],
  userId: string,
  dayKey: string,
  slots: number[],
): LeagueMatchLog[] => {
  const own = rows.find((row) => row.userId === userId);
  if (!own || !slots.length) return [];
  const names = new Map(rows.map((row) => [row.clubId, row.clubName]));
  const wanted = new Set(slots);
  return fixtures
    .filter((fixture) => wanted.has(fixture.round) && (fixture.homeId === own.clubId || fixture.awayId === own.clubId))
    .sort((a, b) => a.round - b.round)
    .map((fixture) => {
      const home = fixture.homeId === own.clubId;
      const us = home ? fixture.homeScore : fixture.awayScore;
      const them = home ? fixture.awayScore : fixture.homeScore;
      const draw = us === them;
      const won = us > them;
      return {
        dayKey,
        slot: fixture.round,
        opponent: names.get(home ? fixture.awayId : fixture.homeId) ?? 'BYE WEEK',
        won,
        draw,
        us,
        them,
        coins: won ? LEAGUE_WIN_COINS : draw ? LEAGUE_DRAW_COINS : LEAGUE_LOSS_COINS,
      };
    });
};

function advanceLeague(league: LeagueState, now: number, teamRating: number, holdSlot: number | null = null, canonical: CanonicalDay | null = null, own?: OwnLineup): { league: LeagueState; matches: LeagueMatchLog[]; coins: number; dayResult: LeagueDayResult | null; closedDays: string[] } {
  const cutoff = now - SLOT_WINDOW_MIN * 60000;
  // A restored save may have lost lastSlotAt. Resume from the boundary that
  // matches its recorded slot (or from midnight for a fresh 0/0 table) instead
  // of skipping everything up to the next :30.
  const state0 = league.lastSlotAt ? league : {
    ...league,
    lastSlotAt: (league.slot ?? 0) > 0
      ? slotStartOfDay(dayStartOf(now), Math.max(0, Math.min(SLOTS_PER_DAY, league.slot ?? 0) - 1))
      : dayStartOf(now),
    dayKey: league.dayKey ?? dayKeyOf(now),
  };
  let state = state0;
  const matches: LeagueMatchLog[] = [];
  let coins = 0;
  let dayResult: LeagueDayResult | null = null;
  let processed = 0;
  /** Every league day this catch-up closed, so the server can move its clubs. */
  const closedDays: string[] = [];
  // 00:00 transition: apply promotion/relegation and zero every seat as soon as
  // the calendar flips, instead of waiting for the 10-minute slot window.
  const midnight = dayStartOf(now);
  // A live match that started before midnight owns the 23:30 slot; let it settle
  // first so its result is never discarded by the day flip.
  const liveOwnsSlot = holdSlot !== null && holdSlot >= (state.lastSlotAt ?? 0);
  if (!liveOwnsSlot && state.dayKey && state.dayKey !== dayKeyOf(now) && midnight > (state.lastSlotAt ?? 0)) {
    if ((state.slot ?? 0) > 0) {
      const finalized = finalizeLeagueDay(state, teamRating, canonical);
      state = { ...finalized.league, lastSlotAt: midnight };
      dayResult = finalized.dayResult;
      closedDays.push(finalized.dayResult.dayKey);
      coins += finalized.coins;
    } else {
      state = { ...state, dayKey: dayKeyOf(now), teams: state.teams.map(emptyTeamStats), slot: 0, matchday: 0, joinRound: 0, lastSlotAt: midnight, dayResult: null };
    }
  }
  // A club that registered after today's 16-club roster was locked sits out
  // today: it is registered for the next league day (00:30 round 0) and must
  // not simulate or bank local catch-up rounds while the table is locked.
  if ((state.joinRound ?? 0) >= SLOTS_PER_DAY) {
    return { league: state, matches, coins, dayResult, closedDays };
  }
  while (processed < 720) {
    const boundary = slotBoundaryAfter(state.lastSlotAt ?? 0);
    if (boundary > cutoff) break;
    // A live league match owns its slot: wait for the player's result instead of
    // simulating the decisive match and discarding it when the match ends.
    if (holdSlot !== null && boundary >= holdSlot) break;
    // Match 24 (23:30) closes the day, but promotion/relegation is applied at
    // 00:00, never mid-evening. Hold the finished table until midnight flips it.
    if ((state.slot ?? 0) >= SLOTS_PER_DAY && dayKeyOf(boundary) === state.dayKey) break;
    processed += 1;
    if (state.dayKey !== dayKeyOf(boundary)) {
      if ((state.slot ?? 0) > 0) {
        const finalized = finalizeLeagueDay(state, teamRating, canonical);
        state = finalized.league;
        dayResult = finalized.dayResult;
        closedDays.push(finalized.dayResult.dayKey);
        coins += finalized.coins;
      }
      if (state.dayKey !== dayKeyOf(boundary)) {
        state = { ...state, dayKey: dayKeyOf(boundary), teams: state.teams.map(emptyTeamStats), slot: 0, matchday: 0, lastSlotAt: boundary };
      }
      state = { ...state, dayResult: null };
    }
    const played = playLeagueSlot(state, teamRating, own);
    state = { ...played.league, lastSlotAt: boundary };
    matches.push(played.log);
    coins += played.coins;
  }
  // Safety net: a stale timestamp or a skipped live slot can leave the table
  // behind the canonical round. Fill the missing rounds from the same schedule
  // so every division reports the exact elapsed match count.
  const targetRound = seasonRoundsElapsed(now);
  if (state.dayKey === dayKeyOf(now) && (state.slot ?? 0) < targetRound) {
    const dayStart = dayStartOf(now);
    const slot = state.slot ?? 0;
    const expectedBoundary = slot > 0 ? slotStartOfDay(dayStart, slot - 1) : dayStart;
    if ((state.lastSlotAt ?? 0) > expectedBoundary) {
      // The clock skipped ahead of the recorded round (a live match settled on
      // an incomplete table). Recompute this division's day cleanly from its own
      // 16-club schedule so the round count and every record line up again.
      const teams = simulateLeagueTable(state.teams, targetRound, state.dayKey ?? leagueDayKey(), state.division, state.season);
      state = { ...state, teams, slot: targetRound, matchday: targetRound, lastSlotAt: slotStartOfDay(dayStart, Math.max(0, targetRound - 1)) };
    } else {
      const caught = catchUpLeagueSlots(state, targetRound, teamRating, own);
      state = caught.league;
      matches.push(...caught.matches);
      coins += caught.coins;
    }
  }
  return { league: state, matches, coins, dayResult, closedDays };
}

/**
 * Fills every missing hourly round up to `targetSlot` from the division's own
 * schedule. This is the safety net for a save whose clock skipped a :30 round
 * (for example a live 02:30 match while the table was still on 00:30), so the
 * table cannot jump from 1/0 to 2/1 while leaving 01:30 unplayed.
 */
function catchUpLeagueSlots(league: LeagueState, targetSlot: number, teamRating: number, own?: OwnLineup): { league: LeagueState; matches: LeagueMatchLog[]; coins: number } {
  let state = league;
  const matches: LeagueMatchLog[] = [];
  let coins = 0;
  let guard = 0;
  while ((state.slot ?? 0) < targetSlot && guard < SLOTS_PER_DAY) {
    guard += 1;
    const played = playLeagueSlot(state, teamRating, own);
    // Keep the timestamp clock on the boundary of the round just played, so
    // advanceLeague resumes at the following :30 instead of skipping ahead.
    const boundary = slotStartOfDay(dayStartOf(state.lastSlotAt ?? Date.now()), played.log.slot);
    state = { ...played.league, lastSlotAt: boundary };
    matches.push(played.log);
    coins += played.coins;
  }
  return { league: state, matches, coins };
}

function settleLiveLeagueSlot(league: LeagueState, slotStart: number, teamRating: number, outcome: 'win' | 'loss' | 'draw', score: { us: number; them: number }, own?: OwnLineup, opponentId?: string | null): { league: LeagueState; coins: number; dayResult: LeagueDayResult | null; roundRef: string } {
  if ((league.lastSlotAt ?? 0) >= slotStart) return { league, coins: 0, dayResult: null, roundRef: '' };
  const won = outcome === 'win';
  // The live fixture owns this :30 slot. Settle every earlier round first — a
  // player who starts a 02:30 match on a 00:30 table still gets 01:30 counted.
  const liveIndex = Math.max(0, Math.min(SLOTS_PER_DAY - 1, completedSlotsToday(slotStart) - 1));
  const caught = catchUpLeagueSlots(league, liveIndex, teamRating, own);
  const base = caught.league;
  const slot = base.slot ?? liveIndex;
  const pairs = leagueSlotPairs(base, own, teamRating);
  const teams = base.teams.map((team) => ({ ...team }));
  const user = teams.find((team) => team.id === 'user');
  if (user) {
    user.ovr = teamRating || user.ovr || 60;
    user.strength = teamRating || user.strength || user.ovr;
    user.played += 1;
    user.wins += won ? 1 : 0;
    user.losses += outcome === 'loss' ? 1 : 0;
    user.draws = teamDraws(user) + (outcome === 'draw' ? 1 : 0);
    user.points += won ? 3 : outcome === 'draw' ? 1 : 0;
    user.roundDiff += score.us - score.them;
    withForm(user, won ? 'W' : outcome === 'draw' ? 'D' : 'L');
  }
  // `undefined` keeps the local room's own schedule; `null` means this match was
  // the canonical fixture against a club the local room does not seat here, so
  // only this club's record is applied and the shared table owns the opponent.
  const liveOpponentId = opponentId === undefined
    ? pairs.find((pair) => pair.includes('user'))?.find((id) => id !== 'user')
    : opponentId;
  const liveOpponent = liveOpponentId ? teams.find((team) => team.id === liveOpponentId) : undefined;
  if (liveOpponent) {
    // The real played fixture is shared symmetrically: a user win is the
    // opponent's loss, and a 12:12 draw counts for both clubs.
    const opponentWon = outcome === 'loss';
    liveOpponent.played += 1;
    liveOpponent.wins += opponentWon ? 1 : 0;
    liveOpponent.losses += won ? 1 : 0;
    liveOpponent.draws = teamDraws(liveOpponent) + (outcome === 'draw' ? 1 : 0);
    liveOpponent.points += opponentWon ? 3 : outcome === 'draw' ? 1 : 0;
    liveOpponent.roundDiff += score.them - score.us;
    withForm(liveOpponent, opponentWon ? 'W' : outcome === 'draw' ? 'D' : 'L');
  }
  applyLeaguePairs(teams, pairs.filter((pair) => !pair.includes('user')), { season: base.season, dayKey: base.dayKey ?? leagueDayKey(), division: base.division, round: slot, own });
  const done = slot + 1;
  const state: LeagueState = { ...base, teams, slot: done, matchday: done, lastSlotAt: slotStart, dayResult: null };
  const coins = caught.coins + (won ? LEAGUE_WIN_COINS : outcome === 'draw' ? LEAGUE_DRAW_COINS : LEAGUE_LOSS_COINS);
  // The 23:30 finale only closes the table. Promotion/relegation and the 0/0
  // reset for all 16 clubs land at 00:00 through the league clock.
  // One round has one deterministic claim ref, shared with the auto catch-up,
  // so the same locked round can never pay twice.
  const roundRef = `league:${base.dayKey ?? leagueDayKey()}:${slot}`;
  return { league: state, coins, dayResult: null, roundRef };
}

const roles: Role[] = ['Entry', 'AWPer', 'IGL', 'Rifler', 'Lurker'];
const tiers: Tier[] = CARD_TAGS.map((tag) => tag.name);
/** The Trade-Up ladder follows the nine tiers; it stops at OTW. 1 OF 1 comes only from packs. */
const TRADE_RARITIES: readonly Tier[] = CARD_TAGS.map((tag) => tag.name);
type TradeRarity = Tier;
/** Trade-Up reads the OVR tier only. */
const tradeRarityFor = (card: OwnedCard): TradeRarity => cardTagForCard({ ...card, ovr: card.ovr }).name;
const nextTradeRarity = (rarity: TradeRarity): TradeRarity | null => {
  const index = TRADE_RARITIES.indexOf(rarity);
  const topIndex = TRADE_RARITIES.indexOf('OTW');
  return index < 0 || index >= topIndex ? null : TRADE_RARITIES[index + 1];
};
/**
 * The legacy `Tier` is now a pure data bucket: it keeps packs, filters and
 * coach pools addressable. It no longer carries a name or a color — those come
 * from `forOvr(ovr)` and from nowhere else.
 */
type TierLook = { color: string; soft: string; subtitle: string };
const tierLook = (tier: Tier): TierLook => {
  const entry = cardTagNamed(tier);
  return { color: entry.color, soft: entry.soft, subtitle: entry.name };
};
/** Ceilings kept for the premium collectibles, independent of the quick-sell band. */
const PREMIUM_MARKET_CEILINGS: Partial<Record<EvolutionProfile, number>> = {
  legendary: 9_000,
  mythic: 50_000,
  oneOfOne: 550_000,
};
type PriceableCard = { tier: Tier; ovr?: number; oneOfOne?: boolean; rarity?: string; serial?: string };
/**
 * The fixed economy band for each OVR slice. Quick Sell is the floor a pack
 * pull can return; the market range is what a manager may charge a rival, so a
 * pack can never be opened for a guaranteed profit.
 */
type EconomyBand = { rarity: string; quickSell: number; min: number; max: number };
const ECONOMY_BANDS = {
  ovr40: { rarity: 'Common', quickSell: 50, min: 60, max: 150 },
  ovr50: { rarity: 'Common', quickSell: 88, min: 110, max: 280 },
  ovr55: { rarity: 'Uncommon', quickSell: 143, min: 180, max: 450 },
  ovr60: { rarity: 'Uncommon', quickSell: 209, min: 260, max: 650 },
  ovr65: { rarity: 'Uncommon', quickSell: 286, min: 350, max: 900 },
  ovr70: { rarity: 'Rare', quickSell: 605, min: 750, max: 2_000 },
  ovr75: { rarity: 'Rare', quickSell: 990, min: 1_200, max: 3_600 },
  ovr80: { rarity: 'Epic', quickSell: 2_420, min: 3_000, max: 9_000 },
  ovr85: { rarity: 'Legendary', quickSell: 5_280, min: 6_500, max: 21_000 },
  ovr90: { rarity: 'Mythic', quickSell: 12_100, min: 15_000, max: 50_000 },
  oneOfOne: { rarity: '1 of 1', quickSell: 121_000, min: 150_000, max: 550_000 },
} satisfies Record<string, EconomyBand>;
const economyBandForOvr = (ovr: number): EconomyBand =>
  ovr >= 99 ? ECONOMY_BANDS.oneOfOne
    : ovr >= 90 ? ECONOMY_BANDS.ovr90
      : ovr >= 85 ? ECONOMY_BANDS.ovr85
        : ovr >= 80 ? ECONOMY_BANDS.ovr80
          : ovr >= 75 ? ECONOMY_BANDS.ovr75
            : ovr >= 70 ? ECONOMY_BANDS.ovr70
              : ovr >= 65 ? ECONOMY_BANDS.ovr65
                : ovr >= 60 ? ECONOMY_BANDS.ovr60
                  : ovr >= 55 ? ECONOMY_BANDS.ovr55
                    : ovr >= 50 ? ECONOMY_BANDS.ovr50
                      : ECONOMY_BANDS.ovr40;
/** Cards without an OVR (coach-style listings) use their tier's mid-band value. */
const TIER_SAMPLE_OVR: Record<Tier, number> = { Common: 50, Uncommon: 62, Rare: 75, Epic: 82, Legendary: 87, Mythic: 91, Wonderkid: 93, OTW: 95, '1 of 1': 99 };
const cardEconomyOvr = (card: PriceableCard): number =>
  card.ovr ?? (card.oneOfOne ? 99 : TIER_SAMPLE_OVR[card.tier]);
/** 1 OF 1 uses its own band; all other cards follow their OVR slice. */
const economyBandForCard = (card: PriceableCard): EconomyBand =>
  card.oneOfOne || card.rarity === '1 of 1' || String(card.serial ?? '').toUpperCase() === '1 OF 1'
    ? ECONOMY_BANDS.oneOfOne
    : economyBandForOvr(cardEconomyOvr(card));
/** The exact Quick Sell value a manager would receive, including Scout Master. */
const quickSellValue = (card: PriceableCard, quickSellPct = 0): number =>
  Math.round(economyBandForCard(card).quickSell * (1 + Math.max(0, quickSellPct) / 100));
type MarketPriceBand = { quickSell: number; min: number; suggestedMin: number; suggestedMax: number; max: number };
/**
 * Market band tied to the card's economy slice: the fixed min/max from the OVR
 * band, with suggested pricing at 1.5–2.5× Quick Sell.
 */
const marketPriceBand = (card: PriceableCard, quickSellPct = 0): MarketPriceBand => {
  const multiplier = 1 + Math.max(0, quickSellPct) / 100;
  const economy = economyBandForCard(card);
  const quickSell = Math.round(economy.quickSell * multiplier);
  const premium = PREMIUM_MARKET_CEILINGS[evolutionProfileFor(card)] ?? 0;
  const min = Math.max(1, Math.round(economy.min * multiplier));
  const max = Math.max(min, Math.round(economy.max * multiplier), premium);
  return {
    quickSell,
    min,
    suggestedMin: Math.min(max, Math.max(min, Math.round(quickSell * 1.5))),
    suggestedMax: Math.min(max, Math.max(min, Math.round(quickSell * 2.5))),
    max,
  };
};
/** Rolls a price inside the quick-sell band, nudged by OVR and rounded to 50 coins. */
const marketPriceFor = (card: PriceableCard, quickSellPct = 0): number => {
  const band = marketPriceBand(card, quickSellPct);
  if (band.max <= band.min) return band.min;
  const quality = Math.min(1, Math.max(0, ((card.ovr ?? 70) - 50) / 47));
  const position = Math.min(1, Math.max(0, 0.12 + quality * 0.72 + (Math.random() - 0.5) * 0.24));
  const raw = band.min + (band.max - band.min) * position;
  const stepped = Math.round(raw / 50) * 50;
  return Math.max(band.min, Math.min(band.max, stepped));
};
const perkDetails: Record<Perk, string> = {
  'Tactical Genius': '+3 → +6 → +10 Chemistry (LV 15 / 30)',
  'Aim Coach': '+2 → +4 → +6 AIM (LV 15 / 30)',
  'Scout Master': '+15% → +25% → +40% Quick Sell (LV 15 / 30)',
  'Clutch Master': '+3 → +6 → +9 CLT (LV 20 / 40)',
  'Match Prize Booster': '+20% → +35% → +50% Match Win Coins (LV 20 / 40)',
  'Coin Boost': '+15% → +25% → +40% coin from matches (LV 20 / 40)',
};
const avatarDetails: Record<Avatar, { label: string; icon: ReactNode; color: string }> = {
  falcon: { label: 'Tactical Headset', icon: <Headphones />, color: '#f97316' },
  wolf: { label: 'Cyber Wolf', icon: <PawPrint />, color: '#a78bfa' },
  visor: { label: 'Crosshair', icon: <Crosshair />, color: '#22d3ee' },
  tiger: { label: 'Dragon', icon: <Flame />, color: '#fbbf24' },
  ghost: { label: 'Trophy Crown', icon: <Crown />, color: '#94a3b8' },
  sentinel: { label: 'MVP Trophy', icon: <Star />, color: '#34d399' },
};

const roleFromEco = (role: string): Role => (role === 'Support' ? 'Lurker' : role) as Role;
/** The tier is the OVR; no lookup table can override it. */
const tierFromOvr = (ovr: number): Tier => cardTagFor(ovr).name;
/** Edition plates are gone: only the nine OVR tags remain. */
const editionLabel = (_card: { tier?: Tier; myPro?: boolean }): string | undefined => undefined;
/**
 * `src/ecosystem.ts` is deliberately read-only, so the one Nov-2026 roster
 * correction lives here: Team Vitality field apEX instead of jL in the fifth
 * slot. Patching REAL_DB fixes scouting and the club's team OVR, and patching
 * WORLD_PLAYERS keeps the card database, packs and lineups in agreement.
 */
const patchRealRoster = (): void => {
  const roster = REAL_DB['Team Vitality'];
  const slot = roster?.findIndex(([name]) => name.trim().toLowerCase() === 'jl') ?? -1;
  if (roster && slot >= 0) roster[slot] = ['apEX', 'IGL', 84, 'FR'];
  const entry = WORLD_PLAYERS.find((player) => player.team === 'Team Vitality' && player.name.trim().toLowerCase() === 'jl');
  if (entry) Object.assign(entry, { name: 'apEX', role: 'IGL', ovr: 84, country: 'FR' });
};
patchRealRoster();

// 1,200 real players across 240 real clubs, rescaled to the 40–97 progression ladder.
const playerSeed: Array<[string, string, string, Role, number, Tier]> = WORLD_PLAYERS
  .filter((player) => !REPLACED_FEMALE_TEAM_NAMES.has(player.team))
  .map((player) => [
    player.name,
    player.team,
    player.country,
    roleFromEco(player.role),
    player.ovr,
    tierFromOvr(player.ovr),
  ]);

// Card stat lines live in one place: role + OVR + a stable identity seed.

const seededDatabase: PlayerCard[] = playerSeed.map(([name, team, country, role, ovr, tier], index) => ({
  id: `player-${index + 1}`,
  name, team, country, role, ovr, tier,
  category: FEMALE_TEAM_NAMES.has(team) ? 'female' : 'male',
  ...roleSubStats(ovr, role, name),
}));

const seededNames = new Set(seededDatabase.map((card) => card.name.trim().toLowerCase()));
const extraPros: PlayerCard[] = PRO_PLAYERS_2026
  .filter((player) => !seededNames.has(player.name.trim().toLowerCase()))
  .map((player, index) => ({
    id: `pro-${player.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${index + 1}`,
    name: player.name,
    team: player.team,
    country: player.country,
    role: roleFromEco(player.role),
    ovr: player.ovr,
    tier: tierFromOvr(player.ovr),
    category: 'male' as const,
    ...roleSubStats(player.ovr, roleFromEco(player.role), player.name),
  }));

const bestSeedByName = new Map<string, PlayerCard>();
[...seededDatabase, ...extraPros].forEach((card) => {
  const key = card.name.trim().toLowerCase();
  const current = bestSeedByName.get(key);
  if (!current || card.ovr > current.ovr) bestSeedByName.set(key, card);
});

/** Nicknames the catalog reached under more than one spelling. */
const PLAYER_NAME_ALIASES: Record<string, string> = { techno: 'techno4k', madss: 'madsscs', elainekey: 'elainekeycs' };
/** Identity of a real player, so two spellings cannot make two cards. */
const playerNameKey = (name: string): string => {
  const key = name.trim().toLowerCase();
  return PLAYER_NAME_ALIASES[key] ?? key;
};

/** Seed rows that come from the 240-club roster (`WORLD_PLAYERS`). */
const rosterSeedIds = new Set(seededDatabase.map((card) => card.id));

const seedCards: PlayerCard[] = [...seededDatabase, ...extraPros].map((card) => {
  const override = proOverrideFor(card.name);
  const isLeadCard = bestSeedByName.get(card.name.trim().toLowerCase())?.id === card.id;
  // The twenty 90–96 stars keep the OVR the roster gives them (`WORLD_PLAYERS`),
  // so the card, the club's team OVR and the league lineup read one number.
  // Only a roster row inside 90–96 may print that band: a pro override or the
  // legacy rescale can never lift a lower-rated player into the twenty stars.
  const rosterOvr = isLeadCard && rosterSeedIds.has(card.id) && card.ovr >= 90 && card.ovr <= 96 ? card.ovr : undefined;
  const legacyOvr = override && isLeadCard ? override.ovr : FEMALE_TEAM_NAMES.has(card.team) ? card.ovr : scaleLegacyOvr(card.ovr);
  const ovr = rosterOvr ?? Math.min(legacyOvr, 89);
  const tier = tierFromOvr(ovr);
  const role = override && isLeadCard ? roleFromEco(override.role) : card.role;
  // The ecosystem still carries malbsMd's legacy TeamOne row; keep that file
  // untouched and correct the visible card team here.
  const team = card.name.trim().toLowerCase() === 'malbsmd' ? 'G2 Esports' : override && isLeadCard ? override.team : card.team;
  return {
    ...card,
    team,
    country: override && isLeadCard ? override.country : card.country,
    role,
    ovr,
    tier,
    ...roleSubStats(ovr, role, card.name),
    portrait: proPortraitFor(card.name),
    rarity: rarityForOvr(ovr),
    // 1 OF 1 is minted only by its dedicated pack slot; numbered Epic–OTW
    // pulls get a lucky serial in toPackCard, so the catalog base stays Standard.
    oneOfOne: false,
    serial: undefined,
  };
});

/**
 * One card per real player.
 *
 * The ecosystem seeds a few stars into more than one club (a legacy lineup was
 * reused to fill a lower division), so a pack could hand out a second, weaker
 * card of the same player carrying the wrong club — ropz at a 68 OVR "Team
 * BLVK" next to his real Team Vitality card. The catalog, every pack pool, the
 * market and the album all read `database`, so only the strongest row per
 * player survives: the player exists once, on the club that owns him.
 */
const leadCardByName = new Map<string, PlayerCard>();
seedCards.forEach((card) => {
  const key = playerNameKey(card.name);
  const current = leadCardByName.get(key);
  if (!current || card.ovr > current.ovr) leadCardByName.set(key, card);
});
const maleCatalog: PlayerCard[] = seedCards.filter((card) => leadCardByName.get(playerNameKey(card.name)) === card);
/** Women's catalog cards: the kept O PLANO roster plus the new women's pool. */
const femaleCatalogExtra: PlayerCard[] = FEMALE_PLAYERS.map((player, index) => ({
  id: `female-${index + 1}`,
  name: player.name,
  team: player.team,
  country: player.country,
  role: roleFromEco(player.role),
  ovr: player.ovr,
  aim: player.aim,
  rfl: player.rfl,
  sns: player.sns,
  clt: player.clt,
  tier: tierFromOvr(player.ovr),
  category: 'female',
  portrait: proPortraitFor(player.name),
  rarity: rarityForOvr(player.ovr),
  oneOfOne: false,
  serial: undefined,
}));
const database: PlayerCard[] = [...maleCatalog, ...femaleCatalogExtra];
const femaleCatalog: PlayerCard[] = database.filter((card) => card.category === 'female');
const catalogByName = new Map<string, PlayerCard>();
database.forEach((card) => {
  const key = playerNameKey(card.name);
  if (!catalogByName.has(key)) catalogByName.set(key, card);
});
/** The card of a player that survived the dedupe, by any known spelling. */
const canonicalCardFor = (name: string): PlayerCard | undefined => catalogByName.get(playerNameKey(name)) ?? leadCardByName.get(playerNameKey(name));

const emptySquad: Record<Role, string> = { Entry: '', AWPer: '', IGL: '', Rifler: '', Lurker: '' };

/**
 * Free and Starter packs are academy-only: Tier-2/Tier-3 names capped at base
 * 79 OVR. No 2026 pro or Tier-1 star may appear in these pools.
 */
const isFreeOrStarterPack = (id: PackId): boolean => id === 'daily' || id === 'starter';
const PRO_2026_NAMES = new Set(PRO_PLAYERS_2026.map((player) => player.name.trim().toLowerCase()));
const ACADEMY_DB_NAMES = new Set([
  ...Object.values(BRONZE_DB).flat(),
  ...Object.values(SILVER_DB).flat(),
].map(([name]) => name.trim().toLowerCase()));
const freeStarterPool: PlayerCard[] = database.filter((card) => {
  const name = card.name.trim().toLowerCase();
  return (ACADEMY_DB_NAMES.has(name) || card.category === 'female')
    && !PRO_2026_NAMES.has(name)
    && !isTier1Star(card.name)
    && !card.oneOfOne
    && card.ovr <= 79;
});
/**
 * Sticker Album vault: one specific owned copy per catalog slot, keyed by the
 * base card id. Locked copies stay in `owned` (they hold the album slot and
 * count toward 5/5 team completion) but are hidden from every inventory action.
 */
type AlbumLocks = Record<string, string>;
const sanitizeAlbumLocks = (value: unknown, cards: OwnedCard[]): AlbumLocks => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const cardByInstance = new Map(cards.map((card) => [card.instanceId, card]));
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).flatMap(([baseId, instanceId]) => {
    if (typeof instanceId !== 'string' || !instanceId || !cardByInstance.has(instanceId)) return [];
    // The slot follows the card it holds: a lock keyed on a retired duplicate
    // (or on an old Nigma Galaxy row) lands on the migrated catalog card, so
    // album progress is never lost or misattributed. A retired card outside
    // the catalog keeps its own id so it can never mark another player owned.
    const held = cardByInstance.get(instanceId)!;
    const canonicalId = held.id || canonicalCardFor(held.name)?.id || baseId;
    return [[canonicalId, instanceId] as [string, string]];
  }));
};
const sanitizeSquad = (value: unknown, locks: AlbumLocks): Record<Role, string> => {
  const locked = new Set(Object.values(locks));
  const raw = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const next = { ...emptySquad };
  roles.forEach((role) => {
    const id = raw[role];
    next[role] = typeof id === 'string' && id && !locked.has(id) ? id : '';
  });
  return next;
};

/** A coach is a sixth squad slot: it does not take one of the five player roles. */
type CoachCard = {
  id: string;
  name: string;
  team: string;
  country: string;
  ovr: number;
  tier: Tier;
  category?: 'male' | 'female' | 'coach';
  specialty: string;
  chemBonus: number;
  tacticalBonus: number;
  starter?: boolean;
  /** Evolved collectible stars (★1–★5); each star adds +1 OVR, CHEM and TAC. */
  stars?: number;
  /** Set on owned copies: every coach drop is its own collectible instance. */
  instanceId?: string;
  /** Pack the coach dropped from, and who pulled it when. */
  packSource?: string;
  pulledBy?: string;
  pulledAt?: number;
};
const STARTER_COACH_ID = 'coach-starter';
type CoachTier = CardTagName;
/** A coach shows the same OVR grade as a player card. */
const coachTierFor = (ovr: number): CoachTier => forOvr(ovr).name;
const coachTierClass = (coach: CoachCard): string => `coach-tier-${forOvr(coach.ovr).slug}`;
const coachBonusesFor = (ovr: number): { chemBonus: number; tacticalBonus: number } => ovr <= 54
  ? { chemBonus: 1, tacticalBonus: 0 }
  : ovr <= 64 ? { chemBonus: 2, tacticalBonus: 0 }
    : ovr <= 79 ? { chemBonus: 3, tacticalBonus: 1 }
      : ovr <= 87 ? { chemBonus: 4, tacticalBonus: 1 }
        : { chemBonus: 5, tacticalBonus: 2 };
const COACH_SEEDS: Array<Omit<CoachCard, 'tier' | 'chemBonus' | 'tacticalBonus' | 'category'> & { chemBonus?: number; tacticalBonus?: number }> = [
  { id: STARTER_COACH_ID, name: 'Starter Coach', team: 'Academy', country: 'INT', ovr: 42, specialty: 'Fundamentals and discipline', starter: true },
  { id: 'coach-kuben', name: 'kuben', team: 'FOKUS', country: 'PL', ovr: 50, specialty: 'Fundamentals and discipline' },
  { id: 'coach-peacemaker', name: 'peacemaker', team: 'Bad News Eagles', country: 'BR', ovr: 52, specialty: 'Default structures' },
  { id: 'coach-pita', name: 'pita', team: 'EYEBALLERS', country: 'SE', ovr: 54, specialty: 'Anchor discipline' },
  { id: 'coach-bubble', name: 'Bubble', team: 'Phantom Esports', country: 'BG', ovr: 58, specialty: 'Young-core development' },
  { id: 'coach-ko5te', name: 'ko5te', team: 'Prestige Esport', country: 'DK', ovr: 59, specialty: 'Fundamentals and discipline' },
  { id: 'coach-ynk', name: 'YNk', team: 'FaZe', country: 'RS', ovr: 60, specialty: 'Demo review' },
  { id: 'coach-kassad', name: 'kassad', team: 'BLEED Esports', country: 'RS', ovr: 64, specialty: 'Anti-strat preparation' },
  { id: 'coach-zews', name: 'zews', team: 'Team Liquid', country: 'BR', ovr: 83, specialty: 'Major-winning preparation' },
  { id: 'coach-xizt', name: 'Xizt', team: 'NiP', country: 'SE', ovr: 74, specialty: 'Mid-round structure' },
  { id: 'coach-robban', name: 'RobbaN', team: 'FaZe', country: 'SE', ovr: 72, specialty: 'Player-led systems' },
  { id: 'coach-ruggah', name: 'ruggah', team: 'Astralis', country: 'DK', ovr: 74, specialty: 'Utility-heavy protocols' },
  { id: 'coach-neo', name: 'NEO', team: 'Astralis', country: 'PL', ovr: 84, specialty: 'Tactical discipline' },
  { id: 'coach-trace', name: 'trace', team: 'Astralis', country: 'DK', ovr: 78, specialty: 'Aggressive mid-round calls' },
  { id: 'coach-tc', name: 'T.c', team: 'Monte', country: 'ZA', ovr: 80, specialty: 'Structured defaults' },
  { id: 'coach-gobb', name: 'gobb', team: 'BIG', country: 'DE', ovr: 81, specialty: 'Trade-heavy defaults' },
  { id: 'coach-saw', name: 'sAw', team: 'G2 Esports', country: 'FI', ovr: 86, specialty: 'Iberian discipline' },
  { id: 'coach-xenn', name: 'xenn', team: 'BIG', country: 'DE', ovr: 84, specialty: 'Map-control protocols' },
  { id: 'coach-independent', name: 'Independent', team: 'fnatic', country: 'LV', ovr: 85, specialty: 'Defensive anchors' },
  { id: 'coach-groove', name: 'groove', team: '1WIN', country: 'RU', ovr: 86, specialty: 'Young-core development' },
  { id: 'coach-maaraa', name: 'maaRaa', team: 'The MongolZ', country: 'MN', ovr: 88, specialty: 'Aggressive mid-round calls' },
  { id: 'coach-sycrone', name: 'sycrone', team: 'MOUZ', country: 'DK', ovr: 88, specialty: 'Structured defaults' },
  { id: 'coach-xtqzzz', name: 'XTQZZZ', team: 'Vitality', country: 'FR', ovr: 90, specialty: 'Utility-heavy protocols' },
  { id: 'coach-b1ad3', name: 'B1ad3', team: 'NAVI', country: 'UA', ovr: 91, specialty: 'Structured defaults' },
  { id: 'coach-zonic', name: 'zonic', team: 'Falcons', country: 'DK', ovr: 92, specialty: 'Major-winning preparation' },
  // Tier-1 and Tier-2 European coaches
  { id: 'coach-hally', name: 'hally', team: 'Team Spirit', country: 'RU', ovr: 91, specialty: 'Structured defaults' },
  { id: 'coach-taz', name: 'TaZ', team: 'BC.Game', country: 'PL', ovr: 85, specialty: 'Player-led systems' },
  { id: 'coach-ash', name: 'Ash', team: 'Aurora Gaming', country: 'GB', ovr: 86, specialty: 'Anti-strat preparation' },
  { id: 'coach-mithr', name: 'mithR', team: 'JiJieHao', country: 'DK', ovr: 85, specialty: 'Utility-heavy protocols' },
  { id: 'coach-swani', name: 'swani', team: 'G2 Esports', country: 'DE', ovr: 85, specialty: 'Map-control protocols' },
  { id: 'coach-kane', name: 'Kane', team: 'WBT', country: 'UA', ovr: 83, specialty: 'Defensive anchors' },
  { id: 'coach-threat', name: 'THREAT', team: 'NiP', country: 'SE', ovr: 82, specialty: 'Demo review' },
  { id: 'coach-hooch', name: 'hooch', team: '1WIN', country: 'RU', ovr: 82, specialty: 'Aggressive mid-round calls' },
  { id: 'coach-rejin', name: 'Rejin', team: 'ASTRAL', country: 'DK', ovr: 81, specialty: 'Trade-heavy defaults' },
  { id: 'coach-lmbt', name: 'lmbt', team: 'MOUZ NXT', country: 'UA', ovr: 81, specialty: 'Mid-round structure' },
  { id: 'coach-starix', name: 'Starix', team: 'NAVI', country: 'UA', ovr: 80, specialty: 'Structured defaults' },
  { id: 'coach-elmapuddy', name: 'Elmapuddy', team: 'Cloud9', country: 'AU', ovr: 80, specialty: 'Demo review' },
  { id: 'coach-djl', name: 'djL', team: 'KOI', country: 'SE', ovr: 80, specialty: 'Utility-heavy protocols' },
  { id: 'coach-f1n', name: 'F_1N', team: 'XMETA', country: 'RU', ovr: 79, specialty: 'Anti-strat preparation' },
  { id: 'coach-berry', name: 'berry', team: '9INE', country: 'DK', ovr: 78, specialty: 'Young-core development' },
  { id: 'coach-enkayj', name: 'enkay J', team: 'FaZe', country: 'DE', ovr: 78, specialty: 'Map-control protocols' },
  { id: 'coach-devilwalk', name: 'Devilwalk', team: 'GODSENT', country: 'SE', ovr: 77, specialty: 'Defensive anchors' },
  { id: 'coach-twista', name: 'Twista', team: 'ROUNDS', country: 'FI', ovr: 77, specialty: 'Anchor discipline' },
  { id: 'coach-loord', name: 'Loord', team: 'JiJieHao', country: 'PL', ovr: 77, specialty: 'Trade-heavy defaults' },
  { id: 'coach-jumpy', name: 'Jumpy', team: 'Sangal', country: 'SE', ovr: 76, specialty: 'Mid-round structure' },
  { id: 'coach-johnta', name: 'Johnta', team: 'HellRaisers', country: 'UA', ovr: 76, specialty: 'Structured defaults' },
  { id: 'coach-kakafu', name: 'kakafu', team: 'Luminosity', country: 'AT', ovr: 76, specialty: 'Demo review' },
  { id: 'coach-vendetta', name: 'vENdetta', team: 'Dignitas', country: 'NO', ovr: 75, specialty: 'Anti-strat preparation' },
  { id: 'coach-imd', name: 'IMD', team: 'GamerLegion', country: 'PL', ovr: 75, specialty: 'Fundamentals and discipline' },
  { id: 'coach-overdrive', name: 'OverDrive', team: 'Spirit Academy', country: 'RU', ovr: 75, specialty: 'Young-core development' },
  // Americas, Asian and Mongolian coaches
  { id: 'coach-dastan', name: 'Dastan', team: 'PARIVISION', country: 'KZ', ovr: 86, specialty: 'Utility-heavy protocols' },
  { id: 'coach-sidde', name: 'sidde', team: 'FURIA', country: 'BR', ovr: 88, specialty: 'Structured defaults' },
  { id: 'coach-guerri', name: 'guerri', team: 'FURIA', country: 'BR', ovr: 85, specialty: 'Aggressive mid-round calls' },
  { id: 'coach-chet', name: 'Chet', team: 'NRG', country: 'US', ovr: 84, specialty: 'Demo review' },
  { id: 'coach-adren', name: 'adreN', team: 'Team Liquid', country: 'US', ovr: 84, specialty: 'Major-winning preparation' },
  { id: 'coach-daps', name: 'daps', team: 'NRG', country: 'CA', ovr: 83, specialty: 'Structured defaults' },
  { id: 'coach-valens', name: 'valens', team: 'Cloud9', country: 'US', ovr: 82, specialty: 'Anti-strat preparation' },
  { id: 'coach-rikz', name: 'rikz', team: 'paiN', country: 'BR', ovr: 81, specialty: 'Defensive anchors' },
  { id: 'coach-qikert', name: 'Qikert', team: 'Team Spirit Academy', country: 'KZ', ovr: 78, specialty: 'Young-core development' },
  { id: 'coach-tacitus', name: 'tacitus', team: 'Imperial', country: 'BR', ovr: 80, specialty: 'Map-control protocols' },
  { id: 'coach-apoka', name: 'apoka', team: 'MIBR', country: 'BR', ovr: 79, specialty: 'Trade-heavy defaults' },
  { id: 'coach-dephh', name: 'dephh', team: 'M80', country: 'GB', ovr: 79, specialty: 'Anchor discipline' },
  { id: 'coach-zakk', name: 'zakk', team: 'Imperial', country: 'BR', ovr: 78, specialty: 'Mid-round structure' },
  { id: 'coach-erkast', name: 'ErkaSt', team: 'FlyQuest', country: 'MN', ovr: 78, specialty: 'Aggressive mid-round calls' },
  { id: 'coach-nak', name: 'nak', team: 'MIBR', country: 'BR', ovr: 77, specialty: 'Young-core development' },
  { id: 'coach-advent', name: 'advent', team: 'ViCi Gaming', country: 'CN', ovr: 77, specialty: 'Structured defaults' },
  { id: 'coach-bit', name: 'bit', team: '9z', country: 'BR', ovr: 76, specialty: 'Utility-heavy protocols' },
  { id: 'coach-steel', name: 'steel', team: 'Without a Roof', country: 'CA', ovr: 76, specialty: 'Demo review' },
  { id: 'coach-gum', name: 'GUM', team: 'Lynn Vision', country: 'CN', ovr: 75, specialty: 'Anti-strat preparation' },
  { id: 'coach-azr', name: 'AZR', team: 'FlyQuest', country: 'AU', ovr: 76, specialty: 'Map-control protocols' },
  { id: 'coach-carnage', name: 'Carnage', team: 'The Huns', country: 'MN', ovr: 75, specialty: 'Young-core development' },
  { id: 'coach-chucky', name: 'Chucky', team: 'Legacy', country: 'BR', ovr: 75, specialty: 'Fundamentals and discipline' },
  { id: 'coach-z8z', name: 'z8z', team: 'Rare Atom', country: 'CN', ovr: 74, specialty: 'Structured defaults' },
  { id: 'coach-redka', name: 'Redka', team: 'Chinggis Warriors', country: 'MN', ovr: 74, specialty: 'Trade-heavy defaults' },
  { id: 'coach-jd', name: 'JD', team: 'Rooster', country: 'AU', ovr: 74, specialty: 'Mid-round structure' },
  { id: 'coach-noks', name: 'Noks', team: 'The MongolZ', country: 'MN', ovr: 72, specialty: 'Fundamentals and discipline' },
  // Academy and tier-3 coaches
  { id: 'coach-boll', name: 'Boll', team: 'Phantom Academy', country: 'PL', ovr: 68, specialty: 'Player-led systems' },
  { id: 'coach-tenzki', name: 'TENZKI', team: 'Glitch', country: 'DK', ovr: 68, specialty: 'Mid-round structure' },
  { id: 'coach-pashanoj', name: 'PASHANOJ', team: 'FORZE Reload', country: 'RU', ovr: 68, specialty: 'Defensive anchors' },
  { id: 'coach-fenvicious', name: 'fenvicious', team: 'DONSTU', country: 'RU', ovr: 68, specialty: 'Utility-heavy protocols' },
  { id: 'coach-snatchie', name: 'snatchie', team: 'NAVI Junior', country: 'PL', ovr: 68, specialty: 'Fundamentals and discipline' },
  { id: 'coach-guardian', name: 'GuardiaN', team: 'BC.Game', country: 'SK', ovr: 68, specialty: 'Anchor discipline' },
  { id: 'coach-maniac', name: 'Maniac', team: 'Envy', country: 'CH', ovr: 67, specialty: 'Demo review' },
  { id: 'coach-natu', name: 'natu', team: 'NiP', country: 'FI', ovr: 67, specialty: 'Young-core development' },
  { id: 'coach-friberg', name: 'friberg', team: 'Johnny Speeds', country: 'SE', ovr: 67, specialty: 'Trade-heavy defaults' },
  { id: 'coach-equip', name: 'Equip', team: 'Spectre', country: 'DK', ovr: 66, specialty: 'Broadcast-level prep' },
  { id: 'coach-allu', name: 'allu', team: 'ENCE', country: 'FI', ovr: 66, specialty: 'Map-control protocols' },
  { id: 'coach-hkta', name: 'Hkta', team: 'B8 Academy', country: 'UA', ovr: 66, specialty: 'Fundamentals and discipline' },
  { id: 'coach-nawrot', name: 'nawrot', team: 'Betclic Apogee Esports', country: 'PL', ovr: 66, specialty: 'Default structures' },
  { id: 'coach-bfull', name: 'Bfull', team: 'SINNERS', country: 'CZ', ovr: 64, specialty: 'Anti-strat preparation' },
  { id: 'coach-hawk', name: 'Hawk', team: 'Alliance', country: 'SE', ovr: 64, specialty: 'Aggressive mid-round calls' },
  { id: 'coach-vins', name: 'vinS', team: 'Metizport', country: 'PL', ovr: 63, specialty: 'Fundamentals and discipline' },
  { id: 'coach-whitey', name: 'Whitey', team: 'ENCE', country: 'GB', ovr: 69, specialty: 'Player-led systems' },
  { id: 'coach-rjy', name: 'rjy', team: 'Leo', country: 'UA', ovr: 69, specialty: 'Defensive anchors' },
  { id: 'coach-zeus', name: 'Zeus', team: 'SKYFURY', country: 'UA', ovr: 72, specialty: 'Major-winning preparation' },
  { id: 'coach-wolf', name: 'WOLF', team: 'NT', country: 'UA', ovr: 66, specialty: 'Utility-heavy protocols' },
  { id: 'coach-sagez', name: 'sagez', team: 'BESTIA Academy', country: 'AR', ovr: 63, specialty: 'Aggressive mid-round calls' },
  { id: 'coach-xyp9x', name: 'Xyp9x', team: 'MOUZ', country: 'DK', ovr: 66, specialty: 'Trade-heavy defaults' },
  { id: 'coach-obyj', name: 'Obyj', team: 'Fire Flux', country: 'TR', ovr: 64, specialty: 'Map-control protocols' },
  { id: 'coach-ben1337', name: 'ben1337', team: 'Marsborne', country: 'US', ovr: 62, specialty: 'Demo review' },
  { id: 'coach-carbs', name: 'carbs', team: 'Iowa Stormboar', country: 'US', ovr: 61, specialty: 'Young-core development' },
  // Tier-1 and Tier-2 European coaches (second expansion)
  { id: 'coach-fabre', name: 'Fabre', team: 'Eternal Fire', country: 'TR', ovr: 83, specialty: 'Anti-strat preparation' },
  { id: 'coach-malek', name: 'maLeK', team: 'G2 Esports', country: 'FR', ovr: 82, specialty: 'Structured defaults' },
  { id: 'coach-ave', name: 'ave', team: 'Astralis', country: 'DK', ovr: 81, specialty: 'Utility-heavy protocols' },
  { id: 'coach-gla1ve', name: 'gla1ve', team: '100 Thieves', country: 'DK', ovr: 80, specialty: 'Major-winning preparation' },
  { id: 'coach-b1ggy', name: 'B1GGY', team: 'Team Heretics', country: 'FR', ovr: 78, specialty: 'Mid-round structure' },
  { id: 'coach-casle', name: 'casle', team: 'Fnatic', country: 'DK', ovr: 77, specialty: 'Demo review' },
  { id: 'coach-barbarr', name: 'BARBARR', team: 'Apeks', country: 'SE', ovr: 77, specialty: 'Defensive anchors' },
  { id: 'coach-wasink', name: 'wasiNk', team: 'Envy', country: 'FR', ovr: 77, specialty: 'Trade-heavy defaults' },
  { id: 'coach-niak', name: 'NiaK', team: 'G2 Esports', country: 'FR', ovr: 77, specialty: 'Young-core development' },
  { id: 'coach-toh1o', name: 'ToH1o', team: '500', country: 'BG', ovr: 76, specialty: 'Anchor discipline' },
  { id: 'coach-scrunk', name: 'ScrunK', team: 'BIG', country: 'DE', ovr: 76, specialty: 'Aggressive mid-round calls' },
  { id: 'coach-nasu', name: 'naSu', team: 'HAVU', country: 'FI', ovr: 75, specialty: 'Fundamentals and discipline' },
  { id: 'coach-rytter', name: 'Rytter', team: 'Sashi', country: 'DK', ovr: 74, specialty: 'Map-control protocols' },
  { id: 'coach-chrille', name: 'Chrille', team: 'Johnny Speeds', country: 'SE', ovr: 74, specialty: 'Demo review' },
  { id: 'coach-ozstrik3r', name: 'ozstrik3r', team: 'Vitality Academy', country: 'FR', ovr: 74, specialty: 'Young-core development' },
  // CIS, Ukrainian and Eastern European coaches
  { id: 'coach-balblna', name: 'balblna', team: 'Morningstar', country: 'RU', ovr: 81, specialty: 'Structured defaults' },
  { id: 'coach-problem', name: 'ProbLeM', team: 'Virtus.pro', country: 'RU', ovr: 79, specialty: 'Utility-heavy protocols' },
  { id: 'coach-aim', name: 'AIm', team: 'Nemiga', country: 'BY', ovr: 78, specialty: 'Anti-strat preparation' },
  { id: 'coach-iksou', name: 'iksou', team: 'ARCRED', country: 'RU', ovr: 77, specialty: 'Trade-heavy defaults' },
  { id: 'coach-ami', name: 'ami', team: 'NAVI Junior', country: 'UA', ovr: 77, specialty: 'Young-core development' },
  { id: 'coach-flashie', name: 'flashie', team: 'Team Liquid', country: 'HU', ovr: 76, specialty: 'Fundamentals and discipline' },
  { id: 'coach-cau', name: 'cau', team: 'HOTU', country: 'KZ', ovr: 75, specialty: 'Mid-round structure' },
  { id: 'coach-bullet', name: 'bullet', team: 'Drama Esports', country: 'RU', ovr: 75, specialty: 'Aggressive mid-round calls' },
  { id: 'coach-little', name: 'liTTle', team: 'forZe', country: 'RU', ovr: 75, specialty: 'Defensive anchors' },
  { id: 'coach-maddened', name: 'maddened', team: 'B8', country: 'RU', ovr: 75, specialty: 'Map-control protocols' },
  { id: 'coach-tomkeejs', name: 'tomkeejs', team: 'SINNERS', country: 'CZ', ovr: 75, specialty: 'Demo review' },
  { id: 'coach-mou', name: 'mou', team: 'HOTU', country: 'KZ', ovr: 74, specialty: 'Fundamentals and discipline' },
  { id: 'coach-fierce', name: 'Fierce', team: 'BETBOOM', country: 'RU', ovr: 74, specialty: 'Anchor discipline' },
  { id: 'coach-certus', name: 'Certus', team: 'Team Spirit', country: 'RU', ovr: 73, specialty: 'Trade-heavy defaults' },
  { id: 'coach-emi', name: 'emi', team: 'BC.Game', country: 'RS', ovr: 73, specialty: 'Structured defaults' },
  // North and South American coaches
  { id: 'coach-betinho', name: 'betinho', team: 'paiN', country: 'BR', ovr: 78, specialty: 'Anti-strat preparation' },
  { id: 'coach-pino', name: 'pino', team: 'Isurus', country: 'AR', ovr: 76, specialty: 'Map-control protocols' },
  { id: 'coach-tge', name: 'tge', team: 'BESTIA', country: 'BR', ovr: 76, specialty: 'Defensive anchors' },
  { id: 'coach-cogu', name: 'cogu', team: 'O PLANO', country: 'BR', ovr: 76, specialty: 'Major-winning preparation' },
  { id: 'coach-rugo', name: 'RUGO', team: 'BESTIA', country: 'AR', ovr: 75, specialty: 'Aggressive mid-round calls' },
  { id: 'coach-xp3', name: 'xp3', team: 'Ghost Gaming', country: 'FR', ovr: 75, specialty: 'Demo review' },
  { id: 'coach-turner', name: 'turner', team: 'Galorys', country: 'BR', ovr: 74, specialty: 'Mid-round structure' },
  { id: 'coach-luq', name: 'luq', team: 'Grêmio', country: 'BR', ovr: 74, specialty: 'Young-core development' },
  { id: 'coach-kaos', name: 'Kaos', team: 'Fluxo W7M', country: 'BR', ovr: 74, specialty: 'Utility-heavy protocols' },
  { id: 'coach-semphis', name: 'semphis', team: 'Team Voca', country: 'CA', ovr: 74, specialty: 'Structured defaults' },
  { id: 'coach-warden', name: 'warden', team: 'Complexity', country: 'US', ovr: 74, specialty: 'Anti-strat preparation' },
  { id: 'coach-jnt', name: 'jnt', team: 'Galorys', country: 'BR', ovr: 73, specialty: 'Fundamentals and discipline' },
  { id: 'coach-shakezullah', name: 'Shakezullah', team: 'FlyQuest RED', country: 'US', ovr: 72, specialty: 'Anchor discipline' },
  // Asian, Mongolian and Oceania coaches
  { id: 'coach-zhoking', name: 'zhokiNg', team: 'TYLOO', country: 'CN', ovr: 76, specialty: 'Structured defaults' },
  { id: 'coach-shinobi', name: 'shinobi', team: '5star eSports', country: 'MN', ovr: 74, specialty: 'Trade-heavy defaults' },
  { id: 'coach-splawik', name: 'splawik', team: 'Wildcard', country: 'PL', ovr: 74, specialty: 'Mid-round structure' },
  { id: 'coach-marek', name: 'Marek', team: 'Rare Atom', country: 'TW', ovr: 73, specialty: 'Aggressive mid-round calls' },
  { id: 'coach-anselmo', name: 'aNSeLMO', team: 'The QUBE', country: 'MN', ovr: 68, specialty: 'Fundamentals and discipline' },
  { id: 'coach-rifle', name: 'Rifle', team: 'The MongolZ Academy', country: 'MN', ovr: 68, specialty: 'Young-core development' },
  { id: 'coach-bestrong', name: 'BestronG', team: 'Eruption', country: 'MN', ovr: 70, specialty: 'Fundamentals and discipline' },
  { id: 'coach-danz', name: 'DANZ', team: 'Rooster', country: 'AU', ovr: 69, specialty: 'Demo review' },
  { id: 'coach-bnk3', name: 'bnk3', team: 'Low Cortisol', country: 'BR', ovr: 69, specialty: 'Anchor discipline' },
  { id: 'coach-kingfisher', name: 'kingfisher', team: 'Ground Zero', country: 'AU', ovr: 69, specialty: 'Defensive anchors' },
  // PGL Major Singapore 2026 coaching staff
  { id: 'coach-coolio', name: 'coolio', team: 'FUT Esports', country: 'HU', ovr: 82, specialty: 'Structured defaults' },
  { id: 'coach-box', name: 'boX', team: 'Nemiga', country: 'BY', ovr: 81, specialty: 'Anti-strat preparation' },
  { id: 'coach-tobiz', name: 'TOBIZ', team: 'HEROIC', country: 'DK', ovr: 76, specialty: 'Young-core development' },
  // Women's team coaches
  { id: 'coach-nax', name: 'nax', team: 'MIBR Fe', country: 'BR', ovr: 74, specialty: 'Structured defaults', chemBonus: 2, tacticalBonus: 2 },
  { id: 'coach-serendipity', name: 'Serendipity', team: 'Shimmer', country: 'US', ovr: 72, specialty: 'Structured defaults', chemBonus: 2, tacticalBonus: 1 },
  { id: 'coach-hyskeee', name: 'hyskeee (bubble)', team: 'Clutchain Fe', country: 'BG', ovr: 76, specialty: 'Young-core development', chemBonus: 3, tacticalBonus: 2 },
  { id: 'coach-shakezullah-fe', name: 'Shakezullah', team: 'FlyQuest RED', country: 'US', ovr: 73, specialty: 'Structured defaults', chemBonus: 2, tacticalBonus: 2 },
  { id: 'coach-nanokidz', name: 'nanoKidz', team: 'Souls Heart Esport', country: 'NL', ovr: 68, specialty: 'Fundamentals and discipline', chemBonus: 1, tacticalBonus: 1 },
  { id: 'coach-valkenn', name: 'Valkenn', team: 'NYX', country: 'US', ovr: 69, specialty: 'Structured defaults', chemBonus: 1, tacticalBonus: 1 },
];
const COACHES: CoachCard[] = COACH_SEEDS.map((coach) => ({
  ...coach,
  category: 'coach',
  tier: tierFromOvr(coach.ovr),
  ...coachBonusesFor(coach.ovr),
  ...(typeof coach.chemBonus === 'number' ? { chemBonus: coach.chemBonus } : {}),
  ...(typeof coach.tacticalBonus === 'number' ? { tacticalBonus: coach.tacticalBonus } : {}),
}));
/** Who obtained each coach and when — read by the coach card back. */
const coachPullRegistry: Record<string, { by: string; at: number }> = {};const STARTER_COACH = COACHES[0];
/** One owned coach copy: the catalog coach plus its own instance id. */
type OwnedCoach = CoachCard & { instanceId: string };
const coachCopyId = (coach: CoachCard): string => `${coach.id}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const coachCopy = (coach: CoachCard): OwnedCoach => {
  // Always start from the catalog card so a listed evolved coach cannot keep baked-in stars.
  const base = coachFor(coach.id) ?? coach;
  return {
    ...base,
    instanceId: coachCopyId(base),
    stars: 1,
    ...(coach.packSource ? { packSource: coach.packSource } : {}),
    ...(coach.pulledBy ? { pulledBy: coach.pulledBy } : {}),
    ...(coach.pulledAt ? { pulledAt: coach.pulledAt } : {}),
  };
};
const starterCoachCopy = (): OwnedCoach => coachCopy(STARTER_COACH);
const ELITE_COACHES = COACHES.filter((coach) => !coach.starter);
/** Every collectible card of the full catalog: players and head coaches. */
const catalogPlayerTotal = database.length + HLTV_NUMBER_ONE_CHAMPIONS.length + MAJOR_MVP_CARDS.length + COACHES.length;
const coachFor = (id: string): CoachCard | undefined => COACHES.find((coach) => coach.id === id);
const COACH_MAX_STARS = 5;
/** Team wins required for each evolution step: ★1→2, ★2→3, ★3→4, ★4→5. */
const COACH_EVOLUTION_WINS = [25, 50, 100, 200];
const COACH_EVOLUTION_COINS = [5_000, 12_000, 25_000, 45_000];
const coachStarCount = (stars?: number): number => Math.max(1, Math.min(COACH_MAX_STARS, Math.floor(Number(stars) || 1)));
/** Applies earned coach stars: every star is +1 OVR, +1 chemistry and +1 tactical. */
const coachWithStars = (coach: CoachCard, stars?: number): CoachCard => {
  const level = coachStarCount(stars ?? coach.stars);
  if (level <= 1) return coach.stars === 1 ? coach : { ...coach, stars: 1 };
  const extra = level - 1;
  const ovr = Math.min(99, coach.ovr + extra);
  return { ...coach, stars: level, ovr, chemBonus: coach.chemBonus + extra, tacticalBonus: coach.tacticalBonus + extra, tier: tierFromOvr(ovr) };
};
/**
 * The canonical Team OVR shown on the League Standings and the rival inspect
 * header: the true rounded average of the five displayed cards (level bonus
 * included) plus the chemistry bonus (+1 per 25 chemistry) and the equipped
 * coach's actual TACTICAL stat. It is the same full power the live duel plays
 * with, and a club is never forced to a hardcoded 50 OVR.
 */
const squadTeamOvr = (players: Array<Pick<ClubPreviewPlayer, 'ovr' | 'aim' | 'rfl' | 'sns' | 'clt' | 'level'>>, coachTactical = 0, chemistry = 0): number => {
  if (!players.length) return 0;
  const average = players.reduce((sum, player) => sum + cardPower(player).ovr, 0) / players.length;
  const chemBonus = Math.round(Math.max(0, Math.min(100, Number(chemistry) || 0)) / 25);
  return Math.min(99, Math.round(average) + Math.max(0, Math.floor(Number(coachTactical) || 0)) + chemBonus);
};
/** The equipped coach with its earned stars, resolved from a remote save. */
const remoteCoachFor = (coachId: string, stars?: Record<string, number>): CoachCard =>
  coachWithStars(coachFor(coachId) ?? STARTER_COACH, stars?.[coachId]);
/** Real managers probed for their true rating this session (5-minute cache). */
const remoteOvrCache = new Map<string, { ovr: number; strength: number; lineup: PowerPlayer[]; chemistry: number; coachTactical: number; at: number }>();

/** The club's own five + chemistry + coach, used by the hourly league engine. */
type OwnLineup = { lineup: PowerPlayer[]; chemistry: number; coachTactical: number };

/** The club's own match power, from the one lineup model every other seat uses. */
const ownLineupPower = (own: OwnLineup | undefined): number | null =>
  own && own.lineup.length
    ? lineupPower({ lineup: own.lineup, chemistry: own.chemistry, coachTactical: own.coachTactical }).average
    : null;
const REMOTE_OVR_TTL = 5 * 60000;
/**
 * Reads a real manager's published active five and head coach, so neither the
 * standings nor `Дэлхийн шилдэг клубүүд` ever trusts a stale `squad_ovr` /
 * `team_ovr` column (the old 50 placeholder).
 *
 * `ovr` is the canonical Team OVR (five-card average + coach TACTICAL +
 * chemistry bonus) and `strength` is that same number, exactly like the
 * signed-in club's own value — so the standings, the leaderboard and the duel
 * all show and use one rule.
 */
const resolveRemoteClubRating = async (targetUserId: string): Promise<ClubRating | null> => {
  const cached = remoteOvrCache.get(targetUserId);
  if (cached && Date.now() - cached.at < REMOTE_OVR_TTL) {
    return {
      ovr: cached.ovr,
      strength: cached.strength,
      lineup: cached.lineup,
      chemistry: cached.chemistry,
      coachTactical: cached.coachTactical,
    };
  }
  const preview = await fetchClubPreview(targetUserId);
  if (!preview || !preview.players.length) return null;
  const coach = remoteCoachFor(preview.coachId, preview.coachStars);
  const baseOvr = squadTeamOvr(preview.players, coach.tacticalBonus);
  if (baseOvr <= 0) return null;
  const cards = preview.players.flatMap((player) => {
    const card = cardFromSnapshot({ ...player, id: player.instanceId }, 'rating');
    return card ? [card] : [];
  });
  const chemistry = Math.min(100, calculateChemistry(cards, []) + coach.chemBonus);
  // One canonical number: Team OVR already carries the chemistry bonus.
  const ovr = Math.min(99, baseOvr + Math.round(chemistry / 25));
  const strength = ovr;
  // The rival's published five, chemistry and coach travel with the rating so
  // their league fixtures are weighted by the same lineup model the radar uses.
  const lineup: PowerPlayer[] = preview.players.slice(0, 5).map((player) => ({
    name: player.name,
    role: player.role,
    ovr: player.ovr,
    aim: player.aim,
    rfl: player.rfl,
    sns: player.sns,
    clt: player.clt,
  }));
  const coachTactical = coach.tacticalBonus;
  remoteOvrCache.set(targetUserId, { ovr, strength, lineup, chemistry, coachTactical, at: Date.now() });
  return { ovr, strength, lineup, chemistry, coachTactical };
};
const resolveRemoteTeamOvr = async (targetUserId: string): Promise<number> =>
  (await resolveRemoteClubRating(targetUserId))?.ovr ?? 0;
// The one fixture/standings engine rates every real manager through this.
registerClubRatings(resolveRemoteClubRating);
/** Restores a persisted coach-id → number map (stars or wins). */
const normalizeCoachCounter = (value: unknown, max?: number): Record<string, number> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const entries = Object.entries(value as Record<string, unknown>)
    .filter((entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1]));
  return Object.fromEntries(entries.map(([id, amount]) => [id, Math.max(0, Math.min(max ?? Number.MAX_SAFE_INTEGER, Math.floor(amount)))]));
};
/** Restores the league round keys that already gave the coach a win. */
const normalizeCoachWinKeys = (value: unknown): string[] => Array.isArray(value)
  ? [...new Set(value.filter((key): key is string => typeof key === 'string' && key.length > 0))]
  : [];
/** The next coach star gate; null once the coach is ★5. */
const coachNextStar = (stars?: number): { star: number; wins: number; coins: number; fodder: number } | null => {
  const level = coachStarCount(stars);
  if (level >= COACH_MAX_STARS) return null;
  return { star: level + 1, wins: COACH_EVOLUTION_WINS[level - 1], coins: COACH_EVOLUTION_COINS[level - 1], fodder: level >= 4 ? 2 : 1 };
};
/** Reads saved coach copies and their stars. Old id-only saves become one copy per coach. */
const readOwnedCoaches = (value: unknown, legacyStars?: Record<string, number>): { coaches: OwnedCoach[]; stars: Record<string, number> } => {
  const coaches: OwnedCoach[] = [];
  const stars: Record<string, number> = {};
  const add = (coach: CoachCard, instanceId: string, level: number): void => {
    if (coaches.some((copy) => copy.instanceId === instanceId)) return;
    coaches.push({ ...coach, instanceId });
    stars[instanceId] = coachStarCount(level);
  };
  const withOrigin = (base: CoachCard, record: Partial<OwnedCoach>): CoachCard => ({
    ...base,
    ...(typeof record.packSource === 'string' && record.packSource ? { packSource: record.packSource } : {}),
    ...(typeof record.pulledBy === 'string' && record.pulledBy ? { pulledBy: record.pulledBy } : {}),
    ...(typeof record.pulledAt === 'number' && Number.isFinite(record.pulledAt) && record.pulledAt > 0 ? { pulledAt: record.pulledAt } : {}),
  });
  (Array.isArray(value) ? value : []).forEach((item) => {
    if (typeof item === 'string') {
      const base = coachFor(item);
      if (base) add(base, `${item}-${coaches.length}`, legacyStars?.[item] ?? 1);
      return;
    }
    if (!item || typeof item !== 'object') return;
    const record = item as Partial<OwnedCoach>;
    const base = typeof record.id === 'string' ? coachFor(record.id) : undefined;
    if (!base) return;
    const instanceId = typeof record.instanceId === 'string' && record.instanceId ? record.instanceId : coachCopyId(base);
    add(withOrigin(base, record), instanceId, legacyStars?.[instanceId] ?? record.stars ?? legacyStars?.[base.id] ?? 1);
  });
  if (!coaches.length) coaches.push(starterCoachCopy());
  coaches.forEach((copy) => { stars[copy.instanceId] = coachStarCount(stars[copy.instanceId]); });
  return { coaches, stars };
};
/** Album locks are per copy. Old saves locked coach ids, so the first copy keeps the lock. */
const readCoachLocks = (value: unknown, coaches: OwnedCoach[]): string[] => {
  const ids = Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
  const used = new Set<string>();
  const locks: string[] = [];
  ids.forEach((id) => {
    const copy = coaches.find((coach) => coach.instanceId === id) ?? coaches.find((coach) => coach.id === id);
    if (!copy || used.has(copy.id)) return;
    used.add(copy.id);
    locks.push(copy.instanceId);
  });
  return locks;
};
/** The equipped copy is never an album copy, so the squad always keeps a coach. */
const readEquippedCoach = (value: unknown, coaches: OwnedCoach[], locks: string[], preferredId?: string): string => {
  const usable = (copy?: OwnedCoach): copy is OwnedCoach => Boolean(copy) && !locks.includes(copy!.instanceId);
  const preferred = preferredId ? coaches.find((coach) => coach.id === preferredId) : undefined;
  if (usable(preferred)) return preferred.instanceId;
  const saved = typeof value === 'string' ? coaches.find((coach) => coach.instanceId === value) ?? coaches.find((coach) => coach.id === value) : undefined;
  if (usable(saved)) return saved.instanceId;
  return coaches.find((coach) => !locks.includes(coach.instanceId))?.instanceId ?? coaches[0].instanceId;
};
/** Best star level per coach id, so older clients can still resolve a rival's coach. */
const coachStarsByIdFor = (coaches: OwnedCoach[], stars: Record<string, number>): Record<string, number> => {
  const map: Record<string, number> = {};
  coaches.forEach((coach) => { map[coach.id] = Math.max(map[coach.id] ?? 1, coachStarCount(stars[coach.instanceId])); });
  return map;
};
/** Saves per-copy stars plus the per-coach best, which older builds read. */
const coachStarSave = (coaches: OwnedCoach[], stars: Record<string, number>): Record<string, number> => ({ ...coachStarsByIdFor(coaches, stars), ...stars });
/** Removes one copy per requested coach id, never the equipped or album copy. */
const removeCoachCopies = (coaches: OwnedCoach[], ids: string[], locks: string[], equipped: string): OwnedCoach[] => {
  let list = coaches;
  ids.forEach((id) => {
    const index = list.findIndex((coach) => coach.id === id && coach.instanceId !== equipped && !locks.includes(coach.instanceId));
    if (index >= 0) list = [...list.slice(0, index), ...list.slice(index + 1)];
  });
  return list;
};
const coachSnapshot = (coach: CoachCard): Record<string, unknown> => ({ kind: 'coach', ...coach });
/** Reads a coach listing snapshot and resolves it against the collectible catalog. */
const coachFromSnapshot = (snapshot: unknown): CoachCard | null => {
  if (!snapshot || typeof snapshot !== 'object') return null;
  const raw = snapshot as Record<string, unknown>;
  if (raw.kind !== 'coach') return null;
  return coachFor(typeof raw.id === 'string' ? raw.id : '') ?? null;
};
const isTactic = (value: unknown): value is Tactic => TACTICS.some((item) => item === value);
/** Coaches use the same OVR economy bands and Quick Sell floor as player cards. */
const coachPriceableCard = (coach: CoachCard): PriceableCard => ({ tier: coach.tier, ovr: coach.ovr });
/** Suggested coach price: the middle of the quick-sell-anchored market band, rounded to 50 coins. */
const coachMarketPrice = (coach: CoachCard): number => {
  const band = marketPriceBand(coachPriceableCard(coach));
  const middle = Math.round((band.suggestedMin + band.suggestedMax) / 2 / 50) * 50;
  return Math.max(band.min, Math.min(band.max, middle));
};
/** Instant sale pays exactly what the same OVR player card would pay. */
const coachQuickSellValue = (coach: CoachCard): number => quickSellValue(coachPriceableCard(coach));
const COACH_PACK_DROP_RATE: Record<PackId, number> = { daily: 0.10, starter: 0.10, prime: 0.11, wonderkid: 0.11, legend: 0.12 };
const COACH_PACK_RANGE: Record<PackId, [number, number]> = { daily: [45, 64], starter: [45, 64], prime: [55, 82], wonderkid: [65, 88], legend: [80, 92] };
const rollCoachDrop = (packId: PackId, owned: string[], managerName = 'Manager'): CoachCard | null => {
  if (Math.random() >= COACH_PACK_DROP_RATE[packId]) return null;
  const [min, max] = COACH_PACK_RANGE[packId];
  const inBand = ELITE_COACHES.filter((coach) => coach.ovr >= min && coach.ovr <= max && !owned.includes(coach.id));
  // Budget packs must never fall back to an above-band coach when the band is exhausted.
  const fallback = isFreeOrStarterPack(packId)
    ? ELITE_COACHES.filter((coach) => coach.ovr <= max && !owned.includes(coach.id))
    : ELITE_COACHES.filter((coach) => !owned.includes(coach.id));
  const available = inBand.length ? inBand : fallback;
  if (!available.length) return null;
  const coach = available[Math.floor(Math.random() * available.length)];
  return { ...coach, packSource: PACK_NAMES[packId], pulledBy: managerName || 'Manager', pulledAt: Date.now() };
};
/** Coach portrait; falls back to the plain headphone silhouette like a photo-less player card. */
function CoachPhoto({ coach }: { coach: CoachCard }) {
  const src = coachPortraitFor(coach.name) ?? proPortraitFor(coach.name);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  if (!src || failed) return <PlayerSilhouette />;
  return <img className="coach-portrait-img object-top" src={src} alt="" loading="lazy" onError={() => setFailed(true)} />;
}

type QuizRewardKind = 'coins' | 'pack';
type QuizState = { day: string; completed: boolean; guess: string; correct: boolean; rewardKind: QuizRewardKind; reward: number };
type DailyQuiz = { answer: PlayerCard; options: PlayerCard[]; majors: number; rewardKind: QuizRewardKind; reward: number };
const QUIZ_MAJOR_WINS: Record<string, number> = {
  ZywOo: 2, apEX: 3, flameZ: 2, ropz: 2, device: 4, s1mple: 1, b1t: 1, sh1ro: 1,
  donk: 1, m0NESY: 0, NiKo: 0, FalleN: 2, KSCERATO: 0, Spinx: 1, broky: 1,
  karrigan: 1, rain: 1, Twistzz: 1, Jame: 1, Aleksib: 1, 'huNter-': 0, XANTARES: 0,
  frozen: 0, stavn: 0,
};
const QUIZ_POOL_NAMES = Object.keys(QUIZ_MAJOR_WINS);
const createQuizState = (day: string): QuizState => ({ day, completed: false, guess: '', correct: false, rewardKind: 'coins', reward: 0 });
const restoreQuizState = (value: Partial<QuizState> | undefined, day: string): QuizState => {
  if (!value || value.day !== day) return createQuizState(day);
  return {
    day,
    completed: Boolean(value.completed),
    guess: typeof value.guess === 'string' ? value.guess : '',
    correct: Boolean(value.correct),
    rewardKind: value.rewardKind === 'pack' ? 'pack' : 'coins',
    reward: Math.max(0, Math.floor(Number(value.reward) || 0)),
  };
};
/** Deterministic daily question, so every device sees the same clues and reward. */
const dailyQuizFor = (day: string): DailyQuiz => {
  const pool = QUIZ_POOL_NAMES
    .map((name) => database.find((card) => card.name.toLowerCase() === name.toLowerCase()))
    .filter((card): card is PlayerCard => Boolean(card));
  const seed = hashSeed(`guess-the-pro-${day}`);
  const answer = pool[seed % pool.length] ?? database[0];
  const options = [answer, ...pool.filter((card) => card.id !== answer.id).sort((a, b) => hashSeed(`${day}-${a.id}`) - hashSeed(`${day}-${b.id}`)).slice(0, 3)]
    .sort((a, b) => hashSeed(`${day}-option-${a.id}`) - hashSeed(`${day}-option-${b.id}`));
  return {
    answer,
    options,
    majors: QUIZ_MAJOR_WINS[answer.name] ?? 0,
    rewardKind: seed % 5 === 0 ? 'pack' : 'coins',
    reward: 500 + (seed % 11) * 100,
  };
};

/** The 240 real clubs of the card database, each with its five best players. */
const CLUB_GROUPS: Array<{ name: string; players: PlayerCard[] }> = (() => {
  const groups = new Map<string, PlayerCard[]>();
  database.forEach((card) => { const list = groups.get(card.team); if (list) list.push(card); else groups.set(card.team, [card]); });
  return [...groups.entries()]
    .map(([name, players]) => ({ name, players: [...players].sort((left, right) => right.ovr - left.ovr).slice(0, 5) }))
    .sort((a, b) => a.name.localeCompare(b.name));
})();
const CLUB_COMPLETION_TARGET = 5;
/** 6/6 pays once per club; the extra pack and coins never change competitive OVR. */
const ALBUM_COACH_COIN_BONUS = 1_000;
const ALBUM_TOTAL_CARDS = database.length + COACHES.length;
const ALBUM_MILESTONES: Array<{ target: number; coins: number; pack?: PackId; title?: boolean }> = [
  { target: 100, coins: 5_000, pack: 'prime' },
  { target: 300, coins: 10_000, pack: 'prime' },
  { target: 600, coins: 20_000, pack: 'prime' },
  { target: ALBUM_TOTAL_CARDS, coins: 50_000, pack: 'legend', title: true },
];
const normalizeAlbumMilestoneClaims = (value: unknown): number[] => Array.isArray(value)
  ? [...new Set(value.filter((entry): entry is number => typeof entry === 'number' && ALBUM_MILESTONES.some((item) => item.target === entry)))]
  : [];
const normalizeClubKey = (value: string): string => value.toLowerCase().replace(/^team\s+/, '').replace(/^the\s+/, '').replace(/[^a-z0-9]/g, '');
const CLUB_COACH_ALIASES: Record<string, string> = {
  nip: 'ninjasinpyjamas', faze: 'fazeclan', liquid: 'teamliquid', col: 'complexity', vp: 'virtuspro',
  mouz: 'mouz', spirit: 'teamspirit', vitality: 'teamvitality', navi: 'navi', falcons: 'falcons',
  ence: 'ence', big: 'big', astralis: 'astralis', g2: 'g2esports', '500': '500',
};
/** Finds the club's head coach without assuming the card and club strings match exactly. */
const clubHeadCoach = (clubName: string): CoachCard | undefined => {
  const key = normalizeClubKey(clubName);
  return COACHES.find((coach) => !coach.starter && normalizeClubKey(coach.team) === key)
    ?? COACHES.find((coach) => !coach.starter && CLUB_COACH_ALIASES[normalizeClubKey(coach.team)] === key);
};

/**
 * Applies the monthly HLTV snapshot to the live card database. Pack pools,
 * catalogs and new cards read this same array, so ratings and transfers take
 * effect without a rebuild. The built-in data stays in place if the file is absent.
 *
 * The snapshot may only move a card's OVR and club. Its four stat numbers are
 * never copied: they are rebuilt from the card's role and identity, so a
 * placeholder row can no longer flatten a card to 90/90/90/90. A snapshot with
 * no real HLTV rows (`source: "fallback"`, the usual HTTP 403 answer) is not
 * applied at all — it holds no ratings, and the radar keeps the built-in line.
 */
function applyMonthlyRoster(roster: MonthlyRoster): number {
  const source = String(roster.source ?? '').toLowerCase();
  const matched = Math.max(0, Math.round(Number(roster.hltv?.matched) || 0));
  if (source !== 'hltv' || matched === 0) {
    console.warn(`[roster] ${roster.month}: live HLTV snapshot unavailable (source=${source || 'unknown'}${roster.hltv?.warning ? `, ${roster.hltv.warning}` : ''}). Built-in card ratings and stat lines stay in place.`);
    return 0;
  }
  const byId = new Map(database.map((card) => [card.id, card]));
  const byName = new Map(database.map((card) => [card.name.trim().toLowerCase(), card]));
  const knownTeams = new Set(database.map((card) => card.team));
  const clampStat = (value: number): number => Math.min(99, Math.max(1, Math.round(value)));
  let applied = 0;

  for (const entry of roster.players) {
    // Card ids are positional, so a snapshot row may only touch the player who
    // still holds that seat. A row left over from an older roster (a deduped
    // duplicate or a replaced club member) is stale and must never write its
    // rating, team or stats onto whoever sits in that seat today.
    const byIdCard = entry.id ? byId.get(entry.id) : undefined;
    const name = entry.name.trim().toLowerCase();
    if (entry.id && byIdCard?.name.trim().toLowerCase() !== name) continue;
    const card = byIdCard ?? byName.get(name);
    if (!card) continue;
    const ovr = clampStat(Number(entry.ovr));
    if (!Number.isFinite(ovr)) continue;
    card.ovr = ovr;
    // Role-shaped, deterministic and never flat: the same card keeps the same
    // four numbers until its OVR or role actually changes.
    const stats = roleSubStats(ovr, card.role, card.name);
    card.aim = stats.aim;
    card.rfl = stats.rfl;
    card.sns = stats.sns;
    card.clt = stats.clt;
    if (typeof entry.team === 'string' && knownTeams.has(entry.team)) card.team = entry.team;
    card.tier = tierFromOvr(ovr);
    card.rarity = rarityForOvr(ovr);
    card.oneOfOne = false;
    card.serial = undefined;
    card.portrait = proPortraitFor(card.name) ?? card.portrait;
    applied += 1;
  }

  // Rebuild the club index so transfers show up in Teams and badge progress.
  const groups = new Map<string, PlayerCard[]>();
  database.forEach((card) => {
    const list = groups.get(card.team);
    if (list) list.push(card); else groups.set(card.team, [card]);
  });
  CLUB_GROUPS.splice(0, CLUB_GROUPS.length, ...[...groups.entries()]
    .map(([name, players]) => ({ name, players }))
    .sort((left, right) => left.name.localeCompare(right.name)));

  return applied;
}

/** The saved role of a MY PRO card; an unknown role falls back to Rifler. */
const myProRoleFor = (card: OwnedCard): Role => (roles.includes(card.role) ? card.role : 'Rifler');
/**
 * One-time repair for the deleted Entry → IGL override: a save made while it was
 * live holds IGL on that card. Restore the Entry the manager actually created.
 */
const MY_PRO_ROLE_REPAIR = { name: 'iunique', saved: 'IGL' as Role, created: 'Entry' as Role };
const repairedMyProRole = (card: OwnedCard, role: Role): Role => {
  const key = card.name.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  return key === MY_PRO_ROLE_REPAIR.name && role === MY_PRO_ROLE_REPAIR.saved ? MY_PRO_ROLE_REPAIR.created : role;
};
/** Keeps owned base cards on the latest synced ratings and team; no variant survives. */
const normalizeMyProCard = (card: OwnedCard): OwnedCard => {
  const role = repairedMyProRole(card, myProRoleFor(card));
  const xp = Math.max(0, Math.floor(Number(card.myProXp ?? card.xp) || 0));
  const rank = myProRankForXp(xp);
  const { variant: _legacyVariant, era: _legacyEra, ...rest } = card as OwnedCard & { variant?: unknown; era?: unknown };
  const counters = {
    wins: cardWins(card.wins),
    kills: cardKills(card.kills),
    myProClutches: Math.max(0, Math.floor(Number(card.myProClutches) || 0)),
    myProPicks: Math.max(0, Math.floor(Number(card.myProPicks) || 0)),
  };
  const ovr = 50 + rank;
  const myProSerial = 'MY PRO';
  return {
    ...rest,
    ...counters,
    role,
    myPro: true,
    myProXp: xp,
    myProDrill: myProDrillFor(card),
    myProTraits: [...new Set([...(Array.isArray(card.myProTraits) ? card.myProTraits : []), ...myProTraitsFor(counters)])],
    level: 1,
    ovr,
    ...myProStatsFor(role, rank),
    tier: cardTagFor(ovr).name,
    serial: myProSerial,
    // A MY PRO card takes its tag from the rating it grows into.
    rarity: undefined,
    oneOfOne: false,
    portrait: undefined,
    // A club-created card is certified as such, never as a legacy pack pull.
    packSource: MY_PRO_PACK_SOURCE,
  };
};
/** Keep exactly one MY PRO card, preferring the dedicated save slot over `owned`. */
const withMyProCards = (cards: OwnedCard[], saved?: OwnedCard | null): OwnedCard[] => {
  const source = saved?.myPro ? saved : cards.find((card) => card.myPro);
  const regular = cards.filter((card) => !card.myPro);
  return source?.myPro ? [...regular, normalizeMyProCard(source)] : regular;
};

/**
 * Rebuilds a stored card against the current rules: the tier, rarity and serial
 * come from its OVR, legacy special editions and variants collapse back to the
 * catalog base card, and an existing serial keeps its number while moving to
 * the new print run format (85–89 /149, 90–92 /99, 93–94 /75, 95–96 /25,
 * 1 OF 1). A Standard card with no serial stays unnumbered.
 */
const refreshOwnedCardRules = (card: OwnedCard): OwnedCard => {
  if (card.myPro) return normalizeMyProCard(card);
  const { variant: _legacyVariant, era: _legacyEra, ...rest } = card as OwnedCard & { variant?: unknown; era?: unknown };
  // ANa was a Nigma Galaxy row before she became the 1 OF 1 HLTV #1 champion:
  // move the saved copy to the champion card and keep its instance, level, XP
  // and career counters untouched.
  // A Major MVP collection card keeps its own identity even when a regular
  // catalog card shares the player's name (donk, ZywOo, device, ...).
  if (isMajorMvpCard(card)) {
    const entry = majorMvpById(card.id)
      ?? MAJOR_MVP_CARDS.find((item) => item.player.trim().toLowerCase() === card.name.trim().toLowerCase() && item.tournament === card.tournament)
      ?? majorMvpByName(card.name);
    if (entry) {
      const base = majorMvpBaseCard(entry);
      return {
        ...rest,
        ...base,
        serial: normalizeMajorMvpSerial(card.serial),
        oneOfOne: false,
        tier: base.tier,
        rarity: base.rarity,
      } as OwnedCard;
    }
  }
  const legacyPatch = legacyNigmaCardPatch(card.name);
  // A plain ANa pulled from a pack is just that card: never upgrade a fresh
  // pack pull into the 1 OF 1 champion. Only a saved legacy copy migrates.
  const isFreshPackPull = Boolean(card.packSource) && card.packSource !== LEGACY_PULL_SOURCE;
  if (legacyPatch?.oneOfOne && !isFreshPackPull) {
    return {
      ...rest,
      ...legacyPatch,
      tier: '1 of 1',
      rarity: '1 of 1',
      serial: '1 OF 1',
      oneOfOne: true,
      champion: 'HLTV #1',
    } as OwnedCard;
  }
  const serialSeed = card.instanceId || `${card.id}-${card.name}-${card.pulledAt ?? 0}`;
  // The seven champion 1 OF 1 cards are the only 99 OVR editions that survive.
  if (card.oneOfOne || card.serial === '1 OF 1' || card.rarity === '1 of 1') {
    return {
      ...rest,
      tier: '1 of 1',
      rarity: '1 of 1',
      ovr: 99,
      serial: '1 OF 1',
      oneOfOne: true,
    };
  }
  if (card.starter) {
    const tag = cardTagFor(card.ovr);
    return {
      ...rest,
      tier: tag.name,
      rarity: tag.name,
      serial: undefined,
      oneOfOne: false,
    };
  }
  // The player is the identity, never the row number: database ids are row
  // positions, so a later roster edit can move a saved id onto a different
  // player. Follow the name to the one real card of him instead.
  const base = canonicalCardFor(card.name)
    ?? database.find((item) => item.id === card.id && playerNameKey(item.name) === playerNameKey(card.name));
  const ovr = base ? base.ovr : card.ovr;
  const tag = cardTagFor(ovr);
  const shared = {
    ...rest,
    tier: tag.name,
    rarity: tag.name,
    serial: normalizeSerialForOvr(ovr, card.serial, serialSeed),
    oneOfOne: false,
  };
  if (!base) {
    // A retired player (for example vilga from the old Nigma Galaxy lineup) is
    // no longer in the catalog. Keep the saved card, but give it a stable
    // non-catalog id so old row-number ids cannot collide with another card.
    const slug = playerNameKey(card.name).replace(/[^a-z0-9]+/g, '-') || 'card';
    return {
      ...shared,
      id: `legacy-${slug}`,
      ...roleSubStats(ovr, card.role, card.name),
    };
  }
  return {
    ...shared,
    id: base.id,
    name: base.name,
    team: base.team,
    country: base.country,
    role: base.role,
    category: base.category,
    ovr: base.ovr,
    aim: base.aim,
    rfl: base.rfl,
    sns: base.sns,
    clt: base.clt,
    portrait: base.portrait,
  };
};
/** Restores a saved card, preferring the current pro portrait over any old snapshot image. */
const refreshOwnedCard = (card: OwnedCard): OwnedCard => {
  const rebuilt = refreshOwnedCardRules(card);
  if (rebuilt.myPro) return rebuilt;
  const portrait = proPortraitFor(card.name);
  return portrait && rebuilt.portrait !== portrait ? { ...rebuilt, portrait } : rebuilt;
};

/**
 * Card certificate: origin metadata travels with the card, so a card traded on
 * the market still shows who first pulled it.
 */
const LEGACY_PULL_SOURCE = 'Legacy club pull';
/** MY PRO cards are club-made, so their certificate never claims a pack pull. */
const MY_PRO_PACK_SOURCE = 'MY PRO - CREATED AT LV 5';
const withCardOrigin = (card: OwnedCard, puller: string, packSource: string, pulledAt = Date.now()): OwnedCard => ({
  ...card,
  pulledBy: card.pulledBy || puller || 'Manager',
  pulledAt: card.pulledAt && card.pulledAt > 0 ? card.pulledAt : pulledAt,
  packSource: card.packSource || packSource,
  matches: Math.max(cardWins(card.wins), Math.floor(Number(card.matches) || 0)),
  mvps: Math.max(0, Math.floor(Number(card.mvps) || 0)),
});
/** Older saves have no origin: stamp the current manager and date once so the back is never blank. */
const backfillCardOrigins = (cards: OwnedCard[], puller: string, fallbackAt: number): OwnedCard[] =>
  cards.map((card) => withCardOrigin(card, puller, LEGACY_PULL_SOURCE, fallbackAt));

/** Builds the permanent 50 OVR MY PRO card for a manager; used at creation and for a fresh Season 1 club. */
const createMyProCard = (input: { userId: string; name: string; country: string; role: Role; style: Avatar; club: string; crest: EmblemId }): OwnedCard => {
  const role = roles.includes(input.role) ? input.role : 'Rifler';
  return {
    id: `my-pro-${input.userId}`,
    instanceId: `my-pro-${input.userId}`,
    name: input.name,
    team: input.club,
    country: input.country.trim().toUpperCase().slice(0, 2) || 'MN',
    role,
    tier: cardTagFor(50).name,
    ovr: 50,
    ...myProStatsFor(role, 0),
    // A MY PRO card takes its tag from the rating it grows into.
    rarity: undefined,
    serial: 'MY PRO',
    level: 1,
    myPro: true,
    myProXp: 0,
    myProStyle: input.style,
    myProClub: input.club,
    myProCrest: input.crest,
    packSource: MY_PRO_PACK_SOURCE,
    myProDrill: myProDrillFor({ myProDrill: undefined }),
    myProClutches: 0,
    myProPicks: 0,
    myProTraits: [],
  };
};
/** Bronze starters show 40–46 OVR: a 39–45 base plus the ★1 level bonus. */
const STARTER_OVR_MIN = 39;
const STARTER_OVR_MAX = 45;
const starterOvr = (): number => STARTER_OVR_MIN + Math.floor(Math.random() * (STARTER_OVR_MAX - STARTER_OVR_MIN + 1));
const createStarterCard = (role: Role): OwnedCard => {
  const common = database.filter((card) => card.tier === 'Common');
  const rolePool = common.filter((card) => card.role === role);
  const card = (rolePool.length ? rolePool : common)[Math.floor(Math.random() * (rolePool.length || common.length))] ?? database[0];
  const ovr = starterOvr();
  const tag = cardTagFor(ovr);
  // The role is stamped explicitly, so a thin academy pool can never hand back
  // a card for a different slot than the one being filled.
  return {
    ...card,
    role,
    ...roleSubStats(ovr, role, card.name),
    ovr,
    tier: tag.name,
    rarity: tag.name,
    serial: undefined,
    oneOfOne: false,
    portrait: proPortraitFor(card.name),
    instanceId: `starter-${randomId()}-${card.id}`,
    level: 1,
    starter: true,
    packSource: 'Starter pack',
  };
};
const createStarterCards = (wantedRoles: Role[] = roles): OwnedCard[] => wantedRoles.map(createStarterCard);
/**
 * Every club must be able to field all five roles. Cards already in the club
 * are returned untouched; only a role with no owned card receives a Bronze
 * 40–46 OVR starter, so no inventory is ever deleted or overwritten.
 */
const withStarterRoles = (cards: OwnedCard[]): OwnedCard[] => {
  const missing = roles.filter((role) => !cards.some((card) => card.role === role));
  return missing.length ? [...cards, ...createStarterCards(missing)] : cards;
};
/** Fills only empty or stale lineup slots, so a manager's own choices always win. */
const fillMissingSquad = (squad: Record<Role, string>, cards: OwnedCard[], locks: AlbumLocks): Record<Role, string> => {
  const locked = new Set(Object.values(locks));
  const held = new Set(cards.map((card) => card.instanceId));
  const next = { ...squad };
  // A card whose role changed leaves the slot it no longer fills, but only when
  // its own slot is still free: no other starter moves or loses his role.
  roles.forEach((slot) => {
    const card = cards.find((item) => item.instanceId === next[slot]);
    if (!card || card.role === slot || next[card.role]) return;
    next[card.role] = card.instanceId;
    next[slot] = '';
  });
  roles.forEach((role) => {
    if (next[role] && held.has(next[role]) && !locked.has(next[role])) return;
    // A card already starting in another slot never fills a second slot.
    const taken = new Set(Object.values(next).filter(Boolean));
    const pool = cards.filter((card) => card.role === role && !locked.has(card.instanceId) && !taken.has(card.instanceId));
    if (!pool.length) { next[role] = ''; return; }
    next[role] = pool.reduce((best, card) => cardPower(card).ovr > cardPower(best).ovr ? card : best, pool[0]).instanceId;
  });
  return next;
};
const createProfile = (): Profile => ({ nickname: '', teamName: '', avatar: 'falcon', perk: 'Tactical Genius', emblem: 'shield', accent: DEFAULT_ACCENT });
/** A new manager must enter both names; default placeholder names never enter a league. */
const IDENTITY_PLACEHOLDER = /^(your club|таны клуб|new manager|manager|new club)$/i;
const profileConfirmed = (profile: { nickname?: string; teamName?: string } | null | undefined): boolean => {
  const nickname = (profile?.nickname ?? '').trim();
  const teamName = (profile?.teamName ?? '').trim();
  return Boolean(nickname && teamName && !IDENTITY_PLACEHOLDER.test(nickname) && !IDENTITY_PLACEHOLDER.test(teamName));
};
const randomId = (): string => Math.random().toString(36).slice(2, 10);
/**
 * One-time Season 1 make-good for the manager's own club. The seven cards from
 * the club's lost pull list are added back when the save does not hold them.
 * Nothing is removed: an owned card always wins, and every other club keeps its
 * collection exactly as it is.
 */
const RESTORE_CLUB_KEY = 'monque';
const RESTORE_PULL_NAMES = ['nafany', 'b1st', 'susp', 'ropz', 'SHOCK', 'jottAAA', 'CYPHER'];
const withRestoredPulls = (cards: OwnedCard[], clubName?: string, puller?: string): OwnedCard[] => {
  if (playerNameKey(clubName ?? '') !== RESTORE_CLUB_KEY) return cards;
  const held = new Set(cards.map((card) => playerNameKey(card.name)));
  const pulledAt = Date.now();
  const restored = RESTORE_PULL_NAMES
    .filter((name) => !held.has(playerNameKey(name)))
    .flatMap((name) => {
      const base = canonicalCardFor(name);
      if (!base) return [];
      const card: OwnedCard = { ...base, instanceId: `${randomId()}-${base.id}`, level: 1, xp: 0, kills: 0, wins: 0 };
      return [withCardOrigin(card, puller || 'Manager', 'Season 1 restore', pulledAt)];
    });
  return restored.length ? [...cards, ...restored] : cards;
};
/**
 * Real pull dates of the seven restored cards. The feed keeps the newest on the
 * left, so the rightmost card is the oldest: Dec 1, 4, 6, then the rest on Dec 10.
 * Only cards that carry the restore certificate are touched.
 */
const RESTORE_PULLED_AT: Record<string, number> = {
  cypher: Date.parse('2026-12-01T20:00:00+08:00'),
  shock: Date.parse('2026-12-04T20:00:00+08:00'),
  jottaaa: Date.parse('2026-12-06T20:00:00+08:00'),
  ropz: Date.parse('2026-12-06T20:00:00+08:00'),
  susp: Date.parse('2026-12-10T22:50:00+08:00'),
  b1st: Date.parse('2026-12-10T22:50:00+08:00'),
  nafany: Date.parse('2026-12-10T22:50:00+08:00'),
};
const withRestoredPullDates = (cards: OwnedCard[]): OwnedCard[] => cards.map((card) => {
  if (card.packSource !== 'Season 1 restore') return card;
  const at = RESTORE_PULLED_AT[playerNameKey(card.name)];
  return at && card.pulledAt !== at ? { ...card, pulledAt: at } : card;
});
/** Rebuilds an owned card from a market listing snapshot, with a fresh instance id. */
const cardFromSnapshot = (snapshot: Record<string, unknown>, prefix: string): OwnedCard | null => {
  const id = typeof snapshot.id === 'string' ? snapshot.id : '';
  const name = typeof snapshot.name === 'string' ? snapshot.name : '';
  const role = typeof snapshot.role === 'string' && roles.includes(snapshot.role as Role) ? snapshot.role as Role : null;
  if (!id || !name || !role) return null;
  const stat = (value: unknown, fallback: number): number => Math.min(99, Math.max(1, Math.round(Number(value) || fallback)));
  const ovr = stat(snapshot.ovr, 60);
  const myPro = Boolean(snapshot.myPro) || snapshot.serial === 'MY PRO';
  const oneOfOne = !myPro && (Boolean(snapshot.oneOfOne) || snapshot.serial === '1 OF 1' || snapshot.rarity === '1 of 1');
  const mvpEntry = isMajorMvpId(id) || snapshot.majorMvp === true
    ? majorMvpById(id) ?? majorMvpByName(name)
    : majorMvpByName(name) && snapshot.tournament === majorMvpByName(name)?.tournament ? majorMvpByName(name) : undefined;
  const mvpBase = mvpEntry ? majorMvpBaseCard(mvpEntry) : undefined;
  const tag = cardTagFor(mvpBase ? mvpBase.ovr : ovr);
  const serialSeed = typeof snapshot.instanceId === 'string' && snapshot.instanceId ? snapshot.instanceId : `${id}-${name}`;
  return {
    id: mvpBase ? mvpBase.id : id, name: mvpBase ? mvpBase.name : name, team: mvpBase ? mvpBase.team : typeof snapshot.team === 'string' ? snapshot.team : 'Free agent', country: mvpBase ? mvpBase.country : typeof snapshot.country === 'string' ? snapshot.country : '',
    role: mvpBase ? mvpBase.role : role, tier: oneOfOne ? '1 of 1' : mvpBase ? mvpBase.tier : myPro ? cardTagForCard({ ovr, myPro: true }).name : tag.name, ovr: mvpBase ? mvpBase.ovr : ovr, aim: mvpBase ? mvpBase.aim : stat(snapshot.aim, ovr), rfl: mvpBase ? mvpBase.rfl : stat(snapshot.rfl, ovr), sns: mvpBase ? mvpBase.sns : stat(snapshot.sns, ovr), clt: mvpBase ? mvpBase.clt : stat(snapshot.clt, ovr),
    portrait: proPortraitFor(mvpBase ? mvpBase.name : name) ?? (typeof snapshot.portrait === 'string' ? snapshot.portrait : undefined),
    serial: myPro ? 'MY PRO' : oneOfOne ? '1 OF 1' : mvpBase ? normalizeMajorMvpSerial(typeof snapshot.serial === 'string' ? snapshot.serial : undefined) : normalizeSerialForOvr(ovr, typeof snapshot.serial === 'string' ? snapshot.serial : undefined, serialSeed),
    rarity: myPro ? undefined : oneOfOne ? '1 of 1' : mvpBase ? mvpBase.rarity : tag.name,
    oneOfOne,
    myPro,
    ...(mvpBase ? { majorMvp: true, tournament: mvpBase.tournament, majorStats: mvpBase.majorStats, majorMvpRole: mvpBase.majorMvpRole, maxSupply: mvpBase.maxSupply } : {}),
    myProXp: myPro ? Math.max(0, Math.floor(Number(snapshot.myProXp) || 0)) : undefined,
    myProStyle: typeof snapshot.myProStyle === 'string' ? snapshot.myProStyle as Avatar : undefined,
    myProClub: typeof snapshot.myProClub === 'string' ? snapshot.myProClub : undefined,
    myProCrest: typeof snapshot.myProCrest === 'string' ? snapshot.myProCrest as EmblemId : undefined,
    myProPhoto: typeof snapshot.myProPhoto === 'string' && snapshot.myProPhoto.startsWith('data:image/') ? snapshot.myProPhoto : undefined,
    instanceId: `${prefix}-${randomId()}-${id}`, level: cardLevel(Number(snapshot.level)), xp: cardXp(Number(snapshot.xp)),
    kills: cardKills(Number(snapshot.kills)), wins: cardWins(Number(snapshot.wins)),
    matches: Math.max(0, Math.floor(Number(snapshot.matches) || 0)),
    mvps: Math.max(0, Math.floor(Number(snapshot.mvps) || 0)),
    // The buyer keeps the seller's certificate: first puller and pull date survive the trade.
    pulledBy: typeof snapshot.pulledBy === 'string' ? snapshot.pulledBy : undefined,
    pulledAt: Number.isFinite(Number(snapshot.pulledAt)) && Number(snapshot.pulledAt) > 0 ? Number(snapshot.pulledAt) : undefined,
    packSource: typeof snapshot.packSource === 'string' ? snapshot.packSource : undefined,
  };
};

const MANAGER_MAX_LEVEL = 50;
/**
 * Early levels are deliberately short, so LV 5 (the MY PRO unlock) is a
 * comfortable first-day goal: 400 + 500 + 600 + 800 = 2,300 XP to reach it.
 * From LV 5 onwards the curve settles back to a flat 1,000 XP per level.
 */
const EARLY_LEVEL_XP = [400, 500, 600, 800];
const STANDARD_LEVEL_XP = 1000;
const levelUpCost = (level: number): number => EARLY_LEVEL_XP[level - 1] ?? STANDARD_LEVEL_XP;
/** Manager XP paid out by the core loops. */
const MANAGER_XP = { leagueWin: 80, leagueDraw: 60, leagueLoss: 40, scrimWin: 100, scrimLoss: 50, albumLock: 30, albumTeam: 250, tradeUp: 60 } as const;
const PACK_XP: Record<PackId, number> = { daily: 40, starter: 75, prime: 75, wonderkid: 150, legend: 150 };
const STORE_DISCOUNT_LEVEL = 10;
const STORE_DISCOUNT_DEEP_LEVEL = 35;
const STORE_DISCOUNT = 0.15;
const STORE_DISCOUNT_DEEP = 0.25;
const levelReward = (level: number): number => 500 + Math.round(level * 150);
const storeDiscount = (level: number): number => level >= STORE_DISCOUNT_DEEP_LEVEL ? STORE_DISCOUNT_DEEP : level >= STORE_DISCOUNT_LEVEL ? STORE_DISCOUNT : 0;
const storeDiscountLabel = (level: number): string => `${Math.round(storeDiscount(level) * 100)}%`;
const PITY_LIMIT = 30;
const PITY_STORAGE_KEY = 'cs2-packs-without-icon';
const SAVE_KEY = 'cs2-ultimate-team-save';
/**
 * Season 1 goes live at midnight Ulaanbaatar time (UTC+8). Everything before it
 * is the Beta: the first clean launch wipes that legacy account data once, then
 * Season 2 and every later season only reset division standings.
 */
/**
 * Season 1 goes live at this instant. Move the start without a code change:
 * set VITE_SEASON_ONE_LAUNCH_AT to an ISO date in the deployment environment.
 */
const SEASON_1_LAUNCH_AT = (() => {
  const configured = Date.parse(String(import.meta.env.VITE_SEASON_ONE_LAUNCH_AT ?? ''));
  return Number.isFinite(configured) ? configured : Date.parse('2026-12-01T00:00:00+08:00');
})();
const SEASON_1 = 1;
const SEASON_START_COINS = 300;
const seasonOneIsLive = (now = Date.now()): boolean => now >= SEASON_1_LAUNCH_AT;
/** Browser-cached league table, versioned so a stale snapshot is dropped once. */
const LEAGUE_CACHE_KEY = 'cs2-league-table-cache';
const LEAGUE_CACHE_VERSION = 4;
/**
 * Purges the browser's cached league table on boot.
 *
 * `league_standings` in Supabase is the only canonical table now, so a cached
 * W/D/L snapshot must never render beside it — that is what made a stale
 * `MonQue 12/0/2` flash before the shared table arrived. Standalone cache keys
 * from earlier builds are deleted, and this account's marker reports whether the
 * table stored in its save predates the current engine.
 */
const purgeLeagueCache = (userId: string, now = Date.now()): boolean => {
  const marker = `${LEAGUE_CACHE_KEY}:${userId}`;
  const today = leagueDayKey(now);
  let stale = true;
  try {
    const raw = localStorage.getItem(marker);
    const stamp = raw ? JSON.parse(raw) as { version?: number; dayKey?: string } | null : null;
    stale = stamp?.version !== LEAGUE_CACHE_VERSION || stamp?.dayKey !== today;
    for (let index = localStorage.length - 1; index >= 0; index -= 1) {
      const key = localStorage.key(index);
      if (!key || key === marker || key === SAVE_KEY || key.startsWith(`${SAVE_KEY}:`)) continue;
      if (/league[-_]?(standings|table|cache)/i.test(key)) localStorage.removeItem(key);
    }
    localStorage.setItem(marker, JSON.stringify({ version: LEAGUE_CACHE_VERSION, dayKey: today }));
  } catch { /* storage unavailable */ }
  return stale;
};
/**
 * Rebuilds a saved division's cached table with the current OVR-weighted engine
 * for the exact elapsed :30 rounds. Seats, cards, OVR and the league clock are
 * kept, so no round is replayed and no coin is re-awarded.
 */
const rebuildLeagueCache = (league: LeagueState, now = Date.now()): LeagueState => {
  const sameDay = league.dayKey === leagueDayKey(now);
  const round = sameDay ? leagueRoundsElapsed(now) : 0;
  const joinRound = sameDay ? Math.max(0, Math.min(SLOTS_PER_DAY, league.joinRound ?? 0)) : 0;
  // A mid-day joiner only counts from its joinRound. Passing 0 here replayed the
  // whole day for the new club and wrote those fake wins into the cloud mirror.
  const fromRound = Math.min(round, joinRound);
  const teams = simulateLeagueTable(league.teams, round, league.dayKey ?? leagueDayKey(now), league.division, league.season, undefined, undefined, fromRound);
  return { ...league, teams };
};
/** Beta managers started with 2,500 coins; every Season 1+ club starts at 300. */
const startingCoins = (now = Date.now()): number => (seasonOneIsLive(now) ? SEASON_START_COINS : 2500);
/**
 * A fresh Season 1 table: Division 1 Bronze, every seat on 0/0 and the clock
 * parked at 00:00. advanceLeague then replays every :30 round already passed
 * today, so a table opened at 01:40 shows the 00:30 and 01:30 rounds instead of
 * sitting on 0/0 until the next slot.
 */
const createSeasonOneLeague = (trophies: LeagueTrophy[] = []): LeagueState => {
  const league = createSeason(0, SEASON_1, trophies);
  const now = Date.now();
  // A new club starts 0-0 and counts only from the next :30 match. Earlier
  // rounds of the day are never caught up or paid to this club.
  const joinRound = joinLeagueRound(now);
  return {
    ...league,
    slot: joinRound,
    matchday: joinRound,
    joinRound,
    teams: league.teams.map((team) => ({ ...team, kind: team.kind ?? (team.id === 'user' ? 'player' : 'bot'), played: 0, wins: 0, losses: 0, draws: 0, roundDiff: 0, points: 0, form: [] })),
    lastSlotAt: joinRound > 0 ? slotStartOfDay(dayStartOf(now), joinRound - 1) : dayStartOf(now),
    dayKey: dayKeyOf(now),
    dayResult: null,
    movementNotice: null,
  };
};
/**
 * Repairs a Season 1 table whose clock was parked after midnight while no round
 * was recorded yet (a late first login, or a club created mid-day). Rewinding
 * the untouched clock to 00:00 lets the regular catch-up loop fill the :30
 * rounds that already passed, so the table cannot stay at 0/0 all day.
 */
const repairSeasonOneClock = (league: LeagueState, now = Date.now()): LeagueState => {
  const midnight = dayStartOf(now);
  if (league.dayKey !== dayKeyOf(now) || (league.slot ?? 0) > 0) return league;
  return (Number(league.lastSlotAt) || 0) > midnight ? { ...league, lastSlotAt: midnight } : league;
};
/**
 * The one-time Season 1 launch reset: every Beta account keeps its identity (and
 * earns the 🧪 BETA TESTER title), its cards and its collection progress, while
 * coins, LV, the Division 1 table, market listings, trades, career stats and
 * trophy history start clean. Missing lineup roles receive a Bronze starter.
 */
const seasonOneSave = (source: Partial<SaveData>): SaveData => {
  const owned = withStarterRoles((Array.isArray(source.owned) ? source.owned : [])
    .filter((card): card is OwnedCard => Boolean(card) && typeof (card as OwnedCard).instanceId === 'string')
    .map((card) => refreshOwnedCard({ ...card, level: cardLevel(card.level) })));
  const albumLocks = sanitizeAlbumLocks(source.albumLocks, owned);
  return {
    profile: { ...(source.profile ?? createProfile()), title: BETA_TESTER_TITLE },
    coins: SEASON_START_COINS,
    owned,
    squad: fillMissingSquad(sanitizeSquad(source.squad, albumLocks), owned, albumLocks),
    albumLocks,
    albumBonusClubs: Array.isArray(source.albumBonusClubs) ? source.albumBonusClubs.filter((club): club is string => typeof club === 'string') : [],
    albumCoachBonusClubs: Array.isArray(source.albumCoachBonusClubs) ? source.albumCoachBonusClubs.filter((club): club is string => typeof club === 'string') : [],
    albumMilestoneClaims: normalizeAlbumMilestoneClaims(source.albumMilestoneClaims),
    freePacks: [],
    coachCard: STARTER_COACH_ID,
    ownedCoaches: [STARTER_COACH_ID],
    coachStars: {},
    coachWins: {},
    coachWinLeagueKeys: [],
    cardLeagueKeys: [],
    tactic: 'Balanced',
    page: 'squad',
    newCardIds: [],
    managerXp: 0,
    league: createSeasonOneLeague(),
    dailyClaimAt: 0,
    rewardedLevel: 1,
    lastActiveAt: Date.now(),
    quests: createQuestState(),
    dailyQuiz: createQuizState(dayKeyOf(Date.now())),
    claimedClubs: [],
    career: createCareer(),
    myProCard: owned.find((card) => card.myPro) ?? null,
    seasonZero: true,
    seasonEpoch: SEASON_1,
    streak: createStreak(),
    achievements: { ...createAchievements(), betaTester: true },
    marketListings: [],
    savedAt: Date.now(),
  };
};
/** Old saves started at Season 01; move them to Season 00 exactly once. */
const normalizeSavedSeason = (season: number, alreadyMigrated: boolean): number => {
  const value = Math.max(0, Math.floor(Number(season) || 0));
  return alreadyMigrated ? value : value === 1 ? 0 : value;
};
const readIconPity = (): number => {
  try {
    const raw = Number(localStorage.getItem(PITY_STORAGE_KEY));
    return Number.isFinite(raw) ? Math.min(PITY_LIMIT, Math.max(0, Math.floor(raw))) : 0;
  } catch { return 0; }
};

const levelFloorXp = (level: number): number => {
  const target = Math.max(1, Math.min(MANAGER_MAX_LEVEL, Math.floor(level) || 1));
  let total = 0;
  for (let step = 1; step < target; step += 1) total += levelUpCost(step);
  return total;
};
const managerLevel = (xp: number): number => {
  let remaining = Math.max(0, Math.floor(Number(xp) || 0));
  let level = 1;
  while (level < MANAGER_MAX_LEVEL && remaining >= levelUpCost(level)) {
    remaining -= levelUpCost(level);
    level += 1;
  }
  return level;
};
const levelProgress = (xp: number): number => {
  const level = managerLevel(xp);
  if (level >= MANAGER_MAX_LEVEL) return 100;
  const earned = Math.max(0, xp) - levelFloorXp(level);
  return Math.max(0, Math.min(100, (earned / levelUpCost(level)) * 100));
};
const levelXpInto = (xp: number): number => Math.max(0, Math.max(0, xp) - levelFloorXp(managerLevel(xp)));
const levelXpNeeded = (xp: number): number => levelUpCost(managerLevel(xp));
/**
 * One-time Season 1 make-good for the manager's own club. The launch reset took
 * the manager level, the MY PRO rank and the coach. Raise the manager back to
 * LV 15, put the club's MY PRO card at rank 10 (60 OVR) and give coolio back as
 * the active coach. A value that is already higher is never lowered.
 */
const RESTORE_COACH_ID = 'coach-coolio';
const RESTORE_MANAGER_LEVEL = 15;
const RESTORE_MANAGER_XP = levelFloorXp(RESTORE_MANAGER_LEVEL);
const RESTORE_MY_PRO_RANK = 10;
const RESTORE_MY_PRO_XP = Array.from({ length: RESTORE_MY_PRO_RANK }, (_, index) => myProRankCost(index + 1)).reduce((sum, cost) => sum + cost, 0);
const withRestoredProgress = (cards: OwnedCard[]): OwnedCard[] => cards.map((card) => {
  if (!card.myPro || myProRankForXp(card.myProXp ?? card.xp) >= RESTORE_MY_PRO_RANK) return card;
  return normalizeMyProCard({ ...card, myProXp: RESTORE_MY_PRO_XP });
});
const countdownLabel = (ms: number): string => {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
};

const PACK_DESCRIPTIONS: Record<PackId, { description: string; odds: string }> = {
  daily: {
    description: 'Free academy cards.',
    odds: '97.0% Common (40–54 OVR) · 3.0% Uncommon (55–59 OVR) · Standard unnumbered',
  },
  starter: {
    description: 'Academy player cards.',
    odds: '91.5% Common (40–54 OVR) · 8.0% Uncommon (55–64 OVR) · 0.5% Uncommon (65–69 OVR) · Standard unnumbered',
  },
  prime: {
    description: 'Standard player cards.',
    odds: '55.0% Common (50–54 OVR) · 36.0% Uncommon (55–69 OVR) · 8.0% Rare (70–75 OVR) · 1.0% Rare (76–79 OVR) · Standard unnumbered',
  },
  wonderkid: {
    description: 'Player cards. A lucky pull is numbered from that player\'s unused numbers.',
    odds: '65.0% Uncommon (60–69 OVR) · 28.0% Rare (70–79 OVR) · 6.0% Epic (80–84 OVR) · 0.7% Legendary (85–89 OVR) · 0.3% Mythic (90–92 OVR) · Serial chance: Legendary 25%, Mythic 20% (Standard unnumbered base)',
  },
  legend: {
    description: 'Elite player cards. Lucky pulls are numbered, Major MVP (5 copies each) or 1 of 1 (one copy per champion).',
    odds: '51.8% Epic (80–84 OVR) · 45.0% Legendary (85–89 OVR) · 2.1% Mythic (90–92 OVR) · 0.5% Wonderkid (93–94 OVR) · 0.3% OTW (95–96 OVR) · 0.2% Major MVP (98 OVR · 25 cards · 5 copies each) · 0.1% 1 of 1 (99 OVR · 9 official champions) · Serial chance: Legendary 25%, Mythic 20%, Wonderkid 15%, OTW 10% (Standard unnumbered base; 1 of 1 one copy per champion)',
  },

};
const packDefinitions: PackDefinition[] = [
  { id: 'daily', name: 'Daily Free Pack', price: 0, tier: 'Common', art: 'FREE', tagline: 'Every day at 00:00', ...PACK_DESCRIPTIONS.daily, count: 3, badge: 'FREE DAILY', color: '#34d399', soft: 'rgba(52,211,153,.14)' },
  { id: 'starter', name: 'Starter Pack', price: 1500, tier: 'Common', art: 'STARTER', tagline: 'Суурь', ...PACK_DESCRIPTIONS.starter, count: 3, badge: 'BEST VALUE', color: '#cbd5e1', soft: 'rgba(203,213,225,.14)' },
  { id: 'prime', name: 'Prime Pack', price: 4000, tier: 'Rare', art: 'PRIME', tagline: 'Гоц авьяас', ...PACK_DESCRIPTIONS.prime, count: 3, badge: 'MOST POPULAR', color: '#facc15', soft: 'rgba(250,204,21,.14)' },
  { id: 'wonderkid', name: 'Wonderkid Pack', price: 7500, tier: 'Mythic', art: 'WONDER', tagline: 'Алмаз', ...PACK_DESCRIPTIONS.wonderkid, count: 3, badge: 'DIAMOND CHASE', color: '#3b82f6', soft: 'rgba(59,130,246,.16)' },
  { id: 'legend', name: 'Legend Pack', price: 25000, tier: '1 of 1', art: 'LEGEND', tagline: 'Оргил', ...PACK_DESCRIPTIONS.legend, count: 3, badge: 'CHASE PACK', color: '#ef4444', soft: 'rgba(239,68,68,.16)' },
];
// Packs are shown cheapest first, so the free daily pack always leads the row.
const packCatalog: PackDefinition[] = [...packDefinitions].sort((left, right) => left.price - right.price);

const pickCard = (pool: PlayerCard[]): PlayerCard => pool[Math.floor(Math.random() * pool.length)];
/**
 * Every fresh card starts Standard (unnumbered). 85–96 cards take a serial
 * only on a lucky roll: Legendary 25%, Mythic 20%, Wonderkid 15%, OTW 10%.
 * Print runs: 85–89 /149, 90–92 /99, 93–94 /75, 95–96 /25. 1 OF 1 always
 * prints 1 OF 1 and has no unnumbered form.
 */
const toPackCard = (card: PlayerCard): PackCard => {
  const instanceId = `${randomId()}-${card.id}`;
  const oneOfOne = Boolean(card.oneOfOne);
  const tag = oneOfOne ? cardTagNamed('1 of 1') : cardTagFor(card.ovr);
  return {
    ...card,
    instanceId,
    level: 1,
    revealed: false,
    tier: tag.name,
    rarity: tag.name,
    oneOfOne,
    serial: oneOfOne ? ONE_OF_ONE_SERIAL : card.majorMvp ? rollMajorMvpSerial() : rollSerialForOvr(card.ovr),
  };
};
/** A feed row prints the same tag its card prints, never a stored old name. */
const serverDropLabel = (drop: LiveDrop): string => {
  if (drop.serial === '1 OF 1' || Boolean(drop.card.oneOfOne) || drop.rarity === '1 of 1') return '1 OF 1';
  const snapshot = drop.card as { ovr?: number; oneOfOne?: boolean };
  return cardTagForCard({ ovr: Number(snapshot.ovr ?? drop.ovr) || 70, oneOfOne: snapshot.oneOfOne, serial: drop.serial }).name.toUpperCase();
};
const createLiveDrop = (card: PlayerCard, puller: string, clubName: string): LiveDrop => ({
  id: `drop-${randomId()}-${card.id}`,
  playerName: card.name,
  cardName: card.name,
  puller,
  clubName,
  serial: card.serial ?? '',
  tier: cardTagForCard(card).name,
  rarity: cardTagForCard(card).name,
  ovr: card.ovr,
  card: { ...card, level: 1, xp: 0, kills: 0, wins: 0 },
  createdAt: Date.now(),
});
/** A coach pack pull in the LIVE DROPS feed: 85+ OVR coaches ride like player cards. */
const createCoachLiveDrop = (coach: CoachCard | OwnedCoach, puller: string, clubName: string): LiveDrop => {
  const tag = cardTagForCard({ ovr: coach.ovr }).name;
  const fallbackPortrait = (coach as { portrait?: string }).portrait;
  return {
    id: `coach-${coach.instanceId ?? coach.id}`,
    playerName: coach.name,
    cardName: coach.name,
    puller,
    clubName,
    serial: '',
    tier: tag,
    rarity: tag,
    ovr: coach.ovr,
    card: { kind: 'coach', ...coach, portrait: coachPortraitFor(coach.name) || fallbackPortrait },
    createdAt: coach.pulledAt || Date.now(),
  };
};
/**
 * 1 OF 1 belongs exclusively to the seven official HLTV #1 Players of the Year:
 * each is a 99 OVR champion edition with its own passport.
 */
const championCard = (): PackCard => {
  const champion = HLTV_NUMBER_ONE_CHAMPIONS[Math.floor(Math.random() * HLTV_NUMBER_ONE_CHAMPIONS.length)];
  return toPackCard(championBaseCard(champion) as PlayerCard);
};
/** A Major MVP card is minted only by the Legend pack's 98 band. */
const majorMvpCard = (): PackCard => {
  const entry = MAJOR_MVP_CARDS[Math.floor(Math.random() * MAJOR_MVP_CARDS.length)];
  return toPackCard(majorMvpBaseCard(entry) as PlayerCard);
};
/** Trade-Up reward: the next tier's catalog card, printed at its own OVR. */
const randomTierCard = (tier: Tier): PackCard => {
  const options = database.filter((card) => card.tier === tier && !card.oneOfOne);
  return toPackCard(pickCard(options.length ? options : database));
};
/** Base players inside one OVR slice; the 1 OF 1 champions have their own slot. */
const bandPool = (min: number, max: number): PlayerCard[] =>
  database.filter((card) => card.ovr >= min && card.ovr <= max && !card.oneOfOne);
/**
 * Every printed band is a hard cap, and the player's own catalog OVR is a hard
 * ceiling on top of it. A card is printed at min(band top, catalog OVR), so a
 * pull can never rank a player above his catalog row.
 */
const pullFromPool = (pool: PlayerCard[], min: number, max: number): PackCard => {
  const inBand = pool.filter((card) => card.ovr >= min && card.ovr <= max);
  if (inBand.length) return toPackCard(pickCard(inBand));
  // No catalog card sits inside the band: take one at or above its floor and
  // print him between the floor and the lower of the band top / his own OVR.
  const reachable = pool.filter((card) => card.ovr >= min);
  if (!reachable.length) {
    const base = pool.reduce((best, card) => card.ovr > best.ovr ? card : best, pool[0]);
    const ovr = Math.min(max, Math.max(min, base.ovr));
    return toPackCard({ ...base, ovr, ...roleSubStats(ovr, base.role, base.name) });
  }
  const base = pickCard(reachable);
  const ceiling = Math.min(max, base.ovr);
  const ovr = min + Math.floor(Math.random() * (ceiling - min + 1));
  return toPackCard({ ...base, ovr, tier: tierFromOvr(ovr), rarity: rarityForOvr(ovr), ...roleSubStats(ovr, base.role, base.name) });
};
const pullBand = (min: number, max: number): PackCard => pullFromPool(bandPool(0, 99), min, max);
/** Free/Starter slots only ever read the academy pools (never a 2026 pro). */
const pullAcademy = (min: number, max: number): PackCard => pullFromPool(freeStarterPool, min, max);
/**
 * Every card in every pack rolls independently from its printed band table.
 * There are no guaranteed slots and no luck-bent odds: each pack's bands add
 * up to 100%, so the card text always matches the real roll.
 */
const generatePack = (id: PackId, forceIcon = false): PackCard[] => {
  const rollCard = (): PackCard => {
    const band = rollPackBand(id);
    if (id === 'daily' || id === 'starter') return pullAcademy(band.min, band.max);
    // A 1 OF 1 champion is minted only by the Legend pack's 99 band.
    if (id === 'legend' && band.min === 99 && band.max === 99) return championCard();
    // A Major MVP card is minted only by the Legend pack's 98 band.
    if (id === 'legend' && band.min === 98 && band.max === 98) return majorMvpCard();
    const maxOvr = Math.min(band.max, PACK_ODDS[id].maxOvr);
    return pullBand(band.min, maxOvr);
  };
  const cards = [rollCard(), rollCard(), rollCard()];
  // The 30-pack pity always pays the best legal card the pack may drop:
  // Legend → OTW 95–96 (never the exclusive 1 OF 1), Wonderkid → Mythic 90–92,
  // Prime → Rare 76–79.
  if (forceIcon) {
    if (id === 'legend') cards[0] = pullBand(95, 96);
    else if (id === 'wonderkid') cards[0] = pullBand(90, 92);
    else if (id === 'prime') cards[0] = pullBand(76, 79);
  }
  return cards;
};

const seasonCountdownLabel = (ms: number): string => {
  const total = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const clock = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  if (days <= 0) return clock;
  return document.documentElement.lang === 'mn' ? `${days}ө ${clock}` : `${days}d ${clock}`;
};

/** Compact pre-launch strip: counts down to the Season 1 wipe, then disappears. */
function SeasonLaunchBanner() {
  const { t } = useI18n();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  if (seasonOneIsLive(now)) return null;
  return <div className="season-launch-banner" role="status">
    <span className="season-launch-dot" aria-hidden="true">⏳</span>
    <strong>{t('SEASON 1 STARTS IN')}:</strong>
    <b className="season-launch-clock">{seasonCountdownLabel(SEASON_1_LAUNCH_AT - now)}</b>
    <span className="season-launch-note">({t('Open beta · launch wipe')})</span>
  </div>;
}

/** Renders modal overlays at document.body so scrolling/contained page sections cannot offset them. */
function ModalPortal({ children }: { children: ReactNode }) {
  return createPortal(children, document.body);
}

function App() {
  const { t } = useI18n();
  const [hydrated, setHydrated] = useState(false);
  const [session, setSession] = useState<AuthSession | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [cloudSync, setCloudSync] = useState<CloudSync>(isSupabaseConfigured ? 'idle' : 'off');
  const [cloudReadyFor, setCloudReadyFor] = useState<string | null>(null);
  const [profile, setProfile] = useState<Profile>(createProfile);
  const [coins, setCoinsState] = useState(() => startingCoins());
  const coinReasonRef = useRef<{ reason: CoinReason; ref: string | null } | null>(null);
  const coinReasonStampRef = useRef(0);
  const saveErrorToastRef = useRef(false);
  const forceCloudRestoreRef = useRef(false);
  const [cloudRestoreNonce, setCloudRestoreNonce] = useState(0);
  const levelRewardClaimRef = useRef(false);
  /** Every balance change names its ledger reason before the save reads it. */
  const setCoins = useCallback((next: number | ((current: number) => number), reason: CoinReason = 'other', ref?: string): void => {
    coinReasonStampRef.current += 1;
    coinReasonRef.current = { reason, ref: ref ?? null };
    setCoinsState(next);
  }, []);
  /** Applies a balance the server already wrote; no new ledger reason is attached. */
  const applyServerCoins = useCallback((next: number): void => {
    coinReasonStampRef.current += 1;
    coinReasonRef.current = null;
    setCoinsState(Math.max(0, Math.floor(Number(next) || 0)));
  }, []);
  const [owned, setOwned] = useState<OwnedCard[]>([]);
  const [squad, setSquad] = useState<Record<Role, string>>(emptySquad);
  const [albumLocks, setAlbumLocks] = useState<AlbumLocks>({});
  // Clubs already paid the one-off 5/5 album completion XP bonus.
  const [albumBonusClubs, setAlbumBonusClubs] = useState<string[]>([]);
  // 6/6 = the five album players plus that club's head coach.
  const [albumCoachBonusClubs, setAlbumCoachBonusClubs] = useState<string[]>([]);
  const [albumMilestoneClaims, setAlbumMilestoneClaims] = useState<number[]>([]);
  /** Queued free packs from album rewards; opened one at a time so none are lost. */
  const [freePacks, setFreePacks] = useState<PackId[]>([]);
  const [myLiveDrops, setMyLiveDrops] = useState<LiveDrop[]>([]);
  const [serverAlert, setServerAlert] = useState<LiveDrop | null>(null);
  const [liveInspect, setLiveInspect] = useState<InspectCard | null>(null);
  const [liveInspectOnly, setLiveInspectOnly] = useState(true);
  const [liveCoachInspect, setLiveCoachInspect] = useState<CoachCard | null>(null);
  /** Club · manager of a feed card that is not in this club, shown on the card. */
  const [liveInspectOwner, setLiveInspectOwner] = useState('');
  const [tradeUpReveal, setTradeUpReveal] = useState<{ cards: OwnedCard[]; reward: PackCard } | null>(null);
  const [ownedCoaches, setOwnedCoaches] = useState<OwnedCoach[]>(() => [starterCoachCopy()]);
  const [coachCard, setCoachCard] = useState(() => ownedCoaches[0].instanceId);
  /** The equipped coach's catalog id; older saves and the remote preview read this. */
  const equippedCoachId = ownedCoaches.find((coach) => coach.instanceId === coachCard)?.id ?? STARTER_COACH_ID;
  const [savedCoaches, setSavedCoaches] = useState<string[]>([]);
  const [coachPulls, setCoachPulls] = useState<Record<string, { by: string; at: number }>>({});
  /** Records the manager and moment a coach joined, so its card back is not blank. */
  const rememberCoachPull = (id: string, origin?: { pulledBy?: string; pulledAt?: number }): void => setCoachPulls((current) => {
    if (current[id]) return current;
    const entry = { by: origin?.pulledBy || profile?.nickname || 'Manager', at: origin?.pulledAt || Date.now() };
    coachPullRegistry[id] = entry;
    return { ...current, [id]: entry };
  });
  // Coach collectibles grow separately from the catalog: stars and the wins
  // earned while that coach was equipped are both persisted per coach id.
  const [coachStars, setCoachStars] = useState<Record<string, number>>({});
  const [coachWins, setCoachWins] = useState<Record<string, number>>({});
  const [coachWinLeagueKeys, setCoachWinLeagueKeys] = useState<string[]>([]);
  const [cardLeagueKeys, setCardLeagueKeys] = useState<string[]>([]);
  const [tactic, setTactic] = useState<Tactic>('Balanced');
  const [page, setPage] = useState<Page>('squad');
  const [showCreation, setShowCreation] = useState(false);
  const [pack, setPack] = useState<PackCard[] | null>(null);
  /** Which pack the open overlay shows, so "Open Again" repeats the same buy. */
  const [packId, setPackId] = useState<PackId | null>(null);
  const packPurchaseRef = useRef(false);
  const packBusyRef = useRef(false);
  const [packBusy, setPackBusy] = useState(false);
  const [packCoaches, setPackCoaches] = useState<CoachCard[]>([]);
  const [newCardIds, setNewCardIds] = useState<string[]>([]);
  const [managerXp, setManagerXp] = useState(0);
  const [league, setLeague] = useState<LeagueState>(() => createSeason(0, 0, []));
  const [toast, setToast] = useState('');
  const [questsOpen, setQuestsOpen] = useState(false);
  const [quizOpen, setQuizOpen] = useState(false);
  const [myProOpen, setMyProOpen] = useState(false);
  const [myProAbsorbOpen, setMyProAbsorbOpen] = useState(false);
  const [quiz, setQuiz] = useState<QuizState>(() => createQuizState(dayKeyOf(Date.now())));
  const [dailyClaimAt, setDailyClaimAt] = useState(0);
  const [iconPity, setIconPity] = useState(readIconPity);
  const [rewardedLevel, setRewardedLevel] = useState(1);
  const [levelUp, setLevelUp] = useState<{ level: number; coins: number } | null>(null);
  const [recap, setRecap] = useState<{ matches: LeagueMatchLog[]; coins: number; day: LeagueDayResult | null } | null>(null);
  const [quests, setQuests] = useState<QuestState>(() => createQuestState());
  const [claimedClubs, setClaimedClubs] = useState<string[]>([]);
  const [career, setCareer] = useState<CareerStats>(createCareer);
  const [streak, setStreak] = useState<StreakState>(createStreak);
  const [achievements, setAchievements] = useState<AchievementState>(createAchievements);
  // 1 only for a save that already belongs to Season 1 (created or wiped after launch).
  const [seasonEpoch, setSeasonEpoch] = useState(0);
  const [pullsRestored, setPullsRestored] = useState(false);
  const [progressRestored, setProgressRestored] = useState(false);
  // Market listings mirrored into save_data: they survive a missing
  // `market_listings` table and are restored with the rest of the club.
  const [savedMarketListings, setSavedMarketListings] = useState<MarketListing[]>([]);
  const [lastMatchReport, setLastMatchReport] = useState<SavedMatchReport | null>(null);
  const [matchHistory, setMatchHistory] = useState<SavedMatchReport[]>([]);
  // A finished match becomes the last report and the newest history entry.
  const recordMatchReport = useCallback((report: SavedMatchReport): void => {
    setLastMatchReport(report);
    setMatchHistory((current) => [report, ...current.filter((item) => item.id !== report.id)].slice(0, 20));
  }, []);
  const marketSaleClaimRef = useRef<Set<string>>(new Set());
  const [trades, setTrades] = useState<P2PTrade[]>([]);
  const [tradeTarget, setTradeTarget] = useState<TradeTarget | null>(null);
  const [tradeInboxOpen, setTradeInboxOpen] = useState(false);
  const [tradeBusy, setTradeBusy] = useState<string | null>(null);
  // Trades whose half this client already applied this session.
  const tradeSettledRef = useRef<Set<string>>(new Set());
  const achievementClaimRef = useRef<Set<string>>(new Set());
  const streakLockRef = useRef('');
  const [seasonNotice, setSeasonNotice] = useState<{ season: number; from: number; to: number; coins: number; packs: number } | null>(null);
  const [lastActiveAt, setLastActiveAt] = useState(() => Date.now());
  const [rosterSync, setRosterSync] = useState<RosterSyncState>(fallbackRosterSync);
  const [ecosystem, setEcosystem] = useState<EcoState>(() => { const loaded = readEcoState(ecoRanges); return { ...loaded, teams: normalizeEcoTeams(loaded.teams) }; });
  const leagueRef = useRef(league);
  // The division the server records for this club. It is the only owner of the
  // room: a saved `league.division` never overrides it.
  const [serverDivision, setServerDivision] = useState<number | null>(null);
  const serverDivisionRef = useRef<number | null>(null);
  const ecoRef = useRef(ecosystem);
  const squadRef = useRef(squad);
  squadRef.current = squad;
  // Timestamp of the save that existed before this session started hydrating it.
  // The local autosave rewrites localStorage immediately, so this ref preserves
  // the value needed to compare against the cloud row without a race.
  const localSaveAtRef = useRef(0);
  // Set when this browser's cached table predates the current engine, so the
  // cloud snapshot restored later gets the same one-time rebuild.
  const leagueCacheStaleRef = useRef(false);
  ecoRef.current = ecosystem;
  leagueRef.current = league;
  const questsRef = useRef(quests);
  questsRef.current = quests;
  const teamRatingRef = useRef(0);
  // The club's five, chemistry and coach, read by the hourly league engine so a
  // missed :30 round is played with exactly the lineup a live one would use.
  const ownLineupRef = useRef<OwnLineup | undefined>(undefined);
  // Set by ArenaPage while a live league match is in progress. The league clock
  // must not auto-simulate that slot before the player's result is recorded.
  const liveSlotRef = useRef<number | null>(null);
  // Signed-in manager whose canonical row decides their own rank at day close.
  const sessionRef = useRef<string | null>(null);
  // Canonical AI destinations written by `finalize_league_day` (club id → Div).
  const aiDivisionsRef = useRef<Record<string, number>>({});
  // The closed month whose human-only relegation this session already asked
  // the server for, so the 15-second clock does not call the RPC again.
  const monthlyDropMonthRef = useRef('');
  // One league-clock pass at a time: the closing-day read is async.
  const settleBusyRef = useRef(false);
  sessionRef.current = session?.userId ?? null;
  // Guards against a rapid double click awarding the once-per-day quiz twice.
  const quizLockRef = useRef('');

  // Monthly HLTV overlay: keep built-in ratings if the snapshot is unavailable.
  useEffect(() => {
    let active = true;
    void fetchMonthlyRoster().then((roster) => {
      if (!active || !roster) return;
      const applied = applyMonthlyRoster(roster);
      setRosterSync(syncStateFromRoster(roster, applied > 0));
    }).catch(() => { /* built-in data remains active */ });
    return () => { active = false; };
  }, []);
  useEffect(() => { setOwned((current) => current.map(refreshOwnedCard)); }, [rosterSync]);

  // Season 1 launch wipe: a single timer armed for midnight UB (plus a check on
  // load), so the app is not re-rendering on a countdown tick.
  useEffect(() => {
    if (!hydrated || !session) return;
    const key = `${SAVE_KEY}:${session.userId}`;
    const convertBetaClub = (): void => {
      let stored: Partial<SaveData> | null = null;
      try { stored = JSON.parse(localStorage.getItem(key) ?? 'null') as Partial<SaveData> | null; } catch { stored = null; }
      // Only a real Beta club is converted; a Season 1 club already carries the epoch.
      if (!stored?.profile || !stored.savedAt || stored.seasonEpoch === SEASON_1) return;
      localStorage.setItem(key, JSON.stringify(seasonOneSave(stored)));
      window.location.reload();
    };
    if (seasonOneIsLive()) { convertBetaClub(); return; }
    const timer = window.setTimeout(convertBetaClub, Math.max(0, SEASON_1_LAUNCH_AT - Date.now() + 250));
    return () => window.clearTimeout(timer);
  }, [hydrated, session?.userId]);

  // Server-wide golden banner for Wonderkid, OTW and 1-of-1 pulls.
  useEffect(() => {
    if (!serverAlert) return;
    const timer = window.setTimeout(() => setServerAlert(null), 4000);
    return () => window.clearTimeout(timer);
  }, [serverAlert]);

  // Sign-in gate: restore the Supabase (or local) session before anything else loads.
  useEffect(() => {
    let active = true;
    void authService.getSession().then((next) => {
      if (!active) return;
      setSession(next);
      setAuthReady(true);
    });
    const unsubscribe = authService.onChange((next) => {
      setSession(next);
      setAuthReady(true);
    });
    return () => { active = false; unsubscribe(); };
  }, []);

  // Each signed-in manager gets their own club save, with the legacy single save migrated.
  useEffect(() => {
    let cancelled = false;
    const hydrate = async (): Promise<void> => {
    resetClub();
    localSaveAtRef.current = 0;
    if (!session) { setHydrated(false); return; }
    const isCloudSession = Boolean(session.provider !== 'local' && isSupabaseConfigured);
    const pendingSeasonClaims: Array<{ monthKey: string; season: number; division: number; place: number }> = [];
    let pendingSeasonNotice: { season: number; from: number; to: number; packs: number } | null = null;
    const now = Date.now();
    const perUserSave = localStorage.getItem(`${SAVE_KEY}:${session.userId}`);
    const legacySave = perUserSave ? null : localStorage.getItem(SAVE_KEY);
    const saved = perUserSave ?? legacySave;
    // The pre-auth save belongs to whoever signs in first; later accounts start fresh.
    if (legacySave) localStorage.removeItem(SAVE_KEY);
    const ecoLoaded = readEcoState(ecoRanges, now);
    const normalizedEco = { ...ecoLoaded, teams: normalizeEcoTeams(ecoLoaded.teams, now) };
    ecoSnapshot = normalizedEco.teams;
    ecoRef.current = normalizedEco;
    setEcosystem(normalizedEco);
    if (!saved) { setLastActiveAt(now); setShowCreation(true); setHydrated(true); return; }
    let data = JSON.parse(saved) as SaveData;
    // The moment Season 1 goes live, the Beta club is converted exactly once.
    if (seasonOneIsLive(now) && data.seasonEpoch !== SEASON_1) {
      data = seasonOneSave(data);
      localStorage.setItem(`${SAVE_KEY}:${session.userId}`, JSON.stringify(data));
    }
    setSeasonEpoch(Number(data.seasonEpoch) === SEASON_1 ? SEASON_1 : 0);
    localSaveAtRef.current = Number(data.savedAt) || 0;
    const savedXp = data.managerXp ?? 0;
    let nextCoins = data.coins ?? startingCoins(now);
    let nextXp = savedXp;
    // Saved cards are restored untouched; only a role with no owned card gets a starter.
    let nextOwned = dedupeOwnedCards(withStarterRoles(withMyProCards((data.owned ?? []).map((card) => refreshOwnedCard({ ...card, level: cardLevel(card.level) })), data.myProCard)));
    // Existing cards pulled before the certificate existed get a clean origin.
    nextOwned = backfillCardOrigins(nextOwned, data.profile?.nickname || 'Manager', Number(data.lastActiveAt) || now);
    // One-time pull restore: only the club's own lost list, and only until the save marks it done.
    if (!data.pullsRestored) nextOwned = withRestoredPulls(nextOwned, data.profile?.teamName, data.profile?.nickname);
    nextOwned = withRestoredPullDates(nextOwned);
    setPullsRestored(Boolean(data.pullsRestored) || playerNameKey(data.profile?.teamName ?? '') === RESTORE_CLUB_KEY);
    // One-time progress restore: LV 15, MY PRO at 60 OVR and the coolio coach.
    const progressRestore = !data.progressRestored && playerNameKey(data.profile?.teamName ?? '') === RESTORE_CLUB_KEY;
    if (progressRestore) {
      nextXp = Math.max(nextXp, RESTORE_MANAGER_XP);
      nextOwned = withRestoredProgress(nextOwned);
    }
    setProgressRestored(Boolean(data.progressRestored) || playerNameKey(data.profile?.teamName ?? '') === RESTORE_CLUB_KEY);
    // The orange NEW ribbon is a session-only cue: a saved card is never "new".
    const freshIds: string[] = [];
    let nextLeague: LeagueState;
    if (data.league && (data.league.teams?.length ?? 0) >= 16) {
      // Old saves predate zones: stamp team kinds, keep exactly 16 seats per room.
      let savedTeams = data.league.teams.map((team) => ({ ...team, kind: team.kind ?? (team.id === 'user' ? ('player' as const) : ('bot' as const)) } as LeagueTeam));
      if (savedTeams.length < ZONE_SIZE) {
        const extras = createLeagueTeams(data.league.division).filter((team) => teamKind(team) === 'bot' && !savedTeams.some((row) => ecoIdOf(row) === ecoIdOf(team)));
        savedTeams = [...savedTeams, ...extras].slice(0, ZONE_SIZE);
      }
      nextLeague = {
        ...data.league,
        season: repairSeasonNumber(
          normalizeSavedSeason(Number(data.league.season) || 0, data.seasonZero === true),
          Number(data.seasonEpoch) || 0,
          seasonOneIsLive(now),
        ),
        division: Math.max(0, Math.min(divisions.length - 1, Math.floor(Number(data.league.division) || 0))),
        teams: savedTeams,
        trophies: normalizeTrophies(data.league.trophies),
        monthKey: data.league.monthKey ?? monthKeyOf(now),
        // Single shared table per division: every save converges on Zone A.
        zone: 0,
        zoneCount: 1,
      };
      const elapsedMonths = data.league.monthKey ? monthsBetween(data.league.monthKey, monthKeyOf(now)) : 0;
      if (elapsedMonths > 0) {
        const startDivision = nextLeague.division;
        const startMonthKey = nextLeague.monthKey ?? monthKeyOf(now);
        let division = nextLeague.division;
        let season = nextLeague.season;
        let working = nextLeague;
        let coinsEarned = 0;
        const bonusCards: PackCard[] = [];
        for (let month = 0; month < elapsedMonths; month += 1) {
          const table = sortLeague(working.teams);
          const place = Math.max(1, table.findIndex((team) => team.id === 'user') + 1);
          const closedMonthKey = monthKeyOfIndex(monthIndex(startMonthKey) + month);
          // Season close pays the division's placement prize. Cloud saves must
          // claim it through the server RPC so save_profile cannot drop the coins.
          const payout = seasonPayout(divisions[division].reward, place);
          if (isCloudSession) pendingSeasonClaims.push({ monthKey: closedMonthKey, season, division, place });
          else coinsEarned += payout;
          // End-of-season rewards are Top-3 only: 4th–16th keep their match coins.
          // Season rewards are granted offline, so they never mint the exclusive
          // 1 OF 1: a rolled champion becomes an OTW 95–96 card with its serial.
          if (place <= 3) bonusCards.push(...generatePack('legend').map((card) => (card.oneOfOne
            ? { ...pullBand(95, 96), instanceId: card.instanceId }
            : card)));
          season += 1;
          working = { ...createSeason(division, season, working.trophies), monthKey: monthKeyOfIndex(monthIndex(startMonthKey) + month + 1) };
        }
        nextLeague = working;
        if (!isCloudSession) nextCoins += coinsEarned;
        nextOwned = [...nextOwned, ...bonusCards.map((card) => { const copy = { ...card, level: cardLevel(card.level) }; delete copy.revealed; return copy; })];
        freshIds.push(...bonusCards.map((card) => card.instanceId));
        if (isCloudSession) pendingSeasonNotice = { season, from: startDivision, to: division, packs: bonusCards.length };
        else setSeasonNotice({ season, from: startDivision, to: division, coins: coinsEarned, packs: bonusCards.length });
      }
    } else {
      nextLeague = createSeason(0, 0, normalizeTrophies(data.league?.trophies));
    }
    // Drop stale bot seats saved before the 240-club pyramid was rebuilt, so
    // Play Arena always shows the real clubs of the current division.
    nextLeague = reconcileLeagueTeams(nextLeague, ecoLoaded.teams);
    if (!nextLeague.lastSlotAt) nextLeague = { ...nextLeague, lastSlotAt: data.lastActiveAt && data.lastActiveAt > 0 ? data.lastActiveAt : now };
    nextLeague = repairSeasonOneClock(nextLeague, now);
    // The saved table is a cache, not a second source of truth: purge it once
    // and rebuild it with the current engine. The Arena then renders only the
    // canonical Supabase rows, so two different tables can never flash.
    if (seasonOneIsLive(now) && purgeLeagueCache(session.userId, now)) {
      leagueCacheStaleRef.current = true;
      nextLeague = rebuildLeagueCache(nextLeague, now);
    }
    const today = dayKeyOf(now);
    const savedQuests = data.quests;
    const loadedQuests: QuestState = savedQuests && savedQuests.day === today
      ? { ...createQuestState(today), ...savedQuests, claimed: Array.isArray(savedQuests.claimed) ? savedQuests.claimed : [] }
      : createQuestState(today);
    leagueRef.current = nextLeague;
    questsRef.current = loadedQuests;
    setQuests(loadedQuests);
    const coachSave = readOwnedCoaches(
      progressRestore ? [...(Array.isArray(data.ownedCoaches) ? data.ownedCoaches : []), RESTORE_COACH_ID] : data.ownedCoaches,
      data.coachStars,
    );
    const coachLocks = readCoachLocks(data.savedCoaches, coachSave.coaches);
    setCoachPulls(data.coachPulls && typeof data.coachPulls === 'object' ? data.coachPulls : {});
    Object.assign(coachPullRegistry, data.coachPulls && typeof data.coachPulls === 'object' ? data.coachPulls : {});
    setOwnedCoaches(coachSave.coaches);
    setSavedCoaches(coachLocks);
    setCoachStars(coachSave.stars);
    setCoachWins(normalizeCoachCounter(data.coachWins));
    setCoachWinLeagueKeys(normalizeCoachWinKeys(data.coachWinLeagueKeys));
    setCardLeagueKeys(normalizeCoachWinKeys(data.cardLeagueKeys));
    setCoachCard(readEquippedCoach(data.coachCard, coachSave.coaches, coachLocks, progressRestore ? RESTORE_COACH_ID : undefined));
    setTactic(isTactic(data.tactic) ? data.tactic : 'Balanced');
    setQuiz(restoreQuizState(data.dailyQuiz, today));
    const userRow = nextLeague.teams.find((team) => team.id === 'user');
    const nextCareer = data.career
      ? normalizeCareer(data.career)
      : { matches: Math.max(0, userRow?.played ?? 0), wins: Math.max(0, userRow?.wins ?? 0), mapCounts: {}, recent: [] };
    // Album vaults restore with the club: only locks whose copy still exists count.
    const nextLocks = sanitizeAlbumLocks(data.albumLocks, nextOwned);
    setProfile({
      ...data.profile,
      perk: savedSlot1Perk(data.profile.perk),
      perk2: savedSlot2Perk(data.profile.perk2),
    }); setCoins(nextCoins, 'other'); setOwned(nextOwned); setAlbumLocks(nextLocks); setAlbumBonusClubs(Array.isArray(data.albumBonusClubs) ? data.albumBonusClubs.filter((club): club is string => typeof club === 'string') : []); setAlbumCoachBonusClubs(Array.isArray(data.albumCoachBonusClubs) ? data.albumCoachBonusClubs.filter((club): club is string => typeof club === 'string') : []); setAlbumMilestoneClaims(normalizeAlbumMilestoneClaims(data.albumMilestoneClaims)); setFreePacks(Array.isArray(data.freePacks) ? data.freePacks.filter((id): id is PackId => packCatalog.some((item) => item.id === id)) : []); setSquad(fillMissingSquad(sanitizeSquad(data.squad, nextLocks), nextOwned, nextLocks)); setPage(data.page); setNewCardIds(freshIds); setManagerXp(nextXp); setRewardedLevel(progressRestore ? Math.max(managerLevel(nextXp), Math.floor(Number(data.rewardedLevel) || 1)) : (data.rewardedLevel ?? managerLevel(savedXp))); setDailyClaimAt(data.dailyClaimAt ?? 0); setLeague(nextLeague); setClaimedClubs(Array.isArray(data.claimedClubs) ? data.claimedClubs : []);     setCareer(nextCareer); setStreak(normalizeStreak(data.streak)); setAchievements(normalizeAchievements(data.achievements)); setSavedMarketListings(normalizeSavedListings(data.marketListings)); setLastMatchReport(normalizeMatchReport(data.lastMatchReport)); setMatchHistory(normalizeMatchHistory(data.matchHistory)); setLastActiveAt(now);
    setShowCreation(!profileConfirmed(data.profile));
    if (pendingSeasonClaims.length) {
      let claimedCoins = 0;
      let serverCoins: number | null = null;
      for (const claim of pendingSeasonClaims) {
        const claimResult = await claimSeasonPrizeOnServer(claim.monthKey, claim.season, claim.division, claim.place);
        if (claimResult.ok) {
          claimedCoins += claimResult.amount;
          serverCoins = claimResult.coins;
        }
      }
      if (cancelled) return;
      if (serverCoins !== null) applyServerCoins(serverCoins);
      if (pendingSeasonNotice) setSeasonNotice({ ...pendingSeasonNotice, coins: claimedCoins });
    }
    if (cancelled) return;
    setHydrated(true);
    };
    void hydrate();
    return () => { cancelled = true; };
  }, [session?.userId]);

  useEffect(() => {
    if (!hydrated || showCreation || !session) return;
    const data: SaveData = { profile, coins, owned, squad, albumLocks, albumBonusClubs, albumCoachBonusClubs, albumMilestoneClaims, freePacks, coachCard, ownedCoaches, savedCoaches, coachPulls, coachStars: coachStarSave(ownedCoaches, coachStars), coachId: equippedCoachId, coachWins, coachWinLeagueKeys, cardLeagueKeys, tactic, page, newCardIds, managerXp, league, dailyClaimAt, rewardedLevel, lastActiveAt, quests, dailyQuiz: quiz, claimedClubs, career, myProCard: owned.find((card) => card.myPro) ?? null, seasonZero: true, seasonEpoch, pullsRestored, progressRestored, streak, achievements, marketListings: savedMarketListings, lastMatchReport, matchHistory, savedAt: Date.now() };
    localStorage.setItem(`${SAVE_KEY}:${session.userId}`, JSON.stringify(data));
  }, [hydrated, showCreation, session?.userId, profile, coins, owned, squad, albumLocks, albumBonusClubs, albumCoachBonusClubs, albumMilestoneClaims, freePacks, coachCard, ownedCoaches, savedCoaches, coachPulls, coachStars, coachWins, coachWinLeagueKeys, cardLeagueKeys, tactic, page, newCardIds, managerXp, league, dailyClaimAt, rewardedLevel, quests, quiz, claimedClubs, career, streak, achievements, savedMarketListings, lastMatchReport, matchHistory, seasonEpoch, pullsRestored, progressRestored]);

  // The orange NEW ribbon is a short-lived cue: it disappears after 60 seconds
  // instead of covering card badges and MY PRO stamps indefinitely.
  useEffect(() => {
    if (!newCardIds.length) return;
    const timer = window.setTimeout(() => setNewCardIds([]), 60_000);
    return () => window.clearTimeout(timer);
  }, [newCardIds.length]);

  // Only Supabase-backed sessions own cloud rows; local fallback accounts stay device-only.
  const cloudUserId = session && session.provider !== 'local' && isSupabaseConfigured ? session.userId : null;
  /** The signed-in club's canonical row for today — the one record every table shows. */
  const [canonicalSeat, setCanonicalSeat] = useState<SharedStanding | null>(null);
  // Whether today's division table is already a locked 16-club roster without
  // this club. A mid-day newcomer then sits out until the next league day.
  const [ownDaySeat, setOwnDaySeat] = useState<{ key: string; rows: number; hasOwn: boolean }>({ key: '', rows: 0, hasOwn: false });
  // The canonical table is the only record for a club. Read this club's row every
  // minute so the profile and league_teams mirror writes can use it.
  useEffect(() => {
    if (!hydrated || showCreation || !cloudUserId) return;
    let active = true;
    const read = (): void => {
      const dayKey = league.dayKey || leagueDayKey();
      const key = `${league.season}|${dayKey}|${league.division}`;
      void standingsService.fetchDivision(league.division, { season: league.season, dayKey: dayKey || undefined })
        .then((rows) => {
          if (!active) return;
          const ownRow = rows.find((row) => row.userId === cloudUserId) ?? null;
          setCanonicalSeat(ownRow);
          setOwnDaySeat((current) => current.key === key && current.rows === rows.length && current.hasOwn === Boolean(ownRow)
            ? current
            : { key, rows: rows.length, hasOwn: Boolean(ownRow) });
        })
        .catch(() => { /* the local room stays authoritative until the table answers */ });
    };
    read();
    const timer = window.setInterval(read, 60000);
    return () => { active = false; window.clearInterval(timer); };
  }, [hydrated, showCreation, cloudUserId, league.division, league.season, league.dayKey]);
  const ownDayKey = `${league.season}|${league.dayKey || leagueDayKey()}|${league.division}`;
  const sittingOutToday = Boolean(cloudUserId && ownDaySeat.key === ownDayKey && ownDaySeat.rows >= ZONE_SIZE && !ownDaySeat.hasOwn);

  // Auto-simulated league rounds for the Profile match history: the club's
  // season `league_rounds` rows plus today's elapsed rounds not recorded yet.
  const [leagueHistoryData, setLeagueHistoryData] = useState<LeagueHistoryData | null>(null);
  useEffect(() => {
    if (!hydrated || showCreation) return;
    const season = league.season;
    const division = league.division;
    const dayKey = league.dayKey ?? leagueDayKey();
    const clubId = cloudUserId ? (canonicalSeat?.clubId ?? `online-${cloudUserId}`) : 'user';
    let active = true;
    const read = (): void => {
      void (async () => {
        const [seasonFixtures, todayFixtures, divisionRows, registry] = await Promise.all([
          cloudUserId ? standingsService.fetchClubLockedFixtures(clubId, season) : Promise.resolve<SeasonLockedFixture[]>([]),
          cloudUserId ? standingsService.fetchLockedFixtures(dayKey, division, season) : Promise.resolve<LockedFixture[]>([]),
          cloudUserId ? standingsService.fetchDivision(division, { season }) : Promise.resolve<SharedStanding[]>([]),
          cloudUserId ? standingsService.fetchClubDivisions(season) : Promise.resolve(null),
        ]);
        if (!active) return;
        const clubNames: Record<string, string> = {};
        registry?.clubs.forEach((club) => { clubNames[club.clubId] = club.clubName; });
        divisionRows.forEach((row) => { clubNames[row.clubId] = row.clubName; });
        setLeagueHistoryData({ season, dayKey, division, clubId, seasonFixtures, todayFixtures, divisionRows, clubNames });
      })();
    };
    read();
    const timer = window.setInterval(read, 60000);
    return () => { active = false; window.clearInterval(timer); };
  }, [hydrated, showCreation, cloudUserId, canonicalSeat?.clubId, league.season, league.division, league.dayKey, league.slot]);
  const leagueAutoHistory = useMemo<LeagueAutoMatch[]>(() => {
    const data = leagueHistoryData;
    if (!data) return [];
    const canonicalTeams = data.divisionRows.length >= 2;
    const ownId = cloudUserId ? data.clubId : 'user';
    const clubName = clubLabel(profile.teamName);
    const teams: LeagueTeam[] = canonicalTeams
      ? data.divisionRows.map((row) => standingToLeagueTeam(row))
      : league.teams.map((team) => (team.id === 'user' ? { ...team, name: clubName || team.name } : team));
    const names = new Map<string, string>(Object.entries(data.clubNames));
    teams.forEach((team) => { if (!names.has(team.id)) names.set(team.id, team.name); });
    if (!names.has(ownId)) names.set(ownId, clubName || 'YOUR CLUB');
    const entries: Array<{ dayKey: string; fixture: LockedFixture }> = data.seasonFixtures.map((fixture) => ({
      dayKey: fixture.dayKey,
      fixture: {
        division: fixture.division,
        round: fixture.round,
        homeId: fixture.homeId,
        awayId: fixture.awayId,
        homeScore: fixture.homeScore,
        awayScore: fixture.awayScore,
      },
    }));
    const completed = Math.min(SLOTS_PER_DAY, Math.max(0, Math.floor(Number(league.slot) || 0)));
    if (completed > 0 && teams.some((team) => team.id === ownId)) {
      const plan = planLeagueRoundFixtures({
        teams,
        round: completed,
        dayKey: data.dayKey,
        division: data.division,
        season: data.season,
        existing: canonicalTeams ? data.todayFixtures : [],
      });
      plan.missing.forEach((fixture) => entries.push({
        dayKey: data.dayKey,
        fixture: { ...fixture, division: data.division },
      }));
    }
    const byKey = new Map<string, LeagueAutoMatch>();
    entries.forEach(({ dayKey, fixture }) => {
      if (fixture.homeId !== ownId && fixture.awayId !== ownId) return;
      const key = leagueRoundKey(dayKey, fixture.round);
      if (byKey.has(key)) return;
      const home = fixture.homeId === ownId;
      const us = home ? fixture.homeScore : fixture.awayScore;
      const them = home ? fixture.awayScore : fixture.homeScore;
      const opponentId = home ? fixture.awayId : fixture.homeId;
      const division = Number.isFinite(fixture.division) ? fixture.division : data.division;
      const dayStart = Date.parse(`${dayKey}T00:00:00+08:00`);
      byKey.set(key, {
        id: key,
        at: (Number.isFinite(dayStart) ? dayStart : Date.now()) + (fixture.round * 60 + SLOT_OFFSET_MIN) * 60000,
        division,
        opponent: names.get(opponentId) ?? 'Club',
        map: pickRadarMap(hashSeed(fixtureSeed(data.season, dayKey, division, fixture.round, fixture.homeId, fixture.awayId))),
        score: { us, them },
        won: us > them,
        draw: us === them,
      });
    });
    return [...byKey.values()].sort((a, b) => b.at - a.at);
  }, [leagueHistoryData, league.slot, league.teams, profile.teamName, cloudUserId]);

  // Cloud restore: hydrate the newest full snapshot on sign-in or a new device.
  useEffect(() => {
    if (!hydrated || !cloudUserId) return;
    const userId = cloudUserId;
    let active = true;
    // A stale save rejection forces a clean reload of the server club.
    const forceRestore = forceCloudRestoreRef.current;
    forceCloudRestoreRef.current = false;
    void loadCloudProfile(userId).then(async (remote) => {
      if (!active) return;
      if (!remote) { setCloudReadyFor(userId); return; }
      // If this device was offline and has newer changes, keep them and let the
      // autosave below push them back up instead of clobbering the local club.
      const localSavedAt = localSaveAtRef.current;
      if (!forceRestore && localSavedAt > 0 && localSavedAt >= remote.updatedAt) {
        setCloudSync('synced');
        setCloudReadyFor(userId);
        return;
      }
      // The snapshot holds the division it was saved in; the server seat is the
      // only one this club has, so read it before the room is restored.
      const seatDivision = await leagueService.fetchMyDivision(userId);
      if (!active) return;
      const now = Date.now();
      const today = dayKeyOf(now);
      let snapshot = remote.saveData && typeof remote.saveData === 'object' && !Array.isArray(remote.saveData)
        ? remote.saveData as Partial<SaveData>
        : null;
      // A cloud snapshot saved during the Beta is wiped exactly once as well.
      if (snapshot && seasonOneIsLive(now) && snapshot.seasonEpoch !== SEASON_1) {
        snapshot = seasonOneSave(snapshot);
      }

      if (snapshot && snapshot.profile && Array.isArray(snapshot.owned)) {
        const savedProfile = snapshot.profile;
        const avatar = (Object.keys(avatarDetails) as Avatar[]).includes(savedProfile.avatar) ? savedProfile.avatar : 'falcon';
        const restoredEmblem = EMBLEMS.find((item) => item.id === savedProfile.emblem)?.id ?? 'shield';
        const restoredCards = dedupeOwnedCards(backfillCardOrigins(withStarterRoles(withMyProCards(
          snapshot.owned
            .filter((card): card is OwnedCard => Boolean(card) && typeof (card as OwnedCard).instanceId === 'string')
            .map((card) => refreshOwnedCard({ ...card, level: cardLevel(card.level) })),
          snapshot.myProCard,
        )), savedProfile.nickname || remote.managerName || 'Manager', now));
        let cards = snapshot.pullsRestored ? restoredCards : withRestoredPulls(restoredCards, savedProfile.teamName || remote.clubName, savedProfile.nickname || remote.managerName);
        cards = withRestoredPullDates(cards);
        // One-time progress restore: LV 15, MY PRO at 60 OVR and the coolio coach.
        const progressRestore = !snapshot.progressRestored && playerNameKey(savedProfile.teamName || remote.clubName || '') === RESTORE_CLUB_KEY;
        if (progressRestore) cards = withRestoredProgress(cards);
        const restoredLocks = sanitizeAlbumLocks(snapshot.albumLocks, cards);
        const restoredSquad = fillMissingSquad(sanitizeSquad(snapshot.squad, restoredLocks), cards, restoredLocks);
        const savedQuests = snapshot.quests;
        const restoredQuests: QuestState = savedQuests && savedQuests.day === today
          ? { ...createQuestState(today), ...savedQuests, claimed: Array.isArray(savedQuests.claimed) ? savedQuests.claimed : [] }
          : createQuestState(today);
        const savedLeague = snapshot.league;
        const clampDivision = (value: unknown, fallback = 0): number => Math.max(0, Math.min(divisions.length - 1, Math.floor(Number(value) || fallback)));
        const savedDivision = clampDivision(savedLeague?.division, 0);
        // The server seat wins over the division inside the snapshot. When they
        // disagree the saved room belongs to another table, so it is rebuilt in
        // the server's division instead of being kept.
        const restoredDivision = seatDivision !== null
          ? clampDivision(seatDivision, savedDivision)
          : (savedLeague && (savedLeague.teams?.length ?? 0) >= 16 ? savedDivision : clampDivision(remote.division, 0));
        const seasonNumber = repairSeasonNumber(
          normalizeSavedSeason(Number(savedLeague?.season) || 0, snapshot.seasonZero === true),
          Number(snapshot.seasonEpoch) || 0,
          seasonOneIsLive(now),
        );
        let restoredLeague: LeagueState = savedLeague && (savedLeague.teams?.length ?? 0) >= 16 && restoredDivision === savedDivision
          ? {
            ...savedLeague,
            season: seasonNumber,
            division: restoredDivision,
            zone: 0,
            zoneCount: 1,
            trophies: normalizeTrophies(savedLeague.trophies),
            monthKey: savedLeague.monthKey ?? monthKeyOf(now),
          }
          : { ...createSeason(restoredDivision, seasonNumber, savedLeague?.trophies ?? []), zone: 0, zoneCount: 1 };
        restoredLeague = reconcileLeagueTeams(restoredLeague, ecoRef.current.teams);
        if (!restoredLeague.lastSlotAt) restoredLeague = { ...restoredLeague, lastSlotAt: now };
        restoredLeague = repairSeasonOneClock(restoredLeague, now);
        // A cloud snapshot carries the same browser-cached table, so apply the
        // one-time rebuild decided at boot.
        if (leagueCacheStaleRef.current) restoredLeague = rebuildLeagueCache(restoredLeague, now);
        serverDivisionRef.current = restoredDivision;
        setServerDivision(restoredDivision);
        const restoredCareer = snapshot.career ? normalizeCareer(snapshot.career) : createCareer();
        let xp = Math.max(0, Math.floor(Number(snapshot.managerXp ?? remote.xp) || 0));
        if (progressRestore) xp = Math.max(xp, RESTORE_MANAGER_XP);
        leagueRef.current = restoredLeague;
        questsRef.current = restoredQuests;
        setProfile({
          ...savedProfile,
          nickname: savedProfile.nickname || remote.managerName,
          teamName: savedProfile.teamName || remote.clubName,
          avatar,
          perk: savedSlot1Perk(savedProfile.perk),
          perk2: savedSlot2Perk(savedProfile.perk2),
          badge: savedProfile.badge || (remote.clubBadge || undefined),
          emblem: restoredEmblem,
          accent: savedProfile.accent || remote.accent || DEFAULT_ACCENT,
        });
        setCoins(Math.max(0, Math.floor(Number(snapshot.coins ?? remote.coins) || 0)), 'other');
        setOwned(cards);
        setPullsRestored(Boolean(snapshot.pullsRestored) || playerNameKey(savedProfile.teamName || remote.clubName || '') === RESTORE_CLUB_KEY);
        setProgressRestored(Boolean(snapshot.progressRestored) || playerNameKey(savedProfile.teamName || remote.clubName || '') === RESTORE_CLUB_KEY);
        setAlbumLocks(restoredLocks);
        setAlbumBonusClubs(Array.isArray(snapshot.albumBonusClubs) ? snapshot.albumBonusClubs.filter((club): club is string => typeof club === 'string') : []);
        setAlbumCoachBonusClubs(Array.isArray(snapshot.albumCoachBonusClubs) ? snapshot.albumCoachBonusClubs.filter((club): club is string => typeof club === 'string') : []);
        setAlbumMilestoneClaims(normalizeAlbumMilestoneClaims(snapshot.albumMilestoneClaims));
        setFreePacks(remote.packFreePacks.filter((id): id is PackId => packCatalog.some((item) => item.id === id)));
        setSquad(restoredSquad);
        const coachSave = readOwnedCoaches(
          progressRestore ? [...(Array.isArray(snapshot.ownedCoaches) ? snapshot.ownedCoaches : []), RESTORE_COACH_ID] : snapshot.ownedCoaches,
          snapshot.coachStars,
        );
        const coachLocks = readCoachLocks(snapshot.savedCoaches, coachSave.coaches);
        setCoachPulls(snapshot.coachPulls && typeof snapshot.coachPulls === 'object' ? snapshot.coachPulls : {});
        Object.assign(coachPullRegistry, snapshot.coachPulls && typeof snapshot.coachPulls === 'object' ? snapshot.coachPulls : {});
        setOwnedCoaches(coachSave.coaches);
        setSavedCoaches(coachLocks);
        setCoachStars(coachSave.stars);
        setCoachWins(normalizeCoachCounter(snapshot.coachWins));
        setCoachWinLeagueKeys(normalizeCoachWinKeys(snapshot.coachWinLeagueKeys));
        setCardLeagueKeys(normalizeCoachWinKeys(snapshot.cardLeagueKeys));
        setCoachCard(readEquippedCoach(snapshot.coachCard, coachSave.coaches, coachLocks, progressRestore ? RESTORE_COACH_ID : undefined));
        setTactic(isTactic(snapshot.tactic) ? snapshot.tactic : 'Balanced');
        setQuiz(restoreQuizState(snapshot.dailyQuiz, today));
        setPage(snapshot.page ?? 'squad');
        setNewCardIds([]);
        setManagerXp(xp);
        setRewardedLevel(Math.max(1, Math.floor(remote.packRewardedLevel || 1)));
        setDailyClaimAt(Math.max(0, Number(remote.packDailyClaimAt) || 0));
        setIconPity(Math.max(0, Math.min(PITY_LIMIT, Number(remote.packIconPity) || 0)));
        setQuests(restoredQuests);
        setClaimedClubs(Array.isArray(snapshot.claimedClubs) ? snapshot.claimedClubs : remote.claimedClubs);
        setCareer(restoredCareer);
        setStreak(normalizeStreak(snapshot.streak));
        setAchievements(normalizeAchievements(snapshot.achievements));
        setSavedMarketListings(normalizeSavedListings(snapshot.marketListings));
        setLastMatchReport(normalizeMatchReport(snapshot.lastMatchReport));
        setMatchHistory(normalizeMatchHistory(snapshot.matchHistory));
        setSeasonEpoch(Number(snapshot.seasonEpoch) === SEASON_1 ? SEASON_1 : 0);
        setLeague(restoredLeague);
        setLastActiveAt(now);
        setShowCreation(!profileConfirmed({ nickname: savedProfile.nickname || remote.managerName, teamName: savedProfile.teamName || remote.clubName }));
        setCloudSync('synced');
        setCloudReadyFor(userId);
        setToast(t('Cloud save loaded from Supabase.'));
        return;
      }

      // Existing rows written before save_data: rebuild from the JSONB columns.
      // A trigger-created default row has no club yet; keep the creation screen.
      if (!remote.ownedCards.length && !profileConfirmed({ nickname: remote.managerName, teamName: remote.clubName })) {
        setShowCreation(true);
        setCloudReadyFor(userId);
        return;
      }
      const questEnvelope = remote.dailyQuests && typeof remote.dailyQuests === 'object' && !Array.isArray(remote.dailyQuests)
        ? remote.dailyQuests as QuestState & { career?: CareerStats }
        : null;
      const cloudCareer = questEnvelope?.career;
      const questFields = questEnvelope ? { ...questEnvelope } as Partial<QuestState> & { career?: CareerStats } : null;
      if (questFields) delete questFields.career;
      const savedQuests = questFields && typeof questFields.day === 'string' ? questFields as QuestState : null;
      const restoredQuests: QuestState = savedQuests && savedQuests.day === today
        ? { ...createQuestState(today), ...savedQuests, claimed: Array.isArray(savedQuests.claimed) ? savedQuests.claimed : [] }
        : createQuestState(today);
      const restoredCareer = cloudCareer ? normalizeCareer(cloudCareer) : createCareer();
      const savedPerks = remote.perks.map(legacyPerk).filter((perk): perk is Perk => Boolean(perk));
      const avatar = (Object.keys(avatarDetails) as Avatar[]).includes(remote.avatar as Avatar) ? remote.avatar as Avatar : 'falcon';
      // A row without save_data: the server seat is still the division to use.
      const division = Math.min(divisions.length - 1, Math.max(0, Math.floor(Number(seatDivision ?? remote.division) || 0)));
      let restoredLeague: LeagueState = { ...createSeason(division, 0, []), zone: 0, zoneCount: 1 };
      serverDivisionRef.current = division;
      setServerDivision(division);
      const restoredCards = dedupeOwnedCards(withStarterRoles((Array.isArray(remote.ownedCards) ? remote.ownedCards : [])
        .filter((card): card is OwnedCard => Boolean(card) && typeof (card as OwnedCard).instanceId === 'string')
        .map((card) => refreshOwnedCard({ ...card, level: cardLevel(card.level) }))));
      let cards = seasonOneIsLive() ? withRestoredPulls(restoredCards, remote.clubName, remote.managerName) : restoredCards;
      cards = withRestoredPullDates(cards);
      // One-time progress restore for a row without save_data: LV 15, MY PRO 60, coolio.
      const progressRestore = playerNameKey(remote.clubName || '') === RESTORE_CLUB_KEY;
      if (progressRestore) cards = withRestoredProgress(cards);
      const restoredXp = progressRestore ? Math.max(Math.max(0, Math.floor(remote.xp)), RESTORE_MANAGER_XP) : Math.max(0, Math.floor(remote.xp));
      const restoredSquad = fillMissingSquad(sanitizeSquad(remote.activeSquad, {}), cards, {});
      leagueRef.current = restoredLeague;
      questsRef.current = restoredQuests;
      const restoredEmblem = EMBLEMS.find((item) => item.id === remote.emblem)?.id ?? 'shield';
      setProfile({ nickname: remote.managerName, teamName: remote.clubName, avatar, perk: savedPerks[0] ?? 'Tactical Genius', perk2: savedPerks[1], badge: remote.clubBadge || undefined, emblem: restoredEmblem, accent: remote.accent || DEFAULT_ACCENT });
      setClaimedClubs(remote.claimedClubs);
      setCoins(Math.max(0, Math.floor(remote.coins)), 'other');
      setOwned(cards);
      setPullsRestored(playerNameKey(remote.clubName || '') === RESTORE_CLUB_KEY);
      setProgressRestored(progressRestore);
      setSquad(restoredSquad);
      const restoredCoachList = readOwnedCoaches(progressRestore ? [RESTORE_COACH_ID] : [STARTER_COACH_ID]);
      setOwnedCoaches(restoredCoachList.coaches);
      setSavedCoaches([]);
      setCoachStars(restoredCoachList.stars);
      setCoachWins({});
      setCoachWinLeagueKeys([]);
      setCardLeagueKeys([]);
      setCoachCard(readEquippedCoach(undefined, restoredCoachList.coaches, [], progressRestore ? RESTORE_COACH_ID : undefined));
      setTactic('Balanced');
      setQuiz(createQuizState(today));
      setManagerXp(restoredXp);
      setRewardedLevel(Math.max(1, Math.floor(remote.packRewardedLevel || 1)));
      setDailyClaimAt(Math.max(0, Number(remote.packDailyClaimAt) || 0));
      setIconPity(Math.max(0, Math.min(PITY_LIMIT, Number(remote.packIconPity) || 0)));
      setFreePacks(remote.packFreePacks.filter((id): id is PackId => packCatalog.some((item) => item.id === id)));
      setQuests(restoredQuests);
      setCareer(restoredCareer);
      setLeague(restoredLeague);
      setShowCreation(!profileConfirmed({ nickname: remote.managerName, teamName: remote.clubName }));
      setCloudSync('synced');
      setCloudReadyFor(userId);
      setToast(t('Cloud save loaded from Supabase.'));
    });
    return () => { active = false; };
  }, [hydrated, cloudUserId, cloudRestoreNonce]);

  // One instanceId is one saved card: keep the first row and drop accidental
  // copies, so the collection and drop history cannot show the same card twice.
  useEffect(() => {
    if (!hydrated) return;
    setOwned((current) => dedupeOwnedCards(current));
  }, [hydrated, owned]);

  // Verify owned numbered cards against the server registry. An unclaimed
  // serial is removed so the card becomes Standard; an unclaimed duplicate of
  // a card that has a verified copy is dropped. A fresh lucky pull claims its
  // serial before it enters the collection, so a valid pull stays numbered.
  useEffect(() => {
    if (!hydrated || showCreation || !cloudUserId || !owned.length) return;
    let active = true;
    const season = seasonOneIsLive() ? SEASON_1 : 0;
    void fetchSerialClaims(season, owned.map((card) => card.id)).then((claimed) => {
      if (!active || !claimed) return;
      setOwned((current) => reconcileSerialCards(current, claimed));
    });
    return () => { active = false; };
  }, [hydrated, showCreation, cloudUserId, owned]);

  useEffect(() => {
    if (!hydrated) return;
    try { localStorage.setItem(PITY_STORAGE_KEY, String(iconPity)); } catch { /* storage unavailable */ }
  }, [hydrated, iconPity]);

  useEffect(() => {
    if (!hydrated) return;
    saveEcoState(ecosystem);
  }, [hydrated, ecosystem]);

  const applyLeague = useCallback((next: LeagueState): void => { leagueRef.current = next; setLeague(next); }, []);
  // A mid-day newcomer does not fit into a locked 16-club roster. Keep it at
  // 0-0, sit it out today, and start it from the next league day's round 0.
  useEffect(() => {
    if (!hydrated || showCreation || !cloudUserId || !sittingOutToday) return;
    const current = leagueRef.current;
    const user = current.teams.find((team) => team.id === 'user');
    const userClean = !user || ((user.played ?? 0) === 0 && (user.wins ?? 0) === 0 && (user.losses ?? 0) === 0
      && (user.points ?? 0) === 0 && (user.roundDiff ?? 0) === 0 && (user.form?.length ?? 0) === 0);
    if ((current.joinRound ?? 0) >= SLOTS_PER_DAY && (current.slot ?? 0) === 0 && userClean) return;
    applyLeague({
      ...current,
      joinRound: SLOTS_PER_DAY,
      slot: 0,
      matchday: 0,
      lastSlotAt: dayStartOf(Date.now()),
      dayResult: null,
      movementNotice: null,
      teams: current.teams.map((team) => (team.id === 'user' ? emptyTeamStats(team) : team)),
    });
  }, [hydrated, showCreation, cloudUserId, sittingOutToday, applyLeague]);
  // One record per club: the shared table is the truth. When its row has played
  // at least as many rounds as this device, adopt its numbers — so two devices,
  // or a device that missed the :30 slots, show the same row. The table never
  // lowers a record that this device just wrote and is still syncing.
  useEffect(() => {
    if (!canonicalSeat || canonicalSeat.division !== league.division
      || canonicalSeat.season !== league.season || (league.dayKey && canonicalSeat.dayKey !== league.dayKey)) return;
    const current = league.teams.find((team) => team.id === 'user');
    if (!current) return;
    const localPlayed = (current.wins ?? 0) + (current.losses ?? 0) + teamDraws(current);
    if (canonicalSeat.played < localPlayed) return;
    if (current.wins === canonicalSeat.wins && current.losses === canonicalSeat.losses
      && teamDraws(current) === canonicalSeat.draws && current.roundDiff === canonicalSeat.roundDiff
      && current.points === canonicalSeat.points) return;
    applyLeague({
      ...league,
      teams: league.teams.map((team) => (team.id === 'user'
        ? { ...team, wins: canonicalSeat.wins, losses: canonicalSeat.losses, draws: canonicalSeat.draws, roundDiff: canonicalSeat.roundDiff, points: canonicalSeat.points }
        : team)),
    });
  }, [canonicalSeat, league, applyLeague]);
  const syncEcosystem = useCallback((now: number, reconcile = true): void => {
    const before = ecoRef.current;
    const advanced = advanceEcoState(before, now, ecoRanges);
    // The server's canonical destination wins over the local AI walk, so an AI
    // club promoted by `finalize_league_day` is seated there on every client.
    // Once the registry is loaded, a club without a destination keeps the
    // division it already had: only the server may move an AI club.
    const serverSeats = aiDivisionsRef.current;
    const serverOwned = Object.keys(serverSeats).length > 0;
    const overlaid = overlayAiDivisions(advanced.teams, serverSeats);
    const seated = serverOwned
      ? overlaid.map((team) => {
          if (serverSeats[team.id] !== undefined) return team;
          const previous = before.teams.find((entry) => entry.id === team.id)?.division;
          return previous === undefined || previous === team.division ? team : { ...team, division: previous };
        })
      : overlaid;
    const after = { ...advanced, teams: normalizeEcoTeams(seated, now) };
    const changed = after.teams.some((team, index) => {
      const previous = before.teams[index];
      return !previous
        || previous.ovr !== team.ovr
        || previous.division !== team.division
        || previous.played !== team.played
        || previous.points !== team.points
        || (previous.form ?? []).join('') !== (team.form ?? []).join('');
    });
    if (changed) {
      ecoRef.current = after;
      ecoSnapshot = after.teams;
      setEcosystem(after);
    }
    // Reconcile even when the ecosystem did not roll over: this repairs stale
    // saved rooms whose bot seats no longer match the division's real clubs.
    // The midnight clock rolls the ladder first and only reconciles after the
    // final table has been evaluated, so promotion/relegation never re-ranks a
    // half-rebuilt room.
    if (!reconcile) return;
    const current = leagueRef.current;
    const next = reconcileLeagueTeams(current, after.teams);
    if (next !== current) {
      leagueRef.current = next;
      setLeague(next);
    }
  }, []);
  /**
   * Follows the division the server's `finalize_league_day` wrote for this club.
   *
   * Division moves belong to the server: both seats reject client division
   * writes (supabase/league-day-finalize.sql), so a club that was offline while
   * the day closed can no longer push its stale division back and undo a
   * promotion. The room is rebuilt for the adopted division and the league clock
   * is left untouched, so no played :30 is re-simulated or paid twice.
   */
  const adoptServerDivision = useCallback((division: number): void => {
    const local = leagueRef.current;
    // The server is the only owner of a club's division (both seats reject
    // client writes), so the local room follows it exactly — even a repair of
    // several divisions. Otherwise a stale save stays in a division no one
    // else can see.
    if (division === local.division) return;
    const next: LeagueState = { ...local, division, zone: 0, zoneCount: 1, teams: createLeagueTeams(division) };
    leagueRef.current = next;
    setLeague(next);
  }, []);
  // The canonical AI destinations are loaded once per season and refreshed after
  // every server finalize, so the local AI pool follows the shared table.
  useEffect(() => {
    if (!hydrated || showCreation || !session?.userId) return;
    const season = Math.max(1, Math.floor(Number(league.season) || 1));
    let active = true;
    void standingsService.fetchClubDivisions(season)
      .then((snapshot) => {
        // The registry holds each club's latest server destination, so every
        // client seats the same AI clubs even when the last finalize is older
        // than one day.
        if (!active || !Object.keys(snapshot.divisions).length) return;
        aiDivisionsRef.current = snapshot.divisions;
        syncEcosystem(Date.now());
      })
      .catch(() => { /* table not installed yet: keep the local AI walk */ });
    return () => { active = false; };
  }, [hydrated, showCreation, session?.userId, league.season, syncEcosystem]);
  /**
   * Records the server's division and moves the room to it.
   *
   * `profiles.division` / `league_teams.division` are the only division a club
   * has. A browser save that disagrees is a stale copy: the server value wins,
   * and the room is rebuilt from that division so the standings, the fixtures
   * and the AI seats all point at the same table.
   */
  const applyServerDivision = useCallback((division: number | null): void => {
    if (division === null || !Number.isFinite(division)) return;
    const next = Math.max(0, Math.min(divisions.length - 1, Math.floor(division)));
    serverDivisionRef.current = next;
    setServerDivision((current) => (current === next ? current : next));
    adoptServerDivision(next);
  }, [adoptServerDivision]);
  // Read the server seat on load, so a save made in another division cannot
  // keep the club in a room the server no longer places it in.
  useEffect(() => {
    if (!hydrated || showCreation || !session?.userId) return;
    let active = true;
    void leagueService.fetchMyDivision(session.userId)
      // No server row yet (or the read failed): the local division stays usable
      // until the server answers, and the next pass reads it again.
      .then((division) => { if (active) applyServerDivision(division ?? leagueRef.current.division); })
      .catch(() => { if (active) applyServerDivision(leagueRef.current.division); });
    return () => { active = false; };
  }, [hydrated, showCreation, session?.userId, league.season, applyServerDivision]);
  const settleLeagueClockLocked = useCallback(async (now: number): Promise<void> => {
    const opening = leagueRef.current;
    const todayKey = dayKeyOf(now);
    // The day about to close is decided from its shared 16-club table, so load it
    // before the clock flips; a closed day's rows stay readable after midnight.
    let canonical: CanonicalDay | null = null;
    if (opening.dayKey && opening.dayKey !== todayKey && (opening.slot ?? 0) > 0 && Number(opening.season) >= 1) {
      try {
        // Never let a hung read stall the 15-second league clock: fall back to
        // the local room when the shared table does not answer quickly.
        let timer = 0;
        const rows = await Promise.race([
          standingsService.fetchDivision(opening.division, {
            season: opening.season,
            dayKey: opening.dayKey,
          }),
          new Promise<SharedStanding[]>((resolve) => {
            timer = window.setTimeout(() => resolve([]), 4000);
          }),
        ]).finally(() => window.clearTimeout(timer));
        if (rows.length >= ZONE_SIZE) {
          canonical = {
            season: opening.season,
            dayKey: opening.dayKey,
            division: opening.division,
            userId: sessionRef.current,
            rows,
          };
        }
      } catch (error) {
        console.warn('[league_standings] Could not read the closing table; using the local room.', error);
      }
    }
    // Roll the AI ladder first so a midnight promotion/relegation rebuilds the
    // new division from the clubs that actually finished 1–3 and 14–16.
    syncEcosystem(now, false);
    // Prefetch the day's locked fixtures while the synchronous catch-up runs, so
    // the recap can report the server's real results for those very rounds.
    const recapDayKey = opening.dayKey ?? dayKeyOf(now);
    const lockedFixtures = standingsService.fetchLockedFixtures(recapDayKey, opening.division, opening.season);
    // One claim per locked league round: win 150, draw 60, loss 0. The
    // deterministic ref `league:<day>:<round>` makes every claim idempotent
    // (a repeat answers ALREADY_CLAIMED, which is ignored), so a caught-up
    // fixture pays once even when several tabs or reloads replay the same day.
    const claimLeagueMatches = async (list: LeagueMatchLog[]): Promise<void> => {
      if (!cloudUserId) return;
      let latestCoins: number | null = null;
      for (const match of list) {
        if (match.coins <= 0) continue;
        const kind: CoinReason = match.won ? 'league_win' : match.draw ? 'league_draw' : 'league_loss';
        if (kind === 'league_loss') continue;
        const reward = await claimRewardOnServer(kind, `league:${match.dayKey}:${match.slot}`, match.coins);
        if (reward.ok) latestCoins = reward.coins;
      }
      if (latestCoins !== null) applyServerCoins(latestCoins);
    };
    const current = leagueRef.current;
    const result = advanceLeague(current, now, teamRatingRef.current, liveSlotRef.current, canonical, ownLineupRef.current);
    let next = result.league;
    // The season countdown is the calendar month: roll into the next season
    // without needing a reload if the app stays open across midnight on the 1st.
    const elapsedMonths = monthsBetween(next.monthKey ?? monthKeyOf(now), monthKeyOf(now));
    if (elapsedMonths > 0) {
      const startMonthKey = next.monthKey ?? monthKeyOf(now);
      const startSeason = Math.max(1, Number(next.season) || 0);
      const closedDivision = result.dayResult?.division ?? opening.division;
      const closedTable = sortLeague(opening.teams);
      const fallbackPlace = Math.max(1, closedTable.findIndex((team) => team.id === 'user') + 1);
      const closedPlace = result.dayResult?.rank ?? fallbackPlace;
      let season = startSeason;
      let working = next;
      let localCoins = 0;
      const prizeClaims: Array<{ monthKey: string; season: number; division: number; place: number }> = [];
      for (let month = 0; month < elapsedMonths; month += 1) {
        const closedMonthKey = monthKeyOfIndex(monthIndex(startMonthKey) + month);
        if (cloudUserId) prizeClaims.push({ monthKey: closedMonthKey, season, division: closedDivision, place: closedPlace });
        else localCoins += seasonPayout(divisions[closedDivision].reward, closedPlace);
        season += 1;
        // The division does not slide on a new month: the server's daily
        // promotion/relegation pass owns it, and the room only resets its records.
        working = { ...createSeason(next.division, season, working.trophies), monthKey: monthKeyOfIndex(monthIndex(startMonthKey) + month + 1) };
      }
      next = working;
      let noticeCoins = localCoins;
      if (cloudUserId) {
        let claimedCoins = 0;
        let serverCoins: number | null = null;
        for (const claim of prizeClaims) {
          const claimResult = await claimSeasonPrizeOnServer(claim.monthKey, claim.season, claim.division, claim.place);
          if (claimResult.ok) {
            claimedCoins += claimResult.amount;
            serverCoins = claimResult.coins;
          }
        }
        if (serverCoins !== null) applyServerCoins(serverCoins);
        noticeCoins = claimedCoins;
      } else if (localCoins > 0) {
        setCoins((value) => value + localCoins, 'season_prize', monthKeyOfIndex(monthIndex(startMonthKey)));
      }
      setSeasonNotice({ season, from: next.division, to: next.division, coins: noticeCoins, packs: 0 });
    }
    // Seat the new day's promoted/relegated AI clubs in the live room.
    next = reconcileLeagueTeams(next, ecoRef.current.teams);
    if (next !== current) {
      leagueRef.current = next;
      setLeague(next);
      const eliteDay = result.dayResult && result.dayResult.division === divisions.length - 1 && result.dayResult.rank <= promotionSlots(result.dayResult.division, 1) ? result.dayResult : null;
      if (result.matches.length || result.dayResult) {
        // The recap reports the server's locked fixtures for the rounds this
        // catch-up played — the exact rows `league_standings` ranks — so a
        // missed :30 can never read `2W — 2L` in the recap while the 16-club
        // table ranks the same rounds as a sweep.
        const days = [...new Set(result.matches.map((match) => match.dayKey))];
        const serverMatches: LeagueMatchLog[] = [];
        let usedServer = true;
        for (const dayKey of days) {
          const closing = canonical && canonical.dayKey === dayKey ? canonical : null;
          const division = closing?.division ?? opening.division;
          const season = closing?.season ?? next.season;
          const rows = closing && closing.rows.length >= ZONE_SIZE
            ? closing.rows
            : await standingsService.fetchDivision(division, { season, dayKey });
          const fixtures = dayKey === recapDayKey
            ? await lockedFixtures
            : await standingsService.fetchLockedFixtures(dayKey, division, season);
          const local = result.matches.filter((match) => match.dayKey === dayKey);
          const locked = lockedRecapMatches(rows, fixtures, sessionRef.current ?? '', dayKey, local.map((match) => match.slot));
          // A day whose rounds are not all locked keeps its local catch-up, so
          // the recap never drops a match the table still carries.
          if (locked.length === local.length) serverMatches.push(...locked);
          else { serverMatches.push(...local); usedServer = false; }
        }
        // Nothing was locked yet (a brand-new day): keep the local catch-up.
        const matches = serverMatches.length ? serverMatches : result.matches;
        let coins = usedServer && serverMatches.length
          ? serverMatches.reduce((sum, match) => sum + match.coins, 0)
          : result.coins;
        if (eliteDay) {
          // Division 15 top 3: match coins and the 22,500 bonus are two
          // separate ledger entries, never one merged claim.
          const matchCoins = matches.reduce((sum, match) => sum + match.coins, 0);
          if (matchCoins) {
            if (cloudUserId) {
              await claimLeagueMatches(matches);
            } else {
              setCoins((value) => value + matchCoins, leagueCoinReason(matches, false), `league:${recapDayKey}`);
            }
          }
          const season = Math.max(1, Math.floor(Number(opening.season) || 1));
          if (cloudUserId) {
            const bonus = await claimEliteBonusOnServer(season, eliteDay.dayKey, eliteDay.division, eliteDay.rank);
            if (bonus.ok) applyServerCoins(bonus.coins);
          } else {
            setCoins((value) => value + eliteDay.coins, 'promotion', `elite:${season}:${eliteDay.dayKey}`);
          }
          coins = matchCoins + eliteDay.coins;
        } else if (coins) {
          if (cloudUserId) {
            await claimLeagueMatches(matches);
          } else {
            setCoins((value) => value + coins, leagueCoinReason(matches, Boolean(result.dayResult?.promoted)), `league:${recapDayKey}`);
          }
        }
        setRecap({ matches, coins, day: result.dayResult });
      } else if (result.coins) {
        if (cloudUserId) {
          const reward = await claimRewardOnServer('league', `league:${recapDayKey}`, result.coins);
          if (reward.ok) applyServerCoins(reward.coins);
        } else {
          setCoins((value) => value + result.coins, 'other', `league:${recapDayKey}`);
        }
      }
    }
    // Automatic league slots keep MY PRO progressing while the manager is away.
    // Auto matches use a reduced, fixed XP award so 24 slots/day lands at the
    // intended 4–6 month 50→99 pace instead of maxing the card in two months.
    const pro = myProRef.current;
    if (pro && result.matches.length && new Set(Object.values(squadRef.current).filter(Boolean)).has(pro.instanceId)) {
      const autoKills = result.matches.length * 5;
      const wins = result.matches.filter((match) => match.won).length;
      const autoClutches = wins ? Math.max(1, Math.round(wins * 0.2)) : 0;
      const autoPicks = Math.max(0, Math.round(autoKills * 0.04));
      const gained = result.matches.reduce((sum, match) => sum + (match.won ? 100 : 65), 0);
      const drill = myProDrillFor(pro);
      const drillProgress = { ...drill, kills: drill.kills + autoKills };
      const drillReady = !drillProgress.rewarded && (drillProgress.scrimWins >= MY_PRO_DRILL_SCRIMS || drillProgress.kills >= MY_PRO_DRILL_KILLS);
      const drillXp = drillReady ? MY_PRO_DRILL_XP : 0;
      const oldRank = myProRankForXp(pro.myProXp);
      const updated = withMyProXp(pro, gained + drillXp, {
        wins: myProTraitCap('wins', cardWins(pro.wins) + wins),
        kills: myProTraitCap('kills', cardKills(pro.kills) + autoKills),
        myProClutches: myProTraitCap('myProClutches', Math.max(0, Number(pro.myProClutches) || 0) + autoClutches),
        myProPicks: myProTraitCap('myProPicks', Math.max(0, Number(pro.myProPicks) || 0) + autoPicks),
        myProDrill: drillReady ? { ...drillProgress, rewarded: true, resetAt: dayStartAfter(Date.now()) } : drillProgress,
      });
      myProRef.current = updated.card;
      setOwned((cards) => cards.map((card) => card.myPro ? updated.card : card));
      if (updated.rank > oldRank || updated.newTraits.length || drillXp) {
        const notices = [`⚡ ${t('League clock')} +${gained + drillXp} XP`];
        if (updated.rank > oldRank) notices.push(`OVR ${50 + updated.rank}`);
        if (drillXp) notices.push(t('Daily Pro Drill complete'));
        if (updated.newTraits.length) notices.push(`🏅 ${updated.newTraits.join(' · ')}`);
        setToast(notices.join(' · '));
      }
    }
    syncEcosystem(now);
    const today = dayKeyOf(now);
    if (questsRef.current.day !== today) {
      const fresh = createQuestState(today);
      questsRef.current = fresh;
      setQuests(fresh);
    }
    setQuiz((current) => current.day === today ? current : createQuizState(today));
    // Every closed day is finalized server-side: the RPC ranks each division's
    // canonical 16 clubs and moves all of them once — real managers in
    // `league_teams` + `profiles`, AI clubs in `league_club_divisions`.
    const closedSeason = Math.max(1, Math.floor(Number(opening.season) || 1));
    // The day closes server-side at 00:05 UTC+8, before the 00:30 first round.
    // A browser may finalize a closed day only inside that same early window;
    // a late login just adopts the server's division instead of moving clubs
    // again in the middle of the day.
    const beforeFirstRound = now < leagueDayStart(now) + SLOT_OFFSET_MIN * 60000;
    const finalizeTasks = [...new Set(result.closedDays)].map((dayKey) => {
      const finalize = beforeFirstRound
        ? standingsService.finalizeLeagueDay({ season: closedSeason, dayKey })
        : Promise.resolve({ ok: true, season: closedSeason, divisions: 0, moved: 0, clubs: 0 });
      return finalize
        .then((done) => {
          if (!done.ok) return undefined;
          return standingsService.fetchClubDivisions(closedSeason).then((snapshot) => {
            if (Object.keys(snapshot.divisions).length) {
              aiDivisionsRef.current = snapshot.divisions;
              syncEcosystem(Date.now());
            }
            // Follow the seat the same pass wrote for this club, so the local
            // room can never celebrate a promotion the server did not apply.
            const userId = sessionRef.current;
            return userId ? leagueService.fetchMyDivision(userId) : null;
          }).then((division) => applyServerDivision(division));
        })
        .catch((error) => console.warn('[league_standings] Could not finalize the closed day.', error));
    });
    // Monthly reset: every real manager drops 4 divisions (Div 15 → 11,
    // Div 5 → 1), whatever their rank; AI clubs do not move.
    // It runs after the closed day's pass, so a daily move and the month drop
    // stack in that order and every browser adopts the same seat.
    //
    // The drop may run on the first day of a month only (UTC+8). That is the
    // one pass where the previous day — the last day of the closed month — has
    // just closed. On any other day the month is only marked as seen, so a
    // late pass calls nothing and nobody sinks 4 divisions mid-month.
    const clock = leagueClockUtc8(now);
    const closedMonth = monthKeyOfIndex(monthIndex(clock.monthKey) - 1);
    const monthStart = clock.day === 1;
    const monthUnseen = monthlyDropMonthRef.current !== closedMonth;
    const applyMonthly = Boolean(sessionRef.current) && monthUnseen && monthStart && beforeFirstRound;
    if (monthUnseen) monthlyDropMonthRef.current = closedMonth;
    void Promise.allSettled(finalizeTasks).then(async () => {
      if (!applyMonthly || !sessionRef.current) return;
      const done = await leagueService.applyMonthlyHumanRelegation(closedMonth);
      if (!done.ok) return;
      const snapshot = await standingsService.fetchClubDivisions(closedSeason);
      if (Object.keys(snapshot.divisions).length) {
        aiDivisionsRef.current = snapshot.divisions;
        syncEcosystem(Date.now());
      }
      const division = await leagueService.fetchMyDivision(sessionRef.current);
      applyServerDivision(division);
    });
  }, [syncEcosystem, adoptServerDivision, applyServerDivision, applyServerCoins, cloudUserId]);
  /** Serializes the async league-clock pass so a slow read cannot double-advance. */
  const settleLeagueClock = useCallback(async (now: number): Promise<void> => {
    if (settleBusyRef.current) return;
    settleBusyRef.current = true;
    try {
      await settleLeagueClockLocked(now);
    } finally {
      settleBusyRef.current = false;
    }
  }, [settleLeagueClockLocked]);

  const refreshApp = useCallback((): void => {
    // A full app reload is the most reliable PWA sync: it re-fetches the cloud
    // profile, live league rows, market listings and the latest roster snapshot.
    window.setTimeout(() => window.location.reload(), 550);
  }, []);

  useEffect(() => {
    if (!hydrated || showCreation) return;
    // A remote club waits for its server division before the clock can close a
    // round: a day closed in the wrong room would move every seat in it.
    if (leagueService.isRemote && session?.userId && serverDivision === null) return;
    settleLeagueClock(Date.now());
    const timer = window.setInterval(() => { setLastActiveAt(Date.now()); settleLeagueClock(Date.now()); }, 15000);
    const mark = (): void => { setLastActiveAt(Date.now()); settleLeagueClock(Date.now()); };
    document.addEventListener('visibilitychange', mark);
    window.addEventListener('focus', mark);
    window.addEventListener('beforeunload', mark);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', mark); window.removeEventListener('focus', mark); window.removeEventListener('beforeunload', mark); };
  }, [hydrated, showCreation, settleLeagueClock, serverDivision, session?.userId]);

  useEffect(() => { if (!toast) return; const timeout = window.setTimeout(() => setToast(''), 2600); return () => window.clearTimeout(timeout); }, [toast]);

  // A promotion/relegation summary is saved with the league so it survives a
  // reload or a fresh device; show it once, then clear it so a refresh does not
  // replay the same popup.
  useEffect(() => {
    if (!hydrated || showCreation) return;
    const notice = league.movementNotice;
    if (!notice) return;
    setRecap((current) => current ?? { matches: [], coins: notice.coins, day: notice });
    if (leagueRef.current.movementNotice) applyLeague({ ...leagueRef.current, movementNotice: null });
  }, [hydrated, showCreation, league.movementNotice, applyLeague]);

  /** Applies a server reward result: coins, free packs and rewarded level. */
  const adoptReward = useCallback((result: { coins: number; freePacks: string[] | null; rewardedLevel?: number }): void => {
    applyServerCoins(result.coins);
    if (result.freePacks) setFreePacks(result.freePacks.filter((id): id is PackId => packCatalog.some((item) => item.id === id)));
    if (typeof result.rewardedLevel === 'number') setRewardedLevel(result.rewardedLevel);
  }, [applyServerCoins]);
  const level = managerLevel(managerXp);
  const perks = useMemo<Perk[]>(() => [profile.perk, ...(profile.perk2 ? [profile.perk2] : [])], [profile.perk, profile.perk2]);
  // Slot 1 scales at LVL 15 / 30, Slot 2 (unlocked LVL 5) at LVL 20 / 40.
  const perkValues = {
    chemistry: perks.includes('Tactical Genius') ? perkScale(level, 1, [3, 6, 10]) : 0,
    aim: perks.includes('Aim Coach') ? perkScale(level, 1, [2, 4, 6]) : 0,
    quickSellPct: perks.includes('Scout Master') ? perkScale(level, 1, [15, 25, 40]) : 0,
    clutch: perks.includes('Clutch Master') ? perkScale(level, 2, [3, 6, 9]) : 0,
    matchPrizePct: (perks.includes('Match Prize Booster') ? perkScale(level, 2, [20, 35, 50]) : 0)
      + (perks.includes('Coin Boost') ? perkScale(level, 2, [15, 25, 40]) : 0),
  };
  // The free pack is a calendar reward: claimed today, ready again at 00:00.
  const dailyReadyAt = dailyClaimAt ? dayStartAfter(dailyClaimAt) : 0;
  // "Open Again" repeats the last pack that was opened, if the club can pay.
  const againPack = packId ? packCatalog.find((item) => item.id === packId) : undefined;
  const againPrice = againPack ? Math.round(againPack.price * (1 - storeDiscount(level))) : 0;
  const againReady = Boolean(againPack) && (againPack!.price === 0 ? Date.now() >= dailyReadyAt : coins >= againPrice);
  const againNote = !againPack ? '' : againPack.price === 0
    ? (againReady ? '' : `${t('Next free pack at')} 00:00`)
    : (againReady ? '' : `${t('Not enough coins')} · ${againPrice.toLocaleString()} ${t('coins')}`);
  const quizDone = quiz.day === dayKeyOf(Date.now()) && quiz.completed;

  /* ---------------------------------------------------- achievements ----- */
  const albumTeamCount = useMemo(() => CLUB_GROUPS.filter((club) => club.players.every((player) => Boolean(albumLocks[player.id]))).length, [albumLocks]);
  const divisionRank = useMemo(() => Math.max(1, sortLeague(league.teams).findIndex((team) => team.id === 'user') + 1), [league.teams]);
  const bestOwnedOvr = useMemo(() => owned.reduce((best, card) => Math.max(best, cardPower(card).ovr), 0), [owned]);
  const eliteOwned = useMemo(() => owned.filter((card) => card.ovr >= 85).length, [owned]);
  const mythicOwned = useMemo(() => owned.filter((card) => card.ovr >= 90 && card.ovr <= 92).length, [owned]);
  useEffect(() => {
    if (!hydrated || bestOwnedOvr <= 0) return;
    setAchievements((current) => current.stats.bestOvr >= bestOwnedOvr ? current : { ...current, stats: { ...current.stats, bestOvr: bestOwnedOvr } });
  }, [bestOwnedOvr, hydrated]);
  const achievementCtx: AchievementContext = {
    level,
    wins: career.wins,
    matches: career.matches,
    bestOvr: Math.max(achievements.stats.bestOvr, bestOwnedOvr),
    ownedCount: owned.length,
    eliteOwned,
    mythicOwned,
    albumCards: Object.keys(albumLocks).length,
    albumTeams: albumTeamCount,
    coaches: new Set(ownedCoaches.filter((coach) => coach.id !== STARTER_COACH_ID).map((coach) => coach.id)).size,
    packsOpened: achievements.stats.packsOpened,
    marketSales: achievements.stats.marketSales,
    trades: achievements.stats.trades,
    divisionRank,
    bestStreak: Math.max(achievements.stats.bestStreak, streak.count),
  };
  const claimAchievement = async (id: string): Promise<void> => {
    const def = ACHIEVEMENTS.find((entry) => entry.id === id);
    if (!def || achievements.claimed.includes(id) || achievementClaimRef.current.has(id)) return;
    if (achievementProgress(def, achievementCtx) < def.target) return;
    achievementClaimRef.current.add(id);
    let reward = def.reward;
    if (cloudUserId) {
      const result = await claimRewardOnServer('achievement', def.id);
      if (!result.ok) { achievementClaimRef.current.delete(id); setToast(result.message); return; }
      reward = result.amount;
      adoptReward(result);
    } else {
      setCoins((value) => value + def.reward, 'achievement', def.id);
    }
    setAchievements((current) => current.claimed.includes(id) ? current : { ...current, claimed: [...current.claimed, id] });
    setToast(`🏆 ${t(def.name)} · +${reward.toLocaleString()} ${t('coins')}${def.title ? ` · ${t('Title unlocked:')} ${t(def.title)}` : ''}`);
  };
  const equipTitle = (title?: string): void => {
    setProfile((current) => ({ ...current, title }));
    setToast(title ? `🏅 ${t('Title equipped:')} ${t(title)}` : t('Profile title removed.'));
  };
  const albumCardCount = Object.keys(albumLocks).length + savedCoaches.length;
  const claimAlbumMilestone = async (target: number): Promise<void> => {
    const reward = ALBUM_MILESTONES.find((item) => item.target === target);
    if (!reward || albumMilestoneClaims.includes(target) || albumCardCount < target) return;
    let coinsReward = reward.coins;
    if (cloudUserId) {
      const result = await claimRewardOnServer('album_milestone', String(target));
      if (!result.ok) { setToast(result.message); return; }
      coinsReward = result.amount;
      adoptReward(result);
    } else {
      setCoins((current) => current + reward.coins, 'album_milestone', `album:${target}`);
      if (reward.pack) setFreePacks((current) => [...current, reward.pack as PackId]);
    }
    setAlbumMilestoneClaims((current) => current.includes(target) ? current : [...current, target]);
    setToast(`📚 ${target === ALBUM_TOTAL_CARDS ? t('FULL ALBUM COMPLETE') : `${target.toLocaleString()} ${t('album cards')}`} · +${coinsReward.toLocaleString()} ${t('coins')}${reward.pack ? ` · 1× ${t(reward.pack === 'legend' ? 'Legend Pack' : 'Prime Pack')}` : ''}${reward.title ? ` · ${t('Title unlocked:')} ${GRAND_COLLECTOR_TITLE}` : ''}`);
    playSound('win');
  };
  // 6/6 = all five album players plus the club's head coach. The reward is
  // intentionally small: 1,000 coins and one cosmetic Prime Pack.
  useEffect(() => {
    if (!hydrated) return;
    const newly = albumBonusClubs.filter((clubName) => {
      if (albumCoachBonusClubs.includes(clubName)) return false;
      const coach = clubHeadCoach(clubName);
      return Boolean(coach && ownedCoaches.some((owned) => owned.id === coach.id));
    });
    if (!newly.length) return;
    setAlbumCoachBonusClubs((current) => [...new Set([...current, ...newly])]);
    if (cloudUserId) {
      void (async () => {
        let lastCoins = coins;
        let lastPacks: string[] | null = null;
        let total = 0;
        for (const clubName of newly) {
          const result = await claimRewardOnServer('album_coach', clubName);
          if (!result.ok) { setToast(result.message); return; }
          lastCoins = result.coins;
          lastPacks = result.freePacks;
          total += result.amount;
        }
        applyServerCoins(lastCoins);
        if (lastPacks) setFreePacks(lastPacks.filter((id): id is PackId => packCatalog.some((item) => item.id === id)));
        setToast(`🎧 ${newly.join(', ')} · 6/6 ${t('TEAM + COACH')} · +${total.toLocaleString()} ${t('coins')} · 1× ${t('Prime Pack')}`);
        playSound('win');
      })();
      return;
    }
    setCoins((current) => current + newly.length * ALBUM_COACH_COIN_BONUS, 'album_milestone', `album-coach:${newly.join(',')}`);
    setFreePacks((current) => [...current, ...newly.map(() => 'prime' as PackId)]);
    setToast(`🎧 ${newly.join(', ')} · 6/6 ${t('TEAM + COACH')} · +${(newly.length * ALBUM_COACH_COIN_BONUS).toLocaleString()} ${t('coins')} · 1× ${t('Prime Pack')}`);
    playSound('win');
  }, [hydrated, albumBonusClubs, albumCoachBonusClubs, ownedCoaches]);

  /* ---------------------------------------------------- daily streak ----- */
  const claimDailyStreak = async (): Promise<void> => {
    const now = Date.now();
    const today = dayKeyOf(now);
    const yesterday = dayKeyOf(now - 86400000);
    const localDay = streakClaimDay(streak, today, yesterday);
    if (!localDay || streakLockRef.current === today) { setToast(t('Today\'s streak reward is already claimed.')); return; }
    streakLockRef.current = today;
    let day = localDay;
    let coinsReward: number = STREAK_REWARDS[localDay - 1].coins;
    const rewardPack = STREAK_REWARDS[localDay - 1].pack;
    let serverFreePacks: string[] | null = null;
    if (cloudUserId) {
      const result = await claimRewardOnServer('streak');
      if (!result.ok) { streakLockRef.current = ''; setToast(result.message); return; }
      day = result.day > 0 ? result.day : localDay;
      coinsReward = result.amount;
      applyServerCoins(result.coins);
      serverFreePacks = result.freePacks ?? null;
    } else {
      setCoins((current) => current + coinsReward, 'streak', today);
    }
    setStreak({ count: day, lastDay: today, best: Math.max(streak.best, day) });
    setAchievements((current) => ({ ...current, stats: { ...current.stats, bestStreak: Math.max(current.stats.bestStreak, day) } }));
    if (rewardPack || day === 7) {
      if (cloudUserId) {
        if (serverFreePacks) setFreePacks(serverFreePacks.filter((id): id is PackId => packCatalog.some((item) => item.id === id)));
        setToast(`📅 ${t('Day 7 streak reward')} · 1× ${t('Starter Pack')}`);
      } else {
        const cards = generatePack('starter').map((card) => { const copy = { ...card, level: cardLevel(card.level) }; delete copy.revealed; return withCardOrigin(copy, profile.nickname || t('Manager'), '7-Day Login Streak'); });
        setOwned((current) => [...current, ...cards]);
        setNewCardIds((current) => [...current, ...cards.map((card) => card.instanceId)]);
        setPackCoaches([]);
        setPack(cards);
        bumpQuest('packs');
        setToast(`📅 ${t('Day 7 streak reward')} · 1× ${t('Starter Pack')}`);
      }
    } else {
      setToast(`📅 ${t('Day')} ${day} ${t('streak reward')} · +${coinsReward.toLocaleString()} ${t('coins')}`);
    }
  };

  /* ----------------------------------------------------- p2p trades ----- */
  const mergeTrades = (incoming: P2PTrade[]): void => {
    setTrades((current) => {
      const map = new Map(current.map((trade) => [trade.id, trade]));
      incoming.forEach((trade) => map.set(trade.id, trade));
      return [...map.values()].sort((left, right) => right.createdAt - left.createdAt).slice(0, 40);
    });
  };
  const grantBundle = (bundle: TradeBundle, remove?: TradeBundle): void => {
    const incomingCards = bundle.cards.map((card) => cardFromSnapshot(card, 'trade')).filter((card): card is OwnedCard => Boolean(card));
    const incomingCoaches = bundle.coaches.flatMap((id) => { const base = coachFor(id); return base ? [coachCopy(base)] : []; });
    const removeIds = new Set((remove?.cards ?? []).map((card) => String(card.instanceId ?? '')).filter(Boolean));
    const removeCoaches = remove?.coaches ?? [];
    setOwned((current) => [...current.filter((card) => !removeIds.has(card.instanceId)), ...incomingCards]);
    if (incomingCards.length) setNewCardIds((current) => [...current, ...incomingCards.map((card) => card.instanceId)]);
    if (removeIds.size) setSquad((current) => Object.fromEntries(Object.entries(current).map(([role, id]) => [role, removeIds.has(id) ? '' : id])) as Record<Role, string>);
    setOwnedCoaches((current) => {
      const kept = removeCoachCopies(current, removeCoaches, savedCoaches, coachCard);
      return kept.length ? [...kept, ...incomingCoaches] : current;
    });
  };
  const settleTrade = async (trade: P2PTrade): Promise<void> => {
    if (!cloudUserId || trade.status === 'pending' || tradeSettledRef.current.has(trade.id)) return;
    const isSender = trade.senderId === cloudUserId;
    if (isSender ? trade.senderApplied : trade.recipientApplied) return;
    tradeSettledRef.current.add(trade.id);
    if (trade.status === 'accepted') {
      if (isSender) {
        // The offer was escrowed when it was sent; the sender only receives now.
        const settled = await tradeSettleCoinsOnServer(trade.id, 'sender');
        if (!settled.ok) { tradeSettledRef.current.delete(trade.id); setToast(settled.message); return; }
        applyServerCoins(settled.coins);
        grantBundle(trade.request);
      } else {
        const requestIds = trade.request.cards.map((card) => String(card.instanceId ?? '')).filter(Boolean);
        const ownedIds = new Set(owned.map((card) => card.instanceId));
        if (requestIds.some((id) => !ownedIds.has(id)) || trade.request.coins > coins || trade.request.coaches.some((id) => !ownedCoaches.some((coach) => coach.id === id))) {
          tradeSettledRef.current.delete(trade.id);
          setToast(t('This trade can no longer settle — a requested item moved.'));
          return;
        }
        const settled = await tradeSettleCoinsOnServer(trade.id, 'recipient');
        if (!settled.ok) { tradeSettledRef.current.delete(trade.id); setToast(settled.message); return; }
        applyServerCoins(settled.coins);
        grantBundle(trade.offer, trade.request);
      }
      setAchievements((current) => ({ ...current, stats: { ...current.stats, trades: current.stats.trades + 1 } }));
    } else if (isSender) {
      // Declined or cancelled: return the escrowed offer to the sender.
      const settled = await tradeSettleCoinsOnServer(trade.id, 'sender');
      if (!settled.ok) { tradeSettledRef.current.delete(trade.id); setToast(settled.message); return; }
      applyServerCoins(settled.coins);
      grantBundle(trade.offer);
    } else {
      tradeSettledRef.current.delete(trade.id);
      return;
    }
    const nextTrade = { ...trade, [isSender ? 'senderApplied' : 'recipientApplied']: true } as P2PTrade;
    setTrades((current) => current.map((entry) => entry.id === trade.id ? nextTrade : entry));
    void markTradeApplied(trade.id, isSender ? 'sender' : 'recipient');
    void broadcastTrade({ type: 'applied', trade: nextTrade });
    setToast(trade.status === 'accepted'
      ? `🤝 ${t('Trade completed with')} ${isSender ? trade.recipientName : trade.senderName}`
      : `↩️ ${t('Trade offer returned to your club.')}`);
  };
  const tradeEventRef = useRef<(event: TradeEvent) => void>(() => undefined);
  const tradeSyncRef = useRef<(rows: P2PTrade[]) => void>(() => undefined);
  tradeEventRef.current = (event: TradeEvent): void => {
    mergeTrades([event.trade]);
    if (event.type === 'created' && event.trade.recipientId === cloudUserId) {
      setToast(`🔔 ${t('You received a trade offer!')}`);
      playSound('click');
    }
    void settleTrade(event.trade);
  };
  tradeSyncRef.current = (rows: P2PTrade[]): void => {
    mergeTrades(rows);
    rows.forEach((trade) => { void settleTrade(trade); });
  };
  useEffect(() => {
    if (!cloudUserId) { setTrades([]); return; }
    let active = true;
    const reload = (): void => { void fetchTrades(cloudUserId).then((rows) => { if (active) tradeSyncRef.current(rows); }); };
    reload();
    const timer = window.setInterval(reload, 30_000);
    const unsubscribe = subscribeTrades((event) => tradeEventRef.current(event));
    return () => { active = false; window.clearInterval(timer); unsubscribe(); };
  }, [cloudUserId]);
  const incomingTradeCount = cloudUserId ? trades.filter((trade) => trade.recipientId === cloudUserId && trade.status === 'pending').length : 0;
  const openTradeWith = (target: TradeTarget): void => {
    if (!cloudUserId) { setToast(t('Sign in with Supabase to trade with real managers.')); return; }
    if (target.userId === cloudUserId) { setToast(t('That is your own club.')); return; }
    setTradeTarget(target);
  };
  const sendTradeOffer = async ({ offer, request }: { offer: TradeBundle; request: TradeBundle }): Promise<boolean> => {
    if (!cloudUserId || !tradeTarget) return false;
    if (offer.coins > coins) { setToast(t('Not enough coins for that offer.')); return false; }
    const trade = await createTrade({
      senderId: cloudUserId,
      senderName: profile.nickname || t('Manager'),
      senderClub: clubLabel(profile.teamName),
      recipientId: tradeTarget.userId,
      recipientName: tradeTarget.managerName,
      recipientClub: tradeTarget.clubName,
      offer,
      request,
    });
    if (!trade) { setToast(t('Could not send the offer. Run the p2p_trades SQL and try again.')); return false; }
    // The server escrows the coins; it rejects the offer when the balance is short.
    const escrowed = await tradeEscrowCoinsOnServer(trade.id, offer.coins);
    if (!escrowed.ok) {
      await respondTrade(trade.id, cloudUserId, 'cancelled');
      setToast(escrowed.message);
      return false;
    }
    applyServerCoins(escrowed.coins);
    // Escrow the cards so the same card cannot be promised twice.
    const outIds = new Set(offer.cards.map((card) => String(card.instanceId ?? '')).filter(Boolean));
    setOwned((current) => current.filter((card) => !outIds.has(card.instanceId)));
    setNewCardIds((current) => current.filter((id) => !outIds.has(id)));
    setSquad((current) => Object.fromEntries(Object.entries(current).map(([role, id]) => [role, outIds.has(id) ? '' : id])) as Record<Role, string>);
    if (offer.coaches.length) setOwnedCoaches((current) => removeCoachCopies(current, offer.coaches, savedCoaches, coachCard));
    mergeTrades([trade]);
    void broadcastTrade({ type: 'created', trade });
    setToast(`🤝 ${t('Trade offer sent to')} ${tradeTarget.managerName}.`);
    setTradeTarget(null);
    return true;
  };
  const respondToTradeOffer = async (trade: P2PTrade, status: 'accepted' | 'declined' | 'cancelled'): Promise<void> => {
    if (!cloudUserId) return;
    if (status === 'accepted') {
      const requestIds = trade.request.cards.map((card) => String(card.instanceId ?? '')).filter(Boolean);
      const ownedIds = new Set(owned.map((card) => card.instanceId));
      if (requestIds.some((id) => !ownedIds.has(id)) || trade.request.coins > coins || trade.request.coaches.some((id) => !ownedCoaches.some((coach) => coach.id === id))) {
        setToast(t('You no longer own everything this offer asks for. Decline it first.'));
        return;
      }
    }
    setTradeBusy(trade.id);
    const updated = await respondTrade(trade.id, cloudUserId, status);
    setTradeBusy(null);
    if (!updated) { setToast(t('That trade is no longer pending.')); return; }
    mergeTrades([updated]);
    void broadcastTrade({ type: status, trade: updated });
    if (status !== 'accepted') setToast(status === 'declined' ? t('Trade declined.') : t('Trade offer cancelled.'));
    void settleTrade(updated);
  };

  useEffect(() => {
    if (!hydrated || showCreation || level <= rewardedLevel || levelRewardClaimRef.current) return;
    if (cloudUserId) {
      levelRewardClaimRef.current = true;
      void claimRewardOnServer('level_reward', String(level)).then((result) => {
        levelRewardClaimRef.current = false;
        if (!result.ok) {
          if (result.code !== 'NO_LEVEL_REWARD') setToast(result.message);
          return;
        }
        applyServerCoins(result.coins);
        setRewardedLevel(result.rewardedLevel);
        setLevelUp({ level: result.rewardedLevel, coins: result.amount });
      });
      return;
    }
    let bonus = 0;
    for (let next = rewardedLevel + 1; next <= level; next += 1) bonus += levelReward(next);
    setCoins((current) => current + bonus, 'level_reward', String(level));
    setRewardedLevel(level);
    setLevelUp({ level, coins: bonus });
  }, [hydrated, showCreation, level, rewardedLevel, cloudUserId]);

  useEffect(() => {
    if (!levelUp) return;
    const timeout = window.setTimeout(() => setLevelUp(null), 4600);
    return () => window.clearTimeout(timeout);
  }, [levelUp]);

  const squadCards = roles.map((role) => owned.find((card) => card.instanceId === squad[role])).filter((card): card is OwnedCard => Boolean(card));
  const myProCard = owned.find((card) => card.myPro) ?? null;
  // The feed never starts empty on reload: this club's own rare pulls are
  // rebuilt from the save (certificate dates) until the server feed catches up.
  const ownedRareDrops = useMemo<LiveDrop[]>(() => {
    if (!hydrated) return [];
    const playerDrops = dedupeOwnedCards(owned)
      // A club-made MY PRO card is not a pack pull, so it never joins the feed.
      .filter((card) => !card.myPro && isTickerRareDrop(card))
      .map((card) => ({
        id: `owned-${card.instanceId}`,
        playerName: card.name,
        cardName: card.name,
        puller: card.pulledBy || profile.nickname || 'Manager',
        clubName: clubLabel(profile.teamName),
        serial: card.serial ?? '',
        tier: tierFromOvr(card.ovr),
        rarity: rarityForOvr(card.ovr),
        ovr: card.ovr,
        card: { ...card } as Record<string, unknown>,
        createdAt: card.pulledAt || lastActiveAt,
      }));
    // This club's 85+ OVR coaches keep their feed rows after a reload.
    const coachDrops = ownedCoaches
      .filter((coach) => coach.ovr >= 85)
      .map((coach) => createCoachLiveDrop(coach, coach.pulledBy || profile.nickname || 'Manager', clubLabel(profile.teamName)));
    return [...playerDrops, ...coachDrops]
      .sort((left, right) => right.createdAt - left.createdAt)
      .slice(0, 20);
  }, [hydrated, owned, ownedCoaches, profile.nickname, profile.teamName, lastActiveAt]);
  const liveDropFeed = useMemo(() => [...myLiveDrops, ...ownedRareDrops], [myLiveDrops, ownedRareDrops]);
  const myProRef = useRef<OwnedCard | null>(null);
  myProRef.current = myProCard;
  // Evolution stars are applied per copy: +1 OVR, CHEM and TACT per star.
  const equippedCoachCopy = ownedCoaches.find((coach) => coach.instanceId === coachCard) ?? ownedCoaches[0] ?? STARTER_COACH;
  const equippedCoach = coachWithStars(equippedCoachCopy, coachStars[equippedCoachCopy.instanceId ?? '']);
  /** The coach equipped right now, read at match end so a stale callback cannot win for an old coach. */
  const equippedCoachRef = useRef(equippedCoach);
  equippedCoachRef.current = equippedCoach;
  // Offline league rounds (server-simulated or seeded) also count as coach wins.
  // Each won round counts once, tracked by its league round key.
  useEffect(() => {
    if (!hydrated || showCreation) return;
    if (cloudUserId && cloudReadyFor !== cloudUserId) return;
    const counted = new Set(coachWinLeagueKeys);
    // A round played live online is already counted by recordCareerMatch, so
    // its key is only marked as seen here and never adds another win.
    const liveKeys = new Set<string>();
    matchHistory.forEach((report) => {
      if (report.kind !== 'league') return;
      const round = liveLeagueRound(report);
      if (!round) return;
      const key = leagueRoundKey(round.dayKey, round.slot);
      if (!counted.has(key)) liveKeys.add(key);
    });
    const fresh = leagueAutoHistory
      .filter((match) => match.won && !counted.has(match.id) && !liveKeys.has(match.id))
      .map((match) => match.id);
    const additions = [...liveKeys, ...fresh];
    if (!additions.length) return;
    setCoachWinLeagueKeys((current) => [...new Set([...current, ...additions])]);
    if (fresh.length) setCoachWins((current) => ({ ...current, [equippedCoach.id]: (current[equippedCoach.id] ?? 0) + fresh.length }));
  }, [hydrated, showCreation, cloudUserId, cloudReadyFor, leagueAutoHistory, coachWinLeagueKeys, matchHistory, equippedCoach.id]);
  // Offline league rounds also write the card back of the five starters:
  // matches +1, a win on a won round, and kills by the match length.
  useEffect(() => {
    if (!hydrated || showCreation) return;
    if (cloudUserId && cloudReadyFor !== cloudUserId) return;
    const counted = new Set(cardLeagueKeys);
    // A round played live online is already counted by recordCareerMatch, so
    // its key is only marked as seen here and never adds another match.
    const liveKeys = new Set<string>();
    matchHistory.forEach((report) => {
      if (report.kind !== 'league') return;
      const round = liveLeagueRound(report);
      if (!round) return;
      const key = leagueRoundKey(round.dayKey, round.slot);
      if (!counted.has(key)) liveKeys.add(key);
    });
    const fresh = leagueAutoHistory.filter((match) => !counted.has(match.id) && !liveKeys.has(match.id));
    const additions = [...liveKeys, ...fresh.map((match) => match.id)];
    if (!additions.length) return;
    setCardLeagueKeys((current) => [...new Set([...current, ...additions])]);
    if (!fresh.length) return;
    const freshWins = fresh.filter((match) => match.won).length;
    const freshKills = fresh.reduce((total, match) => total + Math.max(1, Math.round((Math.max(0, match.score.us) + Math.max(0, match.score.them)) * 1.15)), 0);
    const starterIds = new Set(Object.values(squadRef.current).filter(Boolean));
    setOwned((current) => {
      let nextMyPro: OwnedCard | null = null;
      const next = current.map((card) => {
        if (!starterIds.has(card.instanceId)) return card;
        const advanced = {
          ...card,
          matches: Math.max(cardWins(card.wins), Math.floor(Number(card.matches) || 0)) + fresh.length,
          wins: cardWins(card.wins) + freshWins,
          kills: cardKills(card.kills) + freshKills,
        };
        if (advanced.myPro) {
          advanced.wins = myProTraitCap('wins', advanced.wins);
          advanced.kills = myProTraitCap('kills', advanced.kills);
          nextMyPro = advanced;
        }
        return advanced;
      });
      if (nextMyPro) myProRef.current = nextMyPro;
      return next;
    });
  }, [hydrated, showCreation, cloudUserId, cloudReadyFor, leagueAutoHistory, cardLeagueKeys, matchHistory, squad]);
  const ownedCoachCards = useMemo(
    () => ownedCoaches.map((coach) => coachWithStars(coach, coachStars[coach.instanceId])),
    [ownedCoaches, coachStars],
  );
  // A sold, traded or album-locked coach never leaves the squad slot empty.
  useEffect(() => {
    if (!hydrated) return;
    if (!ownedCoaches.length) {
      const fresh = starterCoachCopy();
      setOwnedCoaches([fresh]);
      setCoachStars((current) => ({ ...current, [fresh.instanceId]: 1 }));
      return;
    }
    if (ownedCoaches.some((coach) => coach.instanceId === coachCard && !savedCoaches.includes(coach.instanceId))) return;
    const next = ownedCoaches.find((coach) => !savedCoaches.includes(coach.instanceId));
    if (next) setCoachCard(next.instanceId);
  }, [hydrated, ownedCoaches, coachCard, savedCoaches]);
  const coachChemistryBonus = equippedCoach.chemBonus;
  const coachTacticalBonus = equippedCoach.tacticalBonus;
  const myProChemistryBonus = myProCard
    && squadCards.some((card) => card.instanceId === myProCard.instanceId)
    && myProTraitsFor(myProCard).includes('Tactical Genius') ? MY_PRO_TRAIT_BONUS['Tactical Genius'].chem : 0;
  const chemistry = calculateChemistry(squadCards, perks, perkValues.chemistry, coachChemistryBonus, myProChemistryBonus);
  // Canonical Team OVR = exact average of the 5 active cards + chemistry and
  // coach tactical bonuses. This is the one number shown on every screen and
  // written to the league row, so a club never reads 67 in the table and 71 on
  // its own squad page.
  const chemBonus = squadCards.length ? Math.round(chemistry / 25) : 0;
  const teamRating = squadCards.length
    ? Math.min(99, Math.round(squadCards.reduce((sum, card) => sum + cardPower(card).ovr, 0) / squadCards.length) + chemBonus + coachTacticalBonus)
    : 0;
  const displayTeamOvr = teamRating;
  teamRatingRef.current = teamRating;

  // Cloud save: debounce the live club into the `profiles` row, and mirror the seat
  // plus season record into `league_teams` so every division table sees real users.
  useEffect(() => {
    if (!hydrated || showCreation || !cloudUserId || cloudReadyFor !== cloudUserId || packBusy) return;
    const userId = cloudUserId;
    const userRow = league.teams.find((team) => team.id === 'user');
    // One record per club: when the canonical row has caught up with this device,
    // mirror it; otherwise keep the local room so a lagging read never lowers a
    // record. `league_teams` has no draws column, so draws fold into its losses.
    const localWins = userRow?.wins ?? 0;
    const localLosses = userRow?.losses ?? 0;
    const localDraws = userRow ? teamDraws(userRow) : 0;
    const seat = canonicalSeat && canonicalSeat.division === league.division
      && canonicalSeat.played >= localWins + localLosses + localDraws
      ? canonicalSeat
      : null;
    const record = seat
      ? { wins: seat.wins, losses: seat.losses + seat.draws, roundDiff: seat.roundDiff, points: seat.points }
      : sittingOutToday
        ? { wins: 0, losses: 0, roundDiff: 0, points: 0 }
        : { wins: localWins, losses: localLosses, roundDiff: userRow?.roundDiff ?? 0, points: userRow?.points ?? 0 };
    const saveData: SaveData = { profile, coins, owned, squad, albumLocks, albumBonusClubs, albumCoachBonusClubs, albumMilestoneClaims, freePacks, coachCard, ownedCoaches, savedCoaches, coachPulls, coachStars: coachStarSave(ownedCoaches, coachStars), coachId: equippedCoachId, coachWins, coachWinLeagueKeys, cardLeagueKeys, tactic, page, newCardIds, managerXp, league, dailyClaimAt, rewardedLevel, lastActiveAt, quests, dailyQuiz: quiz, claimedClubs, career, myProCard: owned.find((card) => card.myPro) ?? null, seasonZero: true, seasonEpoch, pullsRestored, progressRestored,
streak, achievements, marketListings: savedMarketListings, lastMatchReport, matchHistory, savedAt: Date.now() };
    const snapshot = {
      clubName: clubLabel(profile.teamName),
      managerName: profile.nickname || 'NEW MANAGER',
      avatar: profile.avatar,
      level,
      xp: managerXp,
      perks,
      coins,
      division: league.division,
      zone: league.zone ?? 0,
      ownedCards: owned,
      activeSquad: squad,
      dailyQuests: { ...quests, career },
      clubBadge: profile.badge ?? '',
      emblem: profile.emblem ?? 'shield',
      accent: profile.accent || DEFAULT_ACCENT,
      claimedClubs,
      teamOvr: displayTeamOvr || Math.max(1, userRow?.ovr ?? 0),
      wins: record.wins,
      losses: record.losses,
      roundDiff: record.roundDiff,
      points: record.points,
      saveData,
      coinReason: coinReasonRef.current?.reason ?? null,
      coinRef: coinReasonRef.current?.ref ?? null,
    };
    const coinStamp = coinReasonStampRef.current;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (packBusyRef.current) return;
      void (async () => {
        const saved = await saveCloudProfile(userId, snapshot);
        // A stale tab must not overwrite a newer cloud save: reload the server club.
        if (saved.ok && saved.stale) {
          if (!cancelled) {
            setToast(t('This tab was out of date. The newest cloud save was loaded.'));
            forceCloudRestoreRef.current = true;
            localSaveAtRef.current = 0;
            setCloudSync('synced');
            setCloudReadyFor(null);
            setCloudRestoreNonce((value) => value + 1);
          }
          return;
        }
        // The trigger already cleared these columns; drop the local copy only
        // when no newer coin change arrived while the save was in flight.
        if (saved.ok && coinReasonStampRef.current === coinStamp) coinReasonRef.current = null;
        if (!cancelled) setCloudSync(saved.ok ? 'synced' : 'error');
        if (!saved.ok) {
          if (!cancelled && !saveErrorToastRef.current) {
            saveErrorToastRef.current = true;
            setToast(saved.message);
          }
          return;
        }
        if (!cancelled) {
          // Server-owned pack state always wins over the local copy.
          if (saved.dailyClaimAt !== dailyClaimAt) setDailyClaimAt(saved.dailyClaimAt);
          if (saved.iconPity !== iconPity) setIconPity(saved.iconPity);
          if (saved.rewardedLevel !== rewardedLevel) setRewardedLevel(saved.rewardedLevel);
          const serverPacks = saved.freePacks.filter((id): id is PackId => packCatalog.some((item) => item.id === id));
          if (serverPacks.join(',') !== freePacks.join(',')) setFreePacks(serverPacks);
        }
        // The server owns coins. When its balance differs from this tab, adopt it.
        if (!cancelled && saved.coins !== coins) {
          applyServerCoins(saved.coins);
          return;
        }
        await leagueService.saveMyTeam({
          userId,
          clubName: snapshot.clubName,
          division: snapshot.division,
          zone: snapshot.zone,
          squadOvr: displayTeamOvr || Math.max(1, userRow?.ovr ?? 0),
          wins: record.wins,
          losses: record.losses,
          roundDiff: record.roundDiff,
          points: record.points,
        });
      })();
    }, 1000);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [hydrated, showCreation, cloudUserId, cloudReadyFor, packBusy, canonicalSeat, sittingOutToday, profile, managerXp, perks, coins, level, teamRating, league, page, newCardIds, dailyClaimAt, rewardedLevel, iconPity, owned, squad, albumLocks, albumBonusClubs, albumCoachBonusClubs, albumMilestoneClaims, freePacks, coachCard, ownedCoaches, savedCoaches, coachPulls, coachStars, coachWins, coachWinLeagueKeys, cardLeagueKeys, tactic, quests, quiz, claimedClubs, career, streak, achievements, savedMarketListings, lastMatchReport, matchHistory, pullsRestored, progressRestored]);

  // Live division: every real manager registered in this division shares one
  // 16-seat table (PLAYER rows) and only the remaining seats are AI clubs.
  // Refreshed every minute so a manager who registers mid-day appears for everyone.
  useEffect(() => {
    if (!hydrated || showCreation || !cloudUserId) return;
    const userId = cloudUserId;
    const division = Math.max(0, Math.min(divisions.length - 1, Math.floor(Number(league.division) || 0)));
    let active = true;
    const toSeat = (row: OnlineTeamRow): LeagueTeam => ({
      id: `online-${row.userId}`,
      userId: row.userId,
      name: row.clubName,
      manager: row.managerName,
      avatar: row.avatar,
      kind: 'human',
      ovr: row.squadOvr,
      played: row.wins + row.losses,
      wins: row.wins,
      losses: row.losses,
      roundDiff: row.roundDiff,
      points: row.points,
    });
    const pull = (): void => {
      void leagueService.fetchDivision(division).then((rows) => {
        if (!active) return;
        const current = leagueRef.current;
        const rawDivision = Number(current.division);
        const currentDivision = Number.isFinite(rawDivision)
          ? Math.max(0, Math.min(divisions.length - 1, Math.floor(rawDivision)))
          : null;
        // A valid, different division means this response belongs to an older room.
        if (currentDivision !== null && currentDivision !== division) return;
        const rivals = rows.filter((row) => row.userId !== userId).map(toSeat);
        // The division is one shared table: normalise an invalid division and any
        // restored zone to Division 1-style 0 / Zone A before merging, so bot
        // seat ids match on every client.
        const base = current.division === division && current.zone === 0 && current.zoneCount === 1
          ? current
          : { ...current, division, zone: 0, zoneCount: 1 };
        const next = mergeOnlineRivals(base, rivals);
        if (next !== current) { leagueRef.current = next; setLeague(next); }
      });
    };
    pull();
    const timer = window.setInterval(pull, 60000);
    return () => { active = false; window.clearInterval(timer); };
  }, [hydrated, showCreation, cloudUserId, league.division]);

  const squadDuelists: Duelist[] = squadCards.map((card) => {
    const power = cardPower(card);
    // MY PRO mastery is already included in cardPower; matchEngine adds the
    // manager-perk extras on top. Stored card values stay untouched.
    // Chemistry is NOT folded into AIM here any more: every match path adds the
    // same `chemistryPower` for each player, so a 68-chemistry club can never
    // play with two different strengths on the radar and in the table.
    return {
      name: card.name,
      role: card.role,
      // The slot the card actually occupies — the role-fit penalty depends on it.
      slot: roles.find((role) => squad[role] === card.instanceId) ?? card.role,
      ovr: power.ovr,
      aim: Math.min(99, power.aim + Math.max(0, perkValues.aim - 2)),
      rfl: Math.min(99, power.rfl),
      sns: Math.min(99, power.sns),
      clt: Math.min(99, power.clt + perkValues.clutch),
    };
  });
  // One lineup snapshot feeds the live radar, Skip and every hourly league round.
  ownLineupRef.current = squadDuelists.length
    ? { lineup: squadDuelists.map((player) => ({ ...player })), chemistry, coachTactical: coachTacticalBonus }
    : undefined;
  const openCreation = (nextProfile: Profile): void => {
    // A fresh Season 1 club opens playable: four 40–46 OVR Bronze starters plus
    // the 50 OVR MY PRO card, one for every role and all five in the lineup.
    const myPro = createMyProCard({
      userId: session?.userId ?? 'local',
      name: nextProfile.nickname || t('Manager'),
      country: 'MN',
      role: 'Rifler',
      style: nextProfile.avatar,
      club: clubLabel(nextProfile.teamName),
      crest: nextProfile.emblem ?? 'shield',
    });
    const starters = [...createStarterCards(roles.filter((role) => role !== myPro.role)), myPro];
    const nextSquad = fillMissingSquad(emptySquad, starters, {});
    const freshLeague = seasonOneIsLive() ? createSeasonOneLeague() : createSeason(0, 0, []);
    leagueRef.current = freshLeague;
    const startCoins = startingCoins();
    setLeague(freshLeague); setCoins(startCoins, 'other'); setProfile(nextProfile); setOwned(starters); setAlbumLocks({}); setAlbumBonusClubs([]); setAlbumCoachBonusClubs([]); setAlbumMilestoneClaims([]); setFreePacks([]); setSquad(nextSquad);     const freshCoaches = [starterCoachCopy()]; setCoachCard(freshCoaches[0].instanceId); setOwnedCoaches(freshCoaches); setSavedCoaches([]); setCoachStars({ [freshCoaches[0].instanceId]: 1 }); setCoachWins({}); setCoachWinLeagueKeys([]); setCardLeagueKeys([]); setTactic('Balanced');     setShowCreation(false); setCareer(createCareer()); setAchievements(createAchievements()); setStreak(createStreak()); setSeasonEpoch(seasonOneIsLive() ? SEASON_1 : 0); setToast(`${t('Club created. Starter Coach equipped · Division 1 · Zone A with')} ${startCoins.toLocaleString()} ${t('coins')}.`);
  };
  /** Clears the loaded club between accounts; world state (ecosystem, pity) stays global. */
  function resetClub(): void {
    const freshLeague = seasonOneIsLive() ? createSeasonOneLeague() : createSeason(0, 0, []);
    const freshQuests = createQuestState();
    leagueRef.current = freshLeague;
    questsRef.current = freshQuests;
    setProfile(createProfile()); setClaimedClubs([]); setSeasonEpoch(0); setPullsRestored(false); setProgressRestored(false); setCoins(startingCoins(), 'other'); setStreak(createStreak()); setAchievements(createAchievements()); setSavedMarketListings([]); setOwned([]); setAlbumLocks({}); setAlbumBonusClubs([]); setAlbumCoachBonusClubs([]); setAlbumMilestoneClaims([]); setFreePacks([]); setSquad(emptySquad); const freshCoaches = [starterCoachCopy()]; setCoachCard(freshCoaches[0].instanceId); setOwnedCoaches(freshCoaches); setSavedCoaches([]); setCoachStars({ [freshCoaches[0].instanceId]: 1 }); setCoachWins({}); setCoachWinLeagueKeys([]); setCardLeagueKeys([]); setTactic('Balanced'); setPage('squad'); setShowCreation(false); setNewCardIds([]); setManagerXp(0); setRewardedLevel(managerLevel(0)); setDailyClaimAt(0); setLevelUp(null); setLeague(freshLeague); setQuests(freshQuests); setQuiz(createQuizState(dayKeyOf(Date.now()))); setQuizOpen(false); setPack(null); setPackCoaches([]); setRecap(null); setSeasonNotice(null); setCareer(createCareer()); setLastActiveAt(Date.now());
  }
  const handleLogout = (): void => {
    setSession(null);
    setHydrated(false);
    resetClub();
    void authService.signOut().catch(() => { /* the local session is already cleared */ });
  };
  const bumpQuest = (id: QuestId): void => {
    const current = questsRef.current;
    const today = dayKeyOf(Date.now());
    const base = current.day === today ? current : createQuestState(today);
    if (base.claimed.includes(id)) {
      if (base !== current) { questsRef.current = base; setQuests(base); }
      return;
    }
    const definition = questDef(id);
    const count = base[id] + 1;
    const next: QuestState = { ...base, [id]: count };
    questsRef.current = next;
    setQuests(next);
    if (count === definition.target) setToast(`${t('Daily quest ready to claim:')} ${t(definition.title)} · +${definition.reward} ${t('coins')}`);
  };
  const claimQuest = async (id: QuestId): Promise<void> => {
    const current = questsRef.current;
    const today = dayKeyOf(Date.now());
    const base = current.day === today ? current : createQuestState(today);
    const definition = questDef(id);
    if (base.claimed.includes(id) || base[id] < definition.target) return;
    let reward = definition.reward;
    if (cloudUserId) {
      const result = await claimRewardOnServer(coinReasonForQuest(id), id);
      if (!result.ok) { setToast(result.message); return; }
      reward = result.amount;
      applyServerCoins(result.coins);
    } else {
      setCoins((value) => value + definition.reward, coinReasonForQuest(id), id);
    }
    const next: QuestState = { ...base, claimed: [...base.claimed, id] };
    questsRef.current = next;
    setQuests(next);
    setToast(`${t('Quest claimed:')} ${t(definition.title)} · +${reward} ${t('coins')}`);
  };
  const awardMvpBonus = async (amount: number): Promise<void> => {
    const bonus = amount > 0 ? amount : MVP_BONUS;
    if (cloudUserId) {
      const result = await claimRewardOnServer('mvp', '', bonus);
      if (!result.ok) { setToast(result.message); return; }
      applyServerCoins(result.coins);
      setToast(`${t('Match MVP bonus')} · +${result.amount} ${t('coins')}`);
      return;
    }
    setCoins((value) => value + bonus, 'other', 'mvp');
    setToast(`${t('Match MVP bonus')} · +${bonus} ${t('coins')}`);
  };
  const recordCareerMatch = useCallback((won: boolean, map: RadarMapId, score: { us: number; them: number }, opponent: string, board?: MatchScoreboard, asScrim = false, draw = false): void => {
    // Coach star wins accrue to whoever was equipped for this match.
    if (won) setCoachWins((current) => ({ ...current, [equippedCoachRef.current.id]: (current[equippedCoachRef.current.id] ?? 0) + 1 }));
    const at = Date.now();
    setCareer((current) => ({
      matches: current.matches + 1,
      wins: current.wins + (won ? 1 : 0),
      mapCounts: { ...current.mapCounts, [map]: (current.mapCounts[map] ?? 0) + 1 },
      recent: [...current.recent, { at, result: won ? 'W' as const : draw ? 'D' as const : 'L' as const, us: score.us, them: score.them, opponent }].slice(-5),
    }));
    // Star progress belongs to the five starters. Kills scale with match length,
    // so a card needs a real career — not one long session — to reach five stars.
    const starterIds = new Set(Object.values(squadRef.current).filter(Boolean));
    const matchKills = Math.max(1, Math.round((Math.max(0, score.us) + Math.max(0, score.them)) * 1.15));
    setOwned((current) => current.map((card) => {
      if (!starterIds.has(card.instanceId)) return card;
      const cardMvp = Boolean(board && board.mvp.team === 'us' && board.mvp.name === card.name);
      const advanced = {
        ...card,
        kills: cardKills(card.kills) + matchKills,
        wins: cardWins(card.wins) + (won ? 1 : 0),
        // Card-back career log: every start counts, plus any match MVP award.
        matches: Math.max(cardWins(card.wins), Math.floor(Number(card.matches) || 0)) + 1,
        mvps: Math.max(0, Math.floor(Number(card.mvps) || 0)) + (cardMvp ? 1 : 0),
      };
      if (advanced.myPro) {
        advanced.wins = myProTraitCap('wins', advanced.wins);
        advanced.kills = myProTraitCap('kills', advanced.kills);
      }
      // MY PRO levels through its own 50→99 curve, not the five-star ladder.
      return card.myPro ? advanced : grantCardXp(advanced, SCRIM_CARD_XP);
    }));
    const pro = myProRef.current;
    if (!pro || !board || !starterIds.has(pro.instanceId)) return;
    const row = board.rows.find((entry) => entry.team === 'us' && entry.name === pro.name);
    if (!row) return;
    const gained = row.kills * 10 + row.assists * 4 + (row.mvp ? 25 : 0) + (won ? 40 : 0);
    const drill = myProDrillFor(pro);
    const drillProgress = { ...drill, scrimWins: drill.scrimWins + (won && asScrim ? 1 : 0), kills: drill.kills + row.kills };
    const drillReady = !drillProgress.rewarded && (drillProgress.scrimWins >= MY_PRO_DRILL_SCRIMS || drillProgress.kills >= MY_PRO_DRILL_KILLS);
    const drillXp = drillReady ? MY_PRO_DRILL_XP : 0;
    const oldRank = myProRankForXp(pro.myProXp);
    const result = withMyProXp(pro, gained + drillXp, {
      wins: myProTraitCap('wins', cardWins(pro.wins) + (won ? 1 : 0)),
      kills: myProTraitCap('kills', cardKills(pro.kills) + matchKills),
      // Career tracking is written here too: this card replaces the one the
      // starter loop above updated, so its MVP/match counters would be lost.
      matches: Math.max(cardWins(pro.wins), Math.floor(Number(pro.matches) || 0)) + 1,
      mvps: Math.max(0, Math.floor(Number(pro.mvps) || 0)) + (row.mvp ? 1 : 0),
      myProClutches: myProTraitCap('myProClutches', Math.max(0, Number(pro.myProClutches) || 0) + row.clutches),
      myProPicks: myProTraitCap('myProPicks', Math.max(0, Number(pro.myProPicks) || 0) + row.openingKills),
      myProDrill: drillReady ? { ...drillProgress, rewarded: true, resetAt: dayStartAfter(Date.now()) } : drillProgress,
    });
    myProRef.current = result.card;
    setOwned((current) => current.map((card) => card.myPro ? result.card : card));
    const notices: string[] = [];
    if (result.rank > oldRank) notices.push(`⬆ ${t('MY PRO LEVEL UP!')} OVR ${50 + result.rank}`);
    if (drillXp > 0) notices.push(`🎯 ${t('Daily Pro Drill complete')} +${drillXp} XP`);
    if (result.newTraits.length) notices.push(`🏅 ${result.newTraits.join(' · ')}`);
    if (notices.length) setToast(`${pro.name} · ${notices.join(' · ')} · +${gained} XP`);
  }, [t]);
  const updateMyProPhoto = (photo: string | null): void => {
    const current = myProRef.current;
    if (!current) return;
    const next: OwnedCard = { ...current, myProPhoto: photo || undefined };
    myProRef.current = next;
    setOwned((cards) => cards.map((card) => card.myPro ? next : card));
    setLiveInspect((card) => card?.myPro ? { ...card, myProPhoto: photo || undefined } : card);
    setToast(photo ? t('MY PRO photo updated') : t('MY PRO photo removed'));
  };
  const createMyPro = (input: { nickname: string; country: string; role: Role; style: Avatar }): void => {
    if (level < MY_PRO_MIN_LEVEL) { setToast(t('Manager LV 5 unlocks MY PRO.')); return; }
    if (myProRef.current) { setToast(t('You already created your MY PRO card.')); return; }
    const name = input.nickname.trim().slice(0, 22);
    if (!name) { setToast(t('Choose a nickname')); return; }
    const card = createMyProCard({
      userId: session?.userId ?? 'local',
      name,
      country: input.country,
      role: input.role,
      style: input.style,
      club: clubLabel(profile.teamName),
      crest: profile.emblem ?? 'shield',
    });
    setOwned((current) => [...current.filter((item) => !item.myPro), card]);
    setSquad((current) => current[card.role] ? current : { ...current, [card.role]: card.instanceId });
    setMyProOpen(false);
    setToast(`✨ ${name} · ${t('MY PRO card created')} · OVR 50 · ${t(roleLabel(card.role))}`);
  };
  const updateSquad = (next: Record<Role, string>): void => { setSquad(next); };
  const resolveScrimmage = async (won: boolean, asScrim = true, opponentId?: string): Promise<void> => {
    const today = dayKeyOf(Date.now());
    const current = questsRef.current;
    const base = current.day === today ? current : createQuestState(today);
    // The 5-a-day allowance counts Scrimmage (Friendly) matches only, win or loss, and resets with the daily quests.
    const previousScrims = Math.max(0, Math.floor(Number(base.scrims) || 0));
    const played = asScrim ? Math.min(SCRIM_DAILY_LIMIT, previousScrims + 1) : previousScrims;
    if (asScrim) {
      const counted: QuestState = { ...base, scrims: played };
      questsRef.current = counted;
      setQuests(counted);
    }
    const scrimNote = asScrim ? ` · ${played}/${SCRIM_DAILY_LIMIT} ${t('daily scrims')}` : '';
    const managerXpGain = won ? MANAGER_XP.scrimWin : MANAGER_XP.scrimLoss;
    bumpQuest('scrim');
    bumpQuest('train');
    if (!won) {
      setManagerXp((value) => value + managerXpGain);
      setToast(asScrim ? `${t('Scrimmage lost')} · +${managerXpGain} ${t('Manager XP')}${scrimNote}` : `${t('Challenge lost')} · +${managerXpGain} ${t('Manager XP')}`);
      return;
    }
    // Every starter earns card XP on a friendly win, even after the daily coin cap.
    const starterIds = new Set(Object.values(squad).filter(Boolean));
    setOwned((current) => current.map((card) => starterIds.has(card.instanceId) ? grantCardXp(card, SCRIM_CARD_XP) : card));
    setManagerXp((value) => value + managerXpGain);
    const afterPlay = questsRef.current;
    if (afterPlay.scrimWins >= SCRIM_WIN_CAP) {
      setToast(`${t('Scrimmage win')} · +${SCRIM_CARD_XP} XP ${t('per starter')} · +${managerXpGain} ${t('Manager XP')} · ${t('daily paid-win cap reached')} (${SCRIM_WIN_CAP}/${SCRIM_WIN_CAP})${scrimNote}`);
      return;
    }
    const next: QuestState = { ...afterPlay, scrimWins: afterPlay.scrimWins + 1 };
    questsRef.current = next;
    setQuests(next);
    const baseReward = opponentId ? (SCRIM_OPPONENT_REWARDS[opponentId] ?? SCRIM_WIN_COINS) : SCRIM_WIN_COINS;
    let prize = Math.round(baseReward * (1 + perkValues.matchPrizePct / 100));
    if (cloudUserId) {
      const result = opponentId ? await claimScrimWinOnServer(opponentId) : await claimRewardOnServer('scrim_win');
      if (!result.ok) { setToast(result.message); return; }
      prize = result.amount;
      applyServerCoins(result.coins);
    } else {
      setCoins((value) => value + prize, 'scrim_win');
    }
    setToast(`${t('Scrimmage win:')} +${prize} ${t('coins')} · +${SCRIM_CARD_XP} XP ${t('per starter')} · +${managerXpGain} ${t('Manager XP')} · ${next.scrimWins}/${SCRIM_WIN_CAP} ${t('paid wins')}${scrimNote}`);
  };
  // Sticker Album vault. Locked copies stay in the club but are hidden from
  // every inventory screen and action (lineup, trade-up, market, sell, fodder).
  const albumLockedIds = useMemo(() => new Set(Object.values(albumLocks).filter((id): id is string => Boolean(id))), [albumLocks]);
  const inventory = useMemo(() => owned.filter((card) => !albumLockedIds.has(card.instanceId)), [owned, albumLockedIds]);
  const toggleAlbumLock = (card: OwnedCard): void => {
    if (albumLockedIds.has(card.instanceId)) {
      setAlbumLocks((current) => {
        const next = { ...current };
        delete next[card.id];
        return next;
      });
      setToast(`🔓 ${card.name} ${t('returned to inventory. Album slot stays collected.')}`);
      return;
    }
    if (card.myPro) { setToast(t('MY PRO cards cannot be locked into the album.')); return; }
    // One player = one album slot: another copy already holds this player's slot.
    if (albumLocks[card.id] && albumLocks[card.id] !== card.instanceId) {
      setToast(`✅ ${card.name} · ${t('Already in Album')} — ${t('this duplicate can be sold, traded or used in a Trade-Up.')}`);
      return;
    }
    if (Object.values(squad).includes(card.instanceId) || card.id === coachCard) {
      setToast(t('Remove this card from your active lineup before locking it to the album.'));
      return;
    }
    const nextLocks: AlbumLocks = { ...albumLocks, [card.id]: card.instanceId };
    // Completing a club's five-card album page pays a one-off bonus per club.
    const club = CLUB_GROUPS.find((group) => group.players.some((player) => player.id === card.id));
    const completeClub = club && club.players.length >= CLUB_COMPLETION_TARGET && !albumBonusClubs.includes(club.name)
      && club.players.every((player) => Boolean(nextLocks[player.id]))
      ? club.name
      : '';
    setAlbumLocks(nextLocks);
    if (completeClub) setAlbumBonusClubs((current) => current.includes(completeClub) ? current : [...current, completeClub]);
    const bonusXp = completeClub ? MANAGER_XP.albumTeam : 0;
    if (completeClub && cloudUserId) {
      void claimRewardOnServer('album_team', completeClub).then((result) => {
        if (!result.ok) { setToast(result.message); return; }
        adoptReward(result);
      });
    } else if (completeClub) {
      setCoins((value) => value + ALBUM_TEAM_COIN_BONUS, 'album_milestone', completeClub);
    }
    setManagerXp((value) => value + MANAGER_XP.albumLock + bonusXp);
    setToast(completeClub
      ? `🔒 ${card.name} ${t('locked to the album. It cannot be sold, traded, traded up or sacrificed.')} · +${MANAGER_XP.albumLock} ${t('Manager XP')} · 👑 ${completeClub} 5/5 ${t('ALBUM TEAM')} · +${ALBUM_TEAM_COIN_BONUS.toLocaleString()} ${t('coins')} · ${t('Official Crest unlocked')} · +${bonusXp} ${t('Manager XP')}`
      : `🔒 ${card.name} ${t('locked to the album. It cannot be sold, traded, traded up or sacrificed.')} · +${MANAGER_XP.albumLock} ${t('Manager XP')}`);
  };
  const quickSell = async (card: OwnedCard): Promise<void> => {
    if (albumLockedIds.has(card.instanceId)) { setToast(t('🔒 Locked to the album — unlock it from All Players Catalog first.')); return; }
    if (card.myPro) { setToast(t('MY PRO cards are permanent and cannot be sold.')); return; }
    if (Object.values(squad).includes(card.instanceId) || card.id === coachCard) { setToast(t('Active lineup and coach cards cannot be sold.')); return; }
    if (cloudUserId) {
      // Supabase clubs sell through the server transaction: the price, the
      // ownership check and the new balance all come back from the database.
      const sold = await quickSellCardOnServer(card.instanceId);
      if (!sold.ok) { setToast(sold.message); return; }
      applyServerCoins(sold.coins);
      setOwned((current) => current.filter((item) => item.instanceId !== card.instanceId));
      setSquad((current) => Object.fromEntries(Object.entries(current).map(([role, id]) => [role, id === card.instanceId ? '' : id])) as Record<Role, string>);
      setToast(`${card.name} ${t('sold for')} ${sold.value.toLocaleString()} ${t('coins')}`);
      return;
    }
    const value = quickSellValue(card, perkValues.quickSellPct);
    setCoins((current) => current + value, 'quick_sell', card.instanceId); setOwned((current) => current.filter((item) => item.instanceId !== card.instanceId));
    setSquad((current) => Object.fromEntries(Object.entries(current).map(([role, id]) => [role, id === card.instanceId ? '' : id])) as Record<Role, string>);
    setToast(`${card.name} ${t('sold for')} ${value.toLocaleString()} ${t('coins')}`);
  };
  const absorbIntoMyPro = async (cards: OwnedCard[]): Promise<void> => {
    const pro = myProRef.current;
    if (!pro) { setToast(t('Create your MY PRO card first.')); return; }
    const inSquad = new Set(Object.values(squad).filter(Boolean));
    const eligible = cards.filter((card, index, list) => list.findIndex((entry) => entry.instanceId === card.instanceId) === index
      && !card.myPro && !card.oneOfOne
      && card.ovr >= MY_PRO_FODDER_MIN && card.ovr <= MY_PRO_FODDER_MAX
      && !inSquad.has(card.instanceId) && !albumLockedIds.has(card.instanceId));
    if (!eligible.length) { setToast(`${t('Choose spare')} ${MY_PRO_FODDER_MIN}–${MY_PRO_FODDER_MAX} ${t('OVR cards outside your squad.')}`); return; }
    let gained = eligible.reduce((sum, card) => sum + myProFodderXp(card.ovr), 0);
    if (cloudUserId) {
      const result = await absorbMyProOnServer(eligible.map((card) => card.instanceId));
      if (!result.ok) { setToast(result.message); return; }
      applyServerCoins(result.coins);
      gained = result.gained;
    }
    const oldRank = myProRankForXp(pro.myProXp);
    const result = withMyProXp(pro, gained);
    const consumed = new Set(eligible.map((card) => card.instanceId));
    myProRef.current = result.card;
    setOwned((current) => current.filter((card) => !consumed.has(card.instanceId)).map((card) => card.myPro ? result.card : card));
    setMyProAbsorbOpen(false);
    const notices = [`♻ ${eligible.length} ${t('cards absorbed')} · +${gained} XP`];
    if (result.rank > oldRank) notices.push(`⬆ ${t('MY PRO LEVEL UP!')} OVR ${50 + result.rank}`);
    if (result.newTraits.length) notices.push(`🏅 ${result.newTraits.join(' · ')}`);
    setToast(notices.join(' · '));
  };
  const tradeUpCards = (cards: OwnedCard[]): void => {
    if (cards.some((card) => card.myPro || Object.values(squad).includes(card.instanceId) || card.id === coachCard)) { setToast(t('Active lineup, coach and MY PRO cards cannot be traded.')); return; }
    if (cards.some((card) => albumLockedIds.has(card.instanceId))) { setToast(t('🔒 Album-locked cards cannot be traded up. Unlock them first.')); return; }
    if (cards.length !== 10) return;
    const rarity = tradeRarityFor(cards[0]);
    if (cards.some((card) => tradeRarityFor(card) !== rarity)) { setToast(t('Trade-Up needs 10 cards of the same rarity.')); return; }
    const next = nextTradeRarity(rarity);
    if (!next) { setToast(t('Trade-Up stops at OTW — 1 OF 1 cards only come from packs.')); return; }
    const reward = withCardOrigin(randomTierCard(next), profile.nickname || t('Manager'), '10 → 1 Trade-Up');
    const consumed = new Set(cards.map((card) => card.instanceId));
    setOwned((current) => [...current.filter((card) => !consumed.has(card.instanceId)), reward]);
    setSquad((current) => Object.fromEntries(Object.entries(current).map(([role, id]) => [role, consumed.has(id) ? '' : id])) as Record<Role, string>);
    setManagerXp((value) => value + MANAGER_XP.tradeUp);
    setTradeUpReveal({ cards: [...cards], reward });
  };
  const upgradeCard = async (card: OwnedCard, fodder: OwnedCard[]): Promise<void> => {
    if (card.myPro) { setToast(t('MY PRO levels up through match XP, not star evolution.')); return; }
    const target = owned.find((item) => item.instanceId === card.instanceId) ?? card;
    const currentLevel = cardLevel(target.level);
    const requirement = nextStarRequirement(currentLevel, target);
    if (!requirement) return;
    if (cardKills(target.kills) < requirement.kills || cardWins(target.wins) < requirement.wins) {
      setToast(`${target.name} needs ${requirement.kills} ${t('career kills')} & ${requirement.wins} ${t('wins')} for ★${requirement.star}.`);
      return;
    }
    if (coins < requirement.coins) {
      setToast(`${t('Not enough coins — this evolution costs')} ${requirement.coins.toLocaleString()}.`);
      return;
    }
    const inSquad = new Set(Object.values(squad).filter(Boolean));
    const uniqueFodder = fodder.filter((item, index, list) => list.findIndex((entry) => entry.instanceId === item.instanceId) === index);
    if (uniqueFodder.length !== requirement.fodder || uniqueFodder.some((item) => item.instanceId === target.instanceId || item.tier !== target.tier || inSquad.has(item.instanceId) || albumLockedIds.has(item.instanceId))) {
      setToast(`${t('Evolution requires')} ${requirement.fodder} ${t('same-tier fodder cards outside your squad.')}`);
      return;
    }
    const consumed = new Set(uniqueFodder.map((item) => item.instanceId));
    if (cloudUserId) {
      const result = await evolveCardOnServer(target.instanceId, [...consumed]);
      if (!result.ok) { setToast(result.message); return; }
      applyServerCoins(result.coins);
    } else {
      setCoins((current) => current - requirement.coins, 'promotion', card.instanceId);
    }
    setOwned((current) => current.filter((item) => !consumed.has(item.instanceId)).map((item) => item.instanceId === target.instanceId ? { ...item, level: requirement.star } : item));
    setSquad((current) => Object.fromEntries(Object.entries(current).map(([role, id]) => [role, consumed.has(id) ? '' : id])) as Record<Role, string>);
    setNewCardIds((current) => current.filter((id) => !consumed.has(id)));
    setToast(`${target.name} ${t('evolved to')} ★${requirement.star} · +1 ${t('OVR')} (${t('cap')} 99) · ${requirement.coins.toLocaleString()} ${t('coins')} + ${requirement.fodder} ${t('fodder')}`);
  };
  const equipClubBadge = (team?: string): void => setProfile((current) => ({ ...current, badge: team }));
  const listOnMarket = async (card: OwnedCard, price: number): Promise<boolean> => {
    if (level < MARKET_MIN_LEVEL) { setToast(t('Market unlocks at Manager Level 6.')); return false; }
    if (albumLockedIds.has(card.instanceId)) { setToast(t('🔒 Locked to the album — unlock it before listing it on the market.')); return false; }
    if (card.myPro) { setToast(t('MY PRO cards are permanent and cannot be traded.')); return false; }
    if (!cloudUserId) { setToast(t('Sign in with Supabase to trade on the transfer market.')); return false; }
    // The server validates the price band, takes the card and returns the listing.
    const result = await marketListOnServer('card', card.instanceId, price);
    if (!result.ok) { setToast(result.message); return false; }
    applyServerCoins(result.coins);
    const listing = result.listing;
    setSavedMarketListings((current) => [listing, ...current.filter((item) => item.id !== listing.id)].slice(0, 60));
    setOwned((current) => current.filter((item) => item.instanceId !== card.instanceId));
    setNewCardIds((current) => current.filter((id) => id !== card.instanceId));
    setSquad((current) => Object.fromEntries(Object.entries(current).map(([role, id]) => [role, id === card.instanceId ? '' : id])) as Record<Role, string>);
    void broadcastMarketEvent({ type: 'created', listing });
    setToast(`${card.name} ${t('listed for')} ${price.toLocaleString()} ${t('coins')} · ${t('payout')} ${marketPayout(price).toLocaleString()} ${t('after')} ${Math.round(MARKET_TAX * 100)}% ${t('tax')}`);
    return true;
  };
  const listCoachOnMarket = async (coach: CoachCard, price: number): Promise<boolean> => {
    if (level < MARKET_MIN_LEVEL) { setToast(t('Market unlocks at Manager Level 6.')); return false; }
    if (ownedCoaches.length <= 1) { setToast(t('Your club needs at least one coach.')); return false; }
    if (coach.instanceId === coachCard) { setToast(t('Unequip the coach before listing it on the market.')); return false; }
    if (coach.instanceId && savedCoaches.includes(coach.instanceId)) { setToast(t('🔒 This coach is in your album — unlock it first.')); return false; }
    if (!cloudUserId) { setToast(t('Sign in with Supabase to trade on the transfer market.')); return false; }
    const result = await marketListOnServer('coach', coach.instanceId ?? '', price);
    if (!result.ok) { setToast(result.message); return false; }
    applyServerCoins(result.coins);
    const listing = result.listing;
    setSavedMarketListings((current) => [listing, ...current.filter((item) => item.id !== listing.id)].slice(0, 60));
    setOwnedCoaches((current) => current.filter((copy) => copy.instanceId !== coach.instanceId));
    void broadcastMarketEvent({ type: 'created', listing });
    setToast(`${coach.name} ${t('listed for')} ${price.toLocaleString()} ${t('coins')} · ${t('payout')} ${marketPayout(price).toLocaleString()} ${t('after')} ${Math.round(MARKET_TAX * 100)}% ${t('tax')}`);
    return true;
  };
  const buyMarketCard = async (listing: MarketListing): Promise<boolean> => {
    if (level < MARKET_MIN_LEVEL) { setToast(t('Market unlocks at Manager Level 6.')); return false; }
    if ((listing.card as { myPro?: boolean } | null)?.myPro) { setToast(t('MY PRO cards are permanent and cannot be traded.')); return false; }
    if (listing.sellerId === cloudUserId) { setToast(t('That is your own listing.')); return false; }
    if (coins < listing.price) { setToast(`${t('Not enough coins — this card costs')} ${listing.price.toLocaleString()}.`); return false; }
    if (!cloudUserId) { setToast(t('Sign in with Supabase to trade on the transfer market.')); return false; }
    const coach = coachFromSnapshot(listing.card);
    if (coach) {
      const copy = coachCopy(coach);
      const bought = listing.sellerId.startsWith('bot:')
        ? await marketBuyBotOnServer('coach', listing.price, { ...copy, kind: 'coach' })
        : await marketBuyOnServer(listing.id, { ...copy, kind: 'coach' });
      if (!bought.ok) { setToast(bought.message); return false; }
      applyServerCoins(bought.coins);
      if (!listing.sellerId.startsWith('bot:')) void broadcastMarketEvent({ type: 'sold', listing: { ...listing, status: 'sold', buyerId: cloudUserId } });
      setOwnedCoaches((current) => [...current, copy]); rememberCoachPull(coach.id);
      setToast(`${coach.name} ${t('joined your club as head coach')} · ${bought.price.toLocaleString()} ${t('coins spent')}`);
      return true;
    }
    const imported = cardFromSnapshot(listing.card, 'market');
    if (!imported) { setToast(t('That listing could not be read.')); return false; }
    const bought = listing.sellerId.startsWith('bot:')
      ? await marketBuyBotOnServer('card', listing.price, imported as unknown as Record<string, unknown>)
      : await marketBuyOnServer(listing.id, imported as unknown as Record<string, unknown>);
    if (!bought.ok) { setToast(bought.message); return false; }
    applyServerCoins(bought.coins);
    if (!listing.sellerId.startsWith('bot:')) void broadcastMarketEvent({ type: 'sold', listing: { ...listing, status: 'sold', buyerId: cloudUserId } });
    setOwned((current) => [...current, imported]);
    setNewCardIds((current) => [...current, imported.instanceId]);
    setToast(listing.sellerId.startsWith('bot:')
      ? `${imported.name} ${t('joined your club from')} ${listing.sellerClub} · ${bought.price.toLocaleString()} ${t('coins spent')}`
      : `${imported.name} ${t('joined your club for')} ${bought.price.toLocaleString()} ${t('coins')}`);
    return true;
  };
  const cancelMarketListing = async (listing: MarketListing): Promise<boolean> => {
    if (level < MARKET_MIN_LEVEL) { setToast(t('Market unlocks at Manager Level 6.')); return false; }
    if (!cloudUserId) return false;
    const persisted = savedMarketListings.find((item) => item.id === listing.id);
    const localOnly = Boolean(listing.local || persisted?.local);
    if (!localOnly) {
      const cancelled = await marketCancelOnServer(listing.id);
      if (!cancelled.ok) { setToast(cancelled.message); return false; }
      applyServerCoins(cancelled.coins);
    }
    setSavedMarketListings((current) => current.filter((item) => item.id !== listing.id));
    void broadcastMarketEvent({ type: 'cancelled', listing });
    const restored = cardFromSnapshot(listing.card, 'cancel');
    if (restored && !owned.some((card) => card.instanceId === restored.instanceId)) setOwned((current) => [...current, restored]);
    else {
      const coach = coachFromSnapshot(listing.card);
      const listedInstance = typeof (listing.card as { instanceId?: unknown } | null)?.instanceId === 'string' ? String((listing.card as { instanceId: string }).instanceId) : '';
      if (coach && (!listedInstance || !ownedCoaches.some((copy) => copy.instanceId === listedInstance))) {
        setOwnedCoaches((current) => [...current, { ...coachCopy(coach), ...(listedInstance ? { instanceId: listedInstance } : {}) }]);
        rememberCoachPull(coach.id);
      }
    }
    setToast(`${restored?.name ?? coachFromSnapshot(listing.card)?.name ?? t('Card')} ${t('returned to your club.')}`);
    return true;
  };
  const quickSellCoach = async (coach: CoachCard): Promise<void> => {
    const instanceId = coach.instanceId ?? '';
    if (!instanceId) return;
    if (ownedCoaches.length <= 1) { setToast(t('Your club needs at least one coach.')); return; }
    if (savedCoaches.includes(instanceId)) { setToast(t('🔒 This coach is in your album — unlock it in the coach collection first.')); return; }
    if (instanceId === coachCard) { setToast(t('Unequip the coach before selling it.')); return; }
    let value = coachQuickSellValue(coach);
    if (cloudUserId) {
      const sold = await quickSellCoachOnServer(instanceId);
      if (!sold.ok) { setToast(sold.message); return; }
      applyServerCoins(sold.coins);
      value = sold.value;
    } else {
      setCoins((current) => current + value, 'quick_sell', instanceId);
    }
    setOwnedCoaches((current) => current.filter((copy) => copy.instanceId !== instanceId));
    setCoachStars((current) => { const next = { ...current }; delete next[instanceId]; return next; });
    setToast(`${coach.name} ${t('sold for')} ${value.toLocaleString()} ${t('coins')}`);
  };
  /** Album copies are vaulted per coach: one locked copy per coach, like player cards. */
  const toggleCoachSave = (coach: CoachCard): void => {
    const instanceId = coach.instanceId ?? '';
    if (!instanceId) { setToast(t('This coach is not in your club.')); return; }
    const saved = savedCoaches.includes(instanceId);
    if (!saved) {
      if (instanceId === coachCard) { setToast(t('Equip another coach before saving this one to the album.')); return; }
      if (ownedCoaches.some((copy) => copy.id === coach.id && savedCoaches.includes(copy.instanceId))) {
        setToast(t('This coach is already in your album.'));
        return;
      }
    }
    setSavedCoaches((current) => saved ? current.filter((id) => id !== instanceId) : [...current, instanceId]);
    setToast(saved
      ? `🔓 ${coach.name} ${t('returned to your coaches.')}`
      : `🔒 ${coach.name} ${t('saved. It cannot be quick sold or used as coach evolution fodder.')}`);
  };
  /** Coach star evolution: team wins + same-tier spare coaches + coins for +1 OVR/CHEM/TACT. */
  const evolveCoachCard = async (coach: CoachCard, fodder: CoachCard[]): Promise<void> => {
    const instanceId = coach.instanceId ?? '';
    if (!instanceId) return;
    const stars = coachStarCount(coachStars[instanceId]);
    const next = coachNextStar(stars);
    if (!next) { setToast(t('This coach is already ★5.')); return; }
    const wins = coachWins[coach.id] ?? 0;
    if (wins < next.wins) { setToast(`${t('Needs')} ${next.wins} ${t('team wins with this coach')} · ${wins}/${next.wins}`); return; }
    if (coins < next.coins) { setToast(`${t('Not enough coins — this evolution costs')} ${next.coins.toLocaleString()}.`); return; }
    const baseOvr = (item: CoachCard): number => coachFor(item.id)?.ovr ?? item.ovr;
    const spare = fodder.filter((item) => item.instanceId && item.instanceId !== instanceId && item.id !== STARTER_COACH_ID
      && item.instanceId !== coachCard && !savedCoaches.includes(item.instanceId)
      && ownedCoaches.some((copy) => copy.instanceId === item.instanceId)
      && coachTierFor(baseOvr(item)) === coachTierFor(baseOvr(coach)));
    if (spare.length < next.fodder) { setToast(`${t('Choose')} ${next.fodder} ${t('same-tier spare coach cards.')}`); return; }
    const consumed = new Set(spare.slice(0, next.fodder).map((item) => item.instanceId as string));
    if (cloudUserId) {
      const result = await evolveCoachOnServer(instanceId, [...consumed]);
      if (!result.ok) { setToast(result.message); return; }
      applyServerCoins(result.coins);
    } else {
      setCoins((current) => current - next.coins, 'promotion', instanceId);
    }
    setOwnedCoaches((current) => current.filter((copy) => !consumed.has(copy.instanceId)));
    setCoachStars((current) => {
      const updated: Record<string, number> = { ...current };
      consumed.forEach((id) => { delete updated[id]; });
      updated[instanceId] = next.star;
      return updated;
    });
    setToast(`★${next.star} ${coach.name} · +1 OVR · +1 CHEM · +1 TACT · -${next.coins.toLocaleString()} ${t('coins')}`);
    playSound('win');
  };
  const claimMarketSale = async (listing: MarketListing): Promise<boolean> => {
    if (level < MARKET_MIN_LEVEL) { setToast(t('Market unlocks at Manager Level 6.')); return false; }
    if (!cloudUserId) return false;
    if (marketSaleClaimRef.current.has(listing.id)) return false;
    const persisted = savedMarketListings.find((item) => item.id === listing.id);
    const localSale = Boolean(listing.local || persisted?.local);
    if (localSale) { setToast(t('This payout was already claimed.')); return false; }
    const claimed = await marketClaimOnServer(listing.id);
    if (!claimed.ok) { setToast(claimed.message); return false; }
    marketSaleClaimRef.current.add(listing.id);
    applyServerCoins(claimed.coins);
    setSavedMarketListings((current) => current.filter((item) => item.id !== listing.id));
    const payout = claimed.payout;
    setAchievements((current) => ({ ...current, stats: { ...current.stats, marketSales: current.stats.marketSales + 1 } }));
    setToast(`${t('Sale payout claimed')} · +${payout.toLocaleString()} ${t('coins')} ${t('after')} ${Math.round(MARKET_TAX * 100)}% ${t('market tax')}`);
    return true;
  };
  const purchasePack = async (id: PackId, times = 1, free = false): Promise<boolean> => {
    const definition = packCatalog.find((item) => item.id === id);
    if (!definition) return false;
    const quantity = id === 'daily' ? 1 : Math.max(1, Math.min(5, Math.floor(times)));
    const unitPrice = Math.round(definition.price * (1 - storeDiscount(level)));
    const totalPrice = unitPrice * quantity;
    if (id === 'daily') { if (Date.now() < dailyReadyAt) return false; }
    else if (!free && coins < totalPrice) return false;
    if (packPurchaseRef.current) return false;
    packPurchaseRef.current = true;
    if (cloudUserId) {
      const source = id === 'daily' ? 'daily' : free ? 'reward' : 'paid';
      // The server stores freePacks in profiles.free_packs, so reward packs can
      // be consumed at once without waiting for a save.
      packBusyRef.current = true;
      setPackBusy(true);
      try {
        const response = await openPackOnServer({ requestId: createRequestId(), packId: id, quantity, source, clientPity: iconPity });
        if (!response.ok) {
          if (response.code === 'INSUFFICIENT_COINS') setToast(t('Not enough coins'));
          else if (response.code === 'DAILY_ALREADY_CLAIMED') setToast(t('Daily free pack claimed. The next one unlocks at 00:00.'));
          else setToast(t('Could not open the pack. Please try again.'));
          return false;
        }
        const result = response.result;
        const serverCards = result.cards as unknown as OwnedCard[];
        const serverCoaches = result.coaches as unknown as CoachCard[];
        const overlayCards: PackCard[] = serverCards.map((card) => ({ ...card, revealed: false }));
        const openedCount = Math.max(1, Math.floor(Number(result.quantity) || quantity));
        const packXp = Math.max(0, Math.floor(Number(result.xpGain) || 0));
        applyServerCoins(result.coins);
        setManagerXp((value) => value + packXp);
        if (Array.isArray((result as { freePacks?: unknown }).freePacks)) {
          const serverPacks = ((result as { freePacks?: unknown }).freePacks as unknown[]).filter((entry): entry is string => typeof entry === 'string');
          setFreePacks(serverPacks.filter((entry): entry is PackId => packCatalog.some((item) => item.id === entry)));
        }
        if (id === 'daily') setDailyClaimAt(Math.max(0, Number(result.dailyClaimAt) || 0));
        else setIconPity(Math.max(0, Math.min(PITY_LIMIT, Math.floor(Number(result.pity) || 0))));
        const rareDrops = serverCards
          .filter((card) => !card.myPro && isTickerRareDrop(card))
          .map((card) => createLiveDrop(card, profile.nickname || t('Manager'), clubLabel(profile.teamName)));
        if (id === 'daily') setToast(`${t('Daily free pack claimed. The next one unlocks at 00:00.')} · +${packXp} ${t('Manager XP')}`);
        else {
          const pityHit = Boolean(result.pityHit);
          const replaced = Boolean(result.oneOfOneReplaced);
          const mvpReplaced = Boolean(result.majorMvpReplaced);
          setToast(`${free ? `🎁 ${t('Free')} ` : openedCount > 1 ? `${openedCount}× ` : ''}${t(definition.name)} ${t('secured.')} ${serverCards.length} ${t('cards added to Collection.')}${serverCoaches.length ? ` ${t('Coach pull:')} ${serverCoaches.map((coach) => coach.name).join(', ')}!` : ''}${pityHit ? ` ${t('MYTHIC PITY TRIGGERED!')}` : ''}${replaced ? ` ${t('That 1 OF 1 was already claimed — replaced with an OTW card.')}` : ''}${mvpReplaced ? ` ${t('All 5 Major MVP copies are claimed — replaced with an OTW card.')}` : ''} · +${packXp} ${t('Manager XP')}`);
        }
        setOwned((current) => [...current, ...serverCards]);
        setNewCardIds((current) => [...current, ...serverCards.map((card) => card.instanceId)]);
        if (rareDrops.length) {
          setMyLiveDrops((current) => [...rareDrops, ...current].slice(0, 12));
          rareDrops.forEach((drop) => { if (isServerRareDrop(drop)) setServerAlert(drop); });
        }
        if (serverCoaches.length) {
          const incoming: OwnedCoach[] = serverCoaches.map((coach) => ({
            ...coach,
            instanceId: coach.instanceId || coachCopyId(coach),
            stars: coach.stars ?? 1,
            ...(coach.packSource ? { packSource: coach.packSource } : {}),
            ...(coach.pulledBy ? { pulledBy: coach.pulledBy } : {}),
            ...(coach.pulledAt ? { pulledAt: coach.pulledAt } : {}),
          }));
          const coachLiveDrops = incoming
            .filter((coach) => coach.ovr >= 85)
            .map((coach) => createCoachLiveDrop(coach, coach.pulledBy || profile.nickname || t('Manager'), clubLabel(profile.teamName)));
          if (coachLiveDrops.length) {
            setMyLiveDrops((current) => [...coachLiveDrops, ...current].slice(0, 12));
            coachLiveDrops.forEach((drop) => { void publishLiveDrop(drop); });
          }
          setOwnedCoaches((current) => [...current, ...incoming]);
          incoming.forEach((coach) => rememberCoachPull(coach.id, { pulledBy: coach.pulledBy, pulledAt: coach.pulledAt }));
        }
        setPackCoaches(serverCoaches);
        setPackId(id);
        setPack(overlayCards);
        setAchievements((current) => ({ ...current, stats: { ...current.stats, packsOpened: current.stats.packsOpened + openedCount } }));
        playSound('reveal', overlayCards.reduce((best, card) => (RARITY_RANK[cardTagForCard(card).name] > RARITY_RANK[best] ? card.tier : best), 'Common' as Tier));
        bumpQuest('packs');
        return true;
      } finally {
        packBusyRef.current = false;
        setPackBusy(false);
        packPurchaseRef.current = false;
      }
    }
    const generated: PackCard[] = [];
    const coachDrops: CoachCard[] = [];
    let pity = iconPity;
    let pityHit = false;
    for (let index = 0; index < quantity; index += 1) {
      // A pity Mythic is never allowed to bypass the academy-only budget pools.
      const guarantee = id !== 'daily' && id !== 'starter' && pity >= PITY_LIMIT;
      const cards = generatePack(id, guarantee);
      generated.push(...cards);
      const coachDrop = rollCoachDrop(id, coachDrops.map((coach) => coach.id), profile?.nickname || 'Manager');
      if (coachDrop) coachDrops.push(coachDrop);
      if (id !== 'daily') {
        if (guarantee) pityHit = true;
        pity = cards.some((card) => RARITY_RANK[cardTagForCard(card).name] >= RARITY_RANK.Mythic) ? 0 : pity + 1;
      }
    }
    // Server-wide supply caps: 1 OF 1 is a single global claim per champion.
    // Epic–OTW cards are Standard by default; only a rolled numbered copy asks
    // the server for a random unused serial from that player's run. A 1 OF 1
    // is kept only when the server accepts the claim; a taken, offline or
    // unavailable registry falls back to an OTW 95–96 card. When the player's
    // run is fully claimed the card stays Standard (same tier, never downgraded).
    let oneOfOneReplaced = false;
    let majorMvpReplaced = false;
    const claimSeason = seasonOneIsLive() ? SEASON_1 : 0;
    const claimCard = { puller: profile.nickname || t('Manager'), clubName: clubLabel(profile.teamName) };
    for (let index = 0; index < generated.length; index += 1) {
      let card = generated[index];
      // MY PRO is a club-made card and never has a numbered serial to claim.
      if (card.myPro) continue;
      if (card.majorMvp) {
        // Major MVP: 5 copies per card. When 05/05 is gone the drop becomes an OTW 95–96 card.
        const serial = await claimNumberedSerial({
          season: claimSeason,
          cardKey: card.id,
          cardName: card.name,
          preferred: card.serial,
          ...claimCard,
          card: { ...card, level: 1 },
          ovr: card.ovr,
          total: MAJOR_MVP_MAX_SUPPLY,
        });
        if (typeof serial === 'string') generated[index] = { ...card, serial };
        else if (serial === undefined) {
          generated[index] = { ...pullBand(95, 96), instanceId: card.instanceId };
          majorMvpReplaced = true;
        }
        continue;
      }
      if (card.oneOfOne) {
        const claim = await claimCardSerial({
          season: claimSeason,
          cardKey: card.id,
          cardName: card.name,
          serial: ONE_OF_ONE_SERIAL,
          ...claimCard,
          card: { ...card, level: 1 },
        });
        if (claim === 'claimed') continue;
        card = { ...pullBand(95, 96), instanceId: card.instanceId };
        generated[index] = card;
        oneOfOneReplaced = true;
      }
      if (card.ovr < 85 || !card.serial) continue;
      const serial = await claimNumberedSerial({
        season: claimSeason,
        cardKey: card.id,
        cardName: card.name,
        preferred: card.serial,
        ...claimCard,
        card: { ...card, level: 1 },
        ovr: card.ovr,
      });
      if (typeof serial === 'string') generated[index] = { ...card, serial };
      else if (serial === undefined) generated[index] = { ...card, serial: undefined };
    }
    // Every pulled card carries its certificate: first puller, pack and date.
    const cardsForClub = generated.map((card) => {
      const copy = { ...card, level: cardLevel(card.level) };
      delete copy.revealed;
      return withCardOrigin(copy, profile.nickname || t('Manager'), definition.name);
    });
    const packXp = PACK_XP[id] * quantity;
    setManagerXp((value) => value + packXp);
    if (id === 'daily') { setDailyClaimAt(Date.now()); setToast(`${t('Daily free pack claimed. The next one unlocks at 00:00.')} · +${packXp} ${t('Manager XP')}`); }
    else {
      if (!free) setCoins((current) => current - totalPrice, 'pack_buy', id);
      setIconPity(pity);
      setToast(`${free ? `🎁 ${t('Free')} ` : quantity > 1 ? `${quantity}× ` : ''}${t(definition.name)} ${t('secured.')} ${generated.length} ${t('cards added to Collection.')}${coachDrops.length ? ` ${t('Coach pull:')} ${coachDrops.map((coach) => coach.name).join(', ')}!` : ''}${pityHit ? ` ${t('MYTHIC PITY TRIGGERED!')}` : ''}${oneOfOneReplaced ? ` ${t('That 1 OF 1 was already claimed — replaced with an OTW card.')}` : ''}${majorMvpReplaced ? ` ${t('All 5 Major MVP copies are claimed — replaced with an OTW card.')}` : ''} · +${packXp} ${t('Manager XP')}`);
    }
    setOwned((current) => [...current, ...cardsForClub]);
    setNewCardIds((current) => [...current, ...cardsForClub.map((card) => card.instanceId)]);
    const rareDrops = cardsForClub.filter((card) => isTickerRareDrop(card)).map((card) => createLiveDrop(card, profile.nickname || t('Manager'), clubLabel(profile.teamName)));
    if (rareDrops.length) {
      setMyLiveDrops((current) => [...rareDrops, ...current].slice(0, 12));
      rareDrops.forEach((drop) => {
        void publishLiveDrop(drop);
        if (isServerRareDrop(drop)) setServerAlert(drop);
      });
    }
    if (coachDrops.length) {
      const coachCopies = coachDrops.map((coach) => coachCopy(coach));
      const coachLiveDrops = coachCopies
        .filter((coach) => coach.ovr >= 85)
        .map((coach) => createCoachLiveDrop(coach, coach.pulledBy || profile.nickname || t('Manager'), clubLabel(profile.teamName)));
      if (coachLiveDrops.length) {
        setMyLiveDrops((current) => [...coachLiveDrops, ...current].slice(0, 12));
        coachLiveDrops.forEach((drop) => { void publishLiveDrop(drop); });
      }
      setOwnedCoaches((current) => [...current, ...coachCopies]);
      coachDrops.forEach((coach) => rememberCoachPull(coach.id, { pulledBy: coach.pulledBy, pulledAt: coach.pulledAt }));
    }
    setPackCoaches(coachDrops);
    setPackId(id);
    setPack(generated);
    setAchievements((current) => ({ ...current, stats: { ...current.stats, packsOpened: current.stats.packsOpened + quantity } }));
    playSound('reveal', generated.reduce((best, card) => (RARITY_RANK[cardTagForCard(card).name] > RARITY_RANK[best] ? card.tier : best), 'Common' as Tier));
    bumpQuest('packs');
    packPurchaseRef.current = false;
    return true;
  }; 
  // Album rewards queue free packs instead of opening several overlays at once.
  useEffect(() => {
    if (!hydrated || showCreation || pack || !freePacks.length || packPurchaseRef.current) return;
    const next = freePacks[0];
    let active = true;
    void purchasePack(next, 1, true).then((ok) => {
      if (!active || !ok) return;
      setFreePacks((current) => {
        const index = current.indexOf(next);
        if (index < 0) return current;
        return [...current.slice(0, index), ...current.slice(index + 1)];
      });
    });
    return () => { active = false; };
  }, [hydrated, showCreation, pack, freePacks]);
  const answerQuiz = async (name: string): Promise<void> => {
    if (quiz.completed || quizLockRef.current === quiz.day) return;
    quizLockRef.current = quiz.day;
    const daily = dailyQuizFor(quiz.day);
    const correct = name === daily.answer.name;
    let quizReward = correct && daily.rewardKind === 'coins' ? daily.reward : 0;
    let rewardCards: PackCard[] = [];
    if (correct && daily.rewardKind === 'pack') {
      rewardCards = generatePack('starter').map((card) => { const copy = { ...card, level: cardLevel(card.level) }; delete copy.revealed; return withCardOrigin(copy, profile.nickname || t('Manager'), 'Daily Quiz reward'); });
      setOwned((current) => [...current, ...rewardCards]);
      setNewCardIds((current) => [...current, ...rewardCards.map((card) => card.instanceId)]);
      bumpQuest('packs');
    } else if (correct) {
      if (cloudUserId) {
        const result = await claimRewardOnServer('daily_quiz', quiz.day, daily.reward);
        if (!result.ok) {
          setQuiz({ ...quiz, completed: true, guess: name, correct, rewardKind: daily.rewardKind, reward: 0 });
          setToast(result.message);
          return;
        }
        quizReward = result.amount;
        applyServerCoins(result.coins);
      } else {
        setCoins((current) => current + daily.reward, 'other', 'daily_quiz');
      }
    }
    setQuiz({ ...quiz, completed: true, guess: name, correct, rewardKind: daily.rewardKind, reward: correct && daily.rewardKind === 'coins' ? quizReward : 0 });
    if (correct && daily.rewardKind === 'pack') {
      setQuizOpen(false);
      setPackCoaches([]);
      setPack(rewardCards);
      setToast(t('Daily Quiz correct — free Starter Pack unlocked.'));
      playSound('reveal', rewardCards.reduce((best, card) => (RARITY_RANK[cardTagForCard(card).name] > RARITY_RANK[best] ? card.tier : best), 'Common' as Tier));
    } else if (correct) {
      setToast(`${t('Daily Quiz correct —')} +${quizReward.toLocaleString()} ${t('coins')}.`);
      playSound('win');
    } else {
      setToast(`${t('Not quite. Today\'s pro was')} ${daily.answer.name}. ${t('Come back tomorrow.')}`);
    }
  };
  const awardArenaWin = async (reward: number, xp: number, message?: string, reason: CoinReason = 'other', roundRef?: string): Promise<void> => {
    const boosted = Math.round(reward * (1 + perkValues.matchPrizePct / 100));
    let finalReward = boosted;
    if (cloudUserId) {
      const kind = reason === 'other' ? 'arena_win' : reason;
      const ref = kind === 'arena_win' ? '' : (roundRef || `arena:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`);
      const result = await claimRewardOnServer(kind, ref, boosted);
      if (!result.ok) { setToast(result.message); return; }
      finalReward = result.amount;
      applyServerCoins(result.coins);
    } else {
      setCoins((current) => current + boosted, reason, 'arena_win');
    }
    setManagerXp((current) => current + xp);
    playSound('win');
    setToast(message ?? `${t('Victory reward:')} +${finalReward.toLocaleString()} ${t('coins')} · +${xp} XP`);
  };

  if (!authReady) return <div className="auth-boot"><div className="auth-spinner" /><span>{t('LOADING ULTIMATE TEAM')}</span></div>;
  if (!session) return <AuthScreen onAuthenticated={setSession} />;
  if (!hydrated) return <div className="auth-boot"><div className="auth-spinner" /><span>{t('LOADING YOUR CLUB')}</span></div>;
  return <div spellCheck={false} className="ultimate-app min-h-screen bg-[#0f172a] text-slate-200">
    <PullToRefresh onRefresh={refreshApp} />
    <Sidebar page={page} setPage={setPage} profile={profile} league={league} />
    <main className="ultimate-main">
      <SeasonLaunchBanner />
      <Header profile={profile} coins={coins} cloud={cloudSync} quests={quests} tradeCount={incomingTradeCount} onOpenTrades={() => { if (!cloudUserId) setToast(t('Sign in with Supabase to trade with real managers.')); else setTradeInboxOpen(true); }} onOpenQuests={() => setQuestsOpen(true)} quizDone={quizDone} onOpenQuiz={() => setQuizOpen(true)} onLogout={handleLogout} />
      {page !== 'squad' && <LiveDropsTicker ownDrops={liveDropFeed} onInspect={(snapshot, drop) => {
        if (snapshot.kind === 'coach' || snapshot.category === 'coach') {
          const resolved = coachFromSnapshot({ kind: 'coach', ...snapshot })
            ?? COACHES.find((coach) => coach.name === String(snapshot.name ?? drop.playerName ?? ''))
            ?? null;
          if (resolved) {
            const snapshotPuller = typeof snapshot.pulledBy === 'string' ? snapshot.pulledBy : '';
            const snapshotPulledAt = Number(snapshot.pulledAt);
            const snapshotSource = typeof snapshot.packSource === 'string' ? snapshot.packSource : '';
            setLiveCoachInspect({
              ...resolved,
              ...(typeof snapshot.instanceId === 'string' && snapshot.instanceId ? { instanceId: snapshot.instanceId } : {}),
              ...(snapshotPuller ? { pulledBy: snapshotPuller } : {}),
              ...(Number.isFinite(snapshotPulledAt) && snapshotPulledAt > 0 ? { pulledAt: snapshotPulledAt } : {}),
              ...(snapshotSource ? { packSource: snapshotSource } : {}),
            });
          }
          return;
        }
        // The feed carries every manager's rare pulls, so only a card this club
        // actually owns is yours: anything else is inspect-only and names its
        // real club, even when another manager happens to share your nickname.
        const snapshotId = typeof snapshot.instanceId === 'string' ? snapshot.instanceId : '';
        const ownedCopy = Boolean(snapshotId) && owned.some((card) => card.instanceId === snapshotId);
        const aliasedOwnCopy = !snapshotId
          && drop.puller === (profile.nickname || t('Manager'))
          && drop.clubName === clubLabel(profile.teamName);
        const mine = ownedCopy || aliasedOwnCopy;
        setLiveInspectOnly(!mine);
        setLiveInspectOwner(mine ? '' : `${drop.clubName} · ${drop.puller}`);
        setLiveInspect(toInspectCard(snapshot));
      }} onServerAlert={setServerAlert} />}
      {liveCoachInspect && <CoachInspectModal coach={liveCoachInspect} onClose={() => setLiveCoachInspect(null)} />}
      <div className="ultimate-content">
        {page === 'squad' && <SquadPage owned={inventory} squad={squad} setSquad={updateSquad} coachCard={coachCard} setCoachCard={setCoachCard} ownedCoaches={ownedCoachCards} coins={coins} coachStars={coachStars} coachWins={coachWins} onEvolveCoach={evolveCoachCard} tactic={tactic} setTactic={setTactic} teamRating={displayTeamOvr} chemistry={chemistry} perks={perks} tactChemBonus={perkValues.chemistry} profile={profile} onGoClub={() => setPage('club')} rosterSync={rosterSync} myPro={myProCard} onMyProPhotoChange={updateMyProPhoto} />}
        {page === 'store' && <StorePage coins={coins} level={level} dailyReadyAt={dailyReadyAt} onBuyPack={purchasePack} rosterSync={rosterSync} streak={streak} onClaimStreak={claimDailyStreak} />}
        {page === 'club' && <ClubPage coins={coins} owned={owned} albumLocks={albumLocks} albumBonusClubs={albumBonusClubs} onToggleAlbumLock={toggleAlbumLock} squad={squad} coachCard={coachCard} ownedCoaches={ownedCoachCards} savedCoaches={savedCoaches} onToggleCoachSave={toggleCoachSave} coachStars={coachStars} coachWins={coachWins} onEvolveCoach={evolveCoachCard} onEquipCoach={setCoachCard} setSquad={updateSquad} newCardIds={newCardIds} badge={profile.badge} albumCoachBonusClubs={albumCoachBonusClubs} albumMilestoneClaims={albumMilestoneClaims} onClaimAlbumMilestone={claimAlbumMilestone} onEquipBadge={equipClubBadge} onSell={quickSell} onSellCoach={quickSellCoach} onUpgrade={upgradeCard} onTradeUp={tradeUpCards} season={league.season} />}
        {page === 'market' && (level < MARKET_MIN_LEVEL ? <MarketLockedPage managerXp={managerXp} /> : <MarketPage userId={cloudUserId} coins={coins} owned={inventory} ownedCoaches={ownedCoachCards} coachCard={coachCard} squad={squad} saved={savedMarketListings} savedCoaches={savedCoaches} quickSellPct={perkValues.quickSellPct} onList={listOnMarket} onListCoach={listCoachOnMarket} onBuy={buyMarketCard} onCancel={cancelMarketListing} onClaim={claimMarketSale} />)}
        {page === 'arena' && <ArenaPage managerTitle={profile.title} managerName={profile.nickname || 'NEW MANAGER'} displayOvr={displayTeamOvr} userId={cloudUserId} serverDivision={serverDivision} teamRating={teamRating} chemistry={chemistry} perks={perks} teamName={profile.teamName} emblem={profile.emblem} accent={profile.accent} league={league} setLeague={applyLeague} onWin={awardArenaWin} onMvpBonus={awardMvpBonus} squad={squadDuelists} ecosystem={ecosystem.teams} scrimWins={quests.day === dayKeyOf(Date.now()) ? quests.scrimWins : 0} scrimsPlayed={quests.day === dayKeyOf(Date.now()) ? quests.scrims : 0} onScrimmage={resolveScrimmage} onCareerMatch={recordCareerMatch} recentForm={career.recent} matchHistory={matchHistory} liveSlotRef={liveSlotRef} tactic={tactic} setTactic={setTactic} coachTactical={coachTacticalBonus} onTrade={openTradeWith} lastMatchReport={lastMatchReport} onSaveMatchReport={recordMatchReport} />}
        {page === 'profile' && <ErrorBoundary
          title={t('Profile could not load')}
          message={t('Your club data is safe. Retry the page, or head back to My Squad.')}
          retryLabel={t('Retry Profile')}
          extraAction={{ label: t('Back to My Squad'), onClick: () => setPage('squad') }}
        >
          <ProfilePage profile={profile} setProfile={setProfile} managerXp={managerXp} trophies={normalizeTrophies(league.trophies)} career={career} myPro={myProCard} onCreateMyPro={() => setMyProOpen(true)} onInspectMyPro={() => { if (myProCard) { setLiveInspectOnly(false); setLiveInspect(myProCard); } }} onAbsorbMyPro={() => setMyProAbsorbOpen(true)} onMyProPhotoChange={updateMyProPhoto} albumMilestoneClaims={albumMilestoneClaims} achievements={achievements} achievementCtx={achievementCtx} onClaimAchievement={claimAchievement} onEquipTitle={equipTitle} matchHistory={matchHistory} leagueHistory={leagueAutoHistory} division={league.division} />
        </ErrorBoundary>}
      </div>
    </main>
    <MobileTabBar page={page} setPage={setPage} />
    {showCreation && <CreationModal onComplete={openCreation} />}
    {myProOpen && <MyProCreationModal profile={profile} managerLevel={level} onCreate={createMyPro} onClose={() => setMyProOpen(false)} />}
    {myProAbsorbOpen && myProCard && <MyProAbsorbModal owned={inventory} squad={squad} onAbsorb={absorbIntoMyPro} onClose={() => setMyProAbsorbOpen(false)} />}
    {questsOpen && <div className="league-overlay" onClick={() => setQuestsOpen(false)}><div className="quest-modal" role="dialog" aria-modal="true" aria-label={t('Daily quests')} onClick={(event) => event.stopPropagation()}><button className="overlay-close" onClick={() => setQuestsOpen(false)} aria-label={t('Close daily quests')}><X size={18} /></button><DailyQuestsPanel quests={quests} onClaim={claimQuest} /></div></div>}
    {quizOpen && <DailyQuizModal quiz={quiz} onGuess={answerQuiz} onClose={() => setQuizOpen(false)} />}
    {pack && <PackOverlay pack={pack} coaches={packCoaches} onClose={() => { setPack(null); setPackCoaches([]); }} onReveal={(instanceId) => setPack((current) => current?.map((card) => card.instanceId === instanceId ? { ...card, revealed: true } : card) ?? null)} onContinue={() => { const coachPull = packCoaches.length > 0; setPack(null); setPackCoaches([]); setPage(coachPull ? 'squad' : 'club'); }} onAgain={() => { if (packId) void purchasePack(packId); }} onChoosePack={() => { setPack(null); setPackCoaches([]); setPage('store'); }} againDisabled={!againReady} againNote={againNote} />}
    {tradeUpReveal && <TradeUpRevealModal cards={tradeUpReveal.cards} reward={tradeUpReveal.reward} onClose={() => setTradeUpReveal(null)} />}
    {toast && <div className="toast"><BadgeCheck size={17} /> {toast}</div>}
    {recap && <MatchRecapModal info={recap} onClose={() => setRecap(null)} />}
    {seasonNotice && <SeasonRolloverModal info={seasonNotice} onClose={() => setSeasonNotice(null)} />}
    {levelUp && <div className="level-up-banner" role="status" onClick={() => setLevelUp(null)}><div className="level-up-icon"><Sparkles size={22} /></div><div className="level-up-copy"><strong>{t('LEVEL UP!')}</strong><span>{t('Level')} {levelUp.level} {t('reached')} · +{levelUp.coins.toLocaleString()} {t('Coins')}</span></div><TrendingUp size={20} className="level-up-arrow" /></div>}
    {serverAlert && <div className="server-alert" role="status" onClick={() => setServerAlert(null)}>
      <div className="server-alert-icon"><Trophy size={23} /></div>
      <div className="server-alert-copy"><span>🏆 SERVER ALERT:</span><strong>{serverAlert.puller} {t('just pulled')} {serverDropLabel(serverAlert)} {serverAlert.cardName}!</strong><small>{serverAlert.clubName} · {serverAlert.serial || t('STANDARD')}</small></div>
      <X size={16} />
    </div>}
    {liveInspect && <CardInspectModal card={liveInspect} onClose={() => { setLiveInspect(null); setLiveInspectOwner(''); }} inspectOnly={liveInspectOnly} ownerLabel={liveInspectOwner} onPhotoChange={liveInspect.myPro ? updateMyProPhoto : undefined} />}
    <GlobalChat managerName={profile.nickname || t('Manager')} clubName={clubLabel(profile.teamName)} title={profile.title} userId={cloudUserId} remote={Boolean(cloudUserId)} onTrade={openTradeWith} />
    {tradeTarget && cloudUserId && <Suspense fallback={null}><TradeComposer target={tradeTarget} me={{ userId: cloudUserId, managerName: profile.nickname || t('Manager'), clubName: clubLabel(profile.teamName) }} coins={coins} owned={inventory} albumLocks={albumLocks} squad={squad} ownedCoaches={[...new Set(ownedCoaches.map((coach) => coach.id))]} coachCard={ownedCoaches.find((coach) => coach.instanceId === coachCard)?.id ?? ''} coaches={COACHES} renderCard={(card, options) => {
      const normalized = toInspectCard(card);
      return normalized
        ? <FutCard card={normalized} compact={options.compact} onClick={options.onClick} />
        : <div className="trade-card-placeholder">{String(card.name ?? t('Card'))}</div>;
    }} renderCoach={(coach, options) => <CoachCollectibleCard coach={coachFor(coach.id) ?? STARTER_COACH} compact onClick={options?.onClick} />} onClose={() => setTradeTarget(null)} onSend={sendTradeOffer} /></Suspense>}
    {tradeInboxOpen && cloudUserId && <Suspense fallback={null}><TradeInbox trades={trades} userId={cloudUserId} busyId={tradeBusy} coachNameFor={(id) => coachFor(id)?.name ?? t('Coach')} onClose={() => setTradeInboxOpen(false)} onNewTrade={(target) => { setTradeInboxOpen(false); openTradeWith(target); }} onAccept={(trade) => void respondToTradeOffer(trade, 'accepted')} onDecline={(trade) => void respondToTradeOffer(trade, 'declined')} onCancel={(trade) => void respondToTradeOffer(trade, 'cancelled')} /></Suspense>}
  </div>;
}

function PullToRefresh({ onRefresh }: { onRefresh: () => void }) {
  const { t } = useI18n();
  const threshold = 72;
  const [enabled, setEnabled] = useState(false);
  const [pull, setPull] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const startY = useRef<number | null>(null);
  const pulling = useRef(false);
  const pullRef = useRef(0);
  const refreshingRef = useRef(false);

  useEffect(() => {
    setEnabled(window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const reset = (): void => {
      pullRef.current = 0;
      pulling.current = false;
      startY.current = null;
      setPull(0);
    };
    const finish = (): void => {
      if (!pulling.current) return;
      pulling.current = false;
      startY.current = null;
      if (pullRef.current >= threshold && !refreshingRef.current) {
        refreshingRef.current = true;
        setRefreshing(true);
        setPull(threshold);
        pullRef.current = threshold;
        onRefresh();
        window.setTimeout(() => {
          refreshingRef.current = false;
          setRefreshing(false);
          reset();
        }, 1800);
      } else {
        reset();
      }
    };
    const touchStart = (event: TouchEvent): void => {
      if (refreshingRef.current || window.scrollY > 0) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"], .league-overlay, .pack-overlay, .creation-screen, .challenge-modal, .coach-modal')) return;
      const touch = event.touches[0];
      if (!touch) return;
      startY.current = touch.clientY;
      pulling.current = true;
    };
    const touchMove = (event: TouchEvent): void => {
      if (!pulling.current || startY.current === null || window.scrollY > 0) return;
      const touch = event.touches[0];
      if (!touch) return;
      const delta = touch.clientY - startY.current;
      if (delta <= 0) {
        pullRef.current = 0;
        setPull(0);
        return;
      }
      const distance = Math.min(108, Math.round(delta * 0.55));
      pullRef.current = distance;
      setPull(distance);
      if (delta > 7 && event.cancelable) event.preventDefault();
    };
    window.addEventListener('touchstart', touchStart, { passive: true });
    window.addEventListener('touchmove', touchMove, { passive: false });
    window.addEventListener('touchend', finish, { passive: true });
    window.addEventListener('touchcancel', finish, { passive: true });
    return () => {
      window.removeEventListener('touchstart', touchStart);
      window.removeEventListener('touchmove', touchMove);
      window.removeEventListener('touchend', finish);
      window.removeEventListener('touchcancel', finish);
    };
  }, [enabled, onRefresh]);

  if (!enabled) return null;
  const shift = refreshing ? 16 : pull > 0 ? Math.min(16, pull - 54) : -64;
  return <div className={`pull-refresh ${pull > 4 || refreshing ? 'visible' : ''} ${refreshing ? 'refreshing' : ''} ${pull >= threshold && !refreshing ? 'ready' : ''}`} style={{ '--pull-shift': `${shift}px` } as React.CSSProperties} role="status" aria-live="polite">
    <span className="pull-refresh-spinner"><RefreshCw size={15} style={{ transform: refreshing ? undefined : `rotate(${pull * 2}deg)` }} /></span>
    <span>{refreshing ? t('Syncing latest data...') : pull >= threshold ? t('Release to refresh') : t('Pull to refresh')}</span>
  </div>;
}

function SeasonRolloverModal({ info, onClose }: { info: { season: number; from: number; to: number; coins: number; packs: number }; onClose: () => void }) {
  const { t } = useI18n();
  const moved = info.to - info.from;
  const moveLabel = moved > 0 ? `+${moved} ${t('div')}` : moved < 0 ? `-${Math.abs(moved)} ${t('div')}` : t('No drop');
  return <div className="league-overlay"><div className="season-modal"><div className="season-emblem trophy"><Trophy size={26} /></div><div className="eyebrow orange">{t('Season')} {String(info.season).padStart(2, '0')} {t('BEGINS')}</div><h2>{moved > 0 ? `🎉 ${t('PROMOTED!')}` : moved < 0 ? t('RELEGATED') : t('A new month, a new season.')}</h2><p>{t('The last season has closed. Placement rewards have been paid and the standings reset for the new climb.')}</p><div className="season-stats"><span><small>{t('PRIZE')}</small><strong><Coins size={13} /> {info.coins.toLocaleString()}</strong></span><span><small>{t('PACKS')}</small><strong>+{info.packs} {t('cards')}</strong></span><span><small>{t('DIVISION')}</small><strong>{moveLabel}</strong></span></div><div className="season-movement">{moved > 0 ? <Sparkles size={15} /> : moved < 0 ? <RotateCcw size={15} /> : <BadgeCheck size={15} />} {t('Division')} {info.from + 1} → {t('Division')} {info.to + 1} · {t(divisions[info.to].name)}{moved > 0 ? ` · ${t('Promoted')}` : ''}</div><button className="primary-button season-continue" onClick={onClose}>{t('Start')} {t('Season')} {String(info.season).padStart(2, '0')} <ChevronRight size={15} /></button></div></div>;
}

function Sidebar({ page, setPage, profile, league }: { page: Page; setPage: (page: Page) => void; profile: Profile; league: LeagueState }) {
  const { t } = useI18n();
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 30000); return () => window.clearInterval(timer); }, []);
  const items: Array<{ id: Page; label: string; icon: typeof Users; note?: string }> = [
    { id: 'squad', label: 'My Squad', icon: Users, note: 'LINEUP' }, { id: 'store', label: 'Store / Packs', icon: Store, note: 'PACKS' }, { id: 'club', label: 'Collection', icon: LayoutGrid, note: 'COLLECTION' }, { id: 'market', label: 'Market', icon: ArrowLeftRight, note: 'TRANSFERS' }, { id: 'arena', label: 'Play Arena', icon: Swords, note: 'STEP 2' }, { id: 'profile', label: 'Profile', icon: UserRound, note: 'MANAGER' },
  ];
  return <aside className="ut-sidebar"><div className="ut-logo"><div className="ut-logo-icon"><Crosshair size={19} /></div><div><strong>CS2</strong><span>ULTIMATE TEAM</span></div></div><div className="manager-mini"><div className="avatar-circle" style={{ backgroundColor: avatarDetails[profile.avatar].color }}>{avatarDetails[profile.avatar].icon}</div><div><strong>{profile.nickname || t('New Manager')}</strong><span>{clubLabel(profile.teamName)}</span></div></div><div className="sidebar-label">{t('MAIN MENU')}</div><nav>{items.map(({ id, label, icon: Icon, note }) => <button key={id} className={`ut-nav ${page === id ? 'active' : ''}`} onClick={() => setPage(id)}><Icon size={17} /><span>{t(label)}</span><small>{t(note ?? '')}</small></button>)}</nav><div className="sidebar-bottom"><div className="season-card"><Sparkles size={15} className="text-orange-400" /><div><strong>{t('Season')} {String(Math.max(0, Number(league.season) || 0)).padStart(2, '0')}</strong><span>{league.season === 0 ? t('Pre-Season · Calibration') : t('Road to the Major')}</span></div></div><div className="season-timer"><small>{t('ENDS IN')}</small><strong>{seasonCountdown(now)}</strong></div><div className="sidebar-version">ULTIMATE TEAM · 2026</div></div></aside>;
}

function MobileTabBar({ page, setPage }: { page: Page; setPage: (page: Page) => void }) {
  const { t } = useI18n();
  const items: Array<{ id: Page; label: string; icon: typeof Users }> = [
    { id: 'squad', label: 'Squad', icon: Users },
    { id: 'club', label: 'Collection', icon: LayoutGrid },
    { id: 'store', label: 'Store', icon: Store },
    { id: 'market', label: 'Market', icon: ArrowLeftRight },
    { id: 'arena', label: 'Arena', icon: Swords },
    { id: 'profile', label: 'Profile', icon: UserRound },
  ];
  return <nav className="mobile-tabbar" aria-label={t('Main navigation')}>{items.map(({ id, label, icon: Icon }) => <button key={id} type="button" className={page === id ? 'active' : ''} aria-current={page === id ? 'page' : undefined} onClick={() => setPage(id)}><Icon size={18} /><span>{t(label)}</span></button>)}</nav>;
}

function Header({ profile, coins, cloud, quests, tradeCount, onOpenTrades, onOpenQuests, quizDone, onOpenQuiz, onLogout }: { profile: Profile; coins: number; cloud: CloudSync; quests: QuestState; tradeCount: number; onOpenTrades: () => void; onOpenQuests: () => void; quizDone: boolean; onOpenQuiz: () => void; onLogout: () => void }) {
  const { language, toggleLanguage, t } = useI18n();
  const [muted, setMuted] = useState(isSoundMuted);
  useEffect(() => subscribeSoundMuted(setMuted), []);
  const toggleMute = (): void => { const next = !isSoundMuted(); setSoundMuted(next); if (!next) playSound('click'); };
  const claimedQuests = quests.claimed.length;
  const cloudLabel = cloud === 'off' ? 'LOCAL' : cloud === 'error' ? 'SYNC ISSUE' : cloud === 'idle' ? 'SYNCING' : 'CLOUD SAVE';
  const cloudHint = cloud === 'off'
    ? t('Local save · cloud sync unavailable')
    : cloud === 'error' ? t('Cloud save failed. Your club is safe on this device.')
      : cloud === 'idle' ? t('Syncing your club with cloud save...') : t('Club, squad and division seat saved to cloud');
  return <header className="ut-header pt-[env(safe-area-inset-top)]"><div className="mobile-title">CS2 <span>UT</span></div><div className="header-spacer" /><button type="button" className="language-toggle" onClick={toggleLanguage} aria-label={language === 'mn' ? 'Switch to English' : 'Монгол хэл рүү шилжих'} title={language === 'mn' ? 'Switch to English' : 'Монгол хэл рүү шилжих'}><span className={language === 'mn' ? 'active' : ''}>MN</span><i>/</i><span className={language === 'en' ? 'active' : ''}>EN</span></button><button className="sound-toggle" onClick={toggleMute} title={muted ? t('Sound off – click to unmute') : t('Sound on – click to mute')} aria-label={muted ? t('Unmute sound') : t('Mute sound')} aria-pressed={muted}>{muted ? <VolumeX size={16} /> : <Volume2 size={16} />}</button><button type="button" className={`daily-quiz-button ${quizDone ? 'done' : ''}`} onClick={onOpenQuiz} aria-haspopup="dialog" aria-label={quizDone ? t('Open Daily Quiz, already completed today') : t('Open Daily Quiz, one guess available')}><span className="quiz-emoji" aria-hidden="true">🎮</span><span className="quiz-label">{t('Daily Quiz')}</span>{quizDone ? <b><Check size={11} /></b> : <i />}</button><button type="button" className="quest-header-button" onClick={onOpenQuests} aria-haspopup="dialog" aria-label={`Open daily quests, ${claimedQuests} of ${dailyQuests.length} claimed`}><Target size={15} /><span>{t('Quests')}</span><b>({claimedQuests}/{dailyQuests.length})</b></button><button type="button" className={`header-trade-button ${tradeCount ? 'has-offers' : ''}`} onClick={onOpenTrades} aria-label={tradeCount ? `${tradeCount} trade offers waiting` : t('Trade Inbox')} title={t('Trade Inbox')}><Bell size={14} /><span>{t('Trades')}</span>{tradeCount > 0 && <i className="header-trade-badge">{tradeCount > 9 ? '9+' : tradeCount}</i>}</button><div className={`cloud-state ${cloud}`} title={cloudHint}><i />{t(cloudLabel)}</div><div className="header-manager"><div className="avatar-circle small" style={{ backgroundColor: avatarDetails[profile.avatar].color }}>{avatarDetails[profile.avatar].icon}</div><div className="header-manager-name"><span>{t('MANAGER')}</span><strong>{profile.nickname || t('New Manager')}</strong></div></div><div className="header-team"><span>{t('TEAM')}</span><strong>{profile.badge && <i className="club-badge" title={`${profile.badge} ${t('club badge')}`}><ClubCrest seed={profile.badge} size={14} /></i>}{clubLabel(profile.teamName)}</strong></div><div className="coin-balance"><Coins size={16} /><div><span>{t('COINS')}</span><strong>{coins.toLocaleString()}</strong></div></div><button className="logout-profile" onClick={onLogout} aria-label={t('Log out')}><LogOut size={14} /><span>{t('Log Out')}</span></button></header>;
}

function AuthScreen({ onAuthenticated }: { onAuthenticated: (session: AuthSession) => void }) {
  const { t } = useI18n();
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const switchMode = (next: 'signin' | 'signup'): void => {
    if (busy || next === mode) return;
    setMode(next); setError(''); setNotice('');
  };

  const submit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      if (mode === 'signup') {
        const result = await authService.signUp(email, password);
        if (result.session) onAuthenticated(result.session);
        else setNotice(t('Account created. Confirm your email address, then sign in.'));
      } else {
        onAuthenticated(await authService.signIn(email, password));
      }
    } catch (err) {
      setError(t(authErrorMessage(err)));
    } finally {
      setBusy(false);
    }
  };

  const google = async (): Promise<void> => {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await authService.signInWithGoogle();
    } catch (err) {
      setError(t(authErrorMessage(err)));
      setBusy(false);
    }
  };

  return <div className="auth-gate">
    <div className="auth-glow" />
    <div className="auth-panel">
      <div className="auth-brand" aria-label="CS2 ULTIMATE TEAM"><div className="auth-brand-mark"><Crosshair size={22} /></div><div><strong>CS2</strong><span>ULTIMATE TEAM</span></div></div>
      <div className="auth-heading">
        <div className="eyebrow orange">{mode === 'signin' ? t('MANAGER LOGIN') : t('NEW MANAGER')}</div>
        <h1>{mode === 'signin' ? t('Welcome back, manager.') : t('Build your legacy.')}</h1>
        <p>{mode === 'signin' ? t('Sign in to load your club, squad and league standing.') : t('Create an account to claim your club, starter five and 300 coins.')}</p>
      </div>
      <div className="auth-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={mode === 'signin'} className={mode === 'signin' ? 'active' : ''} onClick={() => switchMode('signin')}>{t('Sign In')}</button>
        <button type="button" role="tab" aria-selected={mode === 'signup'} className={mode === 'signup' ? 'active' : ''} onClick={() => switchMode('signup')}>{t('Create Account')}</button>
      </div>
      <form className="auth-form" onSubmit={submit}>
        <label className="auth-field"><span>{t('EMAIL')}</span><div><Mail size={15} /><input type="email" autoComplete="email" required value={email} placeholder={t('manager@club.gg')} onChange={(event) => setEmail(event.target.value)} /></div></label>
        <label className="auth-field"><span>{t('PASSWORD')}</span><div><LockKeyhole size={15} /><input type="password" autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} required minLength={6} value={password} placeholder={t('At least 6 characters')} onChange={(event) => setPassword(event.target.value)} /></div></label>
        {error && <div className="auth-message error" role="alert">{error}</div>}
        {notice && <div className="auth-message success" role="status">{notice}</div>}
        <button type="submit" className="auth-submit" disabled={busy}>{busy ? <><span className="auth-spinner small" /> {t('WORKING…')}</> : <>{mode === 'signin' ? t('Sign In') : t('Create Account')} <ChevronRight size={16} /></>}</button>
      </form>
      <div className="auth-divider"><span>{t('OR')}</span></div>
      <button type="button" className="auth-google" onClick={google} disabled={busy}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.4a5.5 5.5 0 0 1-2.4 3.6v3h3.8c2.2-2 3.7-5 3.7-8.7Z" /><path fill="#34A853" d="M12 24c3.2 0 5.9-1.1 7.8-2.9l-3.8-3c-1.1.7-2.4 1.2-4 1.2a7 7 0 0 1-6.6-4.8h-3.9v3.1A11.7 11.7 0 0 0 12 24Z" /><path fill="#FBBC05" d="M5.4 14.5a7 7 0 0 1 0-4.9V6.5h-3.9a11.7 11.7 0 0 0 0 10.5l3.9-2.5Z" /><path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.5 1.7l3.3-3.3A11.5 11.5 0 0 0 12 0 11.7 11.7 0 0 0 1.5 6.5l3.9 3.1A7 7 0 0 1 12 4.8Z" /></svg>
        {t('Continue with Google')}
      </button>
      <div className="auth-foot">{authService.isRemote ? 'CS2 ULTIMATE TEAM · SECURE CLOUD SAVE' : 'CS2 ULTIMATE TEAM · LOCAL PREVIEW MODE'}</div>
    </div>
  </div>;
}

function ChemistryLinks({ owned, squad, coach }: { owned: OwnedCard[]; squad: Record<Role, string>; coach?: CoachCard }) {
  const { t } = useI18n();
  const cardFor = (role: Role): OwnedCard | undefined => owned.find((card) => card.instanceId === squad[role]);
  const tone = (a?: OwnedCard, b?: OwnedCard): 'green' | 'orange' | 'yellow' | 'red' | 'empty' => {
    if (!a || !b) return 'empty';
    if (isUniversalIcon(a) || isUniversalIcon(b) || a.myPro || b.myPro || a.team === b.team) return 'green';
    if (a.country && a.country === b.country) return 'orange';
    const region = chemistryRegion(a.country);
    if (region && region === chemistryRegion(b.country)) return 'yellow';
    return 'red';
  };
  const coachTone = coach ? (coach.chemBonus >= 3 ? 'green' : coach.chemBonus > 0 ? 'orange' : 'empty') : 'empty';
  return <div className="chem-links" aria-label="Chemistry links between the five roles and the head coach">
    {roles.map((role, index) => {
      const card = cardFor(role);
      const next = index < roles.length - 1 ? cardFor(roles[index + 1]) : undefined;
      const isSupport = index === roles.length - 1;
      const linkTone = index < roles.length - 1 ? tone(card, next) : isSupport && coach ? coachTone : 'empty';
      return <div className="chem-link-unit" key={role}>
        <div className={`chem-node ${card ? `grade-${forOvr(card.ovr).slug}` : 'empty'}`} style={card ? ({ '--chem-color': forOvr(card.ovr).color } as React.CSSProperties) : undefined}>
          <span>{t(roleLabel(role))}</span>
          <small>{card ? card.name.split(' ').slice(-1)[0] : t('EMPTY')}</small>
          {card && <CountryFlag code={card.country} />}
        </div>
        {index < roles.length - 1 && <div className={`chem-link ${linkTone}`} aria-label={`${t(roleLabel(role))} → ${t(roleLabel(roles[index + 1]))}`}><i /></div>}
        {isSupport && coach && <div className={`chem-link tactical ${linkTone}`} aria-label={`${t('Support')} → ${t('HEAD COACH')}`} title={`+${coach.chemBonus} ${t('CHEM')} · +${coach.tacticalBonus} ${t('TACTICAL')}`}><i /></div>}
      </div>;
    })}
    {coach && <div className="chem-link-unit chem-coach-unit">
      <div className={`chem-node chem-coach-node ${coachTierClass(coach)}`} style={{ '--chem-color': '#fbbf24' } as React.CSSProperties}>
        <span>{t('HEAD COACH')}</span>
        <small>{coach.name}</small>
        <b className="chem-coach-bonus">+{coach.chemBonus} CHEM · +{coach.tacticalBonus} TACT</b>
      </div>
    </div>}
  </div>;
}

/**
 * A full five is worth 24 chemistry points on its own; the rest has to be
 * earned through real links. Five strangers no longer open near 60, and a
 * perfect 100 needs a genuinely cohesive squad (or coach, perk and MY PRO
 * help), not two matching names.
 */
const CHEM_ROLE_POINTS = 24;
/** Printed link values: a shared pro team is the strongest link. */
const CHEM_LINK_POINTS = { team: 8, country: 5, region: 2, myPro: 5 } as const;
const chemistryLink = (a: OwnedCard, b: OwnedCard): { key: 'team' | 'country' | 'region' | 'icon' | 'none'; points: number } => {
  const universal = isUniversalIcon(a) || isUniversalIcon(b);
  const myPro = Boolean(a.myPro || b.myPro);
  const team = a.team === b.team;
  const country = Boolean(a.country && a.country === b.country);
  const region = Boolean(chemistryRegion(a.country) && chemistryRegion(a.country) === chemistryRegion(b.country));
  const base = universal ? CHEM_LINK_POINTS.team : team ? CHEM_LINK_POINTS.team : country ? CHEM_LINK_POINTS.country : region ? CHEM_LINK_POINTS.region : myPro ? CHEM_LINK_POINTS.myPro : 0;
  if (!base) return { key: 'none', points: 0 };
  // A 90+ card links at full team strength with every teammate, but it never
  // doubles the link. One card, however good, cannot carry the bar to 100.
  return { key: universal ? 'icon' : team || myPro ? 'team' : country ? 'country' : 'region', points: base };
};
/** A player's personal chemistry out of 20, from the links to the other four cards. */
const personalChemistry = (card: OwnedCard, cards: OwnedCard[]): number =>
  Math.min(20, cards.reduce((sum, other) => (other.instanceId === card.instanceId ? sum : sum + chemistryLink(card, other).points), 0));

function chemistrySources(cards: OwnedCard[], perks: Perk[], tactChemBonus = 0, coachChemBonus = 0, myProChemBonus = 0): { key: string; label: string; points: number }[] {
  const counts = { team: 0, country: 0, region: 0, icon: 0 };
  cards.forEach((card, index) => {
    cards.slice(index + 1).forEach((other) => {
      const link = chemistryLink(card, other);
      if (link.key !== 'none') counts[link.key] += link.points;
    });
  });
  const tactical = perks.includes('Tactical Genius') ? Math.max(3, tactChemBonus) : tactChemBonus;
  return [
    { key: 'roles', label: 'Balanced Roles', points: (cards.length / 5) * CHEM_ROLE_POINTS },
    { key: 'team', label: 'Same Pro Team', points: counts.team },
    { key: 'country', label: 'Same Nationality', points: counts.country },
    { key: 'region', label: 'Shared Region', points: counts.region },
    { key: 'icon', label: '90+ Links', points: counts.icon },
    { key: 'tactics', label: 'Tactical Genius', points: tactical },
    { key: 'coach', label: 'Head Coach', points: coachChemBonus },
    { key: 'mypro', label: 'MY PRO Tactical Genius', points: myProChemBonus },
  ].filter((row) => row.points > 0);
}

function TeamChemistryBar({ cards, perks, chemistry, tactChemBonus = 0, coach, myProChemBonus = 0 }: { cards: OwnedCard[]; perks: Perk[]; chemistry: number; tactChemBonus?: number; coach?: CoachCard; myProChemBonus?: number }) {
  const { t } = useI18n();
  const [guideOpen, setGuideOpen] = useState(false);
  const sources = chemistrySources(cards, perks, tactChemBonus, coach?.chemBonus ?? 0, myProChemBonus);
  // The guide only lists a link colour the squad can actually show.
  const hasNoLink = cards.some((card, index) => cards.slice(index + 1).some((other) => chemistryLink(card, other).key === 'none'));
  const rawTotal = sources.reduce((sum, row) => sum + row.points, 0);
  const rows = sources.map((row) => ({ ...row, pct: rawTotal > 0 ? Math.round((row.points / rawTotal) * chemistry) : 0 }));
  const drift = chemistry - rows.reduce((sum, row) => sum + row.pct, 0);
  if (rows.length && drift !== 0) {
    const biggest = rows.reduce((best, row, index) => (row.pct > rows[best].pct ? index : best), 0);
    rows[biggest] = { ...rows[biggest], pct: Math.max(0, rows[biggest].pct + drift) };
  }
  // Both badges are the effects the match engine actually applies: every 25
  // chemistry is +1 Team OVR and +1 match power on every duel.
  const ovrBonus = Math.round(chemistry / 25);
  const powerBonus = chemistryPower(chemistry);
  return <div className="chem-breakdown" tabIndex={0} aria-label={`Team chemistry ${chemistry} of 100`}>
    <div className="chem-breakdown-head">
      <div><div className="eyebrow orange">{t('TEAM CHEMISTRY')}</div><h3>{chemistry}<small>/100</small>{chemistry >= 100 && <b className="chem-max-badge">{t('MAX')}</b>}</h3></div>
      <div className="chem-breakdown-side">
        <div className="chem-breakdown-bonus"><span className={ovrBonus ? 'on' : ''}>+{ovrBonus} OVR</span><span className={powerBonus ? 'on' : ''}>+{powerBonus.toFixed(1)} POWER</span></div>
        <button type="button" className={`chem-guide-toggle ${guideOpen ? 'open' : ''}`} aria-expanded={guideOpen} aria-label={t('Chemistry Guide')} title={t('Chemistry Guide')} onClick={() => setGuideOpen((open) => !open)}>?</button>
      </div>
    </div>
    {guideOpen && <div className="chem-guide-popover" role="note">
      <strong>{t('CHEMISTRY GUIDE')}</strong>
      <div className="chem-guide-list">
        <span><i className="chem-dot team" />{t('🟢 Same pro team')}</span>
        <span><i className="chem-dot country" />{t('🟠 Same country')}</span>
        <span><i className="chem-dot region" />{t('🟡 Same region')}</span>
        {hasNoLink && <span><i className="chem-dot red" />{t('🔴 No link')}</span>}
        <span><i className="chem-dot icon" />{t('👑 90+ cards link green with everyone')}</span>
        <span><i className="chem-dot mypro" />{t('⭐ MY PRO links directly with your club')}</span>
        <span><i className="chem-dot coach" />{t('🎧 Head coach adds chemistry and tactical OVR')}{coach ? ` · +${coach.chemBonus} ${t('CHEM')} / +${coach.tacticalBonus} ${t('TACTICAL')}` : ''}</span>
        <span>{t('Link values: same team +8 · same country +5 · same region +2 · MY PRO +5 · 90+ cards link +8 with every teammate. A full five starts at 24.')}</span>
      </div>
      <span>{t('Chemistry fills to 100/100 and locks at MAX with a gold badge.')}</span>
    </div>}
    <div className="chem-breakdown-bar" role="img" aria-label={`Team chemistry ${chemistry} of 100`}>
      {rows.map((row) => <i key={row.key} className={`chem-seg ${row.key}`} style={{ width: `${row.pct}%` }} />)}
    </div>
    {rows.length
      ? <div className="chem-breakdown-list">{rows.map((row) => <span key={row.key} className={`chem-chip ${row.key}`}><i />{t(row.label)}<b>+{row.pct}</b></span>)}</div>
      : <p className="chem-breakdown-empty">{t('Add players to your lineup to start earning chemistry bonuses.')}</p>}
  </div>;
}

function RecentForm({ entries }: { entries: MatchForm[] }) {
  const { t } = useI18n();
  const recent = entries.slice(-5);
  const wins = recent.filter((entry) => entry.result === 'W').length;
  const draws = recent.filter((entry) => entry.result === 'D').length;
  const slots = [...recent, ...Array.from({ length: Math.max(0, 5 - recent.length) }, () => null)];
  return <div className="recent-form">
    <div className="recent-form-head">
      <div><div className="eyebrow orange">{t('RECENT FORM · LAST 5')}</div><strong>{recent.length ? `${wins}Я · ${draws}Т · ${recent.length - wins - draws}Х` : t('No matches yet')}</strong></div>
      <small>{t('League & scrimmage results')}</small>
    </div>
    <div className="recent-form-strip">
      {slots.map((entry, index) => entry
        ? <span key={`${entry.opponent}-${index}`} className={`form-pill ${entry.result === 'W' ? 'win' : entry.result === 'D' ? 'draw' : 'loss'}`} title={`vs ${entry.opponent}`}><b>{entry.result}</b><small>{entry.us}–{entry.them}</small></span>
        : <span key={`pending-${index}`} className="form-pill pending" aria-hidden="true">—</span>)}
    </div>
  </div>;
}

function DailyQuizModal({ quiz, onGuess, onClose }: { quiz: QuizState; onGuess: (name: string) => void; onClose: () => void }) {
  const { t } = useI18n();
  const daily = dailyQuizFor(quiz.day);
  const done = quiz.completed;
  return <ModalPortal><div className="league-overlay" onClick={onClose}><div className="daily-quiz-modal" role="dialog" aria-modal="true" aria-label="Daily Guess the Pro quiz" onClick={(event) => event.stopPropagation()}>
    <button className="overlay-close" onClick={onClose} aria-label="Close Daily Quiz"><X size={18} /></button>
    <div className="quiz-head"><span className="quiz-head-icon" aria-hidden="true">🎮</span><div><div className="eyebrow orange">{t('DAILY CS2 MINI-GAME')}</div><h2>{t('Guess the Pro')}</h2><p>{t('Four clues. One guess. Resets every day at 00:00.')}</p></div></div>
    <div className="quiz-clues">
      <div><small>{t('TEAM')}</small><strong>{clubLabel(daily.answer.team)}</strong></div>
      <div><small>{t('COUNTRY')}</small><strong><CountryFlag code={daily.answer.country} /> {daily.answer.country}</strong></div>
      <div><small>{t('ROLE')}</small><strong>{t(roleLabel(daily.answer.role))}</strong></div>
      <div><small>{t('MAJOR WINS')}</small><strong>{daily.majors} <span>{daily.majors === 1 ? t('Major') : t('Majors')}</span></strong></div>
    </div>
    <div className="quiz-options">{daily.options.map((option) => {
      const isCorrect = option.id === daily.answer.id;
      const chosen = quiz.guess === option.name;
      return <button type="button" key={option.id} className={`quiz-option ${done && isCorrect ? 'correct' : ''} ${done && chosen && !isCorrect ? 'wrong' : ''}`} disabled={done} onClick={() => onGuess(option.name)}>
        <strong>{option.name}</strong>{done && isCorrect && <Check size={16} />}
      </button>;
    })}</div>
    {done
      ? <div className={`quiz-result ${quiz.correct ? 'win' : 'loss'}`}>{quiz.correct
        ? <><BadgeCheck size={20} /><div><strong>{t('Correct')} — {quiz.guess}.</strong><span>{daily.rewardKind === 'pack' ? t('Free Starter Pack added to My Club.') : `+${daily.reward.toLocaleString()} ${t('coins added to your balance.')}`}</span></div></>
        : <><CircleHelp size={20} /><div><strong>{t("Today's pro was")} {daily.answer.name}.</strong><span>{t('No reward this time. A fresh pro arrives tomorrow.')}</span></div></>}</div>
      : <div className="quiz-foot"><span><Gift size={14} /> {t("TODAY'S REWARD")}</span><strong>{daily.rewardKind === 'pack' ? t('Free Starter Pack') : `${daily.reward.toLocaleString()} ${t('coins')}`}</strong><small>{t('One guess per day')}</small></div>}
  </div></div></ModalPortal>;
}

function CoachSquadSlot({ coach, onOpen, onInspect, onRemove }: { coach?: CoachCard; onOpen: () => void; onInspect?: (coach: CoachCard) => void; onRemove: () => void }) {
  const { t } = useI18n();
  if (!coach) {
    return <div className="squad-slot coach-squad-slot">
      <button type="button" className="empty-slot coach-empty-slot" onClick={onOpen} aria-label={t('Add Coach')}>
        <Plus size={22} />
        <strong>{t('Add Coach')}</strong>
        <span>{t('Sixth squad slot')}</span>
      </button>
      <div className="slot-label coach-slot-label">{t('Head Coach')}</div>
    </div>;
  }
  return <div className="squad-slot coach-squad-slot filled">
    <div className="squad-slot-card-wrap">
      <CoachCollectibleCard coach={coach} onClick={() => (onInspect ? onInspect(coach) : onOpen())} />
      <div className="squad-card-menu" role="menu">
        <button type="button" role="menuitem" onClick={(event) => { event.stopPropagation(); onOpen(); }}>{t('Change')}</button>
        <button type="button" role="menuitem" onClick={(event) => { event.stopPropagation(); if (onInspect) onInspect(coach); else onOpen(); }}>{t('Details')}</button>
        <button type="button" role="menuitem" className="danger" onClick={(event) => { event.stopPropagation(); onRemove(); }}>{t('Unequip')}</button>
      </div>
    </div>
  </div>;
}

/**
 * The single master card shell. Every player, MY PRO and coach card renders
 * through this component so the proportions, triple border and footer cannot
 * drift between My Squad, Collection, Market, packs, trades and inspect views.
 */
type MasterCardStat = { label: string; value: string | number };
/** The one tag plate a card prints above its role pill. */
type CardPlaque = { text: string; color?: string; tone?: 'mythic' | 'one-of-one' };

function MasterCard({ extraClass = '', portraitClass = '', tierColor, tierSoft, compact = false, locked = false, maxed = false, isNew = false, onClick, ariaLabel, ovr, hideOvr = false, role, portrait, portraitBadge, decor, name, team, pill, stats, statsClass = '', serial, serialClass = '', plaque, edition }: {
  extraClass?: string;
  portraitClass?: string;
  tierColor: string;
  tierSoft: string;
  compact?: boolean;
  locked?: boolean;
  maxed?: boolean;
  isNew?: boolean;
  onClick?: () => void;
  ariaLabel: string;
  ovr: number | string;
  /** Coaches hide the rating: their OVR never changes match maths. */
  hideOvr?: boolean;
  role: string;
  portrait: ReactNode;
  portraitBadge?: ReactNode;
  decor?: ReactNode;
  name: string;
  team: ReactNode;
  /** Extra pill between the team line and the stats row (Major MVP tournament). */
  pill?: ReactNode;
  stats: MasterCardStat[];
  statsClass?: string;
  serial?: string;
  serialClass?: string;
  /** Top-2 cards get one small plaque; other tiers pass nothing. */
  plaque?: CardPlaque;
  /** A pack edition is a tag only: it never changes the card's grade. */
  edition?: string;
}) {
  const { t } = useI18n();
  return <button
    type="button"
    className={`fut-card master-card ${extraClass} ${compact ? 'compact' : ''} ${locked ? 'locked' : ''} ${maxed ? 'maxed' : ''} ${pill ? 'has-pill' : ''}`}
    style={{ '--tier-color': tierColor, '--tier-soft': tierSoft } as React.CSSProperties}
    onClick={onClick}
    aria-label={ariaLabel}
  >
    <span className="card-border outer" aria-hidden="true" />
    <span className="card-border middle" aria-hidden="true" />
    <span className="card-border inner" aria-hidden="true" />
    <span className="card-shield" aria-hidden="true" />
    {isNew && <span className="new-card-badge">{t('NEW')}</span>}
    {plaque && <span
      className={`card-plaque ${plaque.tone ? `is-${plaque.tone}` : 'is-tag'}`}
      style={plaque.color ? ({ '--tag-color': plaque.color } as React.CSSProperties) : undefined}
    >{plaque.text}</span>}
    {serial && <span className={`card-serial ${serialClass}`}>{serial}</span>}
    <span className="card-body">
      <span className="card-top">
        {!hideOvr && <span className="card-ovr-block"><b className="card-ovr">{ovr}</b><i>OVR</i></span>}
        <span className="card-role">{role}</span>
      </span>
      <span className={`card-portrait ${portraitClass}`}>
        {decor}
        {portrait}
        {portraitBadge}
      </span>
      <span className="card-name">{name}</span>
      <span className="card-team">{team}</span>
      {pill}
      <span className={`card-stats ${stats.length === 2 ? 'is-two' : ''} ${statsClass}`}>{stats.map((stat) => <span key={stat.label}><b>{stat.value}</b>{stat.label}</span>)}</span>
      {edition && <span className="card-edition-chip">{edition}</span>}
    </span>
  </button>;
}

/** Coaches use the exact same master shell; only the pill and footer labels differ. */
function CoachCollectibleCard({ coach, compact = false, locked = false, onClick }: { coach: CoachCard; compact?: boolean; locked?: boolean; onClick?: () => void }) {
  const { t } = useI18n();
  const config = forOvr(coach.ovr);
  const stars = coachStarCount(coach.stars);
  return <MasterCard
    extraClass={`coach-fut-card grade-${config.slug} ${coachTierClass(coach)}`}
    portraitClass="coach-fut-portrait"
    tierColor={config.color}
    tierSoft={config.soft}
    compact={compact}
    locked={locked}
    onClick={onClick}
    ariaLabel={locked ? `${t('UNOWNED')} · ${t('COACH')}` : `${coach.name} · ${t('HEAD COACH')} · +${coach.chemBonus} ${t('CHEM')} · +${coach.tacticalBonus} ${t('TACTICAL')} · ${stars} / ${COACH_MAX_STARS} ${t('stars')}`}
    ovr={coach.ovr}
    hideOvr
    role={t('COACH')}
    portrait={locked ? <LockKeyhole size={compact ? 25 : 34} /> : <CoachPhoto coach={coach} />}
    name={locked ? t('UNOWNED') : coach.name}
    team={locked ? <><CountryFlag code={coach.country} /><span>{t('FREE AGENT')}</span></> : <><CountryFlag code={coach.country} />{coach.team}</>}
    stats={[{ label: t('CHEM'), value: locked ? '--' : `+${coach.chemBonus}` }, { label: t('TACTICAL'), value: locked ? '--' : `+${coach.tacticalBonus}` }]}
    statsClass="coach-fut-stats"
  />;
}

type CoachEvolutionAccess = { stars: number; wins: number; coins: number; coaches: CoachCard[]; onEvolve: (coach: CoachCard, fodder: CoachCard[]) => void };

function CoachInspectModal({ coach, onClose, action, evolution, save, pull }: { coach: CoachCard; onClose: () => void; action?: { label: string; onClick: () => void }; evolution?: CoachEvolutionAccess; save?: { saved: boolean; disabled?: boolean; onToggle: () => void }; pull?: { by: string; at: number } }) {
  const { t } = useI18n();
  const [evolveOpen, setEvolveOpen] = useState(false);
  const stars = coachStarCount(evolution?.stars ?? coach.stars);
  const registryPull = coachPullRegistry[coach.id];
  const pullRecord = pull
    ?? (coach.pulledBy || coach.pulledAt
      ? { by: coach.pulledBy || registryPull?.by || '', at: coach.pulledAt || registryPull?.at || 0 }
      : registryPull);
  const next = coachNextStar(stars);
  const wins = evolution?.wins ?? 0;
  const ready = Boolean(next) && wins >= (next?.wins ?? 0) && (evolution?.coins ?? 0) >= (next?.coins ?? 0);
  const region = chemistryRegion(coach.country) || coach.country;
  const lockButton = save ? <button
    type="button"
    className={`album-lock-button card-inspect-album ${save.saved ? 'is-locked' : ''}`}
    disabled={save.disabled}
    onClick={save.onToggle}
  >
    <LockKeyhole size={14} />
    {save.saved ? <>🔓 {t('Unlock to Inventory')}</> : <>🔒 {t('Lock to Album')}</>}
  </button> : null;
  return <ModalPortal><div className="league-overlay card-inspect-overlay" onClick={onClose}>
    <div className="card-inspect-modal" role="dialog" aria-modal="true" aria-label={`${coach.name} coach details`} onClick={(event) => event.stopPropagation()}>
      <button className="overlay-close" onClick={onClose} aria-label="Close coach details"><X size={18} /></button>
      <div className="card-inspect-card">
        <CardFlipView
          cardKey={`${coach.id}-${stars}`}
          front={<CoachCollectibleCard coach={coach} />}
          back={<CardBackFace
            serial={t('STANDARD')}
            plainSerial
            serialTitle={t('SERIAL')}
            footerLabel={t('COACH OFFICIAL CARD')}
            rarity={CARD_BACK_RARITY_LABELS[coachTierFor(coach.ovr)] ?? coachTierFor(coach.ovr).toUpperCase()}
            accent={CARD_BACK_RARITY_COLORS[coachTierFor(coach.ovr)] ?? forOvr(coach.ovr).color}
            career={[
              { label: 'STARS', value: `★${stars}` },
              { label: 'WINS', value: wins },
            ]}
            rows={[
              { label: 'FIRST PULLED BY', value: coach.starter ? t('STARTER') : (pullRecord?.by || t('Unknown manager')) },
              { label: 'PULLED DATE', value: formatCardBackDate(pullRecord?.at) || '—' },
              { label: 'PACK SOURCE', value: coach.packSource ? t(coach.packSource) : t('Coach') },
            ]}
          />}
        />
      </div>
      <div className="card-inspect-body">
        <div className="eyebrow orange">{t(coachTierFor(coach.ovr))} · COACH</div>
        <h2>{coach.name}</h2>
        <div className="card-inspect-meta"><span><Shield size={12} /> {coach.team}</span><span><Globe size={12} /> {region}</span>{coach.starter && <span className="serial-stamp">{t('STARTER')}</span>}</div>
        <div className={`card-edition-perk ${coachTierClass(coach)}`}>{t(coach.specialty)}</div>
        <div className="coach-star-progress">
          <div className="coach-star-track" aria-label={`${stars} / ${COACH_MAX_STARS} ${t('stars')}`}><b>{'★'.repeat(stars)}</b><em>{'★'.repeat(COACH_MAX_STARS - stars)}</em></div>
          <small>{t('Each star adds')} <b>+1 OVR · +1 CHEM · +1 TACT</b></small>
        </div>
        <div className="card-inspect-facts">
          <div><small>{t('PRO TEAM')}</small><strong>{coach.team || t('Free agent')}</strong></div>
          <div><small>{t('REGION')}</small><strong>{region}</strong></div>
          <div><small>{t('COUNTRY')}</small><strong>{coach.country || '—'}</strong></div>
        </div>
        {evolution && next
          ? <div className="coach-evolution-card">
            <div className="coach-evolution-progress"><span><Trophy size={12} /> {t('TEAM WINS WITH THIS COACH')}</span><b>{wins.toLocaleString()} / {next.wins.toLocaleString()}</b><i><em style={{ width: `${Math.min(100, Math.round((wins / next.wins) * 100))}%` }} /></i></div>
            <div className="evolution-cost-row"><span className={evolution.coins < next.coins ? 'is-short' : ''}><Coins size={14} /> {next.coins.toLocaleString()} {t('coins')}</span><span>{next.fodder}X {t('SAME-TIER SPARE COACH')}</span></div>
            <div className={`coach-evolution-actions ${save ? 'has-save' : ''}`}>
              <button type="button" className="primary-button coach-evolve-button" disabled={!ready} onClick={() => setEvolveOpen(true)}>{ready ? <><Star size={14} /> {t('Evolve to')} ★{next.star}</> : <><Lock size={13} /> {t('REQUIREMENTS NOT MET')}</>}</button>
              {lockButton}
            </div>
          </div>
          : <>
            {evolution && <div className="coach-maxed"><Star size={14} /> {t('★5 MAX · fully evolved')}</div>}
            {lockButton}
          </>}
        {action && <button type="button" className="primary-button card-inspect-action" onClick={action.onClick}>{action.label}</button>}
      </div>
    </div>
    {evolveOpen && evolution && next && <CoachEvolutionModal coach={coach} stars={stars} wins={wins} coins={evolution.coins} coaches={evolution.coaches} onClose={() => setEvolveOpen(false)} onConfirm={(fodder) => { evolution.onEvolve(coach, fodder); setEvolveOpen(false); }} />}
  </div></ModalPortal>;
}

function CoachEvolutionModal({ coach, stars, wins, coins, coaches, onClose, onConfirm }: { coach: CoachCard; stars: number; wins: number; coins: number; coaches: CoachCard[]; onClose: () => void; onConfirm: (fodder: CoachCard[]) => void }) {
  const { t } = useI18n();
  const next = coachNextStar(stars);
  const eligible = coaches
    .filter((item) => item.id !== coach.id && !item.starter && item.id !== STARTER_COACH_ID && coachTierFor(item.ovr) === coachTierFor(coach.ovr))
    .sort((left, right) => left.ovr - right.ovr || left.name.localeCompare(right.name));
  const [selected, setSelected] = useState<string[]>([]);
  const fodderCount = next?.fodder ?? 0;
  useEffect(() => { setSelected(eligible.slice(0, fodderCount).map((item) => item.id)); }, [coach.id, fodderCount]);
  if (!next) return null;
  const selectedCoaches = eligible.filter((item) => selected.includes(item.id)).slice(0, fodderCount);
  const ready = selectedCoaches.length === fodderCount && wins >= next.wins && coins >= next.coins;
  const toggle = (item: CoachCard): void => {
    setSelected((current) => current.includes(item.id)
      ? current.filter((id) => id !== item.id)
      : current.length >= fodderCount ? current : [...current, item.id]);
  };
  const pct = (value: number, max: number): number => Math.min(100, Math.round((value / Math.max(1, max)) * 100));
  return <ModalPortal><div className="league-overlay card-evolution-overlay" onClick={(event) => { event.stopPropagation(); onClose(); }}>
    <div className="card-evolution-modal" role="dialog" aria-modal="true" aria-label={`${coach.name} coach star evolution`} onClick={(event) => event.stopPropagation()}>
      <button className="overlay-close" onClick={onClose} aria-label={t('Close evolution')}><X size={18} /></button>
      <div className="evolution-hero">
        <div className="evolution-preview"><CoachCollectibleCard coach={coach} compact /></div>
        <div>
          <div className="eyebrow orange">{t('COACH STAR EVOLUTION')} · ★{stars} → ★{next.star}</div>
          <h2>{coach.name}</h2>
          <div className="evolution-bonus">+1 OVR <span>·</span> +1 CHEM <span>·</span> +1 TACT</div>
        </div>
      </div>
      <div className="coach-evolution-progress">
        <span><Trophy size={12} /> {t('TEAM WINS WITH THIS COACH')}</span><b>{wins.toLocaleString()} / {next.wins.toLocaleString()}</b><i><em style={{ width: `${pct(wins, next.wins)}%` }} /></i>
      </div>
      <div className="evolution-cost-row">
        <span className={coins < next.coins ? 'is-short' : ''}><Coins size={14} /> {next.coins.toLocaleString()} {t('coins')}</span>
        <span>{next.fodder}X {t('SAME-TIER SPARE COACH')}</span>
      </div>
      <div className="evolution-fodder-head"><strong>{t('SELECT SPARE COACHES')}</strong><span>{selectedCoaches.length} / {next.fodder} {t('selected')}</span></div>
      {eligible.length ? <div className="evolution-fodder-list">{eligible.map((item) => {
        const picked = selected.includes(item.id);
        return <button type="button" key={item.id} className={`evolution-fodder ${picked ? 'selected' : ''}`} onClick={() => toggle(item)}>
          <span className="evolution-fodder-thumb"><b>{item.name.slice(0, 2).toUpperCase()}</b></span>
          <span><b>{item.name}</b><small>{coachTierFor(item.ovr)} · OVR {item.ovr} · ★{coachStarCount(item.stars)}</small></span>
          <i>{picked ? <Check size={13} /> : '+'}</i>
        </button>;
      })}</div> : <div className="evolution-empty">{t('No same-tier spare coach available. Open packs or use the market for another')} {coachTierFor(coach.ovr)} {t('coach.')}</div>}
      <button className="primary-button evolution-confirm" disabled={!ready} onClick={() => onConfirm(selectedCoaches)}>
        {ready ? <><Star size={15} /> {t('Evolve to')} ★{next.star}</> : <><Lock size={14} /> {t('REQUIREMENTS NOT MET')}</>}
      </button>
    </div>
  </div></ModalPortal>;
}

function CoachPickerModal({ coaches, selected, onSelect, onClose }: { coaches: CoachCard[]; selected?: CoachCard; onSelect: (coach: CoachCard) => void; onClose: () => void }) {
  const { t } = useI18n();
  return <ModalPortal><div className="league-overlay" onClick={onClose}><div className="coach-modal" role="dialog" aria-modal="true" aria-label={t('Choose your coach')} onClick={(event) => event.stopPropagation()}>
    <button className="overlay-close" onClick={onClose} aria-label={t('Close coach picker')}><X size={18} /></button>
    <div className="coach-modal-head"><div className="eyebrow orange">{t('SIXTH SLOT /')} {t('HEAD COACH')}</div><h2>{t('Choose your coach')}</h2><p>{t('Only coaches in your club can be equipped. Pull coach cards from packs or buy them on the Transfer Market. The Starter Coach is always available.')}</p></div>
    <div className="coach-picker-grid">{coaches.map((coach) => <button type="button" key={coach.instanceId ?? coach.id} className={`coach-picker-card ${coach.starter ? 'starter' : ''} ${coachTierClass(coach)} ${selected?.instanceId === coach.instanceId ? 'selected' : ''}`} onClick={() => onSelect(coach)}>
      <span className="coach-picker-avatar"><CoachPhoto coach={coach} /></span>
      <span className="coach-picker-copy"><strong>{coach.name}{coach.starter ? ` · ${t('STARTER')}` : ''}</strong><small><CountryFlag code={coach.country} /> {t(coachTierFor(coach.ovr))} · {coach.team} · +{coach.chemBonus} {t('CHEM')} · +{coach.tacticalBonus} {t('TACTICAL')}</small></span>
      <span className="coach-picker-tag">{t('COACH')}</span>
      {selected?.id === coach.id && <Check size={15} className="coach-picked" />}
    </button>)}</div>
    <div className="coach-modal-foot"><span><Shield size={14} /> {coaches.length} {t('owned coach')} · {t('boosts apply to your active five')}</span></div>
  </div></div></ModalPortal>;
}

function SquadPickerModal({ role, cards, activeId, mode = 'add', onSelect, onClose }: { role: Role; cards: OwnedCard[]; activeId?: string; mode?: 'add' | 'swap'; onSelect: (card: OwnedCard) => void; onClose: () => void }) {
  const { t } = useI18n();
  const sorted = [...cards].sort((left, right) => cardPower(right).ovr - cardPower(left).ovr || right.name.localeCompare(left.name));
  return <ModalPortal><div className="league-overlay squad-picker-overlay" onClick={onClose}>
    <div className="squad-picker-modal" role="dialog" aria-modal="true" aria-label={`${t(mode === 'swap' ? 'Swap Player' : 'Add player')} · ${t(roleLabel(role))}`} onClick={(event) => event.stopPropagation()}>
      <button className="overlay-close" onClick={onClose} aria-label={t('Close')}><X size={18} /></button>
      <div className="eyebrow orange">{t(mode === 'swap' ? 'SWAP PLAYER' : 'ADD PLAYER')} · {t(roleLabel(role))}</div>
      <h2>{mode === 'swap' ? t('Swap Player') : t(roleLabel(role))}</h2>
      <p className="squad-picker-lead">{t(mode === 'swap' ? 'Choose an owned, unlocked reserve for this exact role. The slot is never left empty.' : 'Choose an owned card for this role.')}</p>
      {sorted.length ? <div className="squad-picker-grid">{sorted.map((card) => <div className={`squad-picker-item ${activeId === card.instanceId ? 'selected' : ''}`} key={card.instanceId}>
        <FutCard card={card} compact onClick={() => onSelect(card)} />
        {activeId === card.instanceId ? <span className="squad-picker-active-badge">✓ {t('Active in squad')}</span> : <button className="squad-picker-equip" onClick={() => onSelect(card)}>{t('Add to Squad')}</button>}
      </div>)}</div> : <div className="empty-club"><Box size={30} /><h3>{t('No cards found')}</h3><p>{t('No owned cards for this role.')}</p></div>}
    </div>
  </div></ModalPortal>;
}

function SquadPage({ owned, squad, setSquad, coachCard, setCoachCard, ownedCoaches, coins, coachStars, coachWins, onEvolveCoach, tactic, setTactic, teamRating, chemistry, perks, tactChemBonus, profile, onGoClub, rosterSync, myPro, onMyProPhotoChange }: { owned: OwnedCard[]; squad: Record<Role, string>; setSquad: (squad: Record<Role, string>) => void; coachCard: string; setCoachCard: (id: string) => void; ownedCoaches: CoachCard[]; coins: number; coachStars: Record<string, number>; coachWins: Record<string, number>; onEvolveCoach: (coach: CoachCard, fodder: CoachCard[]) => void; tactic: Tactic; setTactic: (tactic: Tactic) => void; teamRating: number; chemistry: number; perks: Perk[]; tactChemBonus: number; profile: Profile; onGoClub: () => void; rosterSync: RosterSyncState; myPro: OwnedCard | null; onMyProPhotoChange: MyProPhotoChange }) {
  const { t } = useI18n();
  const chemPowerBonus = chemistryPower(chemistry);
  const myProChemBonus = myPro && Object.values(squad).includes(myPro.instanceId) && myProTraitsFor(myPro).includes('Tactical Genius') ? MY_PRO_TRAIT_BONUS['Tactical Genius'].chem : 0;
  const equippedCoach = ownedCoaches.find((coach) => coach.instanceId === coachCard) ?? coachWithStars(coachFor(coachCard) ?? STARTER_COACH, coachStars[coachCard]);
  const squadCards = roles.map((role) => owned.find((card) => card.instanceId === squad[role])).filter((card): card is OwnedCard => Boolean(card));
  const squadPowerPlayers: PowerPlayer[] = roles.flatMap((role) => {
    const card = squadCards.find((item) => item.instanceId === squad[role]);
    return card ? [{ ...cardPower(card), role: card.role, slot: role }] : [];
  });
  const squadTotalPower = lineupPower({ lineup: squadPowerPlayers, chemistry, coachTactical: equippedCoach.tacticalBonus }).total;
  const [inspect, setInspect] = useState<OwnedCard | null>(null);
  /** Slot the inspected card came from, so the modal can flag a misfit. */
  const [inspectSlot, setInspectSlot] = useState<Role | null>(null);
  const [coachOpen, setCoachOpen] = useState(false);
  const [coachInspect, setCoachInspect] = useState<CoachCard | null>(null);
  // Re-read the inspected coach from the boosted catalog so a star evolution is
  // reflected without closing and reopening the inspect modal.
  const liveCoachInspect = coachInspect ? ownedCoaches.find((coach) => coach.instanceId === coachInspect.instanceId) ?? coachInspect : null;
  const [pickerRole, setPickerRole] = useState<Role | null>(null);
  const [pickerMode, setPickerMode] = useState<'add' | 'swap'>('add');
  const equippedByRole = (role: Role): OwnedCard | undefined => owned.find((card) => card.instanceId === squad[role]);
  const squadIds = new Set(Object.values(squad).filter(Boolean));
  const isUpgrade = (card: OwnedCard): boolean => {
    if (squadIds.has(card.instanceId)) return false;
    const current = equippedByRole(card.role);
    return !current || cardPower(card).ovr > cardPower(current).ovr;
  };
  const upgradeCount = owned.filter(isUpgrade).length;
  const autoOptimize = (): void => {
    const next = { ...squad };
    roles.forEach((role) => {
      const best = owned.filter((card) => card.role === role).sort((a, b) => cardPower(b).ovr - cardPower(a).ovr)[0];
      if (best) next[role] = best.instanceId;
    });
    playSound('click');
    setSquad(next);
  };
  return <>
    <PageTitle title={clubLabel(profile.teamName)} action={<div className="page-title-actions"><HltvSyncBadge sync={rosterSync} /><button className="outline-button auto-optimize-button" onClick={autoOptimize} disabled={upgradeCount === 0} title={upgradeCount ? `${upgradeCount} ${t('stronger card available')}` : t('Your strongest lineup is already equipped')}><TrendingUp size={15} /> {t('Auto-Optimize Squad')}{upgradeCount > 0 && <b>{upgradeCount}</b>}</button><button className="outline-button" onClick={onGoClub}><Grid2X2 size={15} /> {t('Browse Collection')}</button></div>} />
    <div className="squad-top-grid">
    <div className="squad-hero">
      <div className="squad-hero-copy">
        <div className="squad-stat-row">
          <div><span>{t('TEAM OVR')}</span><strong>{teamRating || '--'}</strong></div>
          <div><span>{t('CHEMISTRY')}</span><strong className="green-text">{chemistry}<small>/100</small></strong><em>+{chemPowerBonus.toFixed(1)} POWER</em></div>
          <div><span>{t('TOTAL POWER')}</span><strong className="green-text">{squadTotalPower.toFixed(1)}</strong></div>
          <div><span>{t('CARDS')}</span><strong>{owned.length}</strong></div>
        </div>
      </div>
      <div className="squad-emblem" style={{ '--emblem-color': avatarDetails[profile.avatar].color } as React.CSSProperties}>{avatarDetails[profile.avatar].icon}<span>{clubMonogram(profile.teamName)}</span></div>
    </div>
    <PreMatchTactics tactic={tactic} onChange={setTactic} />
    </div>
    <div className="section-row">
      <div><div className="eyebrow">{t('STARTING FIVE + COACH')}</div><h3>{t('Active Lineup • 5 Roles + Coach')}</h3></div>
    </div>
    <TeamChemistryBar cards={squadCards} perks={perks} chemistry={chemistry} tactChemBonus={tactChemBonus} coach={equippedCoach} myProChemBonus={myProChemBonus} />
    <div className="squad-grid coach-grid">{roles.map((role) => { const slotted = owned.find((item) => item.instanceId === squad[role]); return <SquadSlot key={role} role={role} card={slotted} onOpenPicker={() => { setPickerMode('add'); setPickerRole(role); }} onSwap={() => { setPickerMode('swap'); setPickerRole(role); }} onRemove={() => setSquad({ ...squad, [role]: '' })} onInspect={() => { const equipped = owned.find((item) => item.instanceId === squad[role]); if (equipped) { setInspectSlot(role); setInspect(equipped); } }} />; })}<CoachSquadSlot coach={equippedCoach} onOpen={() => setCoachOpen(true)} onInspect={setCoachInspect} onRemove={() => setCoachCard('')} /></div>
    {inspect && <CardInspectModal card={inspect} slot={inspectSlot ?? undefined} onClose={() => { setInspect(null); setInspectSlot(null); }} onPhotoChange={inspect.myPro ? onMyProPhotoChange : undefined} action={squadIds.has(inspect.instanceId) ? { label: t('Swap Player'), onClick: () => { setInspect(null); setPickerMode('swap'); setPickerRole(inspect.role); } } : { label: t('Add to Squad'), onClick: () => { setSquad({ ...squad, [inspect.role]: inspect.instanceId }); setInspect(null); } }} />}
    {liveCoachInspect && <CoachInspectModal coach={liveCoachInspect} onClose={() => setCoachInspect(null)} action={{ label: t('Change coach'), onClick: () => { setCoachInspect(null); setCoachOpen(true); } }} evolution={{ stars: liveCoachInspect.stars ?? 1, wins: coachWins[liveCoachInspect.id] ?? 0, coins, coaches: ownedCoaches, onEvolve: onEvolveCoach }} />}
    {coachOpen && <CoachPickerModal coaches={ownedCoaches} selected={equippedCoach} onSelect={(coach) => { if (ownedCoaches.some((ownedCoach) => ownedCoach.instanceId === coach.instanceId)) setCoachCard(coach.instanceId ?? ''); setCoachOpen(false); }} onClose={() => setCoachOpen(false)} />}
    {pickerRole && <SquadPickerModal role={pickerRole} mode={pickerMode} cards={owned.filter((card) => card.role === pickerRole && (squad[pickerRole] === card.instanceId || !squadIds.has(card.instanceId)))} activeId={squad[pickerRole]} onSelect={(card) => { setSquad({ ...squad, [pickerRole]: card.instanceId }); setPickerRole(null); }} onClose={() => setPickerRole(null)} />}
  </>;
}

function DailyQuestsPanel({ quests, onClaim, compact = false }: { quests: QuestState; onClaim: (id: QuestId) => void; compact?: boolean }) {
  const { t } = useI18n();
  const claimedCount = quests.claimed.length;
  return <div className={`quest-panel ${compact ? 'compact' : ''}`}>
    <div className="quest-head"><div><div className="eyebrow orange">{t('DAILY QUESTS')}</div><h3>{t('Extra coin routes')}</h3></div><span>{t('Resets at 00:00')} · {claimedCount}/{dailyQuests.length} {t('Claimed').toLowerCase()}</span></div>
    <div className="quest-list">{dailyQuests.map((quest) => {
      const value = Math.min(quest.target, questValue(quests, quest.id));
      const done = quests.claimed.includes(quest.id);
      const ready = !done && value >= quest.target;
      return <div key={quest.id} className={`quest-row ${done ? 'done' : ''} ${ready ? 'ready' : ''}`}>
        <span className="quest-icon">{done ? <BadgeCheck size={15} /> : <Target size={15} />}</span>
        <div className="quest-copy"><strong>{t(quest.title)}</strong><small>{t(quest.note)}</small><div className="quest-bar"><i style={{ width: `${Math.round((value / quest.target) * 100)}%` }} /></div></div>
        <span className="quest-progress">{value}/{quest.target}</span>
        <b className="quest-reward"><Coins size={12} /> +{quest.reward}</b>
        <button type="button" className="quest-claim" disabled={!ready} onClick={() => { playSound('click'); onClaim(quest.id); }}>{done ? t('Claimed') : ready ? t('Claim') : `${value}/${quest.target}`}</button>
      </div>;
    })}</div>
  </div>;
}

function SquadSlot({ role, card, onOpenPicker, onSwap, onInspect, onRemove }: { role: Role; card?: OwnedCard; onOpenPicker: () => void; onSwap: () => void; onInspect: () => void; onRemove: () => void }) {
  const { t } = useI18n();
  return <div className={`squad-slot ${card ? 'filled' : ''}`}>{card ? <>
    <div className="squad-slot-card-wrap">
      <FutCard card={card} compact onClick={onInspect} />
      <div className="squad-card-menu" role="menu">
        <button type="button" role="menuitem" onClick={(event) => { event.stopPropagation(); onSwap(); }}>{t('Change')}</button>
        <button type="button" role="menuitem" onClick={(event) => { event.stopPropagation(); onInspect(); }}>{t('Details')}</button>
        <button type="button" role="menuitem" className="danger" onClick={(event) => { event.stopPropagation(); onRemove(); }}>{t('Unequip')}</button>
      </div>
    </div>
  </> : <button type="button" className="coach-card-slot empty-player-slot" onClick={onOpenPicker} aria-label={`${t('Add player')} · ${t(roleLabel(role))}`}>
    <span className="coach-card-glow" />
    <span className="coach-card-top"><span>{t('ROLE SLOT')}</span><b>--</b></span>
    <span className="coach-card-avatar"><Plus size={22} /></span>
    <strong>{t(roleLabel(role))}</strong>
    <small>{t('EMPTY · TAP TO ADD')}</small>
    <span className="coach-card-effect">{t('ROLE BONUS ·')} {t(roleBonusLabel[role])}</span>
  </button>}</div>;
}

function MyProPhotoButton({ photo, onChange, className = '' }: { photo?: string; onChange: MyProPhotoChange; className?: string }) {
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pick = async (event: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      onChange(await compressMyProPhoto(file));
    } catch (reason) {
      setError(reason instanceof Error && reason.message === 'size' ? t('Choose an image under 12 MB.') : t('That image could not be read. Try a JPG, PNG or WebP.'));
    } finally {
      setBusy(false);
    }
  };
  return <div className={`mypro-photo-actions ${className}`}>
    <input ref={inputRef} className="mypro-photo-input" type="file" accept="image/*" onChange={(event) => void pick(event)} />
    <button type="button" className="outline-button mypro-photo-button" disabled={busy} onClick={() => inputRef.current?.click()}>📷 {busy ? t('PROCESSING PHOTO...') : photo ? t('CHANGE PHOTO') : t('UPLOAD PHOTO')}</button>
    {photo && !busy && <button type="button" className="league-ghost mypro-photo-remove" onClick={() => onChange(null)}>{t('REMOVE PHOTO')}</button>}
    {error && <small className="mypro-photo-error">{error}</small>}
  </div>;
}

function MyProPanel({ card, managerLevel, onCreate, onInspect, onAbsorb, onPhotoChange }: { card: OwnedCard | null; managerLevel: number; onCreate: () => void; onInspect: () => void; onAbsorb?: () => void; onPhotoChange?: MyProPhotoChange }) {
  const { t } = useI18n();
  const unlocked = managerLevel >= MY_PRO_MIN_LEVEL;
  const rank = card ? myProRankForXp(card.myProXp) : 0;
  const inRank = card ? myProXpInRank(card.myProXp) : 0;
  const need = myProRankCost(rank + 1);
  const progress = card ? (rank >= MY_PRO_MAX_RANK ? 100 : Math.min(100, Math.round((inRank / need) * 100))) : 0;
  const drill = card ? myProDrillFor(card) : null;
  const drillDone = Boolean(drill?.rewarded);
  const traits = card ? myProTraitsFor(card) : [];
  const power = card ? cardPower(card) : null;
  return <section className={`mypro-panel ${card ? 'is-created' : unlocked ? 'is-unlocked' : 'is-locked'}`}>
    <div className="mypro-panel-art">{card ? <FutCard card={card} /> : <span className="mypro-lock-icon" aria-hidden="true">{unlocked ? '✨' : '🔒'}</span>}</div>
    <div className="mypro-panel-copy">
      <div className="eyebrow orange">{t('MY PRO')}</div>
      {card ? <>
        <h3>{card.name} <span>OVR {power?.ovr ?? card.ovr}</span></h3>
        <p>{t('Permanent · Non-tradable')} · {t('RANK')} {rank + 1}/50 · {t('MY PRO progression')}</p>
        <div className="mypro-stat-strip"><span>AIM <b>{power?.aim}</b></span><span>RFL <b>{power?.rfl}</b></span><span>SNS <b>{power?.sns}</b></span><span>CLT <b>{power?.clt}</b></span></div>
        <div className="mypro-progress"><div><i style={{ width: `${progress}%` }} /></div><small>{rank >= MY_PRO_MAX_RANK ? t('MAX OVR') : `${t('Next rank')} +${(need - inRank).toLocaleString()} XP`} · {Math.max(0, Math.floor(Number(card.myProXp) || 0)).toLocaleString()} XP</small></div>
        <div className={`mypro-drill ${drillDone ? 'done' : ''}`}>
          <div className="mypro-drill-head"><span>🎯 {t('Daily Pro Drill')}</span><b>{drillDone ? `✓ +${MY_PRO_DRILL_XP} XP` : `+${MY_PRO_DRILL_XP} XP`}</b></div>
          {drillDone ? <small>{t('Completed today — resets at 00:00')}</small> : <div className="mypro-drill-goals">
            <span>{t('Win 2 Scrimmages')} <b>{Math.min(MY_PRO_DRILL_SCRIMS, drill?.scrimWins ?? 0)}/{MY_PRO_DRILL_SCRIMS}</b></span>
            <span>{t('Get 20 Kills with My Pro')} <b>{Math.min(MY_PRO_DRILL_KILLS, drill?.kills ?? 0)}/{MY_PRO_DRILL_KILLS}</b></span>
          </div>}
        </div>
        <div className="mypro-traits">{myProTraitRules.map((rule) => {
          const value = Math.max(0, Math.min(rule.target, Math.floor(Number(card[rule.field]) || 0)));
          const active = traits.includes(rule.id);
          const maxed = value >= rule.target;
          return <span key={rule.id} className={`${active ? 'active' : ''} ${maxed ? 'maxed' : ''}`} title={`${t(rule.id)} · ${value}/${rule.target}`}><i>{maxed ? '✅' : active ? '★' : '○'}</i>{t(rule.id)}<b>{maxed ? t('MAX') : `${value}/${rule.target}`}</b></span>;
        })}</div>
        {onPhotoChange && <MyProPhotoButton photo={card.myProPhoto} onChange={onPhotoChange} />}
        <div className="mypro-actions"><button type="button" className="primary-button mypro-action" onClick={onInspect}>{t('VIEW MY PRO')}</button>{onAbsorb && <button type="button" className="outline-button mypro-absorb" onClick={onAbsorb}>{t('ABSORB FODDER')}</button>}</div>
      </> : <>
        <h3>{unlocked ? t('CREATE MY PRO') : t('MY PRO')}</h3>
        <p>{unlocked ? t('Create one permanent card of yourself, stamped with your club name and crest.') : t('Your own permanent card unlocks at Manager Level 5.')}</p>
        {!unlocked && <div className="mypro-level-lock">🔒 {t('LV 5 шаардлагатай')} · {managerLevel}/5</div>}
        <button type="button" className="primary-button mypro-action" disabled={!unlocked} onClick={onCreate}>{unlocked ? t('✨ CREATE MY PRO') : t('🔒 MY PRO (Unlocks at Manager LV 5)')}</button>
      </>}
    </div>
  </section>;
}

function MyProCreationModal({ profile, managerLevel, onCreate, onClose }: { profile: Profile; managerLevel: number; onCreate: (input: { nickname: string; country: string; role: Role; style: Avatar }) => void; onClose: () => void }) {
  const { t } = useI18n();
  const [nickname, setNickname] = useState(profile.nickname.trim());
  const [country, setCountry] = useState('MN');
  const [role, setRole] = useState<Role>('Rifler');
  const [style, setStyle] = useState<Avatar>(profile.avatar);
  const stats = myProStatsFor(role, 0);
  const preview: OwnedCard = {
    id: 'my-pro-preview', instanceId: 'my-pro-preview', name: nickname.trim() || t('YOUR NAME'),
    team: clubLabel(profile.teamName), country, role, tier: cardTagFor(50).name, ovr: 50, ...stats,
    rarity: 'Legendary', serial: 'MY PRO', level: 1, myPro: true, myProXp: 0, myProStyle: style,
    myProClub: clubLabel(profile.teamName), myProCrest: profile.emblem ?? 'shield',
  };
  const unlocked = managerLevel >= MY_PRO_MIN_LEVEL;
  return <ModalPortal><div className="league-overlay mypro-create-overlay" onClick={onClose}>
    <div className="mypro-create-modal" role="dialog" aria-modal="true" aria-label={t('CREATE MY PRO')} onClick={(event) => event.stopPropagation()}>
      <button className="overlay-close" onClick={onClose} aria-label={t('Close')}><X size={18} /></button>
      <div className="eyebrow orange">{t('MY PRO · ONE PER ACCOUNT')}</div>
      <h2>{t('CREATE MY PRO')}</h2>
      <p className="mypro-create-lead">{t('One permanent, non-tradable card. Choose your identity and role — your club crest is stamped on it forever.')}</p>
      <div className="mypro-create-layout">
        <div className="mypro-create-form">
          <label className="mypro-field"><span>{t('Nickname')}</span><input value={nickname} onChange={(event) => setNickname(event.target.value)} maxLength={22} placeholder={t('Your in-game name')} /></label>
          <div className="mypro-field"><span>{t('Country')}</span><div className="mypro-country-grid">{MY_PRO_COUNTRIES.map((code) => <button key={code} type="button" className={country === code ? 'selected' : ''} onClick={() => setCountry(code)} title={code}><CountryFlag code={code} /><small>{code}</small></button>)}</div></div>
          <div className="mypro-field"><span>{t('Role')}</span><div className="mypro-role-grid">{(['AWPer', 'Entry', 'IGL', 'Rifler', 'Lurker'] as Role[]).map((item) => <button key={item} type="button" className={role === item ? 'selected' : ''} onClick={() => setRole(item)}><b>{t(roleLabel(item))}</b><small>{t(roleBonusLabel[item])}</small></button>)}</div></div>
          <div className="mypro-field"><span>{t('Portrait style')}</span><div className="avatar-picker mypro-style-grid">{(Object.keys(avatarDetails) as Avatar[]).map((item) => <button key={item} type="button" onClick={() => setStyle(item)} className={style === item ? 'selected' : ''} style={{ '--avatar-color': avatarDetails[item].color } as React.CSSProperties}><span>{avatarDetails[item].icon}</span><small>{t(avatarDetails[item].label)}</small></button>)}</div></div>
          <div className="mypro-create-note">🔒 {t('MY PRO cards are permanent and cannot be sold or traded.')} <br />{t('Kills +10 XP · Assists +4 XP · MVPs +25 XP · Wins +40 XP')} · {t('Daily Pro Drill +250 XP')} · {t('49 ranks to 99 OVR')}.</div>
        </div>
        <div className="mypro-create-preview">
          <FutCard card={preview} />
          <div className="mypro-preview-stats"><span>AIM <b>{stats.aim}</b></span><span>RFL <b>{stats.rfl}</b></span><span>SNS <b>{stats.sns}</b></span><span>CLT <b>{stats.clt}</b></span></div>
          <small>{t('Stamped with')} {clubLabel(profile.teamName)}</small>
        </div>
      </div>
      <div className="confirm-actions">
        <button type="button" className="league-ghost" onClick={onClose}>{t('Cancel')}</button>
        <button type="button" className="primary-button" disabled={!unlocked || !nickname.trim()} onClick={() => onCreate({ nickname, country, role, style })}>{t('CREATE CARD')}</button>
      </div>
      {!unlocked && <small className="mypro-lock-warning">🔒 {t('LV 5 шаардлагатай')} · {managerLevel}/5</small>}
    </div>
  </div></ModalPortal>;
}

function MyProAbsorbModal({ owned, squad, onAbsorb, onClose }: { owned: OwnedCard[]; squad: Record<Role, string>; onAbsorb: (cards: OwnedCard[]) => void; onClose: () => void }) {
  const { t } = useI18n();
  const inSquad = new Set(Object.values(squad).filter(Boolean));
  const eligible = owned
    .filter((card) => !card.myPro && !card.oneOfOne && card.ovr >= MY_PRO_FODDER_MIN && card.ovr <= MY_PRO_FODDER_MAX && !inSquad.has(card.instanceId))
    .sort((left, right) => left.ovr - right.ovr || left.name.localeCompare(right.name));
  const [selected, setSelected] = useState<string[]>([]);
  const selectedCards = eligible.filter((card) => selected.includes(card.instanceId));
  const totalXp = selectedCards.reduce((sum, card) => sum + myProFodderXp(card.ovr), 0);
  const toggle = (id: string): void => setSelected((current) => current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]);
  return <ModalPortal><div className="league-overlay mypro-absorb-overlay" onClick={onClose}>
    <div className="mypro-absorb-modal" role="dialog" aria-modal="true" aria-label={t('ABSORB FODDER')} onClick={(event) => event.stopPropagation()}>
      <button className="overlay-close" onClick={onClose} aria-label={t('Close')}><X size={18} /></button>
      <div className="eyebrow orange">{t('MY PRO · CARD SACRIFICE')}</div>
      <h2>{t('ABSORB FODDER')}</h2>
      <p className="mypro-absorb-lead">{t('Sacrifice spare 40–67 OVR cards outside your squad for permanent MY PRO XP.')}</p>
      {eligible.length ? <>
        <div className="mypro-absorb-toolbar"><button type="button" className="outline-button" onClick={() => setSelected(eligible.map((card) => card.instanceId))}>{t('Select all')}</button><button type="button" className="league-ghost" onClick={() => setSelected([])}>{t('Clear')}</button><span>{eligible.length} {t('eligible cards')}</span></div>
        <div className="mypro-absorb-grid">{eligible.map((card) => {
          const active = selected.includes(card.instanceId);
          return <button type="button" key={card.instanceId} className={`mypro-absorb-card ${active ? 'selected' : ''}`} onClick={() => toggle(card.instanceId)}>
            <FutCard card={card} compact />
            <span className="mypro-absorb-value">+{myProFodderXp(card.ovr)} XP</span>
            <span className="mypro-absorb-check">{active ? '✓' : '+'}</span>
          </button>;
        })}</div>
      </> : <div className="mypro-absorb-empty">♻ {t('No spare 40–67 OVR cards right now.')}</div>}
      <div className="mypro-absorb-footer"><div><small>{t('Selected')}</small><strong>{selectedCards.length} {t('cards')} · +{totalXp.toLocaleString()} XP</strong></div><button type="button" className="primary-button" disabled={!selectedCards.length} onClick={() => onAbsorb(selectedCards)}>{t('ABSORB INTO MY PRO')}</button></div>
    </div>
  </div></ModalPortal>;
}

/**
 * The portrait a card should show. Older saves (and cards rebuilt from a market
 * snapshot) can arrive without one, so the card's own name is asked again
 * before the card settles for the photo-less artwork.
 */
const cardPortraitSrc = (card: PlayerCard): string | undefined =>
  proPortraitFor(card.name) || card.portrait || undefined;

/** Monogram printed behind the silhouette on a card whose player has no photo. */
const portraitInitials = (name: string): string => {
  const words = name.trim().split(/[\s._-]+/).filter(Boolean);
  const letters = words.length > 1
    ? words.slice(0, 2).map((word) => word[0]).join('')
    : (words[0] ?? '?').slice(0, 2);
  return letters.toUpperCase();
};

/** Nobody's card is an empty box: a photo-less player keeps club-tinted card art. */
function CardArtFallback({ name, compact }: { name: string; compact: boolean }) {
  return <span className="card-art-fallback" aria-hidden="true">
    <b className="card-art-monogram">{portraitInitials(name)}</b>
    <PlayerSilhouette compact={compact} />
  </span>;
}

function FutCard({ card, compact = false, onClick, locked = false, isNew = false, baseOvr = false, personalChem }: { card: PlayerCard & { level?: number; xp?: number; myPro?: boolean; myProXp?: number; myProStyle?: Avatar; myProClub?: string; myProCrest?: EmblemId; myProPhoto?: string }; compact?: boolean; onClick?: () => void; locked?: boolean; isNew?: boolean; baseOvr?: boolean; personalChem?: { value: number; max: number } }) {
  const { t } = useI18n();
  const power = cardPower(card);
  // Market surfaces show the unboosted Base OVR so the card face matches its
  // listing sub-label (OVR 67 vs 68 came from the ★ bonus here).
  const shown = baseOvr
    ? { ovr: Math.min(99, card.ovr), aim: Math.min(99, card.aim), rfl: Math.min(99, card.rfl), sns: Math.min(99, card.sns), clt: Math.min(99, card.clt) }
    : power;
  // Name, color and frame all come from the rating the card shows.
  const config = cardTagForCard({ ovr: shown.ovr, myPro: card.myPro, oneOfOne: card.oneOfOne, rarity: card.rarity, serial: card.serial });
  const isMyPro = Boolean(card.myPro);
  const majorMvp = isMajorMvpCard(card);
  const myProFrame = isMyPro ? power.ovr <= 59 ? 'mypro-frame-common' : power.ovr <= 69 ? 'mypro-frame-uncommon' : power.ovr <= 79 ? 'mypro-frame-rare' : power.ovr <= 87 ? 'mypro-frame-amethyst' : power.ovr <= 94 ? 'mypro-frame-legendary' : power.ovr <= 98 ? 'mypro-frame-epic' : 'mypro-frame-prismatic' : '';
  const [portraitFailed, setPortraitFailed] = useState(false);
  useEffect(() => { setPortraitFailed(false); }, [card.portrait, card.name, card.myProPhoto]);
  const portraitSrc = cardPortraitSrc(card);
  const serialFrame = card.oneOfOne || card.rarity === '1 of 1' || card.serial === '1 OF 1' ? 'is-one-of-one' : '';
  const hltvChampion = Boolean(card.oneOfOne) && (card.champion === 'HLTV #1' || Boolean(hltvChampionFor(card.name)));
  const oneOfOneTag = config.name === '1 of 1';
  // One tag per card, in the same spot on every surface. The 1 OF 1 card keeps
  // its single top-right stamp instead.
  const plaque: CardPlaque | undefined = majorMvp
    ? { text: '★ MAJOR MVP ★', color: '#f0cf76' }
    : oneOfOneTag
      ? undefined
      : { text: isMyPro && shown.ovr >= 99 ? '★ MAX ★' : `★ ${config.name.toUpperCase()} ★`, color: config.color };
  const edition = undefined;
  const mvpSerialShort = majorMvp ? majorMvpSerialShort(card.serial) : undefined;
  const majorPill = majorMvp
    ? <span className="card-major-mvp-pill">{(card.tournament ?? '').toUpperCase()}{mvpSerialShort ? ` • ${mvpSerialShort}` : ''}</span>
    : undefined;
  const teamName = isMyPro ? card.myProClub || card.team : locked ? t('FREE AGENT') : card.team;
  const stats: MasterCardStat[] = [
    { label: 'AIM', value: locked ? '--' : shown.aim },
    { label: 'RFL', value: locked ? '--' : shown.rfl },
    { label: 'SNS', value: locked ? '--' : shown.sns },
    { label: 'CLT', value: locked ? '--' : shown.clt },
  ];
  return <MasterCard
    extraClass={`grade-${config.slug} ${serialFrame} ${hltvChampion ? 'is-hltv-champion' : ''} ${majorMvp ? 'is-major-mvp' : ''} ${isMyPro ? `is-mypro ${myProFrame}` : ''}`}
    edition={edition}
    tierColor={config.color}
    tierSoft={config.soft}
    compact={compact}
    locked={locked}
    maxed={!locked && shown.ovr >= 99}
    isNew={isNew}
    onClick={onClick}
    ariaLabel={`${locked ? t('UNOWNED') : card.name} · ${t(roleLabel(card.role))} · OVR ${locked ? '?' : shown.ovr}`}
    ovr={locked ? '?' : shown.ovr}
    role={t(roleLabel(card.role))}
    decor={hltvChampion ? <span className="card-gold-one" aria-hidden="true">1</span> : undefined}
    portraitBadge={personalChem ? <span className="card-personal-chem" title={`${t('CHEM')} ${personalChem.value}/${personalChem.max}`}><em>{t('CHEM')}</em> {personalChem.value}/{personalChem.max}</span> : undefined}
    portrait={locked
      ? <LockKeyhole size={compact ? 25 : 34} />
      : isMyPro
        ? <>
          <span className="mypro-card-glow" aria-hidden="true" />
          {card.myProPhoto && !portraitFailed
            ? <img className="mypro-card-photo" src={card.myProPhoto} alt="" onError={() => setPortraitFailed(true)} />
            : <PlayerSilhouette compact={compact} />}
        </>
        : <>
          {portraitSrc && !portraitFailed && <img className="card-pro-photo" src={portraitSrc} alt="" loading="lazy" onError={() => setPortraitFailed(true)} />}
          {(!portraitSrc || portraitFailed) && <CardArtFallback name={card.name} compact={compact} />}
        </>}
    name={locked ? t('UNOWNED') : card.name}
    team={<><CountryFlag code={card.country} /><span>{teamName}</span></>}
    pill={locked ? undefined : majorPill}
    stats={stats}
    serial={!locked && card.serial && (!isMyPro || card.serial !== 'MY PRO') ? card.serial : undefined}
    serialClass={card.oneOfOne || card.serial === '1 OF 1' ? 'one-of-one' : majorMvp ? 'major-mvp-serial' : ''}
    plaque={locked ? undefined : plaque}
  />;
}

type InspectCard = PlayerCard & { level?: number; xp?: number; kills?: number; wins?: number; myPro?: boolean; myProXp?: number; myProStyle?: Avatar; myProClub?: string; myProCrest?: EmblemId; myProPhoto?: string };

/** Market listings store a partial card snapshot, so rebuild a safe card shape before inspecting it. */
const toInspectCard = (value: unknown): InspectCard | null => {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const roles: Role[] = ['AWPer', 'Entry', 'IGL', 'Rifler', 'Lurker'];
  const num = (input: unknown, fallback: number): number => {
    const parsed = Math.round(Number(input));
    return Number.isFinite(parsed) && parsed > 0 ? Math.min(99, parsed) : fallback;
  };
  const ovr = num(raw.ovr, 70);
  // A stored tier/rarity is recomputed from the rating; old editions and
  // variants cannot carry a stale name or serial into a new screen.
  const oneOfOne = Boolean(raw.oneOfOne) || String(raw.serial ?? '').trim().toUpperCase() === '1 OF 1' || String(raw.rarity ?? '') === '1 of 1';
  const role = roles.includes(raw.role as Role) ? raw.role as Role : 'Rifler';
  const id = typeof raw.id === 'string' ? raw.id : typeof raw.name === 'string' ? raw.name : 'unknown-player';
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name : 'Unknown player';
  const mvpEntry = isMajorMvpId(id) || raw.majorMvp === true
    ? majorMvpById(id) ?? majorMvpByName(name)
    : majorMvpByName(name) && raw.tournament === majorMvpByName(name)?.tournament ? majorMvpByName(name) : undefined;
  const mvpBase = mvpEntry ? majorMvpBaseCard(mvpEntry) : undefined;
  const shownOvr = mvpBase ? mvpBase.ovr : ovr;
  const tag = cardTagFor(shownOvr);
  const serialSeed = typeof raw.instanceId === 'string' && raw.instanceId ? raw.instanceId : `${id}-${name}`;
  return {
    id,
    name: mvpBase ? mvpBase.name : name,
    team: mvpBase ? mvpBase.team : typeof raw.team === 'string' ? raw.team : '',
    country: mvpBase ? mvpBase.country : typeof raw.country === 'string' ? raw.country : '',
    role: mvpBase ? mvpBase.role : role,
    tier: oneOfOne ? '1 of 1' : mvpBase ? mvpBase.tier : tag.name,
    ovr: shownOvr,
    aim: mvpBase ? mvpBase.aim : num(raw.aim, ovr),
    rfl: mvpBase ? mvpBase.rfl : num(raw.rfl, ovr),
    sns: mvpBase ? mvpBase.sns : num(raw.sns, ovr),
    clt: mvpBase ? mvpBase.clt : num(raw.clt, ovr),
    portrait: proPortraitFor(mvpBase ? mvpBase.name : name) ?? (typeof raw.portrait === 'string' ? raw.portrait : undefined),
    serial: oneOfOne ? '1 OF 1' : mvpBase ? normalizeMajorMvpSerial(typeof raw.serial === 'string' ? raw.serial : undefined) : normalizeSerialForOvr(ovr, typeof raw.serial === 'string' ? raw.serial : undefined, serialSeed),
    rarity: oneOfOne ? '1 of 1' : mvpBase ? mvpBase.rarity : tag.name,
    oneOfOne,
    ...(mvpBase ? { majorMvp: true, tournament: mvpBase.tournament, majorStats: mvpBase.majorStats, majorMvpRole: mvpBase.majorMvpRole, maxSupply: mvpBase.maxSupply } : {}),
    level: Math.round(Number(raw.level)) || 1,
    xp: Math.round(Number(raw.xp)) || 0,
    kills: cardKills(Number(raw.kills)),
    wins: cardWins(Number(raw.wins)),
    matches: Math.max(0, Math.floor(Number(raw.matches) || 0)),
    mvps: Math.max(0, Math.floor(Number(raw.mvps) || 0)),
    pulledBy: typeof raw.pulledBy === 'string' ? raw.pulledBy : undefined,
    pulledAt: Number.isFinite(Number(raw.pulledAt)) && Number(raw.pulledAt) > 0 ? Number(raw.pulledAt) : undefined,
    packSource: typeof raw.packSource === 'string' ? raw.packSource : undefined,
    myPro: Boolean(raw.myPro),
    myProXp: Math.max(0, Math.floor(Number(raw.myProXp) || 0)),
    myProStyle: typeof raw.myProStyle === 'string' ? raw.myProStyle as Avatar : undefined,
    myProClub: typeof raw.myProClub === 'string' ? raw.myProClub : undefined,
    myProCrest: typeof raw.myProCrest === 'string' ? raw.myProCrest as EmblemId : undefined,
    myProPhoto: typeof raw.myProPhoto === 'string' && raw.myProPhoto.startsWith('data:image/') ? raw.myProPhoto : undefined,
  };
};

/** Rarity colors used by the redesigned card back. Legendary (85–89) is neon
 * pink here even though the front face keeps its ruby tag; Epic (80–84) keeps
 * the gold color. */
const CARD_BACK_RARITY_COLORS: Record<string, string> = {
  Common: '#b5703a',
  Uncommon: '#c3cbd9',
  Rare: '#4ade80',
  Legendary: '#ec4899',
  Epic: '#f5c451',
  Mythic: '#a855f7',
  Wonderkid: '#3b82f6',
  OTW: '#ef4444',
  '1 of 1': '#e2b246',
};
const CARD_BACK_RARITY_LABELS: Record<string, string> = {
  Common: 'ЭНГИЙН',
  Uncommon: 'UNCOMMON',
  Rare: 'ХОВОР',
  Legendary: 'ДОМОГТ',
  Epic: 'EPIC',
  Mythic: 'МИФИК',
  Wonderkid: 'WONDERKID',
  OTW: 'OTW',
  '1 of 1': '1 OF 1',
};
const formatCardBackDate = (at?: number): string => {
  if (!at || !Number.isFinite(at) || at <= 0) return '';
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return '';
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  return `${months[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}`;
};

/** The official card back. Every rarity, including 1 OF 1, MY PRO and coach
 * cards, uses the carbon-fiber certificate structure; 1 OF 1 keeps the
 * gold/black treatment through `.is-one-of-one-back`. */
function CardBackFace({ serial, oneOfOne = false, topTag = 'CS2 UT', footerLabel, accent = CARD_BACK_RARITY_COLORS.Common, rows, career }: {
  serial: string;
  oneOfOne?: boolean;
  plainSerial?: boolean;
  serialTitle?: string;
  topTag?: string;
  footerLabel?: string;
  rarity?: string;
  accent?: string;
  rows: Array<{ label: string; value: string | number }>;
  career: Array<{ label: string; value: string | number }>;
}) {
  const { t } = useI18n();
  const trimmedSerial = serial.trim();
  const numbered = /^(\d+)\s*\/\s*(\d+)$/.exec(trimmedSerial);
  const serialText = numbered
    ? `№ ${numbered[1]} / ${numbered[2]}`
    : !trimmedSerial || trimmedSerial.toUpperCase() === 'STANDARD' || trimmedSerial === 'СТАНДАРТ'
      ? t('STANDARD')
      : trimmedSerial;
  const backStyle = {
    '--cb-accent': accent,
    '--cb-accent-soft': `${accent}26`,
    '--cb-accent-border': `${accent}80`,
    '--cb-accent-glow': `${accent}66`,
  } as React.CSSProperties;
  return <div className={`card-back cb-back${oneOfOne ? ' is-one-of-one-back' : ''}`} style={backStyle}>
    <div className="cb-top"><span>{t('OFFICIAL CARD BACK')}</span><i>{topTag}</i></div>
    <div className="cb-serial-frame">
      <strong className="cb-serial-title">{t('SERIAL')}</strong>
      <span className="cb-serial-number">{serialText}</span>
    </div>
    <div className="cb-section cb-owner">
      <h4 className="cb-heading">{t('OWNER INFORMATION')}</h4>
      <div className="cb-rows">{rows.map((row) => <div className="cb-row" key={row.label}><small>{t(row.label)}</small><b>{row.value}</b></div>)}</div>
    </div>
    <div className="cb-section cb-career-section">
      <h4 className="cb-heading">{t('MATCH STATISTICS')}</h4>
      <div className="cb-career">{career.map((stat) => <span className="cb-career-item" key={`career-${stat.label}`}><small>{t(stat.label)}</small><b>{stat.value}</b></span>)}</div>
    </div>
    <div className="cb-foot">
      <span className="cb-emblem" aria-hidden="true">
        <svg viewBox="0 0 48 54" fill="none"><path d="M24 3 42 9v14c0 12.3-7.5 21.4-18 27C13.5 44.4 6 35.3 6 23V9L24 3Z" fill="currentColor" fillOpacity=".12" stroke="currentColor" strokeWidth="2" /><path d="m24 13 9 4v8c0 6.4-3.6 11.4-9 14.4-5.4-3-9-8-9-14.4v-8l9-4Z" fill="currentColor" fillOpacity=".2" stroke="currentColor" strokeWidth="1.6" /><path d="m20 24 3 3 6-7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </span>
      <span className="cb-champion">{footerLabel ?? t('CHAMPION OFFICIAL CARD')}</span>
      <span className="cb-certified">{t('CERTIFIED - CS2 UT')}</span>
    </div>
  </div>;
}

/** Shared 3D flip stage: the inspect modal is the only place a card flips. */
function CardFlipView({ cardKey, front, back }: { cardKey: string; front: ReactNode; back: ReactNode }) {
  const { t } = useI18n();
  const [flipped, setFlipped] = useState(false);
  useEffect(() => { setFlipped(false); }, [cardKey]);
  return <div className="card-flip-column">
    <div className={`card-flip-stage ${flipped ? 'is-flipped' : ''}`} title={t('SHOW CARD BACK')} onClick={() => setFlipped((value) => !value)}>
      <div className="card-flip-inner">
        <div className="card-flip-face is-front" aria-hidden={flipped}>{front}</div>
        <div className="card-flip-face is-back" aria-hidden={!flipped}>{back}</div>
      </div>
    </div>
    <button type="button" className="card-flip-toggle" aria-pressed={flipped} onClick={() => setFlipped((value) => !value)}>
      <RotateCcw size={12} /> {flipped ? t('SHOW CARD FRONT') : t('SHOW CARD BACK')}
    </button>
  </div>;
}

/**
 * Official back of a Major MVP collection card: black-gold certificate with the
 * Major MVP banner once, the card's Major rating line, owner info, career stats
 * and the certified footer.
 */
function MajorMvpBackFace({ card, matches, wins, kills, mvps }: { card: InspectCard; matches: number; wins: number; kills: number; mvps: number }) {
  const { t } = useI18n();
  const serial = normalizeMajorMvpSerial(card.serial);
  const short = majorMvpSerialShort(serial) ?? '#—/5';
  const origin = majorMvpOriginLabel(serial);
  const entry = majorMvpById(card.id)
    ?? MAJOR_MVP_CARDS.find((item) => item.player.trim().toLowerCase() === card.name.trim().toLowerCase() && item.tournament === card.tournament)
    ?? majorMvpByName(card.name);
  const tournament = card.tournament ?? entry?.tournament ?? '';
  const majorStats = card.majorStats ?? entry?.majorStats;
  const firstPulledBy = card.pulledBy || t('Unknown manager');
  const pulledOn = formatCardBackDate(card.pulledAt) || t('Unknown date');
  const accent = '#e2b246';
  return <div className="card-back cb-back major-mvp-back" style={{ '--cb-accent': accent, '--cb-accent-soft': `${accent}26`, '--cb-accent-border': `${accent}80`, '--cb-accent-glow': `${accent}66` } as React.CSSProperties}>
    <div className="cb-top"><span>{t('OFFICIAL CARD BACK')}</span><i>CS2 UT</i></div>
    <div className="cb-major-banner">
      <strong>MAJOR MVP</strong>
      <span>{tournament.toUpperCase()} • {short}</span>
    </div>
    <div className="cb-major-stats">
      <span><small>RATING</small><b>{majorStats?.rating ?? '—'}</b></span>
      <span><small>K/D</small><b>{majorStats?.kd ?? '—'}</b></span>
      <span><small>ADR</small><b>{majorStats?.adr ?? '—'}</b></span>
    </div>
    <div className="cb-section cb-owner">
      <h4 className="cb-heading">{t('OWNER INFORMATION')}</h4>
      <div className="cb-rows">
        <div className="cb-row"><small>{t('FIRST PULLED BY')}</small><b>{firstPulledBy}</b></div>
        <div className="cb-row"><small>{t('PULLED DATE')}</small><b>{pulledOn}</b></div>
        <div className="cb-row"><small>{t('ORIGIN')}</small><b>{origin}</b></div>
      </div>
    </div>
    <div className="cb-section cb-career-section">
      <h4 className="cb-heading">{t('MATCH STATISTICS')}</h4>
      <div className="cb-career">
        <span className="cb-career-item"><small>{t('MATCHES')}</small><b>{matches.toLocaleString()}</b></span>
        <span className="cb-career-item"><small>{t('WINS')}</small><b>{wins.toLocaleString()}</b></span>
        <span className="cb-career-item"><small>{t('TOTAL KILLS')}</small><b>{kills.toLocaleString()}</b></span>
        <span className="cb-career-item"><small>{t('MVPS')}</small><b>{mvps.toLocaleString()}</b></span>
      </div>
    </div>
    <div className="cb-foot">
      <span className="cb-emblem" aria-hidden="true">
        <svg viewBox="0 0 48 54" fill="none"><path d="M24 3 42 9v14c0 12.3-7.5 21.4-18 27C13.5 44.4 6 35.3 6 23V9L24 3Z" fill="currentColor" fillOpacity=".12" stroke="currentColor" strokeWidth="2" /><path d="m24 13 9 4v8c0 6.4-3.6 11.4-9 14.4-5.4-3-9-8-9-14.4v-8l9-4Z" fill="currentColor" fillOpacity=".2" stroke="currentColor" strokeWidth="1.6" /><path d="m20 24 3 3 6-7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </span>
      <span className="cb-champion">{t('CHAMPION OFFICIAL CARD')}</span>
      <span className="cb-certified">{t('CERTIFIED - CS2 UT')}</span>
    </div>
  </div>;
}

function CardInspectModal({ card, slot, onClose, action, album, inspectOnly = false, ownerLabel = '', onPhotoChange, onEvolve, coins, owned, squad }: { card: InspectCard; slot?: Role; onClose: () => void; action?: { label: string; onClick: () => void; disabled?: boolean }; album?: { locked: boolean; disabled?: boolean; alreadyInAlbum?: boolean; onToggle: () => void }; inspectOnly?: boolean; ownerLabel?: string; onPhotoChange?: MyProPhotoChange; onEvolve?: () => void; coins?: number; owned?: OwnedCard[]; squad?: Record<Role, string> }) {
  const { t } = useI18n();
  const power = cardPower(card);
  const level = cardLevel(card.level);
  const maxed = level >= CARD_MAX_LEVEL;
  const isMyPro = Boolean(card.myPro);
  const [photo, setPhoto] = useState(card.myProPhoto);
  useEffect(() => { setPhoto(card.myProPhoto); }, [card.myProPhoto]);
  const [proXpOpen, setProXpOpen] = useState(false);
  useEffect(() => { setProXpOpen(false); }, [card.id]);
  const proRank = isMyPro ? myProRankForXp(card.myProXp) : 0;
  const proInRank = isMyPro ? myProXpInRank(card.myProXp) : 0;
  const proNeed = myProRankCost(proRank + 1);
  const nextRequirement = nextStarRequirement(level, card);
  const targetId = (card as { instanceId?: string }).instanceId;
  const inSquadIds = new Set(Object.values(squad ?? {}).filter(Boolean));
  const fodderAvailable = (owned ?? []).filter((item) => !item.myPro && item.tier === card.tier && item.instanceId !== targetId && !inSquadIds.has(item.instanceId)).length;
  const canDirectEvolve = Boolean(onEvolve) && !isMyPro && !inspectOnly && !maxed && power.ovr < 99 && Boolean(nextRequirement) && (coins ?? 0) >= (nextRequirement?.coins ?? Infinity) && fodderAvailable >= (nextRequirement?.fodder ?? Infinity);
  const kills = cardKills(card.kills);
  const wins = cardWins(card.wins);
  const region = chemistryRegion(card.country) || card.country || 'Unknown';
  // Official card back: certificate, origin and career log.
  const oneOfOne = Boolean(card.oneOfOne) || card.rarity === '1 of 1' || card.serial === '1 OF 1';
  const majorMvp = isMajorMvpCard(card);
  const serialStamp = card.serial || (oneOfOne ? ONE_OF_ONE_SERIAL : t('STANDARD'));
  const rawSerial = String(card.serial ?? '').trim().toUpperCase();
  const plainSerial = isMyPro || oneOfOne || !rawSerial || rawSerial === 'STANDARD' || rawSerial === 'СТАНДАРТ';
  const backSerial = isMyPro ? 'MY PRO' : oneOfOne ? ONE_OF_ONE_SERIAL : serialStamp;
  const backTag = cardTagForCard({ ...card, ovr: power.ovr });
  const firstPulledBy = card.pulledBy || t('Unknown manager');
  const pulledOn = formatCardBackDate(card.pulledAt) || t('Unknown date');
  const packSource = card.packSource || t('Unknown source');
  const matchesPlayed = Math.max(cardWins(card.wins), Math.floor(Number(card.matches) || 0));
  const mvpCount = Math.max(0, Math.floor(Number(card.mvps) || 0));
  const editionNote = '';
  return <ModalPortal><div className="league-overlay card-inspect-overlay" onClick={onClose}>
    <div className="card-inspect-modal" role="dialog" aria-modal="true" aria-label={`${card.name} card details`} onClick={(event) => event.stopPropagation()}>
      <button className="overlay-close" onClick={onClose} aria-label="Close card details"><X size={18} /></button>
      <div className="card-inspect-card">
        <CardFlipView
          cardKey={`${card.id}-${card.serial ?? 'base'}`}
          front={<FutCard card={{ ...card, myProPhoto: photo }} />}
          back={majorMvp
            ? <MajorMvpBackFace card={card} matches={matchesPlayed} wins={wins} kills={kills} mvps={mvpCount} />
            : <CardBackFace
              serial={backSerial}
              oneOfOne={oneOfOne}
              plainSerial={plainSerial}
              serialTitle={plainSerial ? t('SERIAL') : undefined}
              topTag={isMyPro ? 'MY PRO' : 'CS2 UT'}
              rarity={CARD_BACK_RARITY_LABELS[backTag.name] ?? backTag.name.toUpperCase()}
              accent={isMyPro ? backTag.color : (CARD_BACK_RARITY_COLORS[backTag.name] ?? backTag.color)}
              career={[
                { label: 'MATCHES', value: matchesPlayed.toLocaleString() },
                { label: 'WINS', value: wins.toLocaleString() },
                { label: 'TOTAL KILLS', value: kills.toLocaleString() },
                { label: 'MVPS', value: mvpCount.toLocaleString() },
              ]}
              rows={[
                { label: 'FIRST PULLED BY', value: firstPulledBy },
                { label: 'PULLED DATE', value: pulledOn },
                { label: 'PACK SOURCE', value: t(packSource) },
              ]}
            />}
        />
      </div>
      <div className="card-inspect-body">
        <div className="eyebrow orange">{t(cardTagForCard({ ...card, ovr: power.ovr }).name)} · {t(roleLabel(card.role))} · OVR {power.ovr}</div>
        {inspectOnly && <div className="card-inspect-lock">🔎 {t('INSPECT ONLY')} · {t('This card belongs to another manager. Upgrade and transfer actions are hidden.')}{ownerLabel ? ` · ${t('Owner')}: ${ownerLabel}` : ''}</div>}
        <div className="card-inspect-name-row">
          <h2>{card.name}</h2>
          {isMyPro && <span className="card-inspect-mypro-badge">MY PRO</span>}
        </div>
        {!isMyPro && card.serial && <div className="card-inspect-serial"><span className={card.oneOfOne ? 'serial-stamp one-of-one' : 'serial-stamp'}>{card.serial}</span></div>}
        {!inspectOnly && isMyPro && onPhotoChange && <MyProPhotoButton photo={photo} onChange={(next) => { setPhoto(next ?? undefined); onPhotoChange(next); }} className="card-inspect-photo" />}
        {editionNote && <div className={`card-edition-perk grade-${cardTagForCard({ ...card, ovr: power.ovr }).slug}`}>{editionNote}</div>}
        {!inspectOnly && (isMyPro ? <div className="card-inspect-level mypro-inspect-level">
          <div><span>{t('MY PRO progression')} · {t('RANK')} {proRank + 1}/50 <button type="button" className="xp-guide-toggle mypro-xp-toggle" aria-expanded={proXpOpen} aria-label={t('XP breakdown')} title={t('XP breakdown')} onClick={() => setProXpOpen((open) => !open)}>?</button></span><b>{proRank >= MY_PRO_MAX_RANK ? t('MAX OVR') : `${t('Next rank')} ${proInRank}/${proNeed} XP`}</b></div>
          <div className="mypro-progress"><div><i style={{ width: `${proRank >= MY_PRO_MAX_RANK ? 100 : Math.round((proInRank / proNeed) * 100)}%` }} /></div></div>
          {proXpOpen && <aside className="xp-guide-popover mypro-xp-popover" role="dialog" aria-label={t('XP breakdown')}>
            <div className="xp-guide-head"><strong>{t('MY PRO XP')}</strong><button type="button" className="xp-guide-close" aria-label={t('Close')} onClick={() => setProXpOpen(false)}><X size={13} /></button></div>
            <ul>
              <li><span>{t('Eliminations')}</span><b>+10 XP</b></li>
              <li><span>{t('Assists')}</span><b>+4 XP</b></li>
              <li><span>MVP</span><b>+25 XP</b></li>
              <li><span>{t('Wins')}</span><b>+40 XP</b></li>
              <li><span>{t('Daily Pro Drill')}</span><b>+250 XP</b></li>
            </ul>
            <small>{t('Permanent · Non-tradable')} · {t('49 ranks to 99 OVR')}</small>
          </aside>}
        </div> : power.ovr < 99 ? <div className="card-inspect-level">
          <div><span>{t('STAR EVOLUTION')} · {level} / {CARD_MAX_LEVEL}</span><b>{maxed ? t('MAX STARS') : `${t('NEXT')} ★${level + 1}`}</b></div>
          <div className="card-inspect-stars" aria-label={`${level} / ${CARD_MAX_LEVEL} ${t('stars')}`}><span>{'★'.repeat(level)}</span><em>{'★'.repeat(CARD_MAX_LEVEL - level)}</em></div>
        </div> : null)}
        {!inspectOnly && !isMyPro && power.ovr < 99 && nextRequirement && <div className="card-inspect-milestones">
          <div className="inspect-milestone"><span>{t('CAREER KILLS')}</span><b>{kills.toLocaleString()} / {nextRequirement.kills.toLocaleString()}</b><i><em style={{ width: `${Math.min(100, Math.round((kills / nextRequirement.kills) * 100))}%` }} /></i></div>
          <div className="inspect-milestone"><span>{t('CAREER WINS')}</span><b>{wins.toLocaleString()} / {nextRequirement.wins.toLocaleString()}</b><i><em style={{ width: `${Math.min(100, Math.round((wins / nextRequirement.wins) * 100))}%` }} /></i></div>
          <div className="inspect-evolution-cost"><Coins size={12} /> {nextRequirement.coins.toLocaleString()} {t('coins')} <b>+</b> {nextRequirement.fodder} {t('same-tier fodder')} <span>+1 OVR · {t('cap')} 99</span></div>
        </div>}
        <div className="card-inspect-facts">
          <div><small>{t('PRO TEAM')}</small><strong>{card.team || t('Free agent')}</strong></div>
          <div><small>{t('REGION')}</small><strong>{region}</strong></div>
          <div><small>{t('COUNTRY')}</small><strong>{card.country || '—'}</strong></div>
        </div>
        {!inspectOnly && album && <>
          {album.alreadyInAlbum && !album.locked && <div className="album-duplicate-badge card-inspect-album-badge">✅ {t('Already in Album')}</div>}
          <button
            type="button"
            className={`album-lock-button card-inspect-album ${album.locked ? 'is-locked' : ''} ${album.alreadyInAlbum && !album.locked ? 'is-duplicate' : ''}`}
            disabled={album.disabled || (album.alreadyInAlbum && !album.locked)}
            onClick={album.onToggle}
          >
            <LockKeyhole size={14} />
            {album.alreadyInAlbum && !album.locked ? <>✅ {t('Already in Album')}</> : album.locked ? <>🔓 {t('Unlock to Inventory')}</> : <>🔒 {t('Lock to Album')}</>}
          </button>
        </>}
        {canDirectEvolve && <button type="button" className="primary-button card-inspect-evolve" onClick={onEvolve}>{t('Upgrade to ★').replace('★', `★${level + 1}`)}</button>}
        {!inspectOnly && action && <button className="primary-button card-inspect-action" disabled={action.disabled} onClick={action.onClick}>{action.label}</button>}
      </div>
    </div>
  </div></ModalPortal>;
}

function StorePage({ coins, level, dailyReadyAt, onBuyPack, rosterSync, streak, onClaimStreak }: { coins: number; level: number; dailyReadyAt: number; onBuyPack: (id: PackId, times?: number) => void | Promise<unknown>; rosterSync: RosterSyncState; streak: StreakState; onClaimStreak: () => void }) {
  const { t } = useI18n();
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, []);
  const discountPct = storeDiscount(level);
  const remaining = Math.max(0, dailyReadyAt - now);
  const dailyReady = remaining === 0;
  return <>
    <PageTitle title="Store / Packs"  action={<HltvSyncBadge sync={rosterSync} />} />
    <DailyStreakBar streak={streak} today={dayKeyOf(now)} yesterday={dayKeyOf(now - 86400000)} onClaim={onClaimStreak} />
    {discountPct > 0 && <div className="vip-strip"><Percent size={15} /><strong>{t('MANAGER STORE DISCOUNT')}</strong><span>{t('Level')} {level} {t('manager')}: {t('every pack is')} {Math.round(discountPct * 100)}% {t('cheaper')} ({storeDiscountLabel(level)}).</span></div>}
    <div className="pack-grid pack-grid-five">
      {packCatalog.map((pack) => {
        const price = Math.round(pack.price * (1 - discountPct));
        const cooling = pack.id === 'daily' && !dailyReady;
        const disabled = pack.id === 'daily' ? !dailyReady : coins < price;
        return <PackProduct key={pack.id} pack={pack} price={price} discountPct={discountPct} disabled={disabled} insufficientCoins={pack.id !== 'daily' && coins < price} bulkDisabled={coins < price * 5} cooldownLabel={cooling ? countdownLabel(remaining) : undefined} onBuy={() => onBuyPack(pack.id)} onBuyBulk={pack.bulk ? () => onBuyPack(pack.id, 5) : undefined} />;
      })}
    </div>
  </>;
}

const PACK_ART_IMAGE: Record<PackId, string> = {
  daily: '/packs/daily-free.png',
  starter: '/packs/starter.png',
  prime: '/packs/prime.png',
  wonderkid: '/packs/wonderkid.png',
  legend: '/packs/legend.png',
};

function PackProduct({ pack, price, discountPct, disabled, insufficientCoins, bulkDisabled, cooldownLabel, onBuy, onBuyBulk }: { pack: PackDefinition; price: number; discountPct: number; disabled: boolean; insufficientCoins?: boolean; bulkDisabled?: boolean; cooldownLabel?: string; onBuy: () => void; onBuyBulk?: () => void }) {
  const { t } = useI18n();
  const config = tierLook(pack.tier);
  const accent = pack.color ?? config.color;
  const soft = pack.soft ?? config.soft;
  const isDaily = pack.id === 'daily';
  return <div className={`pack-product ${isDaily ? 'daily-pack' : ''}`} style={{ '--pack-color': accent, '--pack-soft': soft } as React.CSSProperties}>
    <div className="pack-art"><div className="pack-glow" /><div className="pack-wrapper"><img className="pack-image" src={PACK_ART_IMAGE[pack.id]} alt={pack.name} /></div></div>
    <div className="pack-copy">
      <div className={`pack-buy-row ${onBuyBulk ? 'has-bulk flex flex-col gap-2 w-full' : ''}`}>
        <button className={`buy-button ${onBuyBulk ? 'w-full py-3' : ''}`} disabled={disabled} onClick={onBuy}>{isDaily ? <Gift size={15} /> : <Coins size={15} />}{isDaily ? t('FREE') : price.toLocaleString()}<span>{cooldownLabel ? `${t('READY IN')} ${cooldownLabel}` : isDaily ? t('CLAIM PACK') : t('BUY PACK')}</span></button>
        {onBuyBulk && <button className="buy-button buy-bulk w-full py-2.5" disabled={bulkDisabled} onClick={onBuyBulk} title={`${t('Open 5 packs for')} ${(price * 5).toLocaleString()} ${t('coins')}`}><span>{t('BUY 5×')}</span><b>{(price * 5).toLocaleString()}</b></button>}
      </div>
      {insufficientCoins && <small className="pack-insufficient-coins">{t('Not enough coins for this pack')}</small>}
      {discountPct > 0 && pack.price > 0 && <small className="pack-vip">{t('MANAGER')} −{Math.round(discountPct * 100)}% <s>{pack.price.toLocaleString()}</s></small>}
      {isDaily && <small className="pack-cooldown">{cooldownLabel ? t('One free pack every 24 hours') : t('Free pack ready to claim')}</small>}
    </div>
  </div>;
}

function CardEvolutionModal({ target, owned, squad, coins, onClose, onConfirm }: {
  target: OwnedCard;
  owned: OwnedCard[];
  squad: Record<Role, string>;
  coins: number;
  onClose: () => void;
  onConfirm: (fodder: OwnedCard[]) => void;
}) {
  const { t } = useI18n();
  const level = cardLevel(target.level);
  const requirement = nextStarRequirement(level, target);
  const inSquad = new Set(Object.values(squad).filter(Boolean));
  const eligible = owned
    .filter((card) => !card.myPro && card.tier === target.tier && card.instanceId !== target.instanceId && !inSquad.has(card.instanceId))
    .sort((left, right) => cardPower(left).ovr - cardPower(right).ovr || left.name.localeCompare(right.name));
  const [selected, setSelected] = useState<string[]>([]);
  const fodderCount = requirement?.fodder ?? 0;
  useEffect(() => {
    setSelected(eligible.slice(0, fodderCount).map((card) => card.instanceId));
    // Re-seed the selection whenever a different card opens the modal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target.instanceId, fodderCount]);
  if (!requirement) return null;
  const selectedCards = eligible.filter((card) => selected.includes(card.instanceId)).slice(0, fodderCount);
  const kills = cardKills(target.kills);
  const wins = cardWins(target.wins);
  const ready = selectedCards.length === fodderCount && kills >= requirement.kills && wins >= requirement.wins && coins >= requirement.coins;
  const toggle = (card: OwnedCard): void => {
    setSelected((current) => current.includes(card.instanceId)
      ? current.filter((id) => id !== card.instanceId)
      : current.length >= fodderCount ? current : [...current, card.instanceId]);
  };
  const pct = (value: number, max: number): number => Math.min(100, Math.round((value / Math.max(1, max)) * 100));
  return <ModalPortal><div className="league-overlay card-evolution-overlay" onClick={onClose}>
    <div className="card-evolution-modal" role="dialog" aria-modal="true" aria-label={`${target.name} star evolution`} onClick={(event) => event.stopPropagation()}>
      <button className="overlay-close" onClick={onClose} aria-label={t('Close evolution')}><X size={18} /></button>
      <div className="evolution-hero">
        <div className="evolution-preview"><FutCard card={target} compact /></div>
        <div>
          <div className="eyebrow orange">{t('STAR EVOLUTION')} · ★{level} → ★{requirement.star}</div>
          <h2>{target.name}</h2>
          <div className="evolution-bonus">+1 OVR <span>·</span> {t('hard cap')} 99 <span>·</span> {t(ownedCardTag(target).name)} {t('fodder')}</div>
        </div>
      </div>
      <div className="evolution-progress">
        <div><span><Crosshair size={12} /> {t('CAREER KILLS')}</span><b>{kills.toLocaleString()} / {requirement.kills.toLocaleString()}</b><i><em style={{ width: `${pct(kills, requirement.kills)}%` }} /></i></div>
        <div><span><Trophy size={12} /> {t('CAREER WINS')}</span><b>{wins.toLocaleString()} / {requirement.wins.toLocaleString()}</b><i><em style={{ width: `${pct(wins, requirement.wins)}%` }} /></i></div>
      </div>
      <div className="evolution-cost-row">
        <span className={coins < requirement.coins ? 'is-short' : ''}><Coins size={14} /> {requirement.coins.toLocaleString()} {t('coins')}</span>
        <span>{requirement.fodder}× {t('same-tier fodder')}</span>
      </div>
      <div className="evolution-fodder-head"><strong>{t('SELECT FODDER')}</strong><span>{selectedCards.length} / {requirement.fodder} {t('selected')}</span></div>
      {eligible.length ? <div className="evolution-fodder-list">{eligible.map((card) => {
        const picked = selected.includes(card.instanceId);
        return <button type="button" key={card.instanceId} className={`evolution-fodder ${picked ? 'selected' : ''}`} onClick={() => toggle(card)}>
          <span className="evolution-fodder-thumb">{card.portrait ? <img src={card.portrait} alt="" loading="lazy" /> : <b>{card.name.slice(0, 2).toUpperCase()}</b>}</span>
          <span><b>{card.name}</b><small>{t(ownedCardTag(card).name)} · OVR {cardPower(card).ovr} · ★{cardLevel(card.level)}</small></span>
          <i>{picked ? <Check size={13} /> : '+'}</i>
        </button>;
      })}</div> : <div className="evolution-empty">{t('No same-tier fodder available. Open packs or use the market to find another')} {t(ownedCardTag(target).name)} {t('card.')}</div>}
      <button className="primary-button evolution-confirm" disabled={!ready} onClick={() => onConfirm(selectedCards)}>
        {ready ? <><Star size={15} /> {t('Evolve to')} ★{requirement.star}</> : <><Lock size={14} /> {t('Milestones or cost not met')}</>}
      </button>
    </div>
  </div></ModalPortal>;
}

function ClubPage({ coins, owned, albumLocks, albumBonusClubs, albumCoachBonusClubs, albumMilestoneClaims, onClaimAlbumMilestone, onToggleAlbumLock, squad, coachCard, ownedCoaches, savedCoaches, onToggleCoachSave, coachStars, coachWins, onEvolveCoach, onEquipCoach, setSquad, newCardIds, badge, onEquipBadge, onSell, onSellCoach, onUpgrade, onTradeUp, season }: { coins: number; owned: OwnedCard[]; albumLocks: AlbumLocks; albumBonusClubs: string[]; albumCoachBonusClubs: string[]; albumMilestoneClaims: number[]; onClaimAlbumMilestone: (target: number) => void; onToggleAlbumLock: (card: OwnedCard) => void; squad: Record<Role, string>; coachCard: string; ownedCoaches: CoachCard[]; savedCoaches: string[]; onToggleCoachSave: (coach: CoachCard) => void; coachStars: Record<string, number>; coachWins: Record<string, number>; onEvolveCoach: (coach: CoachCard, fodder: CoachCard[]) => void; onEquipCoach: (id: string) => void; setSquad: (squad: Record<Role, string>) => void; newCardIds: string[]; badge?: string; onEquipBadge: (team?: string) => void; onSell: (card: OwnedCard) => void; onSellCoach: (coach: CoachCard) => void; onUpgrade: (card: OwnedCard, fodder: OwnedCard[]) => void; onTradeUp: (cards: OwnedCard[]) => void; season: number }) {
  const { t } = useI18n();
  const [view, setView] = useState<'owned' | 'catalog' | 'coaches' | 'teams' | 'trade'>('owned');
  const [tierFilter, setTierFilter] = useState<CardTagName | 'All'>('All');
  const [roleFilter, setRoleFilter] = useState<Role | 'All' | 'COACH'>('All');
  const [filterOpen, setFilterOpen] = useState(false);
  const [sortByOvr, setSortByOvr] = useState(false);
  const [evolveOnly, setEvolveOnly] = useState(false);
  const [query, setQuery] = useState('');
  const [sellTarget, setSellTarget] = useState<OwnedCard | null>(null);
  const [coachSellTarget, setCoachSellTarget] = useState<CoachCard | null>(null);
  const [inspect, setInspect] = useState<OwnedCard | null>(null);
  const [coachInspect, setCoachInspect] = useState<CoachCard | null>(null);
  const [coachEvolveTarget, setCoachEvolveTarget] = useState<CoachCard | null>(null);
  const liveCoachInspect = coachInspect ? ownedCoaches.find((coach) => coach.instanceId === coachInspect.instanceId) ?? coachInspect : null;
  const [evolveTarget, setEvolveTarget] = useState<OwnedCard | null>(null);
  const albumLockedIds = new Set(Object.values(albumLocks));
  // Album copies are vaulted: they are not part of the working inventory.
  const inventory = owned.filter((card) => !albumLockedIds.has(card.instanceId));
  const canEvolveCard = (card: OwnedCard): boolean => !card.myPro && cardPower(card).ovr < 99 && cardLevel(card.level) < CARD_MAX_LEVEL;
  const filtered = inventory
    .filter((card) => (tierFilter === 'All' || ownedCardTag(card).name === tierFilter) && (roleFilter === 'All' || (roleFilter !== 'COACH' && card.role === roleFilter)) && (!evolveOnly || canEvolveCard(card)) && card.name.toLowerCase().includes(query.toLowerCase()))
    .sort((a, b) => cardPower(b).ovr - cardPower(a).ovr || a.name.localeCompare(b.name));
  // The active lineup is pinned to the top row in role order, ahead of any
  // OVR sort; the rest of My Cards follows as usual.
  const pinnedStarters = roles
    .map((role) => filtered.find((card) => card.instanceId === squad[role]))
    .filter((card): card is OwnedCard => Boolean(card));
  const pinnedIds = new Set(pinnedStarters.map((card) => card.instanceId));
  const orderedCards = [...pinnedStarters, ...filtered.filter((card) => !pinnedIds.has(card.instanceId))];
  // The equipped head coach always opens the coach row.
  const orderedCoaches = ownedCoaches.filter((coach) => !savedCoaches.includes(coach.instanceId ?? '') || coach.instanceId === coachCard).sort((left, right) =>
    (right.instanceId === coachCard ? 1 : 0) - (left.instanceId === coachCard ? 1 : 0)
    || coachStarCount(right.stars) - coachStarCount(left.stars)
    || right.ovr - left.ovr);
  const sortedCards = sortByOvr ? filtered : orderedCards;
  const visibleCoaches = (roleFilter === 'All' || roleFilter === 'COACH')
    ? orderedCoaches.filter((coach) => !evolveOnly || Boolean(coachNextStar(coachStarCount(coachStars[coach.instanceId ?? '']))))
    : [];
  if (sortByOvr) visibleCoaches.sort((left, right) => right.ovr - left.ovr || left.name.localeCompare(right.name));
  const ownedTotal = inventory.length + orderedCoaches.length;
  const addToSquad = (card: OwnedCard): void => { if (Object.values(squad).includes(card.instanceId)) return; setSquad({ ...squad, [card.role]: card.instanceId }); };
  const ownedIds = new Set(owned.map((card) => card.id));
  const activeCardIds = new Set(Object.values(squad).filter(Boolean));
  const isProtectedCard = (card: OwnedCard): boolean => card.myPro || activeCardIds.has(card.instanceId) || card.id === coachCard || albumLockedIds.has(card.instanceId);
  const completedClubs = CLUB_GROUPS.filter((club) => club.players.every((player) => Boolean(albumLocks[player.id]))).length;
  return <><PageTitle eyebrow="YOUR COLLECTION" title="Collection" subtitle={view === 'owned' ? undefined : view === 'teams' ? t('Complete all five players in the Album to earn 1,500 coins and unlock that club crest. Add its head coach for the 6/6 bonus.') : view === 'trade' ? undefined : `${t('Explore every player available in the')} ${catalogPlayerTotal}-${t('card database.')}`} action={<div className="club-tabs"><button className={view === 'owned' ? 'active' : ''} onClick={() => setView('owned')}>{t('My Owned Cards')} <span>{ownedTotal}</span></button><button className={view === 'trade' ? 'active' : ''} onClick={() => setView('trade')}>{t('Trade-Up')} <span>10 → 1</span></button><button className={view === 'catalog' ? 'active' : ''} onClick={() => setView('catalog')}>{t('All Players Catalog')} <span>{catalogPlayerTotal}</span></button><button className={view === 'teams' ? 'active' : ''} onClick={() => setView('teams')}>{t('Teams')} <span>{completedClubs}/{CLUB_GROUPS.length}</span></button></div>} />{view === 'owned' ? <><div className="club-toolbar"><div className="search-box"><Search size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('Search player...')} /></div><div className="club-filter-wrap"><button type="button" className={`club-filter-trigger${filterOpen ? ' is-open' : ''}${(sortByOvr || evolveOnly) ? ' has-active' : ''}`} onClick={() => setFilterOpen((open) => !open)} aria-label={t('Filter')} aria-expanded={filterOpen}><Filter size={14} /></button>{filterOpen && <><div className="club-filter-backdrop" onClick={() => setFilterOpen(false)} /><div className="club-filter-menu" role="menu"><button type="button" role="menuitemcheckbox" aria-checked={sortByOvr} className={`club-filter-option${sortByOvr ? ' active' : ''}`} onClick={() => setSortByOvr((on) => !on)}><span>{t('Sort by OVR (High to Low)')}</span>{sortByOvr && <Check size={13} />}</button><button type="button" role="menuitemcheckbox" aria-checked={evolveOnly} className={`club-filter-option${evolveOnly ? ' active' : ''}`} onClick={() => setEvolveOnly((on) => !on)}><span>{t('Show only evolvable cards')}</span>{evolveOnly && <Check size={13} />}</button></div></>}</div><div className="pill-row"><button className={`filter-pill ${tierFilter === 'All' ? 'active' : ''}`} onClick={() => setTierFilter('All')}>{t('All')}<span>{ownedTotal}</span></button>{CARD_TAG_FILTER_ORDER.map((tag) => { const tagCount = inventory.filter((card) => ownedCardTag(card).name === tag.name).length; return <button key={tag.name} className={`filter-pill is-tag ${tierFilter === tag.name ? 'active' : ''}`} style={{ '--tag-color': tag.color } as React.CSSProperties} onClick={() => setTierFilter(tag.name)} disabled={tagCount === 0} aria-disabled={tagCount === 0}>{t(tag.name)}<span>{tagCount}</span></button>; })}</div><div className="pill-row">{(['All', ...roles, 'COACH'] as (Role | 'All' | 'COACH')[]).map((role) => <button key={role} className={`filter-pill ${roleFilter === role ? 'active' : ''}`} onClick={() => setRoleFilter(role)}>{role === 'All' ? t('All') : role === 'COACH' ? t('COACH') : t(roleLabel(role))}</button>)}</div></div>{(sortedCards.length > 0 || visibleCoaches.length > 0) ? <div className="club-grid">{sortedCards.map((card) => <div className={`club-item${Boolean(albumLocks[card.id]) && albumLocks[card.id] !== card.instanceId ? ' has-album-mark' : ''}`} key={card.instanceId}>{activeCardIds.has(card.instanceId) && <span className="squad-card-badge" title={t('In Squad')} aria-label={t('In Squad')}><BadgeCheck size={13} strokeWidth={2.6} /></span>}{Boolean(albumLocks[card.id]) && albumLocks[card.id] !== card.instanceId && <span className="album-duplicate-mark" title={t('Already in Album')} aria-label={t('Already in Album')}><BadgeCheck size={11} strokeWidth={2.6} /></span>}<FutCard card={card} compact isNew={newCardIds.includes(card.instanceId)} onClick={() => setInspect(card)} /><div className="club-actions">{canEvolveCard(card) && <button onClick={() => setEvolveTarget(card)} className="upgrade-button"><Star size={13} /> {t('Evolve')} <b>★{cardLevel(card.level) + 1}</b></button>}{!isProtectedCard(card) && <button onClick={() => setSellTarget(card)} className="sell-button"><Coins size={13} /> {t('Quick Sell')} +{quickSellValue(card).toLocaleString()}</button>}</div></div>)}{visibleCoaches.map((coach) => {
          const equipped = coach.instanceId === coachCard;
          const nextStar = coachNextStar(coachStarCount(coachStars[coach.instanceId ?? '']));
          return <div className="club-item" key={coach.instanceId ?? coach.id}>
            {equipped && <span className="squad-card-badge" title={t('In Squad')} aria-label={t('In Squad')}><BadgeCheck size={13} strokeWidth={2.6} /></span>}
            <CoachCollectibleCard coach={coach} onClick={() => setCoachInspect(coach)} />
            <div className="club-actions coach-club-actions">
              {!equipped && <button onClick={() => onEquipCoach(coach.instanceId ?? '')}><Shield size={14} /> {t('Equip Coach')}</button>}
              {nextStar && <button onClick={() => setCoachEvolveTarget(coach)} className="upgrade-button"><Star size={13} /> {t('Evolve')} <b>★{nextStar.star}</b></button>}
              {!equipped && ownedCoaches.length > 1 && !savedCoaches.includes(coach.instanceId ?? '') && <button onClick={() => setCoachSellTarget(coach)} className="sell-button"><Coins size={13} /> {t('Quick Sell')} +{coachQuickSellValue(coach).toLocaleString()}</button>}
            </div>
          </div>;
        })}</div> : <div className="empty-club"><Box size={32} /><h3>{t('No cards found')}</h3><p>{t('Try another filter or open a pack to grow your club.')}</p></div>}</> : view === 'teams' ? <TeamsPanel albumLocks={albumLocks} albumBonusClubs={albumBonusClubs} albumCoachBonusClubs={albumCoachBonusClubs} ownedCoaches={ownedCoaches} badge={badge} onEquip={onEquipBadge} /> : view === 'trade' ? <TradeUpPanel owned={inventory} squad={squad} coachCard={coachCard} onTradeUp={onTradeUp} /> : view === 'coaches' ? <CoachCatalog ownedCoaches={ownedCoaches} savedCoaches={savedCoaches} coachCard={coachCard} onEquip={onEquipCoach} onInspect={setCoachInspect} /> : <Catalog owned={owned} ownedIds={ownedIds} albumLocks={albumLocks} newCardIds={newCardIds} albumBonusClubs={albumBonusClubs} ownedCoaches={ownedCoaches} savedCoaches={savedCoaches} onInspect={setInspect} onInspectCoach={setCoachInspect} albumMilestoneClaims={albumMilestoneClaims} onClaimAlbumMilestone={onClaimAlbumMilestone} season={season} />}{sellTarget && <div className="league-overlay" onClick={() => setSellTarget(null)}><div className="confirm-modal" onClick={(event) => event.stopPropagation()}><div className="eyebrow orange">{t('QUICK SELL')}</div><h3>{t('Quick Sell')} {sellTarget.name}?</h3><p>{t(ownedCardTag(sellTarget).name)} · {t(roleLabel(sellTarget.role))} · OVR {sellTarget.ovr}. {t('This card leaves your club permanently.')}</p><strong className="confirm-value">+{quickSellValue(sellTarget).toLocaleString()} {t('Coins')}</strong><div className="confirm-actions"><button className="league-ghost" onClick={() => setSellTarget(null)}>{t('Cancel')}</button><button className="primary-button" onClick={() => { onSell(sellTarget); setSellTarget(null); }}><Coins size={14} /> {t('Quick Sell')}</button></div></div></div>}{coachSellTarget && <div className="league-overlay" onClick={() => setCoachSellTarget(null)}><div className="confirm-modal" onClick={(event) => event.stopPropagation()}><div className="eyebrow orange">{t('QUICK SELL')}</div><h3>{t('Quick Sell')} {coachSellTarget.name}?</h3><p>{t(coachTierFor(coachSellTarget.ovr))} · COACH · OVR {coachSellTarget.ovr}. {t('This coach leaves your club permanently.')}</p><strong className="confirm-value">+{coachQuickSellValue(coachSellTarget).toLocaleString()} {t('Coins')}</strong><div className="confirm-actions"><button className="league-ghost" onClick={() => setCoachSellTarget(null)}>{t('Cancel')}</button><button className="primary-button" onClick={() => { onSellCoach(coachSellTarget); setCoachSellTarget(null); }}><Coins size={14} /> {t('Quick Sell')}</button></div></div></div>}{inspect && <CardInspectModal card={inspect} onClose={() => setInspect(null)} album={{ locked: albumLockedIds.has(inspect.instanceId), alreadyInAlbum: Boolean(albumLocks[inspect.id]) && albumLocks[inspect.id] !== inspect.instanceId, disabled: Boolean(inspect.myPro) || activeCardIds.has(inspect.instanceId) || (Boolean(albumLocks[inspect.id]) && albumLocks[inspect.id] !== inspect.instanceId), onToggle: () => onToggleAlbumLock(inspect) }} action={{ label: albumLockedIds.has(inspect.instanceId) ? t('Locked in Album') : Object.values(squad).includes(inspect.instanceId) ? t('In Squad') : t('Add to Squad'), disabled: albumLockedIds.has(inspect.instanceId) || Object.values(squad).includes(inspect.instanceId), onClick: () => { addToSquad(inspect); setInspect(null); } }} onEvolve={() => { setEvolveTarget(inspect); setInspect(null); }} coins={coins} owned={inventory} squad={squad} />}{evolveTarget && <CardEvolutionModal target={evolveTarget} owned={inventory} squad={squad} coins={coins} onClose={() => setEvolveTarget(null)} onConfirm={(fodder) => { onUpgrade(evolveTarget, fodder); setEvolveTarget(null); }} />}    {liveCoachInspect && <CoachInspectModal coach={liveCoachInspect} onClose={() => setCoachInspect(null)} save={liveCoachInspect.instanceId ? { saved: savedCoaches.includes(liveCoachInspect.instanceId), disabled: coachCard === liveCoachInspect.instanceId, onToggle: () => onToggleCoachSave(liveCoachInspect) } : undefined} evolution={{ stars: liveCoachInspect.stars ?? 1, wins: coachWins[liveCoachInspect.id] ?? 0, coins, coaches: ownedCoaches.filter((coach) => coach.instanceId !== coachCard && !savedCoaches.includes(coach.instanceId ?? '')), onEvolve: onEvolveCoach }} />}
    {coachEvolveTarget && <CoachEvolutionModal coach={coachEvolveTarget} stars={coachStarCount(coachStars[coachEvolveTarget.instanceId ?? ''])} wins={coachWins[coachEvolveTarget.id] ?? 0} coins={coins} coaches={ownedCoaches.filter((coach) => coach.instanceId !== coachCard && !savedCoaches.includes(coach.instanceId ?? ''))} onClose={() => setCoachEvolveTarget(null)} onConfirm={(fodder) => { onEvolveCoach(coachEvolveTarget, fodder); setCoachEvolveTarget(null); }} />}
  </>;
}

function TradeUpPanel({ owned, squad, coachCard, onTradeUp }: { owned: OwnedCard[]; squad: Record<Role, string>; coachCard: string; onTradeUp: (cards: OwnedCard[]) => void }) {
  const { t } = useI18n();
  const [rarity, setRarity] = useState<TradeRarity>('Common');
  const [selected, setSelected] = useState<string[]>([]);
  const protectedIds = new Set([...Object.values(squad).filter(Boolean), coachCard].filter(Boolean));
  const available = (card: OwnedCard): boolean => !card.myPro && !protectedIds.has(card.instanceId) && card.id !== coachCard;
  const pool = owned.filter((card) => available(card) && tradeRarityFor(card) === rarity).sort((left, right) => right.ovr - left.ovr || left.name.localeCompare(right.name));
  const selectedCards = pool.filter((card) => selected.includes(card.instanceId));
  const next = nextTradeRarity(rarity);
  const toggle = (card: OwnedCard): void => {
    if (!next) return;
    setSelected((current) => current.includes(card.instanceId)
      ? current.filter((id) => id !== card.instanceId)
      : current.length >= 10 ? current : [...current, card.instanceId]);
  };
  const changeRarity = (value: TradeRarity): void => { setRarity(value); setSelected([]); };
  return <div className="tradeup-view">
    <div className="tradeup-rarities">{TRADE_RARITIES.map((entry) => {
      const count = owned.filter((card) => available(card) && tradeRarityFor(card) === entry).length;
      const tag = CARD_TAGS.find((item) => item.name === entry);
      return <button key={entry} className={`filter-pill is-tag ${rarity === entry ? 'active' : ''}`} style={tag ? ({ '--tag-color': tag.color } as React.CSSProperties) : undefined} onClick={() => changeRarity(entry)}>{t(entry)}<span>{count}</span></button>;
    })}</div>
    <div className="tradeup-status"><span><b>{selectedCards.length}</b> {t('/ 10 selected')}</span><span>{next ? `${t('Reward: 1 guaranteed')} ${t(next)} ${t('card')}` : rarity === 'OTW' ? t('OTW is the Trade-Up summit') : t('1 OF 1 only comes from packs')}</span></div>
    {pool.length ? <div className="club-grid tradeup-grid">{pool.map((card) => {
      const picked = selected.includes(card.instanceId);
      return <div className={`club-item tradeup-item ${picked ? 'selected' : ''}`} key={card.instanceId}>
        {picked && <span className="tradeup-check">{selected.indexOf(card.instanceId) + 1}</span>}
        <FutCard card={card} compact onClick={() => toggle(card)} />
        <div className="club-actions"><button className={picked ? 'active' : ''} onClick={() => toggle(card)}>{picked ? t('Selected') : t('Select for Trade-Up')}</button></div>
      </div>;
    })}</div> : <div className="empty-club"><Box size={32} /><h3>{t('No')} {t(rarity)} {t('cards')}</h3><p>{t('Open packs or trade up from a lower rarity to build this band.')}</p></div>}
    <div className="tradeup-actions"><button className="primary-button" disabled={selectedCards.length !== 10 || !next} onClick={() => { onTradeUp(selectedCards); setSelected([]); }}>{t('Exchange 10')} {t(rarity)} {t('cards')}{next ? ` → 1 ${t(next)}` : ''}</button><button className="league-ghost" disabled={!selected.length} onClick={() => setSelected([])}>{t('Clear selection')}</button></div>
  </div>;
}

function TradeUpRevealModal({ cards, reward, onClose }: { cards: OwnedCard[]; reward: PackCard; onClose: () => void }) {
  const { t } = useI18n();
  const [revealed, setRevealed] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setRevealed(true), 1500);
    return () => window.clearTimeout(timer);
  }, []);
  return <ModalPortal><div className="league-overlay tradeup-reveal-overlay" onClick={onClose}>
    <div className="tradeup-reveal-modal" role="dialog" aria-modal="true" aria-label={t('TRADE-UP CONTRACT')} onClick={(event) => event.stopPropagation()}>
      <button className="overlay-close" onClick={onClose} aria-label={t('Close')}><X size={18} /></button>
      <div className="eyebrow orange">{t('TRADE-UP CONTRACT')}</div>
      <h2>{revealed ? t('Contract forged') : t('Fusing contract...')}</h2>
      <div className={`tradeup-reveal-stage ${revealed ? 'is-revealed' : ''}`}>
        <div className="tradeup-reveal-rays" />
        <div className="tradeup-reveal-core" />
        {!revealed && <div className="tradeup-fuse-cards">{cards.map((card, index) => {
          const angle = (index / cards.length) * Math.PI * 2;
          const x = Math.cos(angle) * 138;
          const y = Math.sin(angle) * 112;
          return <span className="tradeup-fuse-card" key={card.instanceId} style={{ '--x': `${x}px`, '--y': `${y}px`, animationDelay: `${index * 35}ms` } as React.CSSProperties}><b>{card.ovr}</b><small>{card.name.slice(0, 2).toUpperCase()}</small></span>;
        })}</div>}
        {revealed && <div className="tradeup-reward-reveal">
          <div className="tradeup-confetti">{[...Array(14)].map((_, index) => <i key={index} style={{ '--x': `${(index - 7) * 22}px`, '--y': `${-130 - (index % 4) * 20}px`, '--r': `${index * 53}deg`, animationDelay: `${index * 42}ms` } as React.CSSProperties} />)}</div>
          <FutCard card={reward} isNew />
          <span className="tradeup-reward-label">{t('NEW')} · {t(tradeRarityFor(reward))}</span>
        </div>}
      </div>
      <p className="tradeup-reveal-copy">{revealed ? `${reward.name} · OVR ${reward.ovr} · ${t('Saved to My Club')}` : t('Ten cards are converging into one guaranteed upgrade.')}</p>
      {revealed && <button className="primary-button tradeup-reveal-close" onClick={onClose}>{t('Continue')}</button>}
    </div>
  </div></ModalPortal>;
}

/** Every head coach in the game, split into the ones you own and the ones still missing. */
function CoachCatalog({ ownedCoaches, savedCoaches, coachCard, onEquip, onInspect }: { ownedCoaches: CoachCard[]; savedCoaches: string[]; coachCard: string; onEquip: (id: string) => void; onInspect: (coach: CoachCard) => void }) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const ownedIds = new Set(ownedCoaches.map((coach) => coach.id));
  const savedIds = new Set(savedCoaches);
  const term = query.trim().toLowerCase();
  const matches = (coach: CoachCard): boolean => !term || [coach.name, coach.team, coach.country].some((value) => (value ?? '').toLowerCase().includes(term));
  const catalogTotal = COACHES.length;
  // Album copies are vaulted: they leave the working list, exactly like locked
  // player cards. The equipped coach can never be locked, so it stays here.
  const activeCoaches = ownedCoaches.filter((coach) => !savedIds.has(coach.instanceId ?? '') || coach.instanceId === coachCard);
  const lockedCoaches = ownedCoaches.filter((coach) => savedIds.has(coach.instanceId ?? '') && coach.instanceId !== coachCard);
  const ownedList = activeCoaches.filter(matches).sort((left, right) => right.ovr - left.ovr || left.name.localeCompare(right.name));
  const lockedList = lockedCoaches.filter(matches).sort((left, right) => right.ovr - left.ovr || left.name.localeCompare(right.name));
  const uniqueOwned = new Set(ownedCoaches.map((coach) => coach.id)).size;
  const missingList = COACHES.filter((coach) => !coach.starter && !ownedIds.has(coach.id) && matches(coach)).sort((left, right) => right.ovr - left.ovr || left.name.localeCompare(right.name));
  return <div className="coach-catalog">
    <div className="catalog-search">
      <div className="search-box"><Search size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('Search coach name, team or country...')} aria-label={t('Search coach name, team or country...')} /></div>
      {query && <button type="button" className="catalog-search-clear" onClick={() => setQuery('')} aria-label={t('Clear search')}><X size={13} /> {t('Clear search')}</button>}
    </div>
    <div className="coach-catalog-stats">
      <div><span>{t('COACH CATALOG')}</span><strong>{catalogTotal}</strong><small>{t('coaches to collect')}</small></div>
      <div><span>{t('YOUR COACHES')}</span><strong>{ownedCoaches.length}</strong><small>{t('owned')}</small></div>
      <div><span>{t('COLLECTED')}</span><strong>{uniqueOwned}</strong><small>{t('unique coaches')}</small></div>
      <div><span>{t('IN ALBUM')}</span><strong>{savedCoaches.length}</strong><small>{t('protected from sale')}</small></div>
    </div>
    <div className="catalog-note"><LockKeyhole size={15} /> {t('Locked cards are protected: they leave your inventory but stay collected in All Players Catalog.')}</div>
    <section className="catalog-section">
      <div className="catalog-heading"><div><div className="eyebrow orange">{t('MY COACHES')}</div><h3>{t('Head coaches')} · {ownedList.length}</h3></div><span>{uniqueOwned} / {catalogTotal} {t('collected')}</span></div>
      {ownedList.length ? <div className="club-grid coach-club-grid">{ownedList.map((coach) => {
        const equipped = coachCard === coach.instanceId;
        return <div className="club-item" key={coach.instanceId ?? coach.id}>
          {equipped && <span className="squad-card-badge" title={t('In Squad')} aria-label={t('In Squad')}><BadgeCheck size={13} strokeWidth={2.6} /></span>}
          <CoachCollectibleCard coach={coach} onClick={() => onInspect(coach)} />
          {!equipped && <div className="club-actions coach-club-actions">
            <button type="button" onClick={() => onEquip(coach.instanceId ?? '')}><Shield size={14} /> {t('Equip Coach')}</button>
          </div>}
        </div>;
      })}</div> : <div className="empty-club"><Box size={32} /><h3>{t('No coaches found')}</h3><p>{t('Try another coach name, team or country.')}</p></div>}
    </section>
    {lockedList.length > 0 && <section className="catalog-section">
      <div className="catalog-heading"><div><div className="eyebrow orange">{t('LOCKED IN ALBUM')}</div><h3>{t('Locked in Album')} · {lockedList.length}</h3></div><span>🔒 {lockedList.length} {t('IN ALBUM')}</span></div>
      <div className="club-grid coach-club-grid">{lockedList.map((coach) => <div className="club-item" key={coach.instanceId ?? coach.id}>
        <CoachCollectibleCard coach={coach} onClick={() => onInspect(coach)} />
        <div className="catalog-status album"><LockKeyhole size={12} /> {t('IN ALBUM')} · {t('tap to unlock')}</div>
      </div>)}</div>
    </section>}
    <section className="catalog-section">
      <div className="catalog-heading"><div><div className="eyebrow">{t('COACH CATALOG')}</div><h3>{t('Not collected')} · {missingList.length}</h3></div><span>{missingList.length} {t('missing')}</span></div>
      {missingList.length ? <div className="catalog-grid coach-missing-grid">{missingList.map((coach) => <div className="catalog-item" key={coach.id}>
        <CoachCollectibleCard coach={coach} compact locked />
        <div className="coach-missing-caption"><strong>{coach.name}</strong><small><CountryFlag code={coach.country} /> {coach.team}</small></div>
        <div className="catalog-status"><LockKeyhole size={12} /> {t('LOCKED')}</div>
      </div>)}</div> : <div className="empty-club"><Check size={32} /><h3>{t('Every coach collected')}</h3><p>{t('No head coach is left to pack.')}</p></div>}
    </section>
  </div>;
}

function Catalog({ owned, ownedIds, albumLocks, newCardIds, albumBonusClubs, albumMilestoneClaims, ownedCoaches, savedCoaches, onClaimAlbumMilestone, onInspect, onInspectCoach, season }: { owned: OwnedCard[]; ownedIds: Set<string>; albumLocks: AlbumLocks; newCardIds: string[]; albumBonusClubs: string[]; albumMilestoneClaims: number[]; ownedCoaches: CoachCard[]; savedCoaches: string[]; onClaimAlbumMilestone: (target: number) => void; onInspect: (card: OwnedCard) => void; onInspectCoach: (coach: CoachCard) => void; season: number }) {
  const { t } = useI18n();
  // The catalog is grouped by the same eight tags a card prints.
  const catalogTiers = CARD_TAG_FILTER_ORDER;
  const [shownCount, setShownCount] = useState(60);
  const [oneOfOnePullers, setOneOfOnePullers] = useState<Map<string, OneOfOnePuller> | null>(null);
  useEffect(() => {
    let active = true;
    void fetchOneOfOnePullers(season).then((rows) => {
      if (active) setOneOfOnePullers(rows);
    });
    return () => { active = false; };
  }, [season]);
  const [filter, setFilter] = useState<'all' | 'locked' | 'missing'>('all');
  const [category, setCategory] = useState<'male' | 'female' | 'coach'>('male');
  const [query, setQuery] = useState('');
  const basePool = category === 'female' ? femaleCatalog : database.filter((card) => card.category !== 'female');
  // Every 1 OF 1 champion is listed in its category, even when another manager
  // has claimed it; the claim unlocks the card and adds the puller name.
  const championPool = HLTV_NUMBER_ONE_CHAMPIONS.map((champion) => championBaseCard(champion) as unknown as PlayerCard);
  const oneOfOneFor = (kind: 'male' | 'female'): PlayerCard[] =>
    championPool.filter((card) => (card.category === 'female' ? 'female' : 'male') === kind);
  // Major MVP cards live only in the male catalog, in their own section above OTW.
  const majorPool: PlayerCard[] = category === 'male' ? MAJOR_MVP_CARDS.map((entry) => majorMvpBaseCard(entry) as unknown as PlayerCard) : [];
  const activePool = [...(category === 'coach' ? [] : oneOfOneFor(category)), ...majorPool, ...basePool];
  const maleCount = database.filter((card) => card.category !== 'female').length + oneOfOneFor('male').length + MAJOR_MVP_CARDS.length;
  const femaleCount = femaleCatalog.length + oneOfOneFor('female').length;
  const total = category === 'coach' ? COACHES.length : activePool.length;
  const albumCards = Object.keys(albumLocks).length + savedCoaches.length;
  const ownedCoachIds = new Set(ownedCoaches.map((coach) => coach.id));
  const ownedCount = category === 'coach' ? ownedCoachIds.size : activePool.filter((card) => ownedIds.has(card.id)).length;
  const missingCount = Math.max(0, total - ownedCount);
  // Instant search across every catalog player and club: name, team or country.
  const term = query.trim().toLowerCase();
  const matchesSearch = (card: { name: string; team?: string; country?: string }): boolean => !term
    || [card.name, card.team, card.country].some((value) => (value ?? '').toLowerCase().includes(term));
  const matchingTotal = category === 'coach'
    ? COACHES.filter((coach) => matchesSearch(coach) && (filter !== 'missing' || !ownedCoachIds.has(coach.id))).length
    : filter === 'missing'
      ? activePool.filter((card) => !ownedIds.has(card.id) && matchesSearch(card)).length
      : activePool.filter(matchesSearch).length;
  // The vault is always surfaced first: one locked copy per base card, so album
  // cards never get buried among the full catalog.
  const activePoolIds = new Set(activePool.map((card) => card.id));
  const lockedCards = Object.entries(albumLocks)
    .map(([baseId, instanceId]) => owned.find((card) => card.instanceId === instanceId && card.id === baseId) ?? owned.find((card) => card.id === baseId))
    .filter((card): card is OwnedCard => card !== undefined && activePoolIds.has(card.id))
    .sort((left, right) => cardPower(right).ovr - cardPower(left).ovr || left.name.localeCompare(right.name));
  const lockedCoachRows = savedCoaches
    .map((instanceId) => ownedCoaches.find((coach) => coach.instanceId === instanceId))
    .filter((coach): coach is CoachCard => coach !== undefined)
    .map((ownedCoach) => ({ ownedCoach, coach: COACHES.find((coach) => coach.id === ownedCoach.id) ?? ownedCoach }))
    .sort((left, right) => right.coach.ovr - left.coach.ovr || left.coach.name.localeCompare(right.coach.name));
  const visibleLockedCoachRows = term ? lockedCoachRows.filter(({ coach }) => matchesSearch(coach)) : lockedCoachRows;
  const lockedCount = category === 'coach' ? lockedCoachRows.length : lockedCards.length;
  const visibleLockedCards = term ? lockedCards.filter((card) => matchesSearch(card)) : lockedCards;
  const resetKey = `${category}|${ownedIds.size}|${lockedCount}|${newCardIds.join(',')}|${query}`;
  useEffect(() => { setShownCount(60); }, [resetKey]);
  // The album slot holds one specific copy: the locked instance, or any owned copy.
  const copyFor = (baseId: string): OwnedCard | undefined => {
    const lockedId = albumLocks[baseId];
    if (lockedId) return owned.find((card) => card.instanceId === lockedId);
    return owned.find((card) => card.id === baseId);
  };
  const coachResults = category === 'coach'
    ? COACHES.filter((coach) => matchesSearch(coach) && (filter !== 'missing' || !ownedCoachIds.has(coach.id)))
    : [];
  const visibleTotal = category === 'coach'
    ? filter === 'locked' ? visibleLockedCoachRows.length : coachResults.length
    : filter === 'locked' ? visibleLockedCards.length : term ? matchingTotal : (filter === 'missing' ? missingCount : total);
  const hasMore = shownCount < visibleTotal;
  const loadMore = (): void => setShownCount((current) => Math.min(visibleTotal, current + 60));
  const showAll = (): void => setShownCount(visibleTotal);
  let budget = shownCount;
  return <div className="catalog-view">
    <div className="catalog-search">
      <div className="search-box">
        <Search size={15} />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('Search player name or team...')}
          aria-label={t('Search player name or team...')}
        />
      </div>
      {query && <button type="button" className="catalog-search-clear" onClick={() => setQuery('')} aria-label={t('Clear search')}><X size={13} /> {t('Clear search')}</button>}
    </div>
    <div className="catalog-note"><Gem size={15} /> {t('Owned cards are shown in full color. Locked cards reveal their tier and player details once collected.')}{lockedCount > 0 && <strong className="catalog-note-album">🔒 {lockedCount} {t('IN ALBUM')}</strong>}</div>
    <div className="catalog-filters">
      <div className="pill-row catalog-category-filters" role="group" aria-label={t('Catalog category')}>
        <button type="button" className={`filter-pill ${category === 'male' ? 'active' : ''}`} onClick={() => { setCategory('male'); setFilter('all'); }}>{t('Male')} <span>{maleCount.toLocaleString()}</span></button>
        <button type="button" className={`filter-pill ${category === 'female' ? 'active' : ''}`} onClick={() => { setCategory('female'); setFilter('all'); }}>{t('Female')} <span>{femaleCount.toLocaleString()}</span></button>
        <button type="button" className={`filter-pill ${category === 'coach' ? 'active' : ''}`} onClick={() => { setCategory('coach'); setFilter('all'); }}>{t('Coach')} <span>{COACHES.length.toLocaleString()}</span></button>
      </div>
      <button type="button" className={`filter-pill ${filter === 'locked' ? 'active' : ''}`} onClick={() => setFilter('locked')}>🔒 {t('Locked')} <span>{lockedCount}</span></button>
      <button type="button" className={`filter-pill ${filter === 'missing' ? 'active' : ''}`} onClick={() => setFilter('missing')}>{t('Missing')} <span>{missingCount.toLocaleString()}</span></button>
    </div>
    <div className="catalog-progress"><span>{t('SHOWING')} {Math.min(shownCount, visibleTotal).toLocaleString()} / {visibleTotal.toLocaleString()} {t('PLAYERS')}</span><div><i style={{ width: `${visibleTotal ? (Math.min(shownCount, visibleTotal) / visibleTotal) * 100 : 0}%` }} /></div></div>
    <section className="album-milestones" aria-label={t('Album Collection Milestones')}>
      <div className="catalog-team-sets-head">
        <div><div className="eyebrow orange">{t('ALBUM COLLECTION MILESTONES')}</div><h3>{t('Album Milestones')}</h3></div>
        <span>{albumCards.toLocaleString()} / {ALBUM_TOTAL_CARDS.toLocaleString()} {t('album cards')}</span>
      </div>
      <div className="album-milestone-grid">{ALBUM_MILESTONES.map((milestone) => {
        const claimed = albumMilestoneClaims.includes(milestone.target);
        const unlocked = albumCards >= milestone.target;
        const pct = Math.min(100, Math.round((albumCards / milestone.target) * 100));
        return <div key={milestone.target} className={`album-milestone ${claimed ? 'claimed' : unlocked ? 'ready' : ''}`}>
          <div className="album-milestone-head"><strong>{milestone.target.toLocaleString()}</strong><span>{claimed ? <><Check size={12} /> {t('Claimed')}</> : `${albumCards.toLocaleString()}/${milestone.target.toLocaleString()}`}</span></div>
          <div className="album-milestone-bar"><i style={{ width: `${pct}%` }} /></div>
          <small><Coins size={11} /> +{milestone.coins.toLocaleString()} {t('coins')}{milestone.pack ? ` · 1× ${t(milestone.pack === 'legend' ? 'Legend Pack' : 'Prime Pack')}` : ''}{milestone.title ? ` · ${GRAND_COLLECTOR_TITLE}` : ''}</small>
          <button type="button" className={claimed ? 'album-milestone-done' : 'album-milestone-claim'} disabled={!unlocked || claimed} onClick={() => onClaimAlbumMilestone(milestone.target)}>{claimed ? <><Check size={12} /> {t('Claimed')}</> : unlocked ? <><Gift size={12} /> {t('Claim reward')}</> : <><Lock size={12} /> {t('Locked')}</>}</button>
        </div>;
      })}</div>
    </section>
    {/* The Locked pill is the only place the vault is listed: no duplicate shelf on All. */}
    {filter === 'locked' && category !== 'coach' && visibleLockedCards.length > 0 && <section className="catalog-section catalog-locked-grid">
      <div className="catalog-grid">{visibleLockedCards.map((card) => <div className="catalog-item" key={`album-${card.instanceId}`}>
        <FutCard card={card} compact isNew={newCardIds.includes(card.instanceId)} onClick={() => onInspect(card)} />
        <div className="catalog-status album"><LockKeyhole size={12} /> {t('IN ALBUM')} · {t('tap to unlock')}</div>
      </div>)}</div>
    </section>}
    {filter === 'locked' && category === 'coach' && visibleLockedCoachRows.length > 0 && <section className="catalog-section">
      <div className="catalog-heading"><div><div className="eyebrow orange">{t('COACH CATALOG')}</div><h3>{t('Head Coaches')} · {visibleLockedCoachRows.length}</h3></div><span>{lockedCount} {t('IN ALBUM')}</span></div>
      <div className="catalog-grid coach-missing-grid">{visibleLockedCoachRows.map(({ coach, ownedCoach }) => <div className="catalog-item" key={ownedCoach.instanceId ?? ownedCoach.id}>
        <CoachCollectibleCard coach={coach} compact onClick={() => onInspectCoach(ownedCoach)} />
        <div className="coach-missing-caption"><strong>{coach.name}</strong><small><CountryFlag code={coach.country} /> {coach.team}</small></div>
        <div className="catalog-status album"><LockKeyhole size={12} /> {t('IN ALBUM')} · {t('tap to unlock')}</div>
      </div>)}</div>
    </section>}
    {filter !== 'locked' && category === 'coach' && coachResults.length > 0 && <section className="catalog-section">
      <div className="catalog-heading"><div><div className="eyebrow orange">{t('COACH CATALOG')}</div><h3>{t('Head Coaches')} · {coachResults.length}</h3></div><span>{ownedCount} / {COACHES.length} {t('collected')}</span></div>
      <div className="catalog-grid coach-missing-grid">{coachResults.slice(0, Math.max(0, shownCount)).map((coach) => {
        const ownedCoach = ownedCoaches.find((item) => item.id === coach.id);
        return <div className="catalog-item" key={coach.id}>
          <CoachCollectibleCard coach={coach} compact locked={!ownedCoach} onClick={ownedCoach ? () => onInspectCoach(ownedCoach) : undefined} />
          <div className="coach-missing-caption"><strong>{coach.name}</strong><small><CountryFlag code={coach.country} /> {coach.team}</small></div>
          <div className={`catalog-status ${ownedCoach ? 'owned' : ''}`}>{ownedCoach ? <><BadgeCheck size={12} /> {t('Collected')}</> : <><LockKeyhole size={12} /> {t('Not packed')}</>}</div>
        </div>;
      })}</div>
    </section>}
    {filter !== 'locked' && category !== 'coach' && catalogTiers.flatMap((tag) => tag.name === 'OTW' && category === 'male' ? [{ ...tag, name: 'MAJOR MVP', color: '#f0cf76', major: true }, { ...tag, major: false }] : [{ ...tag, major: false }]).map((tag) => {
      const tierPool = tag.major
        ? majorPool
        : activePool.filter((card) => !isMajorMvpCard(card) && cardTagFor(card.ovr).name === tag.name);
      const visiblePool = (filter === 'missing' ? tierPool.filter((card) => !ownedIds.has(card.id)) : tierPool).filter(matchesSearch);
      const tierSlice = visiblePool.slice(0, Math.max(0, budget));
      budget -= visiblePool.length;
      if (!tierSlice.length) return null;
      return <section className="catalog-section" key={tag.major ? 'major-mvp' : tag.name}>
        <div className="catalog-heading"><div><div className="eyebrow" style={{ color: tag.color }}>{tag.major ? 'MAJOR MVP' : t(tag.name)}</div><h3>{tag.major ? 'MAJOR MVP' : t(tag.name)}</h3></div><span>{tierPool.filter((card) => ownedIds.has(card.id)).length} / {tierPool.length} {t('collected')}</span></div>
        <div className="catalog-grid">{tierSlice.map((card) => {
          const copy = copyFor(card.id);
          const ownedCopy = Boolean(copy);
          const locked = Boolean(albumLocks[card.id]);
          const fresh = newCardIds.some((id) => ownedCopy && id.endsWith(`-${card.id}`));
          const oneOfOne = tag.name === '1 of 1' || isOneOfOneCard(card);
          const oneOfOnePuller = oneOfOne ? oneOfOnePullers?.get(card.id) : undefined;
          // A 1 OF 1 claimed by another manager is visible in full color with
          // its puller name; only an unclaimed copy stays locked.
          const claimedByOther = Boolean(oneOfOnePuller) && !ownedCopy;
          return <div className="catalog-item" key={card.id}>
            <FutCard card={tag.major && copy ? copy : card} compact locked={!ownedCopy && !claimedByOther} isNew={fresh} onClick={copy ? () => onInspect(copy) : undefined} />
            {!claimedByOther && <div className={`catalog-status ${locked ? 'album' : ownedCopy ? 'owned' : ''}`}>{locked ? <><LockKeyhole size={12} /> {t('IN ALBUM')} · {t('tap to unlock')}</> : ownedCopy ? <><BadgeCheck size={12} /> {t('Collected')}</> : <><LockKeyhole size={12} /> {t('Not packed')}</>}</div>}
            {oneOfOnePuller && <div className="catalog-puller-caption"><span>Pulled by {oneOfOnePuller.puller}</span>{oneOfOnePuller.clubName && <small>{oneOfOnePuller.clubName}</small>}</div>}
          </div>;
        })}</div>
      </section>;
    })}
    {filter === 'locked' && (category === 'coach' ? visibleLockedCoachRows.length === 0 : visibleLockedCards.length === 0) && <div className="empty-club"><LockKeyhole size={32} /><h3>{t(term ? 'No players matched your search' : 'No locked album cards')}</h3><p>{t(term ? 'Try another player name, club or country.' : 'Lock a card from My Owned Cards to start the vault.')}</p></div>}
    {filter !== 'locked' && term && matchingTotal === 0 && <div className="empty-club"><Search size={32} /><h3>{t('No players matched your search')}</h3><p>{t('Try another player name, club or country.')}</p></div>}
    {filter !== 'locked' && matchingTotal > 0 && (hasMore ? <div className="catalog-more-actions">
      <button className="catalog-show-more" onClick={loadMore}><Plus size={14} /> {t('Show More')} <span>+60</span></button>
      <button className="catalog-show-more catalog-show-all" onClick={showAll}>{t('Show All')} <span>{visibleTotal.toLocaleString()}</span></button>
    </div> : <div className="catalog-show-more catalog-show-more-empty"><Check size={14} /> {t('All cards loaded')}</div>)}
  </div>;
}

function TeamsPanel({ albumLocks, albumBonusClubs, albumCoachBonusClubs, ownedCoaches, badge, onEquip }: { albumLocks: AlbumLocks; albumBonusClubs: string[]; albumCoachBonusClubs: string[]; ownedCoaches: CoachCard[]; badge?: string; onEquip: (team?: string) => void }) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'progress' | 'complete' | 'claimed'>('all');
  const rows = CLUB_GROUPS.map((club) => {
    const coach = clubHeadCoach(club.name);
    const haveCoach = Boolean(coach && ownedCoaches.some((item) => item.id === coach.id));
    return {
      name: club.name,
      players: club.players,
      have: club.players.filter((player) => Boolean(albumLocks[player.id])).length,
      crestUnlocked: albumBonusClubs.includes(club.name)
        || (club.players.length >= CLUB_COMPLETION_TARGET && club.players.every((player) => Boolean(albumLocks[player.id]))),
      coach,
      haveCoach,
      coachClaimed: albumCoachBonusClubs.includes(club.name),
    };
  });
  const completed = rows.filter((row) => row.have === CLUB_COMPLETION_TARGET).length;
  const sixCompleted = rows.filter((row) => row.have === CLUB_COMPLETION_TARGET && row.haveCoach).length;
  const unlockedCrests = rows.filter((row) => row.crestUnlocked).length;
  const term = query.trim().toLowerCase();
  const teamSets = rows.map((row) => {
    const total = CLUB_COMPLETION_TARGET + (row.haveCoach ? 1 : 0);
    const ownedInSet = row.have + (row.haveCoach ? 1 : 0);
    return { name: row.name, haveCoach: row.haveCoach, ownedInSet, total };
  })
    .filter((row) => row.ownedInSet > 0 && (!term || row.name.toLowerCase().includes(term)))
    .sort((left, right) => right.ownedInSet - left.ownedInSet || left.name.localeCompare(right.name));
  const shown = rows.filter((row) => {
    if (term && !row.name.toLowerCase().includes(term)) return false;
    if (filter === 'progress') return row.have > 0 && row.have < CLUB_COMPLETION_TARGET;
    if (filter === 'complete') return row.have === CLUB_COMPLETION_TARGET;
    if (filter === 'claimed') return row.crestUnlocked;
    return true;
  });
  return <div className="teams-view">
    <div className="teams-summary">
      <div className="teams-stat"><span>{t('CLUBS COMPLETED')}</span><strong>{completed}<small>/{rows.length}</small></strong></div>
      <div className="teams-stat"><span>{t('CRESTS UNLOCKED')}</span><strong>{unlockedCrests}<small>/{rows.length}</small></strong></div>
      <div className="teams-stat"><span>{t('6/6 + COACH')}</span><strong>{sixCompleted}<small>/{rows.length}</small></strong></div>
      <div className="teams-reward-note"><Gift size={18} /><div><strong>{t('Album 5/5 + 6/6 rewards')}</strong><p>{t('Lock all five players in the Album for')} <b>+1,500 {t('Coins')}</b> {t('and the club crest. Add the head coach for')} <b>+1,000 {t('Coins')} + 1× {t('Prime Pack')}</b>.</p></div></div>
      {badge && <div className="teams-equipped"><span className="team-emblem crest-large"><ClubCrest seed={badge} size={30} /></span><div><span>{t('EQUIPPED BADGE')}</span><strong>{badge}</strong></div><button onClick={() => onEquip(undefined)}>{t('Remove')}</button></div>}
    </div>
    <div className="club-toolbar">
      <div className="search-box"><Search size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('Search club...')} /></div>
      <div className="pill-row">
        {([['all', t('All clubs')], ['progress', t('In progress')], ['complete', t('Completed')], ['claimed', t('Crests')]] as Array<['all' | 'progress' | 'complete' | 'claimed', string]>).map(([id, label]) => <button key={id} className={`filter-pill ${filter === id ? 'active' : ''}`} onClick={() => setFilter(id)}>{label}<span>{id === 'all' ? rows.length : id === 'progress' ? rows.filter((row) => row.have > 0 && row.have < CLUB_COMPLETION_TARGET).length : id === 'complete' ? completed : unlockedCrests}</span></button>)}
      </div>
    </div>
    {teamSets.length > 0 && <section className="catalog-team-sets">
      <div className="catalog-team-sets-head">
        <div><div className="eyebrow orange">{t('ALBUM TEAM SETS')} · 5/5</div><h3>{t('Team Set Completion')}</h3></div>
        <span>{teamSets.filter((row) => row.ownedInSet === row.total).length} {t('completed')} · +{ALBUM_TEAM_COIN_BONUS.toLocaleString()} {t('coins each')}</span>
      </div>
      <div className="catalog-team-grid">{teamSets.map((row) => {
        const complete = row.ownedInSet === row.total;
        return <div key={row.name} className={`catalog-team-chip ${complete ? 'complete' : ''}`}>
          <ClubCrest seed={row.name} size={20} />
          <div><strong>{row.name}</strong><span className="catalog-team-dots">{Array.from({ length: row.total }, (_, index) => <i key={index} className={index < row.ownedInSet ? 'on' : ''} />)}</span><small>{row.ownedInSet}/{row.total} {t('locked')}{complete && albumBonusClubs.includes(row.name) ? ` · +${ALBUM_TEAM_COIN_BONUS.toLocaleString()} ${t('paid')}` : ''}</small></div>
          {complete && <span className="catalog-team-crown">★ {row.ownedInSet}/{row.total}<br />{t('COMPLETE')}</span>}
        </div>;
      })}</div>
    </section>}
    {shown.length ? <div className="teams-grid">{shown.map((row) => {
      const setTotal = CLUB_COMPLETION_TARGET + (row.haveCoach ? 1 : 0);
      const setOwned = row.have + (row.haveCoach ? 1 : 0);
      return (
      <div key={row.name} className={`team-card ${row.have === CLUB_COMPLETION_TARGET ? 'complete' : ''} ${row.crestUnlocked ? 'claimed' : ''} ${badge === row.name ? 'equipped' : ''}`}>
        <div className="team-card-head">
          <span className="team-emblem"><ClubCrest seed={row.name} size={28} /></span>
          <div className="team-card-title"><strong>{row.name}</strong><small>{setOwned}/{setTotal} {t('in album')}</small></div>
          {row.crestUnlocked && <BadgeCheck size={16} className="team-check" />}
        </div>
        <div className="team-progress"><i style={{ width: `${(setOwned / setTotal) * 100}%` }} /></div>
        <ul className="team-roster">{row.players.map((player) => { const have = Boolean(albumLocks[player.id]); return (
          <li key={player.id} className={have ? 'owned' : ''}><span>{have ? player.name : t('Not owned')}</span><small>{t(roleLabel(player.role))} · {player.ovr}</small>{have ? <BadgeCheck size={12} /> : <Lock size={12} />}</li>); })}
          {row.coach && <li className={row.haveCoach ? 'owned coach' : 'coach'}><span>🎧 {row.haveCoach ? row.coach.name : t('Not owned')}</span><small>{row.haveCoach ? `${t('HEAD COACH')} · ${row.coachClaimed ? t('6/6 PAID') : t('6/6 BONUS')}` : t('COACH · NOT OWNED')}</small>{row.haveCoach ? <BadgeCheck size={12} /> : <Lock size={12} />}</li>}
        </ul>
        {row.have === CLUB_COMPLETION_TARGET ? (row.crestUnlocked
          ? <button className={`team-claim ${badge === row.name ? 'equipped' : ''}`} onClick={() => onEquip(badge === row.name ? undefined : row.name)}>{badge === row.name ? <><BadgeCheck size={13} /> {t('Crest equipped · remove')}</> : <><Shield size={13} /> {t('Equip official crest')}</>}</button>
          : <button className="team-claim ready" disabled><Gift size={13} /> {t('Crest unlocking...')}</button>)
          : <div className="team-claim locked"><Lock size={12} /> {CLUB_COMPLETION_TARGET - row.have} {t('player')} {t('missing')}</div>}
      </div>
      );
    })}</div> : <div className="empty-club"><Box size={32} /><h3>{t('No clubs match')}</h3><p>{t('Try another search or filter to find your next five-man roster.')}</p></div>}
  </div>;
}

const BOT_MARKET_CLUBS = CLUB_GROUPS.slice(0, 48).map((club) => club.name);
/**
 * AI БОТ price bands. A bot listing must sit inside its OVR band — never above
 * the ceiling and never below the floor. Mythic, Wonderkid, OTW and 1 of 1
 * cards are exclusive to real managers: bots may never list them.
 */
/**
 * A bot listing uses the same economy band as a human listing for that OVR, so
 * a bot can never ask 3–6× the price a manager is allowed to charge.
 */
const aiBotPriceBand = (ovr: number): { floor: number; ceiling: number } => {
  const band = economyBandForOvr(ovr);
  return { floor: band.min, ceiling: band.max };
};
/** Random price inside the band; stronger cards trend toward the ceiling. */
const aiBotPrice = (ovr: number): number => {
  const { floor, ceiling } = aiBotPriceBand(ovr);
  const ratio = Math.min(1, Math.max(0, (ovr - 40) / 55));
  const price = floor + (ceiling - floor) * (0.3 + ratio * 0.35 + Math.random() * 0.2);
  return Math.min(ceiling, Math.max(floor, Math.round(price / 50) * 50));
};
const AI_BOT_EXCLUSIVE_RARITIES = new Set(['Mythic', 'Wonderkid', 'OTW', '1 of 1']);
const AI_BOT_ALLOWED_TIERS = new Set(['Common', 'Uncommon', 'Rare', 'Legendary', 'Epic']);
/**
 * A bot may only list a plain card: Common/Uncommon/Rare/Legendary/Epic OVR,
 * no serial, no 1 of 1 and nothing in the 90+ band.
 */
const isStandardBotCard = (snapshot: unknown): boolean => {
  if (!snapshot || typeof snapshot !== 'object') return false;
  const card = snapshot as Record<string, unknown>;
  const tier = String(card.tier ?? '');
  const ovr = Math.round(Number(card.ovr) || 0);
  return AI_BOT_ALLOWED_TIERS.has(tier)
    && ovr >= 42 && ovr <= 89
    && !card.oneOfOne
    && !card.serial
    && !card.era
    && !AI_BOT_EXCLUSIVE_RARITIES.has(String(card.rarity ?? ''));
};
const standardBotPlayers = (): PlayerCard[] => database.filter((card) => isStandardBotCard(card));
const isStandardBotListing = (listing: MarketListing): boolean => {
  const coach = coachFromSnapshot(listing.card);
  if (coach) {
    if (coach.ovr < 42 || coach.ovr > 89) return false;
  } else if (!isStandardBotCard(listing.card)) return false;
  const ovr = coach ? coach.ovr : Math.round(Number((listing.card as { ovr?: number }).ovr) || 0);
  const { floor, ceiling } = aiBotPriceBand(ovr);
  return listing.price >= floor && listing.price <= ceiling;
};
const createBotCoachListing = (): MarketListing => {
  const coachPool = ELITE_COACHES.filter((coach) => coach.ovr >= 42 && coach.ovr <= 89);
  const coach = coachPool[Math.floor(Math.random() * coachPool.length)] ?? ELITE_COACHES[0];
  return {
    id: `bot-coach-${randomId()}-${randomId()}`,
    sellerId: `bot:${randomId()}`,
    sellerClub: BOT_MARKET_CLUBS[Math.floor(Math.random() * BOT_MARKET_CLUBS.length)] ?? 'AI Manager FC',
    cardId: coach.id,
    card: coachSnapshot(coach),
    price: aiBotPrice(coach.ovr),
    status: 'open',
    buyerId: null,
    claimed: false,
    createdAt: Date.now() - Math.floor(Math.random() * 36_000_000),
  };
};
const createBotListing = (): MarketListing => {
  if (Math.random() < 0.18) return createBotCoachListing();
  const pool = standardBotPlayers();
  if (!pool.length) return createBotCoachListing();
  const card = pool[Math.floor(Math.random() * pool.length)];
  return {
    id: `bot-listing-${randomId()}-${randomId()}`,
    sellerId: `bot:${randomId()}`,
    sellerClub: BOT_MARKET_CLUBS[Math.floor(Math.random() * BOT_MARKET_CLUBS.length)] ?? 'AI Manager FC',
    cardId: card.id,
    card: { ...card, level: 1, xp: 0 },
    price: aiBotPrice(card.ovr),
    status: 'open',
    buyerId: null,
    claimed: false,
    createdAt: Date.now() - Math.floor(Math.random() * 36_000_000),
  };
};

const BOT_MARKET_KEY = 'cs2-market-bot-rotation-v6';
const BOT_MARKET_MS = 5 * 60 * 1000;
const BOT_MARKET_SIZE = 10;
type BotMarketRotation = { at: number; listings: MarketListing[] };
const freshBotMarket = (): BotMarketRotation => {
  const listings = Array.from({ length: BOT_MARKET_SIZE }, createBotListing);
  // Guarantee at least one collectible coach in every bot rotation.
  if (!listings.some((listing) => coachFromSnapshot(listing.card))) listings[0] = createBotCoachListing();
  return { at: Date.now(), listings };
};
const readBotMarket = (): BotMarketRotation => {
  try {
    const raw = localStorage.getItem(BOT_MARKET_KEY);
    if (raw) {
      const saved = JSON.parse(raw) as Partial<BotMarketRotation>;
      const at = Number(saved.at);
      const listings = Array.isArray(saved.listings) ? saved.listings.filter((item): item is MarketListing => Boolean(item
        && typeof item.id === 'string'
        && item.status === 'open'
        && isStandardBotListing(item))) : [];
      if (Number.isFinite(at) && Date.now() < at + BOT_MARKET_MS && listings.length) return { at, listings: listings.slice(0, BOT_MARKET_SIZE) };
    }
  } catch { /* storage unavailable: rotate in memory */ }
  return freshBotMarket();
};

function MarketLockedPage({ managerXp }: { managerXp: number }) {
  const { t } = useI18n();
  const level = managerLevel(managerXp);
  const xpToNext = Math.max(0, levelFloorXp(MARKET_MIN_LEVEL) - Math.max(0, managerXp));
  return <><PageTitle eyebrow="TRANSFERS" title="Market" />
    <section className="market-locked-panel">
      <span className="market-locked-icon" aria-hidden="true">🔒</span>
      <div className="eyebrow orange">{t('MANAGER LEVEL 6 REQUIRED')}</div>
      <h3>{t('Market unlocks at Manager Level 6')}</h3>
      <div className="market-locked-stats">
        <span>{t('Current level')} <b>LV {level} / {MARKET_MIN_LEVEL}</b></span>
        <span>{t('XP to next level')} <b>{xpToNext.toLocaleString()} XP</b></span>
      </div>
    </section>
  </>;
}

function MarketPage({ userId, coins, owned, ownedCoaches, coachCard, squad, saved = [], savedCoaches = [], quickSellPct = 0, onList, onListCoach, onBuy, onCancel, onClaim }: { userId: string | null; coins: number; owned: OwnedCard[]; ownedCoaches: CoachCard[]; coachCard: string; squad: Record<Role, string>; saved?: MarketListing[]; savedCoaches?: string[]; quickSellPct?: number; onList: (card: OwnedCard, price: number) => Promise<boolean>; onListCoach: (coach: CoachCard, price: number) => Promise<boolean>; onBuy: (listing: MarketListing) => Promise<boolean>; onCancel: (listing: MarketListing) => Promise<boolean>; onClaim: (listing: MarketListing) => Promise<boolean> }) {
  const { t } = useI18n();
  const [tab, setTab] = useState<'browse' | 'sell' | 'mine'>('browse');
  const [shop, setShop] = useState<MarketListing[]>([]);
  const [mine, setMine] = useState<MarketListing[]>([]);
  const [botRotation, setBotRotation] = useState<BotMarketRotation>(readBotMarket);
  const [marketNow, setMarketNow] = useState(() => Date.now());
  const bots = botRotation.listings;
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<'All' | 'AWPer' | 'IGL' | 'Entry' | 'Rifler' | 'Support' | 'COACH'>('All');
  const [rarityFilter, setRarityFilter] = useState<CardTagName | 'All'>('All');
  const [priceSort, setPriceSort] = useState<'newest' | 'price-low' | 'price-high' | 'ovr-high'>('newest');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [sellTarget, setSellTarget] = useState<OwnedCard | null>(null);
  const [coachSellTarget, setCoachSellTarget] = useState<CoachCard | null>(null);
  const [inspect, setInspect] = useState<InspectCard | null>(null);
  const [coachInspect, setCoachInspect] = useState<CoachCard | null>(null);
  const [price, setPrice] = useState('750');
  const [buying, setBuying] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const inSquad = new Set(Object.values(squad).filter(Boolean));
  // Listings delivered by broadcast are kept for the session, so a table read
  // blocked by RLS cannot erase a listing the seller or a rival just saw live.
  const liveRef = useRef<Map<string, MarketListing>>(new Map());
  // Latest claim handler, so the live-sale payout never resubscribes the channel.
  const claimRef = useRef(onClaim);
  claimRef.current = onClaim;
  const reload = useCallback(async () => {
    if (!userId) { setShop([]); setMine([]); return; }
    setBusy(true);
    const [open, own, savedFeed] = await Promise.all([fetchOpenListings(), fetchMyListings(userId), fetchSavedListings()]);
    const remoteIds = new Set([...open, ...own].map((listing) => listing.id));
    const cutoff = Date.now() - 30 * 60 * 1000;
    const liveOnly = [...liveRef.current.values()].filter((listing) => !remoteIds.has(listing.id) && listing.status === 'open' && listing.createdAt > cutoff);
    // Listings mirrored in save_data survive a missing market_listings table and
    // a page reload, so "My listings" never loses a card the manager just listed.
    const savedMine = saved.filter((listing) => !remoteIds.has(listing.id));
    const byId = new Map<string, MarketListing>();
    [...own, ...liveOnly.filter((listing) => listing.sellerId === userId), ...savedMine].forEach((listing) => {
      if (listing && !byId.has(listing.id)) byId.set(listing.id, listing);
    });
    // Shared table rows + broadcast listings + save_data fallback listings
    // (the last group is what makes the market work without the SQL table).
    const shopById = new Map<string, MarketListing>();
    [...open, ...savedFeed, ...liveOnly].forEach((listing) => {
      if (!listing || listing.sellerId === userId || listing.status !== 'open') return;
      if (!shopById.has(listing.id)) shopById.set(listing.id, listing);
    });
    setShop([...shopById.values()]);
    setMine([...byId.values()].sort((a, b) => b.createdAt - a.createdAt));
    setBusy(false);
  }, [userId, saved]);
  useEffect(() => { void reload(); }, [reload, tab]);
  useEffect(() => {
    if (!userId) return;
    const timer = window.setInterval(() => { void reload(); }, 20_000);
    return () => window.clearInterval(timer);
  }, [reload, userId]);
  // Live listing events: a new listing, a sale or a cancel shows up on every
  // open market tab without waiting for the next table refresh.
  useEffect(() => {
    if (!userId) return;
    return subscribeMarket((event: MarketEvent) => {
      const { type, listing } = event;
      if (type === 'created') {
        liveRef.current.set(listing.id, listing);
        if (listing.sellerId === userId) setMine((current) => current.some((item) => item.id === listing.id) ? current : [listing, ...current]);
        else setShop((current) => current.some((item) => item.id === listing.id) ? current : [listing, ...current]);
        return;
      }
      liveRef.current.delete(listing.id);
      if (type === 'cancelled') {
        setShop((current) => current.filter((item) => item.id !== listing.id));
        setMine((current) => current.filter((item) => item.id !== listing.id));
        return;
      }
      setShop((current) => current.filter((item) => item.id !== listing.id));
      setMine((current) => listing.sellerId === userId
        ? (current.some((item) => item.id === listing.id)
          ? current.map((item) => item.id === listing.id ? { ...item, ...listing } : item)
          : [listing, ...current])
        : current.filter((item) => item.id !== listing.id));
      // Live sale: the seller's net payout lands instantly instead of waiting
      // for a manual claim. A second tab fails the guarded update safely.
      if (listing.sellerId === userId && !listing.claimed) void claimRef.current(listing);
    });
  }, [userId]);
  useEffect(() => {
    try { localStorage.setItem(BOT_MARKET_KEY, JSON.stringify(botRotation)); } catch { /* storage unavailable */ }
  }, [botRotation]);
  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = Date.now();
      setMarketNow(now);
      setBotRotation((current) => now >= current.at + BOT_MARKET_MS ? freshBotMarket() : current);
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);
  const botRemaining = Math.max(0, botRotation.at + BOT_MARKET_MS - marketNow);
  const botCountdown = clockCountdown(botRemaining);
  const term = query.trim().toLowerCase();
  const listingOvr = (listing: MarketListing): number => {
    const coach = coachFromSnapshot(listing.card);
    return coach ? coach.ovr : Math.round(Number((listing.card as { ovr?: number }).ovr) || 0);
  };
  const matchesListing = (listing: MarketListing): boolean => {
    const card = listing.card as { name?: string; team?: string; role?: string; tier?: string };
    const isCoachListing = Boolean(coachFromSnapshot(listing.card));
    if (term && !`${card.name ?? ''} ${card.team ?? ''} ${listing.sellerClub}`.toLowerCase().includes(term)) return false;
    if (roleFilter === 'COACH') {
      if (!isCoachListing) return false;
    } else if (roleFilter !== 'All') {
      if (isCoachListing) return false;
      const wanted = roleFilter === 'Support' ? 'Lurker' : roleFilter;
      if (String(card.role ?? 'Rifler') !== wanted) return false;
    }
    if (rarityFilter !== 'All' && cardTagForCard({ ovr: Number((card as { ovr?: number }).ovr) || 40, oneOfOne: (card as { oneOfOne?: boolean }).oneOfOne, serial: (card as { serial?: string }).serial }).name !== rarityFilter) return false;
    return true;
  };
  const sortListings = (a: MarketListing, b: MarketListing): number => priceSort === 'price-low' ? a.price - b.price : priceSort === 'price-high' ? b.price - a.price : priceSort === 'ovr-high' ? (listingOvr(b) - listingOvr(a) || b.createdAt - a.createdAt) : b.createdAt - a.createdAt;
  const liveListings = shop.filter(matchesListing).sort(sortListings);
  // The live board is one shared view: the manager's own open listings sit
  // beside every rival listing, so a card listed a second ago (mine or a
  // rival's) shows up as a full card without switching tabs.
  const ownListings = mine.filter((listing) => listing.status === 'open' && matchesListing(listing)).sort(sortListings);
  const liveBoard = [...ownListings, ...liveListings];
  const botListings = bots.filter(matchesListing).sort(sortListings);
  const listed = [...liveBoard, ...botListings];
  const claimable = mine.filter((listing) => listing.status === 'sold' && !listing.claimed);
  const submitListing = async (): Promise<void> => {
    if (!sellTarget) return;
    // Stay inside the quick-sell band even if the typed value drifts.
    const band = marketPriceBand(sellTarget, quickSellPct);
    const value = Math.max(band.min, Math.min(band.max, Math.floor(Number(price) || 0)));
    const ok = await onList(sellTarget, value);
    if (ok) { setSellTarget(null); setPrice(''); setTab('mine'); void reload(); }
  };
  const submitCoachListing = async (): Promise<void> => {
    if (!coachSellTarget) return;
    const value = Math.max(1, Math.min(999999, Math.floor(Number(price) || 0)));
    const ok = await onListCoach(coachSellTarget, value);
    if (ok) { setCoachSellTarget(null); setPrice(''); setTab('mine'); void reload(); }
  };
  const spareCoaches = ownedCoaches.filter((coach) => coach.instanceId !== coachCard && !savedCoaches.includes(coach.instanceId ?? ''));
  const sellBand = sellTarget ? marketPriceBand(sellTarget, quickSellPct) : null;
  const runBuy = async (listing: MarketListing): Promise<void> => {
    if (buying) return;
    setBuying(listing.id);
    try {
      const ok = await onBuy(listing);
      if (ok) {
        if (listing.sellerId.startsWith('bot:')) setBotRotation((current) => {
          const listings = current.listings.filter((item) => item.id !== listing.id);
          while (listings.length < BOT_MARKET_SIZE) listings.push(createBotListing());
          return { ...current, listings };
        });
        void reload();
      }
    } finally {
      setBuying(null);
    }
  };
  const runCancel = async (listing: MarketListing): Promise<void> => { const ok = await onCancel(listing); setNote(ok ? t('Listing cancelled and card returned.') : t('Could not cancel this listing.')); if (ok) void reload(); };
  const runClaim = async (listing: MarketListing): Promise<void> => { const ok = await onClaim(listing); setNote(ok ? t('Payout added to your coins.') : t('Payout already claimed.')); if (ok) void reload(); };
  const renderListing = (listing: MarketListing, own = false) => {
    const coach = coachFromSnapshot(listing.card);
    if (coach) {
      const affordable = coins >= listing.price;
      const botListing = listing.sellerId.startsWith('bot:');
      const ownedLabel = ownedCoaches.some((item) => item.id === coach.id) ? t('OWNED') : null;
      return <div className={`market-card market-listing coach-market-listing ${ownedLabel ? 'is-owned' : ''}`} key={listing.id}>
        <div className="market-card-visual"><CoachCollectibleCard coach={coach} compact onClick={() => setCoachInspect(coach)} />
          {own && <span className="market-own-badge">{t('YOUR LISTING')}</span>}
          {ownedLabel && <span className="market-owned-badge"><BadgeCheck size={11} /> {ownedLabel}</span>}
          {botListing && <span className="market-ai-badge floating">{t('AI BOT')}</span>}
        </div>
        <div className="market-listing-line"><span>{t(forOvr(coach.ovr).name)} · COACH</span><b>OVR {coach.ovr}</b></div>
        <div className="market-seller"><span>{t('SELLER')}</span><strong>{listing.sellerClub}</strong></div>
        <div className="market-price"><Coins size={15} /><strong>{listing.price.toLocaleString()}</strong><span>{t('coins')}</span></div>
        {own
          ? <button className="league-ghost" onClick={(event) => { event.stopPropagation(); void runCancel(listing); }}>{t('Cancel Listing')}</button>
          : <button className="primary-button" disabled={!affordable || Boolean(ownedLabel) || buying === listing.id} onClick={(event) => { event.stopPropagation(); void runBuy(listing); }}>{ownedLabel ? t('Already in your club') : buying === listing.id ? t('Buying...') : affordable ? t('Buy now') : t('Not enough coins')}</button>}
      </div>;
    }
    const card = listing.card as { name?: string; team?: string; tier?: string; role?: string; ovr?: number; level?: number };
    const name = typeof card.name === 'string' ? card.name : t('Unknown player');
    const ovr = Math.min(99, Math.round(Number(card.ovr) || 0));
    const affordable = coins >= listing.price;
    const botListing = listing.sellerId.startsWith('bot:');
    const inspectCard = toInspectCard(listing.card);
    const cardKey = listing.cardId || (typeof (card as { id?: string }).id === 'string' ? String((card as { id?: string }).id) : '');
    const copies = owned.filter((item) => item.id === cardKey);
    const ownedLabel = copies.length ? (copies.some((item) => inSquad.has(item.instanceId)) ? t('IN CLUB') : t('OWNED')) : null;
    const openCard = (): void => { const next = toInspectCard(listing.card); if (next) setInspect(next); };
    return <div className={`market-card market-listing ${ownedLabel ? 'is-owned' : ''}`} key={listing.id} role="button" tabIndex={0} onClick={openCard} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openCard(); } }}>
      <div className="market-card-visual">
        {inspectCard ? <FutCard card={inspectCard} compact baseOvr /> : <div className="market-card-placeholder">{name}</div>}
        {own && <span className="market-own-badge">{t('YOUR LISTING')}</span>}
        {ownedLabel && <span className={`market-owned-badge ${ownedLabel === 'IN CLUB' ? 'in-club' : ''}`}><BadgeCheck size={11} /> {ownedLabel}</span>}
        {botListing && <span className="market-ai-badge floating">{t('AI BOT')}</span>}
      </div>
      <div className="market-listing-line"><span>{t(inspectCard ? cardTagForCard({ ...inspectCard, ovr }).name : forOvr(ovr).name)} · {t(roleLabel(card.role === 'Lurker' ? 'Support' : String(card.role ?? 'Rifler')))}</span><b>OVR {ovr}</b></div>
      <div className="market-seller"><span>{t('SELLER')}</span><strong>{listing.sellerClub}</strong></div>
      <div className="market-price"><Coins size={15} /><strong>{listing.price.toLocaleString()}</strong><span>{t('coins')}</span></div>
      {own
        ? <button className="league-ghost" onClick={(event) => { event.stopPropagation(); void runCancel(listing); }}>{t('Cancel Listing')}</button>
        : <button className="primary-button" disabled={!affordable || Boolean(ownedLabel) || buying === listing.id} onClick={(event) => { event.stopPropagation(); void runBuy(listing); }}>{ownedLabel ? t('Already in your club') : buying === listing.id ? t('Buying...') : affordable ? t('Buy now') : t('Not enough coins')}</button>}
    </div>;
  };
  return <><PageTitle eyebrow="TRANSFERS" title="Market"  action={<div className="page-title-actions"><span className="market-refresh-badge"><Timer size={12} /> {t('Refreshes in')} <b>{botCountdown}</b></span><div className="club-tabs"><button className={tab === 'browse' ? 'active' : ''} onClick={() => setTab('browse')}>{t('Browse')} <span>{listed.length}</span></button><button className={tab === 'sell' ? 'active' : ''} onClick={() => setTab('sell')}>{t('Sell a card')} <span>{owned.length + spareCoaches.length}</span></button><button className={tab === 'mine' ? 'active' : ''} onClick={() => setTab('mine')}>{t('My listings')} <span>{mine.length}</span></button></div></div>} />
    {!userId && <div className="market-offline market-offline-banner"><Globe size={21} /><div><h3>{t('AI market preview')}</h3><p>{t('Bot managers are keeping 10 listings live. Connect Supabase to sell your own cards and trade with real managers.')}</p></div></div>}
    {tab === 'browse' ? <>
      <div className="market-toolbar">
        <div className="market-toolbar-top">
          <div className="search-box"><Search size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('Search player, club or seller...')} /></div>
          <button className="league-ghost" onClick={() => void reload()} disabled={busy}>{busy ? t('Refreshing...') : t('Refresh')}</button>
        </div>
        <button type="button" className="market-filter-toggle" aria-expanded={filtersOpen} onClick={() => setFiltersOpen((open) => !open)}>
          🔍 {t('Filters')} <span>{filtersOpen ? '▲' : '▼'}</span>
        </button>
        <div className={`market-filter-row ${filtersOpen ? 'is-open' : ''}`}>
          <div className="market-filter-group"><span>{t('ROLE')}</span><div className="pill-row">{(['All', 'AWPer', 'IGL', 'Entry', 'Rifler', 'Support', 'COACH'] as const).map((role) => <button key={role} className={`filter-pill ${roleFilter === role ? 'active' : ''}`} onClick={() => setRoleFilter(role)}>{role === 'All' ? t('All') : role === 'COACH' ? t('COACH') : t(roleLabel(role))}</button>)}</div></div>
          <div className="market-filter-group"><span>{t('RARITY')}</span><div className="pill-row"><button className={`filter-pill ${rarityFilter === 'All' ? 'active' : ''}`} onClick={() => setRarityFilter('All')}>{t('All')}</button>{CARD_TAG_FILTER_ORDER.map((tag) => <button key={tag.name} className={`filter-pill is-tag ${rarityFilter === tag.name ? 'active' : ''}`} style={{ '--tag-color': tag.color } as React.CSSProperties} onClick={() => setRarityFilter(tag.name)}>{t(tag.name)}</button>)}</div></div>
          <div className="market-filter-group"><span>{t('PRICE')}</span><div className="pill-row"><button className={`filter-pill ${priceSort === 'newest' ? 'active' : ''}`} onClick={() => setPriceSort('newest')}>{t('Newest')}</button><button className={`filter-pill ${priceSort === 'price-low' ? 'active' : ''}`} onClick={() => setPriceSort('price-low')}>{t('Price ↑')}</button><button className={`filter-pill ${priceSort === 'price-high' ? 'active' : ''}`} onClick={() => setPriceSort('price-high')}>{t('Price ↓')}</button><button className={`filter-pill ${priceSort === 'ovr-high' ? 'active' : ''}`} onClick={() => setPriceSort('ovr-high')}>{t('OVR ↓')}</button></div></div>
          <small className="market-result-count">{listed.length} {t('listings')} · {bots.length} {t('AI managed')}</small>
        </div>
      </div>
      {liveBoard.length > 0 && <section className="market-live-section">
        <div className="market-live-head"><div><div className="eyebrow orange"><i className="market-live-dot" /> {t('LIVE PLAYER LISTINGS')}</div><h3>{t('Real manager listings')}</h3><p>{t('Buying a live listing transfers the exact card to your club and closes the listing.')}</p></div><span className="market-live-count">{liveBoard.length}</span></div>
        <div className="market-grid">{liveBoard.map((listing) => renderListing(listing, listing.sellerId === userId))}</div>
      </section>}
      {userId && liveBoard.length === 0 && <div className="market-live-empty"><div><div className="eyebrow orange">{t('LIVE PLAYER LISTINGS')}</div><h3>{t('No real listings yet')}</h3><p>{t('List a surplus card to appear here for other real managers.')}</p></div></div>}
      <div className="section-row market-ai-heading"><div><div className="eyebrow">{t('AI FALLBACK LISTINGS')}</div><h3>{t('AI fallback inventory')}</h3></div></div>
      {botListings.length ? <div className="market-grid">{botListings.map((listing) => renderListing(listing))}</div> : <div className="empty-club"><Tag size={32} /><h3>{busy ? t('Loading listings...') : t('No cards on the market')}</h3><p>{query || roleFilter !== 'All' || rarityFilter !== 'All' ? t('No listing matches those filters.') : t('Be the first: list a surplus card from the Sell tab.')}</p></div>}
    </> : tab === 'sell' ? <>
      {coachSellTarget ? <div className="market-sell-panel">
        <div className="market-card-top"><span className="team-emblem"><ClubCrest seed={coachSellTarget.name} size={28} /></span><div><strong>{coachSellTarget.name}</strong><small>{t(coachTierFor(coachSellTarget.ovr))} · COACH · OVR {coachSellTarget.ovr} · +{coachSellTarget.chemBonus} {t('CHEM')}</small></div></div>
        <label className="market-price-input"><span>{t('Your price (coins) · Suggested')} {coachMarketPrice(coachSellTarget).toLocaleString()}</span><input type="number" min={1} max={999999} value={price} onChange={(event) => setPrice(event.target.value)} /></label>
        <div className="market-payout"><span>{t('You receive')}</span><strong>{marketPayout(Math.max(0, Math.floor(Number(price) || 0))).toLocaleString()} {t('coins')}</strong><small>{Math.round(MARKET_TAX * 100)}% {t('market tax')} · {t('Coach listings sell exactly like cards.')}</small></div>
        <div className="confirm-actions"><button className="league-ghost" onClick={() => setCoachSellTarget(null)}>{t('Back')}</button><button className="primary-button" onClick={() => void submitCoachListing()} disabled={!Number(price)}><Tag size={14} /> {t('List on market')}</button></div>
      </div> : sellTarget ? <div className="market-sell-panel">
        <div className="market-card-top"><span className="team-emblem"><ClubCrest seed={sellTarget.team} size={28} /></span><div><strong>{sellTarget.name}</strong><small>{t(sellTarget.tier)} · {t(roleLabel(sellTarget.role))} · OVR {sellTarget.ovr}{sellTarget.level > 1 ? ` · ${t('Lvl')} ${sellTarget.level}` : ''}</small></div></div>
        <label className="market-price-input"><span>{t('Your price (coins)')} · {t('Min')} {sellBand?.min.toLocaleString()} · {t('Max')} {sellBand?.max.toLocaleString()}</span><input type="number" min={sellBand?.min ?? 1} max={sellBand?.max ?? 999999} value={price} onChange={(event) => setPrice(event.target.value)} />{sellBand && <small>{t('Suggested')} {sellBand.suggestedMin.toLocaleString()}–{sellBand.suggestedMax.toLocaleString()} {t('coins')} · {t('Quick Sell')} {sellBand.quickSell.toLocaleString()}</small>}</label>
        <div className="market-payout"><span>{t('You receive')}</span><strong>{marketPayout(Math.max(0, Math.floor(Number(price) || 0))).toLocaleString()} {t('coins')}</strong><small>{Math.round(MARKET_TAX * 100)}% {t('market tax')} · {Math.max(0, Math.floor(Number(price) || 0)).toLocaleString()} − {Math.max(0, Math.floor(Number(price) || 0) - marketPayout(Math.max(0, Math.floor(Number(price) || 0)))).toLocaleString()}</small></div>
        <div className="confirm-actions"><button className="league-ghost" onClick={() => setSellTarget(null)}>{t('Back')}</button><button className="primary-button" onClick={() => void submitListing()} disabled={!Number(price)}><Tag size={14} /> {t('List on market')}</button></div>
      </div> : owned.length ? <div className="market-grid">{owned.map((card) => {
        const starting = inSquad.has(card.instanceId);
        return <div className={`market-card market-listing ${starting ? 'in-squad' : ''}`} key={card.instanceId} role="button" tabIndex={0} onClick={() => setInspect(card)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setInspect(card); } }}>
          <div className="market-card-visual"><FutCard card={card} compact baseOvr />{starting && <span className="market-owned-badge in-club"><BadgeCheck size={11} /> {t('IN CLUB')}</span>}</div>
          <div className="market-listing-line"><span>{t(forOvr(card.ovr).name)} · {t(roleLabel(card.role))}</span><b>OVR {card.ovr}</b></div>
          <div className="market-seller"><span>{t('QUICK SELL VALUE')}</span><strong>{quickSellValue(card, quickSellPct).toLocaleString()}</strong></div>
          <button className="primary-button" disabled={starting} onClick={(event) => { event.stopPropagation(); setSellTarget(card); setPrice(String(marketPriceFor(card, quickSellPct))); }}>{starting ? t('In your squad') : t('Choose price')}</button>
        </div>;
      })}</div> : spareCoaches.length ? null : <div className="empty-club"><Box size={32} /><h3>{t('No cards to sell')}</h3><p>{t('Open a pack or complete a league day to find surplus players.')}</p></div>}
      {spareCoaches.length > 0 && <>
        <div className="section-row coach-club-heading"><div><div className="eyebrow">{t('HEAD COACHES')}</div><h3>{t('Sell a coach')} · {spareCoaches.length}</h3></div></div>
        <div className="market-grid">{spareCoaches.map((coach) => {
          const equipped = coach.instanceId === coachCard;
          return <div className={`market-card market-listing coach-market-listing ${equipped ? 'is-owned' : ''}`} key={coach.instanceId ?? coach.id}>
            <div className="market-card-visual"><CoachCollectibleCard coach={coach} compact onClick={() => setCoachInspect(coach)} />
              {equipped && <span className="market-owned-badge"><BadgeCheck size={11} /> {t('EQUIPPED')}</span>}
            </div>
            <div className="market-listing-line"><span>{t(forOvr(coach.ovr).name)} · COACH</span><b>OVR {coach.ovr}</b></div>
            <div className="market-seller"><span>{t('QUICK SELL VALUE')}</span><strong>{coachQuickSellValue(coach).toLocaleString()}</strong></div>
            <button className="primary-button" disabled={equipped} onClick={() => { setCoachSellTarget(coach); setPrice(String(coachMarketPrice(coach))); }}>{equipped ? t('Unequip to sell') : t('Choose price')}</button>
          </div>;
        })}</div>
      </>}
    </> : <>
      {note && <div className="market-note">{note}</div>}
      {claimable.length > 0 && <div className="market-claims">{claimable.map((listing) => { const card = listing.card as { name?: string }; return <div className="market-claim-row" key={listing.id}><div><strong>{t('Sale')} · {typeof card.name === 'string' ? card.name : t('Card')}</strong><small>{t('Sold for')} {listing.price.toLocaleString()} {t('coins')}</small></div><button className="primary-button" onClick={() => void runClaim(listing)}><Coins size={13} /> {t('Claim')} {marketPayout(listing.price).toLocaleString()}</button></div>; })}</div>}
      {mine.length ? <div className="market-list">{mine.map((listing) => {
        const card = listing.card as { name?: string; team?: string; ovr?: number; oneOfOne?: boolean; serial?: string };
        const listingTag = cardTagForCard({ ovr: Number(card.ovr) || 40, oneOfOne: Boolean(card.oneOfOne), serial: card.serial });
        return <div className="market-list-row" key={listing.id}>
          <div className="market-card-top"><span className="team-emblem"><ClubCrest seed={String(card.team ?? '')} size={28} /></span><div><strong>{typeof card.name === 'string' ? card.name : t('Card')}</strong><small>{t(listingTag.name)} · OVR {Number(card.ovr) || 0}</small></div></div>
          <span className={`market-status ${listing.status}`}>{listing.status === 'sold' ? (listing.claimed ? t('Paid out') : t('Sold · payout ready')) : t('Live')}</span>
          <strong className="market-list-price">{listing.price.toLocaleString()}</strong>
          {listing.status === 'open' ? <button className="league-ghost" onClick={() => void runCancel(listing)}>{t('Cancel Listing')}</button> : listing.claimed ? <span className="market-muted">{t('Settled')}</span> : <button className="primary-button" onClick={() => void runClaim(listing)}>{t('Claim')} {marketPayout(listing.price).toLocaleString()}</button>}
        </div>;
      })}</div> : <div className="empty-club"><Tag size={32} /><h3>{busy ? t('Loading your listings...') : t('No listings yet')}</h3><p>{t('Cards you put up for sale appear here with their status and payout.')}</p></div>}
    </>}
    {inspect && <CardInspectModal card={inspect} onClose={() => setInspect(null)} />}
    {coachInspect && <CoachInspectModal coach={coachInspect} onClose={() => setCoachInspect(null)} />}
  </>;
}

function PreMatchTactics({ tactic, onChange }: { tactic: Tactic; onChange: (tactic: Tactic) => void }) {
  const { t } = useI18n();
  return <div className="prematch-tactics">
    <div className="prematch-tactics-head"><span className="eyebrow orange">⚔️ {t('PRE-MATCH TACTICS')}</span><small>{t(STANCE_BONUS[tactic])}</small></div>
    <div className="tactic-options">{TACTICS.map((item) => <button key={item} className={`tactic-option ${item === tactic ? 'active' : ''}`} onClick={() => onChange(item)}><span className="tactic-radio" /><b>{t(item)}</b><small>{t(STANCE_BONUS[item])}</small></button>)}</div>
    <div className="tactic-counter">🤺 {t('Rock-paper-scissors')}: <b>{t(tactic)}</b> ▸ {t(STANCE_COUNTERS[tactic])} · +3% {t('radar duel edge when countered.')}</div>
  </div>;
}

const CREST_COLORS = ['#f97316', '#38bdf8', '#a78bfa', '#34d399', '#fb7185', '#fbbf24', '#22d3ee', '#e879f9', '#60a5fa', '#f59e0b', '#2dd4bf', '#c084fc'];
const CLUB_BRAND_COLORS: Array<[RegExp, string]> = [
  [/natus vincere|navi/i, '#facc15'], [/faze/i, '#e11d48'], [/g2/i, '#dc2626'], [/vitality/i, '#facc15'],
  [/spirit/i, '#eab308'], [/mouz|mousesports/i, '#dc2626'], [/astralis/i, '#dc2626'], [/team liquid|liquid/i, '#2563eb'],
  [/heroic/i, '#22c55e'], [/ninjas in pyjamas|\bnip\b/i, '#16a34a'], [/complexity|col\b/i, '#1d4ed8'],
  [/fnatic/i, '#f97316'], [/virtus\.? ?pro|vp\b/i, '#f97316'], [/cloud9/i, '#38bdf8'], [/mibr/i, '#facc15'],
  [/pain/i, '#22c55e'], [/imperial/i, '#1d4ed8'], [/furia/i, '#22c55e'], [/black ?yellow/i, '#facc15'],
  [/the mongolz|mongolz/i, '#dc2626'], [/big\b/i, '#1d4ed8'], [/ence/i, '#facc15'], [/og\b/i, '#0ea5e9'],
  [/north/i, '#38bdf8'], [/optic/i, '#0f172a'], [/renegades/i, '#f59e0b'], [/tyloo/i, '#dc2626'],
];

/** Deterministic geometric crest, using the real club brand colour when known. */
function ClubCrest({ seed, size = 22 }: { seed: string; size?: number }) {
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) hash = (hash * 31 + seed.charCodeAt(index)) >>> 0;
  const color = CLUB_BRAND_COLORS.find(([pattern]) => pattern.test(seed))?.[1] ?? CREST_COLORS[hash % CREST_COLORS.length];
  const shape = hash % 4;
  return <span className="club-crest" style={{ '--crest-color': color, width: size, height: size } as React.CSSProperties} aria-hidden="true">
    <svg viewBox="0 0 32 32">
      <path className="crest-shell" d="M16 2.5l11.5 4.4V17c0 6.6-4.9 10.9-11.5 13.4C9.4 27.9 4.5 23.6 4.5 17V6.9z" />
      {shape === 0 && <path className="crest-mark" d="M16 8.5l6.5 3.8v5.4L16 21.5l-6.5-3.8v-5.4z" />}
      {shape === 1 && <path className="crest-mark" d="M9.5 21l6.5-12 6.5 12h-4.2L16 15.6 13.7 21z" />}
      {shape === 2 && <path className="crest-mark" d="M11 10.5h10l-2.2 4.4 2.2 4.4H11l2.2-4.4z" />}
      {shape === 3 && <path className="crest-mark" d="M16 7l3 6.4 7 .8-5.2 4.7 1.5 6.9-6.3-3.6-6.3 3.6 1.5-6.9L6 14.2l7-.8z" />}
    </svg>
  </span>;
}

function LeagueStandings({ teams, division, divisionName, zone, teamName, emblem, accent, managerTitle, onTeam, onDivision, loading }: { teams: LeagueTeam[]; division: number; divisionName: string; zone: string; teamName: string; emblem?: EmblemId; accent?: string; managerTitle?: string; onTeam: (team: LeagueTeam) => void; onDivision?: (division: number) => void; loading?: boolean }) {
  const { t } = useI18n();
  const relegateFrom = 14;
  const lastDivision = divisions.length - 1;
  return <div className="standings-card">
    <div className="standings-head"><div><div className="eyebrow orange">{t('LEAGUE STANDINGS · 16 TEAMS')}</div><h3>{divisionName} · {zone}</h3></div><div className="standings-head-actions"><span>{t('Click any club to scout its roster · FORM = last 5')}</span>{onDivision && <div className="division-switch standings-division-switch"><button type="button" onClick={() => onDivision(Math.max(0, division - 1))} disabled={division <= 0} aria-label={t('Previous division')}>◀</button><span><b>{division + 1}</b><small>/ {lastDivision + 1}</small></span><button type="button" onClick={() => onDivision(Math.min(lastDivision, division + 1))} disabled={division >= lastDivision} aria-label={t('Next division')}>▶</button></div>}</div></div>
    <div className="league-table standings-table">
      <div className="league-table-head"><span>#</span><span>{t('TEAM')}</span><span>{t('FORM')}</span><span>{t('W/L')}</span><span>{t('RD')}</span><span>{t('PTS')}</span></div>
      {teams.map((team, index) => {
        const rank = index + 1;
        const promote = rank <= 3;
        const relegate = division > 0 && rank >= relegateFrom;
        const form = formForTeam(team);
        return <button
          type="button"
          key={team.id}
          className={`league-row league-row-button ${team.id === 'user' ? 'is-user' : 'is-bot'} ${promote ? 'promotion' : ''} ${relegate ? 'relegation' : ''}`}
          onClick={() => onTeam(team)}
          aria-label={`${t('Scout')} ${team.id === 'user' ? clubLabel(teamName) : team.name}`}
        >
          <span className="league-rank">{rank}</span>
          <span className="league-club">
            {team.id === 'user' ? <TeamEmblem emblem={emblem} accent={accent} size={18} /> : <ClubCrest seed={team.id || team.name} size={22} />}
            <b>{team.id === 'user' ? clubLabel(teamName) : team.name}</b>
            {team.id === 'user' ? <i>{t('YOU')}</i> : <em className={`seat-badge ${teamKind(team) === 'bot' ? 'bot' : 'player'}`}>{teamKind(team) === 'bot' ? t('BOT') : t('PLAYER')}</em>}
            <small>{team.manager ? `${team.manager} · ` : teamKind(team) === 'bot' ? `${t('AI club')} · ` : `${t('Real manager')} · `}OVR {team.ovr}{team.id === 'user' && managerTitle && <> · <em className="manager-title-badge">🏅 {t(managerTitle)}</em></>}</small>
          </span>
          <span className="league-form">{form.length ? form.map((entry, entryIndex) => <i key={`${entry}-${entryIndex}`} className={entry === 'W' ? 'w' : entry === 'D' ? 'd' : 'l'}>{entry}</i>) : <em>—</em>}</span>
          <span>{team.wins}/{team.losses}</span>
          <span>{team.roundDiff > 0 ? `+${team.roundDiff}` : team.roundDiff}</span>
          <strong>{team.points}</strong>
        </button>;
      })}
      {!teams.length && loading && <div className="division-empty">{t('Syncing the canonical league table…')}</div>}
    </div>
    <div className="standings-legend">
      <span className="promotion">{t('1–3 PROMOTE')}</span>
      {division > 0 ? <span className="relegation">{t('14–16 RELEGATE')}</span> : <span className="floor">{t('DIVISION 1 · NO RELEGATION')}</span>}
    </div>
  </div>;
}
function ArenaPage({ managerTitle, managerName, displayOvr, userId, serverDivision, teamRating, chemistry, perks, league, setLeague, onWin, onMvpBonus, squad, scrimWins, scrimsPlayed, onScrimmage, onCareerMatch, recentForm, matchHistory, ecosystem, teamName, emblem, accent, liveSlotRef, tactic, setTactic, coachTactical, onTrade, lastMatchReport, onSaveMatchReport }: { managerTitle?: string; managerName?: string; displayOvr?: number; teamRating: number; chemistry: number; perks: Perk[]; teamName: string; emblem?: EmblemId; accent?: string; league: LeagueState; setLeague: (next: LeagueState) => void;       onWin: (reward: number, xp: number, message?: string, reason?: CoinReason, ref?: string) => void; onMvpBonus: (amount: number) => void; squad: Duelist[]; scrimWins: number; onScrimmage: (won: boolean, asScrim?: boolean, opponentId?: string) => void;   onCareerMatch: (won: boolean, map: RadarMapId, score: { us: number; them: number }, opponent: string, board?: MatchScoreboard, asScrim?: boolean, draw?: boolean) => void; recentForm: MatchForm[]; matchHistory: SavedMatchReport[]; scrimsPlayed: number; ecosystem: EcoTeam[]; userId: string | null; liveSlotRef: { current: number | null }; tactic: Tactic; setTactic: (tactic: Tactic) => void; coachTactical: number; onTrade: (target: TradeTarget) => void; lastMatchReport: SavedMatchReport | null; onSaveMatchReport: (report: SavedMatchReport) => void; serverDivision?: number | null }) {
  const { t } = useI18n();
  // A refresh in the middle of a live map resumes exactly that map.
  const restoredLive = useMemo<LiveMatchSnapshot | null>(() => readLiveMatch(userId), [userId]);
  // A finished map keeps its result screen across a refresh; only "Return to
  // Arena" clears it and lets a new fixture start.
  const restoredResult = useMemo<LiveResultSnapshot | null>(() => (restoredLive ? null : readLiveResult(userId)), [userId, restoredLive]);
  const [finished, setFinished] = useState<LiveResultSnapshot | null>(restoredResult);
  const [opponentId, setOpponentId] = useState(restoredLive?.opponentId ?? 'tier2');
  const [opponentStance, setOpponentStance] = useState<Tactic>(restoredLive?.opponentStance ?? 'Balanced');
  // Shared seeded MR12 plan for league/challenge: both managers derive the same
  // rounds from matchId + season + locked lineups, so the final score cannot split.
  const [matchPlan, setMatchPlan] = useState<MatchPlan | null>(restoredLive?.matchPlan ?? restoredResult?.matchPlan ?? null);
  const [replayError, setReplayError] = useState('');
  const [live, setLive] = useState(Boolean(restoredLive));
  const [paused, setPaused] = useState(restoredLive?.paused ?? false);
  const [speed, setSpeed] = useState(2);
  const [round, setRound] = useState(restoredResult?.round ?? restoredLive?.round ?? 1);
  const [score, setScore] = useState(restoredResult?.score ?? restoredLive?.score ?? { us: 0, them: 0 });
  const [feed, setFeed] = useState<FeedLine[]>(() => [{ text: t('R1 [Freeze] Both teams are ready. Choose your pace.') }]);
  const [alive, setAlive] = useState(restoredResult?.alive ?? restoredLive?.alive ?? { us: 5, them: 5 });
  const [result, setResult] = useState<'win' | 'loss' | 'draw' | null>(restoredResult?.outcome ?? null);
  const [resultNote, setResultNote] = useState(restoredResult?.resultNote ?? '');
  const restoredKind = restoredLive?.kind ?? restoredResult?.kind;
  const [leagueLive, setLeagueLive] = useState(restoredKind === 'league');
  const [scrimLive, setScrimLive] = useState(restoredKind === 'scrim');
  const [scrimOpen, setScrimOpen] = useState(false);
  const [scrimOpponent, setScrimOpponent] = useState<{ id: string; name: string; ovr: number; reward: number; color: string; ecoName: string } | null>(restoredLive?.scrimOpponent ?? null);
  // Live friendly challenge launched from a rival club's squad preview.
  const [challengeLive, setChallengeLive] = useState(restoredKind === 'challenge');
  const [challengeOpponent, setChallengeOpponent] = useState<ChallengeManager | null>(restoredLive?.challengeOpponent ?? null);
  const [dayResult, setDayResult] = useState<LeagueDayResult | null>(null);
  const [now, setNow] = useState(() => Date.now());
    const [showTopClubs, setShowTopClubs] = useState(false);
  const [showSchedule, setShowSchedule] = useState(false);
  const [browseDivision, setBrowseDivision] = useState<number | null>(null);
  // The main standings table can browse every division; the local club stays
  // in its own room while rival divisions are read live from Supabase.
  const [standingsDivision, setStandingsDivision] = useState(league.division);
  const [divisionOnline, setDivisionOnline] = useState<Record<number, LeagueTeam[]>>({});
  const [managerTeamDivision, setManagerTeamDivision] = useState(league.division);
  const [scoutTeam, setScoutTeam] = useState<{ team: EcoTeam; standing?: LeagueTeam } | null>(null);
  const [managerTeam, setManagerTeam] = useState<LeagueTeam | null>(null);
  const [challengeOpen, setChallengeOpen] = useState(false);
  const [challengeRulesOpen, setChallengeRulesOpen] = useState(false);
  const [challengeTerm, setChallengeTerm] = useState('');
  const [challengeResults, setChallengeResults] = useState<ChallengeManager[] | null>(null);
  const [challengeBusy, setChallengeBusy] = useState(false);
  const [challengeSeries, setChallengeSeries] = useState<{ opponent: ChallengeManager; rounds: Array<{ round: number; usWon: boolean; usAlive: number; themAlive: number; mvp: string }>; us: number; them: number; practice?: boolean } | null>(null);
  const [scoreboard, setScoreboard] = useState<MatchScoreboard | null>(restoredResult?.board ?? null);
  const [radarMap, setRadarMap] = useState<RadarMapId>(restoredResult?.radarMap ?? restoredLive?.radarMap ?? pickRadarMap(0));
  const [highlight, setHighlight] = useState<MatchHighlight>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const settledRef = useRef(false);
  // One live radar fixture at a time: blocks a second beginMatch from a stale
  // auto-slot effect or a double tap while the first match is still running.
  const matchLockRef = useRef(Boolean(restoredLive));
  // The canonical fixture this live league map is playing, snapshotted at kick-off:
  // a clock that advances while the map is on screen must not swap the fixture
  // whose score is about to be locked.
  const liveFixtureRef = useRef<{ ownClubId: string; rivalClubId: string; weAreHome: boolean; division?: number; dayKey?: string; season?: number } | null>(restoredLive?.fixture ?? null);
  // A friend series started after the daily friendly cap: the match is practice,
  // so its finish must not pay coins, Manager XP, card XP or MY PRO XP.
  const challengePracticeRef = useRef(Boolean(restoredLive?.challengePractice));
  // Live radar Best-of-3 series started from the Challenge window: each map is
  // played on the radar and the series ends at two map wins.
  const challengeBo3Ref = useRef<ChallengeBo3Series | null>(restoredLive?.challengeBo3 ?? null);
  const zoneIndex = league.zone ?? 0;
  const zoneCount = league.zoneCount ?? 1;
  // Every 16-club division promotes exactly its top three clubs.
  const promoteCount = promotionSlots(league.division, 1);
  const humanCount = league.teams.filter((team) => teamKind(team) !== 'bot').length;
  const slotStartRef = useRef<number | null>(restoredLive?.kind === 'league' ? restoredLive.slotStart ?? null : null);

  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, []);
  useEffect(() => () => { if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current); }, []);

  const economy = economyForRound(round);
  // MR12 halftime: rounds 1-12 are CT, 13+ are T. In a synced manager-vs-manager
  // fixture the home club owns CT first, so both clients render the same side
  // assignment instead of mirroring "my team" as CT on each screen.
  const firstHalfCt = round <= 12;
  const ourSide: 'ct' | 't' = matchPlan && (leagueLive || challengeLive)
    ? (matchPlan.weAreHome === firstHalfCt ? 'ct' : 't')
    : (firstHalfCt ? 'ct' : 't');
  // Friendly opponents play their real eco roster (against `ecoName`), so the
  // OVR badge comes from that club's actual five-man average.
  const quickOpponentOvr = (ecoName: string): number => {
    const team = ecosystem.find((entry) => entry.name === ecoName);
    return team ? teamAvgOvr(team) : 0;
  };
  const quickOpponents = [
    { id: 'tier2', name: 'Tier 2 Mix', ovr: quickOpponentOvr('MIBR'), reward: 500, color: 'bronze', ecoName: 'MIBR' },
    { id: 'g2', name: 'G2', ovr: quickOpponentOvr('G2 Esports'), reward: 750, color: 'gold', ecoName: 'G2 Esports' },
    { id: 'faze', name: 'FaZe', ovr: quickOpponentOvr('FaZe Clan'), reward: 1000, color: 'gold', ecoName: 'FaZe Clan' },
    { id: 'vitality', name: 'Vitality', ovr: quickOpponentOvr('Team Vitality'), reward: 1600, color: 'star', ecoName: 'Team Vitality' },
    { id: 'spirit', name: 'Spirit', ovr: quickOpponentOvr('Team Spirit'), reward: 2000, color: 'star', ecoName: 'Team Spirit' },
  ];
  const division = divisions[league.division];
  // Canonical shared standings: every manager reads the same rows the standings
  // service persists, so two clients can never show different tables.
  const [sharedStandings, setSharedStandings] = useState<Record<number, LeagueTeam[]>>({});
  const sharedSyncRef = useRef('');
  // The division's canonical rows as Supabase returned them (with `clubId`),
  // readable by the match closures: a live result is locked against the exact
  // `league_standings.club_id` each club is recorded under. `readDivisionTables`
  // reads this club's division first, so index 0 is always its own table.
  const canonicalRowsRef = useRef<SharedStanding[]>([]);
  // The day's recorded `league_rounds` rows for this division. Rounds 16–24
  // rank the 16 clubs from every real recorded result before the slot.
  const [divisionFixtures, setDivisionFixtures] = useState<{ dayKey: string; division: number; rows: LockedFixture[] }>({ dayKey: '', division: -1, rows: [] });
  // Every seat in the live room is stamped with the same season round, so the
  // table can never mix a 3/0 BOT with a 1/0 manager who just joined.
  const ownLineup: OwnLineup | undefined = squad.length
    ? { lineup: squad.map((player) => ({ ...player })), chemistry, coachTactical }
    : undefined;
  const recordedDayKey = league.dayKey ?? leagueDayKey();
  const recordedFixtures = divisionFixtures.dayKey === recordedDayKey && divisionFixtures.division === league.division
    ? divisionFixtures.rows
    : [];
  const pairs = leagueSlotPairs(league, ownLineup, teamRating, recordedFixtures);
  const leagueOpponentId = pairs.find((pair) => pair.includes('user'))?.find((id) => id !== 'user');
  const localOpponentTeam = league.teams.find((team) => team.id === leagueOpponentId);
  /**
   * The fixture the canonical table actually plays this :30.
   *
   * The shared table is built from `divisionSeats` (canonical club ids), so its
   * round-robin pairing is not the local room's pairing. Playing the local
   * room's opponent recorded the result against a club the shared table never
   * paired us with — which is why a watched 13–9 could be missing from the
   * standings while the engine's own score sat in its place. The live match now
   * plays the canonical pair, and `finish` freezes its score into
   * `league_rounds` before the hourly pass can.
   */
  // During the live :30–:40 window the canonical round is the hour on the
  // clock, not the locally saved slot, so both clients play the same fixture
  // and seed.
  const liveSlot = liveSlotHour(now) ?? league.slot ?? 0;
  const canonicalFixture = useMemo(() => {
    const rows = canonicalRowsRef.current;
    // A division can have fewer than 16 clubs (for example 13 AI clubs + one
    // manager); its recorded rows are still the canonical table for the pair.
    if (!userId || rows.length < 2) return null;
    const ownRow = rows.find((row) => row.userId === userId);
    if (!ownRow) return null;
    const slot = liveSlot;
    const dayKey = league.dayKey ?? leagueDayKey();
    let pair: [string, string] | undefined;
    if (isTwoStageSlot(dayKey, slot)) {
      // Rounds 16–24 rank the day's 16 clubs from every recorded result
      // before the slot; the live fixture is the ranked bracket's pair for us.
      const teams: LeagueTeam[] = rows.map((row) => ({
        id: row.clubId,
        name: row.clubName,
        kind: row.userId ? 'human' : 'bot',
        ovr: row.ovr,
        played: 0, wins: 0, losses: 0, draws: 0, roundDiff: 0, points: 0,
      }));
      const recorded = divisionFixtures.dayKey === dayKey && divisionFixtures.division === league.division
        ? divisionFixtures.rows
        : [];
      // Same plan the hourly lock uses: recorded rounds stay frozen, missing
      // earlier rounds are generated, and this slot is ranked from rounds 0..slot-1.
      const plan = planLeagueRoundFixtures({
        teams,
        round: slot + 1,
        dayKey,
        division: league.division,
        season: league.season,
        existing: recorded,
      });
      const found = plan.fixtures.find((fixture) => fixture.round === slot
        && (fixture.homeId === ownRow.clubId || fixture.awayId === ownRow.clubId));
      if (found) pair = [found.homeId, found.awayId];
    } else {
      const schedule = buildSchedule(rows.map((row) => row.clubId));
      const slotPairs = schedule[slot % Math.max(1, schedule.length)] ?? [];
      pair = slotPairs.find((entry) => entry.includes(ownRow.clubId));
    }
    if (!pair) return null;
    const rivalId = pair.find((entry) => entry !== ownRow.clubId) ?? '';
    const rival = rows.find((row) => row.clubId === rivalId);
    if (!rival) return null;
    return {
      ownClubId: ownRow.clubId,
      rivalClubId: rival.clubId,
      rivalName: rival.clubName,
      rivalUserId: rival.userId,
      rivalOvr: rival.ovr,
      weAreHome: pair[0] === ownRow.clubId,
    };
  }, [userId, liveSlot, league.division, league.season, league.dayKey, sharedStandings, divisionFixtures]);
  // The canonical rival is seated read-only; the local room supplies the same
  // club's roster when it has one.
  const canonicalRival: LeagueTeam | null = canonicalFixture
    ? {
      id: canonicalFixture.rivalUserId ? `online-${canonicalFixture.rivalUserId}` : canonicalFixture.rivalClubId,
      userId: canonicalFixture.rivalUserId ?? undefined,
      name: canonicalFixture.rivalName,
      ovr: canonicalFixture.rivalOvr,
      kind: canonicalFixture.rivalUserId ? 'human' : 'bot',
      played: 0, wins: 0, losses: 0, roundDiff: 0, points: 0,
    }
    : null;
  const leagueOpponentTeam = canonicalRival ?? localOpponentTeam;
  const quickOpponent = quickOpponents.find((item) => item.id === opponentId) ?? quickOpponents[0];
  const leagueOpponent = leagueOpponentTeam ? { id: leagueOpponentTeam.id, name: leagueOpponentTeam.name, ovr: leagueOpponentTeam.ovr, reward: LEAGUE_WIN_COINS, color: 'gold' } : quickOpponent;
  const challengeMatch = challengeLive && challengeOpponent
    ? { id: challengeOpponent.userId, name: challengeOpponent.clubName, ovr: challengeOpponent.ovr, reward: 0, color: 'gold', ecoName: challengeOpponent.clubName }
    : null;
  const opponent = challengeMatch ?? (leagueLive ? leagueOpponent : scrimLive && scrimOpponent ? scrimOpponent : quickOpponent);
  // A restored result keeps the club it was played against, even if the canonical
  // table has not loaded yet or the hour moved on.
  const displayOpponent = finished
    ? { ...opponent, name: finished.opponent.name, ovr: finished.opponent.ovr, reward: finished.opponent.reward }
    : opponent;
  const seasonRound = league.slot ?? 0;
  const localTeams = sortLeague(alignDivisionTable(league.teams, seasonRound, league.dayKey ?? leagueDayKey(), league.division, league.season, undefined, undefined, league.joinRound ?? 0));
  const sharedOwn = sharedStandings[league.division];
  // The exact AI seat pool the shared table simulates, so the Global Top Clubs
  // leaderboard computes the identical division records.
  const standingsBots = useMemo(() => divisions.map((_, division) => ecoTeamsInDivision(ecosystem, division)
    .map(displayEcoTeam)
    .map((team) => ({
      id: team.id,
      name: team.name,
      ovr: team.ovr,
      // AI seats are rated by their real five cards, chemistry and coach, not
      // by a bare OVR: a fixture is the same power check a radar duel uses.
      lineup: ecoLineup(team),
      chemistry: ECO_CHEMISTRY,
      coachTactical: ecoCoachTactical(team),
    }))), [ecosystem]);
  // The signed-in club is always on the global leaderboard, even when its own
  // profile row cannot be read yet (a fresh sign-up still holds its seat here).
  const ownClubRow = userId ? {
    userId,
    clubName: clubLabel(teamName),
    managerName: managerName || 'MANAGER',
    division: league.division,
    ovr: (displayOvr && displayOvr > 0 ? displayOvr : league.teams.find((team) => team.id === 'user')?.ovr) ?? 50,
    joinRound: league.joinRound ?? 0,
    // Same effective strength the division table builds this club's seat with.
    strength: teamRating > 0 ? teamRating : (displayOvr && displayOvr > 0 ? displayOvr : league.teams.find((team) => team.id === 'user')?.ovr) ?? 50,
  } : null;
  // One canonical table only: a signed-in club renders the 16 shared rows as
  // soon as they arrive. Until then the division's own deterministic 16-club
  // room is painted immediately — the same engine, seed and seats the shared
  // rows are built from — so the League Standings is never briefly empty (that
  // empty-then-loading flash made the Arena feel slow on every visit).
  const canonicalOwn = sharedOwn && sharedOwn.length >= ZONE_SIZE ? sharedOwn : null;
  const sortedTeams = canonicalOwn ?? localTeams;
  // Follow the club's own division when promotion/relegation moves it.
  useEffect(() => { setStandingsDivision(league.division); }, [league.division]);
  // Rival divisions: pull their real managers once per visit so the browsed
  // table replaces AI seats with live clubs, records and points.
  useEffect(() => {
    if (!userId || standingsDivision === league.division) return;
    let active = true;
    const division = standingsDivision;
    void leagueService.fetchDivision(division).then(async (rows) => {
      if (!active) return;
      const seats: LeagueTeam[] = rows.map((row) => ({
        id: `online-${row.userId}`,
        userId: row.userId,
        name: row.clubName,
        manager: row.managerName,
        avatar: row.avatar,
        kind: 'human',
        ovr: row.squadOvr,
        played: row.wins + row.losses,
        wins: row.wins,
        losses: row.losses,
        roundDiff: row.roundDiff,
        points: row.points,
      }));
      // Never show the old 50 OVR placeholder for a real manager: read their
      // actual five cards + coach TACTICAL + chemistry for the browsed division.
      await Promise.all(seats.map(async (seat) => {
        if (!seat.userId) return;
        const ovr = await resolveRemoteTeamOvr(seat.userId);
        if (ovr > 0) seat.ovr = ovr;
      }));
      if (!active) return;
      setDivisionOnline((current) => ({ ...current, [division]: seats }));
    });
    return () => { active = false; };
  }, [standingsDivision, league.division, userId]);
  // Recompute all 15 divisions from the shared data once per completed :30
  // round, persist the identical rows, then read the one canonical table. A
  // division is never mixed with another: seats come from that division only.
  useEffect(() => {
    if (!userId) return;
    // `league_standings` may only hold the server's division. While the browser
    // still shows another one, neither read nor write runs: a stale room can
    // never publish a table the server does not place this club in.
    if (serverDivision !== null && league.division !== serverDivision) return;
    let active = true;
    const ownTeam = league.teams.find((team) => team.id === 'user');
    const botsByDivision = standingsBots;
    const own = ownTeam ? {
      userId,
      division: league.division,
      clubName: clubLabel(teamName),
      managerName: managerName || 'MANAGER',
      // Canonical Team OVR: five-card average + coach TACTICAL + chemistry, the
      // same number the Division Standings row shows.
      ovr: displayOvr && displayOvr > 0 ? displayOvr : ownTeam.ovr,
      // The same value the fixtures weight by when this seat publishes no five.
      // Only upcoming :30 rounds use it; played rounds stay locked.
      strength: teamRating > 0 ? teamRating : displayOvr && displayOvr > 0 ? displayOvr : ownTeam.ovr,
      // The exact five, chemistry and coach the live radar plays with, so the
      // hourly table weights this club by its cards and not by a scalar.
      lineup: squad.map((player) => ({ ...player })),
      chemistry,
      coachTactical,
      joinRound: league.joinRound ?? 0,
      wins: ownTeam.wins,
      losses: ownTeam.losses,
      draws: teamDraws(ownTeam),
      roundDiff: ownTeam.roundDiff,
      points: ownTeam.points,
    } : null;
    const divisionsToRead = [...new Set([league.division, standingsDivision])];
    /** The canonical rows on screen, one query per division. */
    const readDivisionTables = (): Promise<SharedStanding[]>[] =>
      divisionsToRead.map((division) => standingsService.fetchDivision(division, { season: league.season }));
    /**
     * Paints the rows that were just read. This must stay synchronous: the table
     * is shown from exactly what Supabase returned, and the rival OVRs are
     * resolved afterwards by `remoteRowOvr` without holding the first paint back.
     */
    const applyTables = (tables: SharedStanding[][]): void => {
      if (!active) return;
      canonicalRowsRef.current = tables[0] ?? [];
      const resolved: Record<number, LeagueTeam[]> = {};
      for (let index = 0; index < divisionsToRead.length; index += 1) {
        const rows = tables[index] ?? [];
        if (!rows.length) continue;
        resolved[divisionsToRead[index]] = rows.map((row) => standingToLeagueTeam(row, userId));
      }
      if (!Object.keys(resolved).length) return;
      setSharedStandings((current) => ({ ...current, ...resolved }));
    };
    const pull = (): void => {
      // The signature pins one complete recompute to a league day + round +
      // the club's own record, so the 60-second refresh does not rewrite them.
      const key = `${leagueDayKey()}|${leagueRoundsElapsed()}|s${league.season}|${league.division}|${ownTeam?.wins ?? 0}/${ownTeam?.losses ?? 0}/${ownTeam?.points ?? 0}/${Math.round(ownTeam?.ovr ?? 0)}/${Math.round(displayOvr ?? 0)}`;
      void (async () => {
        // 1. The canonical rows come first. This is the only read the table needs,
        //    so 16 clubs appear the moment Supabase answers — the season recompute
        //    below can never hold the first paint back.
        const readFixtures = async (): Promise<void> => {
          if (!active) return;
          const dayKey = leagueDayKey();
          const rows = await standingsService.fetchLockedFixtures(dayKey, league.division, league.season);
          if (!active) return;
          setDivisionFixtures({ dayKey, division: league.division, rows });
        };
        let tables = await Promise.all(readDivisionTables());
        if (tables.some((rows) => rows.length)) applyTables(tables);
        await readFixtures();
        // 2. Recompute + persist the elapsed :30 rounds only when a division is
        //    missing from the shared table or this device has not synced this
        //    signature yet. The signature is recorded even when a write fails, so
        //    a broken install cannot re-lock 15 divisions on every refresh.
        if (tables.every((rows) => rows.length >= ZONE_SIZE) && sharedSyncRef.current === key) return;
        await standingsService.syncSeasonOne({ botsByDivision, own, season: league.season });
        sharedSyncRef.current = key;
        if (!active) return;
        tables = await Promise.all(readDivisionTables());
        applyTables(tables);
        await readFixtures();
      })()
        .catch((error) => {
          console.warn('[league_standings] Could not read the canonical table.', error);
        });
    };
    pull();
    const timer = window.setInterval(pull, 60000);
    return () => { active = false; window.clearInterval(timer); };
  }, [userId, managerName, teamName, displayOvr, teamRating, league, standingsBots, standingsDivision, serverDivision]);
  const standingsTeams = standingsDivision === league.division
    ? sortedTeams
    : sharedStandings[standingsDivision]?.length
      ? sharedStandings[standingsDivision]
      // A browsed division is painted from its own deterministic 16-club room
      // right away, then swapped for the shared rows once they are read.
      : sortLeague(divisionPreviewRoom(standingsDivision, divisionOnline[standingsDivision] ?? []));
  // With the local room painted immediately this is only true for a room that
  // has not hydrated yet, so the standings no longer flash empty on a visit.
  const standingsLoading = Boolean(userId) && standingsTeams.length === 0;
  // One rating for a real manager everywhere. A standings row can come from the
  // shared table or from the local room (whose `squad_ovr` may still be the old
  // 50 placeholder), so every rival seat is re-read with the exact same live
  // five-card average + coach TACTICAL that Global Top Clubs displays.
  const [remoteRowOvr, setRemoteRowOvr] = useState<Record<string, number>>({});
  const standingsOvrKey = standingsTeams
    .filter((team) => team.userId && team.id !== 'user')
    .map((team) => `${team.userId as string}:${team.ovr}`)
    .join('|');
  useEffect(() => {
    const targets = [...new Set(standingsOvrKey.split('|').filter(Boolean).map((entry) => entry.split(':')[0]))];
    if (!targets.length) return;
    let active = true;
    void Promise.all(targets.map(async (target) => ({ userId: target, ovr: await resolveRemoteTeamOvr(target) })))
      .then((rows) => {
        if (!active) return;
        setRemoteRowOvr((current) => {
          const next = { ...current };
          let changed = false;
          rows.forEach((row) => {
            if (row.ovr > 0 && next[row.userId] !== row.ovr) {
              next[row.userId] = row.ovr;
              changed = true;
            }
          });
          return changed ? next : current;
        });
      });
    return () => { active = false; };
  }, [standingsOvrKey]);
  // Apply the resolved ratings to the rows actually rendered in FORM/W-D-L order.
  const standingsRows = standingsTeams.map((team) => {
    if (team.id === 'user') return displayOvr && displayOvr > 0 ? { ...team, ovr: displayOvr } : team;
    const resolved = team.userId ? remoteRowOvr[team.userId] : undefined;
    return resolved && resolved > 0 ? { ...team, ovr: resolved } : team;
  });
  /** Next league opponent pill opens the same roster/scouting modal as a standings row. */
  const openNextOpponent = (): void => {
    if (!leagueOpponentTeam) return;
    const eco = ecoTeamById(ecosystem, ecoIdOf(leagueOpponentTeam));
    if (eco) { setScoutTeam({ team: eco.division === 0 ? { ...eco, ovr: leagueOpponentTeam.ovr } : eco, standing: leagueOpponentTeam }); return; }
    const fallback = ecoTeamsInDivision(ecosystem, league.division).find((team) => team.name === leagueOpponentTeam.name);
    if (fallback) setScoutTeam({ team: fallback, standing: leagueOpponentTeam });
  };
  /** Standings rows open a scouting report: real managers use their cards, AI clubs their pro roster. */
  const openStandingsTeam = (team: LeagueTeam): void => {
    if (team.id === 'user') return;
    setManagerTeamDivision(standingsDivision);
    if (team.squad && team.squad.length > 0) { setManagerTeam(team); return; }
    const eco = ecoTeamById(ecosystem, ecoIdOf(team));
    if (eco) setScoutTeam({ team: eco.division === 0 ? { ...eco, ovr: team.ovr } : eco, standing: team });
    else setManagerTeam(team);
  };
  const ourRank = Math.max(1, sortedTeams.findIndex((team) => team.id === 'user') + 1);
  const seasonPrize = seasonPayout(division.reward, ourRank);
  const canPromote = league.division < divisions.length - 1;
  const promotionReward = ourRank <= promoteCount ? (canPromote ? promotionCoins(league.division + 1) : ELITE_DIVISION_BONUS) : 0;
  const seasonMonthStart = monthStartAt(now);
  const seasonMonthEnd = monthEndAt(now);
  const seasonMonthProgress = Math.min(100, Math.max(0, Math.round(((now - seasonMonthStart) / Math.max(1, seasonMonthEnd - seasonMonthStart)) * 100)));
  const opponentTeam = leagueLive ? leagueOpponentTeam : scrimLive && scrimOpponent ? league.teams.find((team) => team.id === scrimOpponent.id) : undefined;
  const opponentEco = opponentTeam
    ? ecoTeamById(ecosystem, ecoIdOf(opponentTeam))
      ?? ecosystem.find((team) => team.name === opponentTeam.name)
      ?? ecoTeamsInDivision(ecosystem, league.division).find((team) => team.name === opponentTeam.name)
    : ecosystem.find((team) => team.name === (scrimLive && scrimOpponent ? scrimOpponent.ecoName : quickOpponent.ecoName))
      ?? ecoTeamsInDivision(ecosystem, 0)[0];
  const opponentSquad = opponentTeam?.squad ?? [];
  // A challenged manager brings their real five cards onto the radar.
  const [challengeProfileRoster, setChallengeProfileRoster] = useState<{ userId: string; roster: ChallengeRosterSpot[] }>({ userId: '', roster: [] });
  const challengeProfileId = challengeOpponent?.userId ?? '';
  useEffect(() => {
    if (!challengeProfileId) { setChallengeProfileRoster({ userId: '', roster: [] }); return; }
    setChallengeProfileRoster((current) => current.userId === challengeProfileId ? current : { userId: challengeProfileId, roster: [] });
    let alive = true;
    void fetchClubPreview(challengeProfileId).then((preview) => {
      if (!alive || !preview || preview.roster.length === 0) return;
      setChallengeProfileRoster({ userId: challengeProfileId, roster: preview.roster });
      setChallengeOpponent((current) => current && current.userId === challengeProfileId
        ? { ...current, roster: preview.roster }
        : current);
      if (challengeBo3Ref.current?.opponent.userId === challengeProfileId) {
        challengeBo3Ref.current = { ...challengeBo3Ref.current, opponent: { ...challengeBo3Ref.current.opponent, roster: preview.roster } };
      }
    });
    return () => { alive = false; };
  }, [challengeProfileId]);
  const toChallengeDuelist = (spot: ChallengeRosterSpot): RadarDuelist => ({
    name: spot.name,
    role: spot.role,
    ovr: spot.ovr,
    aim: Number.isFinite(spot.aim) ? spot.aim : spot.ovr,
    rfl: Number.isFinite(spot.rfl) ? spot.rfl : spot.ovr,
    sns: Number.isFinite(spot.sns) ? spot.sns : spot.ovr,
    clt: Number.isFinite(spot.clt) ? spot.clt : spot.ovr,
  });
  const challengeRosterSource = challengeProfileRoster.userId === challengeOpponent?.userId && challengeProfileRoster.roster.length > 0
    ? challengeProfileRoster.roster
    : challengeOpponent?.roster ?? [];
  const challengeRoster: RadarDuelist[] = challengeMatch && challengeOpponent
    ? challengeRosterSource.slice(0, 5).map(toChallengeDuelist)
    : [];
  // League rows only carry the rival's userId, so fetch their published active
  // five from profiles/save_data instead of showing generic Stand-in names.
  // Fetch as soon as the fixture is known so the names are on the board when
  // the live match starts.
  const leagueRivalId = leagueOpponentTeam?.userId ?? '';
  const [leagueRivalRoster, setLeagueRivalRoster] = useState<RadarDuelist[]>([]);
  useEffect(() => {
    if (!leagueRivalId) { setLeagueRivalRoster([]); return; }
    let alive = true;
    void fetchClubPreview(leagueRivalId).then((preview) => {
      if (!alive || !preview) return;
      setLeagueRivalRoster(preview.players.slice(0, 5).map((player) => ({
        name: player.name,
        role: player.role,
        ovr: player.ovr,
        aim: player.aim,
        rfl: player.rfl,
        sns: player.sns,
        clt: player.clt,
      })));
    });
    return () => { alive = false; };
  }, [leagueRivalId]);
  const squadRoster: RadarDuelist[] = opponentSquad.slice(0, 5).map((card) => ({ name: card.name, role: card.role, ovr: card.ovr, aim: Math.min(99, card.ovr + 2), rfl: Math.min(99, card.ovr), sns: Math.min(99, card.ovr + 1), clt: Math.max(50, card.ovr - 1) }));
  const baseRoster: RadarDuelist[] = challengeRoster.length > 0
    ? challengeRoster
    : leagueRivalRoster.length > 0
      ? leagueRivalRoster
      : squadRoster.length > 0
        ? squadRoster
        : opponentEco
          ? teamRoster(opponentEco).map((player) => ({ name: player.name, role: player.role, ovr: player.ovr, aim: player.aim, rfl: player.rfl, sns: player.sns, clt: player.clt }))
          : [];
  // Always hand the radar a full five: fill from the AI roster before the
  // radar's generic "Stand-in" padding can ever appear.
  const opponentRoster: RadarDuelist[] = [...baseRoster];
  if (opponentRoster.length < 5 && opponentEco) {
    for (const player of teamRoster(opponentEco)) {
      if (opponentRoster.length >= 5) break;
      if (opponentRoster.some((entry) => entry.name === player.name)) continue;
      opponentRoster.push({ name: player.name, role: player.role, ovr: player.ovr, aim: player.aim, rfl: player.rfl, sns: player.sns, clt: player.clt });
    }
  }
  // A new (v2) stored replay carries each club's real lineup snapshot: cards,
  // coach TACTICAL and chemistry. The live radar runs those exact inputs so
  // both clients animate the match the server stored. Old v1 replays and
  // challenges keep the canonical neutral line.
  const replayMatchup = leagueLive && matchPlan?.replay ? matchPlan.replay.matchups : undefined;
  const replayLocalSide = replayMatchup && matchPlan ? (matchPlan.weAreHome ? replayMatchup.home : replayMatchup.away) : null;
  const replayOtherSide = replayMatchup && matchPlan ? (matchPlan.weAreHome ? replayMatchup.away : replayMatchup.home) : null;
  const replayDuelists = (side: typeof replayLocalSide, names: string[]): Duelist[] => side
    ? side.players.map((player, index) => ({
      name: names[index] || player.name,
      role: player.role as Duelist['role'],
      slot: player.slot as Duelist['slot'],
      ovr: player.ovr,
      aim: player.aim,
      rfl: player.rfl,
      sns: player.sns,
      clt: player.clt,
    }))
    : [];
  // The stored replay keeps neutral H1..H5 / A1..A5 slot names for AI and
  // neutral sides; show the real lineup names from the matchups, the
  // opponent's roster or the club's ecosystem five instead.
  const opponentEcoNames: string[] = opponentEco
    ? teamRoster(opponentEco).map((player) => player.name.trim()).filter((name) => name && !isPlaceholderReplayName(name))
    : [];
  // If the club's ecosystem row is still unknown, fall back to the real
  // rosters of its division instead of ever showing H1..H5 / A1..A5.
  const divisionEcoNames: string[] = leagueLive && !opponentEcoNames.length
    ? ecoTeamsInDivision(ecosystem, league.division).flatMap((team) => teamRoster(team).map((player) => player.name.trim())).filter((name) => name && !isPlaceholderReplayName(name))
    : [];
  const opponentFallbackNames = opponentEcoNames.length ? opponentEcoNames : divisionEcoNames;
  const opponentClubLabel = (leagueOpponentTeam?.name || opponent?.name || '').trim();
  const opponentRosterNames: string[] = Array.from({ length: 5 }, (_, index) => {
    const candidates = [
      replayOtherSide?.players[index]?.name ?? '',
      opponentRoster[index]?.name ?? '',
      opponentFallbackNames[index] ?? '',
    ];
    for (const candidate of candidates) {
      const trimmed = candidate.trim();
      if (trimmed && !isPlaceholderReplayName(trimmed)) return trimmed;
    }
    return opponentClubLabel ? `${opponentClubLabel} #${index + 1}` : `Stand-in ${index + 1}`;
  });
  const replayOurs: Duelist[] = replayLocalSide ? replayDuelists(replayLocalSide, squad.map((player) => player.name)) : [];
  const replayTheirs: RadarDuelist[] = replayOtherSide ? replayDuelists(replayOtherSide, opponentRosterNames) : [];
  // League human fixtures without a stored replay keep the neutral canonical
  // line; challenges always play the two clubs' real five cards and stats.
  const canonicalRosterSync = Boolean(matchPlan?.canonical && leagueLive) && !replayMatchup;
  // Shared challenge/league setup: both clients use the same seeded tactic and
  // the same 0 chemistry / 0 coach bonus so neither side gets a local edge.
  const sharedSetupSync = Boolean(matchPlan?.canonical && (leagueLive || challengeLive)) && !replayMatchup;
  const radarLineup: Duelist[] = replayOurs.length
    ? replayOurs
    : canonicalRosterSync
      ? canonicalRadarRoster(squad.map((player) => player.name)).map((player) => ({ ...player, role: player.role as Duelist['role'], slot: player.slot as Duelist['slot'] }))
      : squad;
  const opponentRosterIsReal = opponentRoster.length === 5
    && opponentRoster.every((player) => Boolean(player.name?.trim()) && !isPlaceholderReplayName(player.name));
  const radarOpponentRoster: RadarDuelist[] = replayTheirs.length
    ? replayTheirs
    : canonicalRosterSync
      ? canonicalRadarRoster(opponentRosterIsReal ? opponentRoster.map((player) => player.name) : opponentRosterNames)
      : opponentRoster.length > 0
        ? opponentRoster.map((player, index) => ({ ...player, name: opponentRosterNames[index] ?? player.name }))
        : canonicalRadarRoster(opponentRosterNames);
  const canonicalTactic: Tactic = matchPlan ? TACTICS[(matchPlan.seed >>> 0) % TACTICS.length] : tactic;
  const replayTactic = matchPlan?.replay?.tactic;
  const radarTactic: Tactic = replayTactic ?? (sharedSetupSync ? canonicalTactic : tactic);
  const radarOpponentTactic: Tactic = replayTactic ?? (sharedSetupSync ? canonicalTactic : opponentStance);
  const radarChemistry = replayLocalSide ? replayLocalSide.chemistry : sharedSetupSync ? 0 : chemistry;
  const radarCoachTactical = replayLocalSide ? replayLocalSide.coachTactical : sharedSetupSync ? 0 : coachTactical;
  const radarOpponentChemistry = replayOtherSide ? replayOtherSide.chemistry : sharedSetupSync ? 0 : undefined;
  const radarOpponentCoachTactical = replayOtherSide ? replayOtherSide.coachTactical : sharedSetupSync ? 0 : undefined;
  const slot = league.slot ?? 0;
  const liveHour = liveSlotHour(now);
  const liveWindowStart = liveHour === null ? null : slotStartOfDay(dayStartOf(now), liveHour);
  const liveReady = liveWindowStart !== null && (league.lastSlotAt ?? 0) < liveWindowStart;
  const nextStart = liveReady && liveWindowStart !== null ? liveWindowStart : liveHour !== null && liveWindowStart !== null ? liveWindowStart + 3600000 : nextSlotAt(now);
  const countdown = clockCountdown(nextStart - now);

  const showHighlight = useCallback((next: NonNullable<MatchHighlight>): void => {
    if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
    setHighlight(next);
    highlightTimerRef.current = window.setTimeout(() => { setHighlight(null); highlightTimerRef.current = null; }, 2800);
  }, []);

  const scrimsToday = Math.min(SCRIM_DAILY_LIMIT, Math.max(0, Math.floor(Number(scrimsPlayed) || 0)));
  const scrimLimitReached = scrimsToday >= SCRIM_DAILY_LIMIT;
  const scrimLimitLabel = `${t('Daily Scrim Limit Reached')} (${SCRIM_DAILY_LIMIT}/${SCRIM_DAILY_LIMIT}) — ${t('Resets Tomorrow')}`;

  const beginMatch = (kind: 'quick' | 'league' | 'scrim' | 'challenge', challenged?: ChallengeManager, replay?: LeagueReplayResult, seriesMap = 0): void => {
    if (kind === 'scrim' && scrimLimitReached) return;
    if (kind === 'league' && userId && !canonicalFixture) return;
    if (kind === 'league' && userId && !replay) return;
    if (matchLockRef.current) return;
    matchLockRef.current = true;
    setLeagueLive(kind === 'league');
    setScrimLive(kind === 'scrim');
    if (kind !== 'challenge') { setChallengeLive(false); setChallengeOpponent(null); challengePracticeRef.current = false; }
    if (kind === 'scrim') {
      setScrimOpponent({ id: quickOpponent.id, name: quickOpponent.name, ovr: quickOpponent.ovr, reward: quickOpponent.reward, color: quickOpponent.color, ecoName: quickOpponent.ecoName });
    }
    if (highlightTimerRef.current) { window.clearTimeout(highlightTimerRef.current); highlightTimerRef.current = null; }
    setHighlight(null);
    const synced = kind === 'league' || kind === 'challenge';
    const serverReplay = kind === 'league' && replay ? replay : null;
    const rivalId = kind === 'challenge' ? challenged?.userId ?? '' : leagueOpponentTeam?.userId ?? leagueOpponentTeam?.id ?? '';
    const ourId = userId ?? 'local';
    const pair = leagueSlotPairs(league, ownLineup, teamRating, recordedFixtures).find((entry) => entry.includes('user')) ?? [];
    const weAreHome = serverReplay && canonicalFixture
      ? serverReplay.homeId === canonicalFixture.ownClubId
      : kind === 'challenge'
        ? ourId < rivalId
        : kind === 'league' && canonicalFixture
          ? canonicalFixture.weAreHome
          : pair[0] === 'user';
    // Sorted club/lineup names: both managers know the same locked lineups, so
    // the signature and therefore the seed are identical on both clients.
    const seriesSuffix = seriesMap > 1 ? `:m${seriesMap}` : '';
    const signature = kind === 'challenge'
      ? `${[ourId, rivalId].sort().join(':')}${seriesSuffix}`
      : kind === 'league' && canonicalFixture
        ? [canonicalFixture.ownClubId, canonicalFixture.rivalClubId].sort().join('|')
        : [teamName, leagueOpponentTeam?.name ?? opponent.name].sort().join('|');
    const matchId = serverReplay
      ? serverReplay.matchId
      : synced
        ? `${kind}:${league.season}:${league.division}:${kind === 'league' ? `${league.dayKey ?? ''}:${liveSlot}` : `${challenged?.userId ?? ''}${seriesSuffix}`}:${[ourId, rivalId].sort().join(':')}`
        : '';
    const seed = serverReplay ? serverReplay.seed : matchSeed(matchId, league.season, 0, signature);
    // AI opponents keep their real strength edge. League human fixtures stay
    // strength-neutral so both clients derive byte-identical rounds. Challenges
    // use the real five-card lineups and their real team rating on both phones.
    const challengeKind = kind === 'challenge';
    const rivalUserId = challengeKind ? challenged?.userId : leagueOpponentTeam?.userId;
    const neutral = Boolean(rivalUserId) || Boolean(serverReplay);
    const challengeOpponentLineup = challengeKind && challenged
      ? challenged.roster.slice(0, 5).map(toChallengeDuelist)
      : [];
    const lineupOvr = (players: Array<{ ovr: number }>, fallback: number): number => players.length
      ? Math.round(players.reduce((sum, player) => sum + player.ovr, 0) / players.length)
      : fallback || 60;
    const ownChallengeStrength = lineupOvr(squad, teamRating || 60);
    const opponentChallengeStrength = lineupOvr(challengeOpponentLineup, challenged?.ovr ?? opponent.ovr);
    const homeStrength = challengeKind
      ? (weAreHome ? ownChallengeStrength : opponentChallengeStrength)
      : neutral ? 70 : (weAreHome ? teamRating : leagueOpponentTeam?.ovr ?? opponent.ovr) || 60;
    const awayStrength = challengeKind
      ? (weAreHome ? opponentChallengeStrength : ownChallengeStrength)
      : neutral ? 70 : (weAreHome ? leagueOpponentTeam?.ovr ?? opponent.ovr : teamRating) || 60;
    // AI fixtures use the live stance when the round plan is built. A stance is
    // worth roughly its duel edge per round: Aggressive presses every aim duel,
    // while Defensive's +4% only lands on clutch/support duels (~2 of 5 roles).
    const planEdge = challengeKind || neutral ? 0 : (tactic === 'Aggressive' ? 0.04 : tactic === 'Defensive' ? 0.016 : 0);
    const useChallengeLineups = challengeKind && squad.length === 5 && challengeOpponentLineup.length === 5;
    const challengeHomeLineup = useChallengeLineups ? (weAreHome ? squad : challengeOpponentLineup) : undefined;
    const challengeAwayLineup = useChallengeLineups ? (weAreHome ? challengeOpponentLineup : squad) : undefined;
    // A signed-in league fixture is played only from the stored server replay;
    // challenges keep the shared seeded plan, friendlies keep their own plan.
    const plan = serverReplay
      ? localPlanFromReplay(serverReplay, weAreHome)
      : radarRoundPlan({
        homeLineup: challengeHomeLineup,
        awayLineup: challengeAwayLineup,
        homeChemistry: 0,
        awayChemistry: 0,
        homeCoachTactical: 0,
        awayCoachTactical: 0,
        homePower: teamPower(homeStrength),
        awayPower: teamPower(awayStrength),
        seed,
        homeEdge: (weAreHome ? 1 : -1) * planEdge,
      }).map((round) => round.homeWon);
    setMatchPlan(synced
      ? {
        matchId,
        seed,
        localPlan: serverReplay ? plan : weAreHome ? plan : plan.map((won) => !won),
        weAreHome,
        homeId: weAreHome ? ourId : rivalId,
        season: league.season,
        canonical: neutral,
        replay: serverReplay,
      }
      : null);
    liveFixtureRef.current = kind === 'league' && canonicalFixture
      ? {
        ownClubId: canonicalFixture.ownClubId,
        rivalClubId: canonicalFixture.rivalClubId,
        weAreHome: canonicalFixture.weAreHome,
        division: league.division,
        dayKey: league.dayKey ?? leagueDayKey(),
        season: league.season,
      }
      : null;
    // Every fixture takes its map from the shared seed, never from chance:
    // the same match always plays the same map, on every reload.
    clearLiveMatch(userId);
    clearLiveResult(userId);
    setFinished(null);
    setReplayError('');
    setRadarMap(serverReplay ? serverReplay.map : pickRadarMap(seriesMap > 1 ? seed + seriesMap * 104729 : seed));
    setOpponentStance(TACTICS[synced ? (seed >>> 0) % TACTICS.length : Math.floor(Math.random() * TACTICS.length)]);
    if (synced && userId) {
      void broadcastMatchEvent({ type: 'start', matchId, season: league.season, round: 0, seed, score: { us: 0, them: 0 }, homeId: weAreHome ? ourId : rivalId, senderId: userId });
    }
    settledRef.current = false;
    // A new fixture starts clean: no kill events, MVP or skip flag from the
    // previous match may leak into this report.
    radarRoundsRef.current = [];
    skippedRef.current = false;
    setSpeed(1); setLive(true); setPaused(false); setResult(null); setResultNote(''); setScoreboard(null); setRound(1);
    matchRef.current = { score: { us: 0, them: 0 }, round: 1 };
    setRoundLog([]);
    roundLogRef.current = [];
    radarRoundsRef.current = [];
    skippedRef.current = false;
    setScore({ us: 0, them: 0 }); setAlive({ us: 5, them: 5 });
    const opening = economyForRound(1);
    const openingText = kind === 'league'
      ? `${t('R1')} [${t(opening.ours)}] ${t(tactic)} · ${t(opening.ours)} ${t('vs')} ${t(opening.theirs)} · ${t('LIVE league broadcast.')}`
      : kind === 'challenge'
        ? `${t('R1')} [${t(opening.ours)}] ${t(tactic)} · ${t('Friendly challenge vs')} ${challenged?.clubName ?? t('Rival manager')} · ${t('Pistol round begins. Both teams purchase.')}`
        : `${t('R1')} [${t(opening.ours)}] ${t(tactic)} · ${t('Pistol round begins. Both teams purchase.')}`;
    setFeed([{ text: openingText }]);
  };

  /** Club Squad Preview → CHALLENGE plays the full live radar match. */
  const beginChallenge = (manager: ChallengeManager): void => {
    challengePracticeRef.current = scrimLimitReached;
    setChallengeOpponent(manager);
    setChallengeLive(true);
    setChallengeOpen(false);
    setChallengeSeries(null);
    beginMatch('challenge', manager);
  };

  const beginMatchRef = useRef(beginMatch);
  beginMatchRef.current = beginMatch;
  useEffect(() => {
    if (live || result) return;
    if (!liveReady || liveWindowStart === null) return;
    if (slotStartRef.current === liveWindowStart) return;
    // A signed-in human fixture never resolves locally: fetch the stored server
    // replay, retry on failure and show the error instead of falling back.
    if (!userId) {
      slotStartRef.current = liveWindowStart;
      liveSlotRef.current = liveWindowStart;
      beginMatchRef.current('league');
      return;
    }
    if (!canonicalFixture) return;
    let cancelled = false;
    let retryTimer: number | undefined;
    const homeId = canonicalFixture.weAreHome ? canonicalFixture.ownClubId : canonicalFixture.rivalClubId;
    const awayId = canonicalFixture.weAreHome ? canonicalFixture.rivalClubId : canonicalFixture.ownClubId;
    const loadReplay = async (): Promise<void> => {
      try {
        setReplayError('');
        const replay = await standingsService.requestLeagueRoundReplay({
          season: league.season,
          dayKey: league.dayKey ?? leagueDayKey(),
          division: league.division,
          round: liveSlot,
          homeId,
          awayId,
        });
        if (cancelled || slotStartRef.current === liveWindowStart) return;
        // Claim the slot for the player: the App clock will not simulate it
        // while this live match is on screen.
        slotStartRef.current = liveWindowStart;
        liveSlotRef.current = liveWindowStart;
        beginMatchRef.current('league', undefined, replay);
      } catch (error) {
        if (cancelled) return;
        const message = error instanceof Error ? error.message : String(error ?? 'Unknown error');
        setReplayError(message || 'The league replay could not be loaded.');
        retryTimer = window.setTimeout(() => { if (!cancelled) void loadReplay(); }, 2000);
      }
    };
    void loadReplay();
    return () => {
      cancelled = true;
      if (retryTimer !== undefined) window.clearTimeout(retryTimer);
    };
  }, [live, result, liveReady, liveWindowStart, liveSlot, userId, canonicalFixture, league.season, league.division, league.dayKey]);

  // Releasing the arena (navigation, sign-out, reload) must not strand the slot.
  useEffect(() => () => { liveSlotRef.current = null; }, [liveSlotRef]);

  const finish = (outcome: 'win' | 'loss' | 'draw', finalScore: { us: number; them: number }): void => {
    if (settledRef.current) return;
    const won = outcome === 'win';
    const drew = outcome === 'draw';
    settledRef.current = true;
    matchLockRef.current = false;
    stopRadarAudio();
    if (won) playRadarFanfare(); else if (drew) playSound('click'); else playRadarDefeatChime();
    setLive(false); setResult(outcome);
    // A finished map is never resumed: drop the snapshot and the radar round.
    clearLiveMatch(userId);
    if (matchPlan && userId && (leagueLive || challengeLive)) {
      void broadcastMatchEvent({ type: 'finish', matchId: matchPlan.matchId, season: matchPlan.season, round: matchRef.current.round - 1, seed: matchPlan.seed, score: finalScore, usWon: won, homeId: matchPlan.homeId, senderId: userId });
    }
    const scoreboardOpponent = {
      name: opponent.name,
      ovr: opponent.ovr,
      roster: opponentRosterNames.map((name, index) => {
        const player = opponentRoster[index];
        const replayPlayer = replayOtherSide?.players[index];
        const role = (['Entry', 'AWPer', 'IGL', 'Rifler', 'Lurker'] as const).find((entry) => entry === player?.role || entry === replayPlayer?.role);
        return { name, role, ovr: player?.ovr ?? replayPlayer?.ovr ?? opponent.ovr };
      }),
    };
    // A human league match always reports the full stored replay, even if the
    // other client's sync finished the map before every local round was drawn.
    const storedRounds = leagueLive && matchPlan?.replay
      ? localizeReplayRounds(matchPlan.replay, {
        weAreHome: matchPlan.weAreHome,
        oursNames: squad.map((player) => player.name),
        theirsNames: opponentRosterNames,
      })
      : null;
    const boardRounds = storedRounds && storedRounds.length > 0 ? storedRounds : radarRoundsRef.current;
    const radarEvents: MatchRoundEvent[] = boardRounds.map((result) => ({
      usWon: result.usWon,
      kills: result.kills.map((kill) => ({
        killer: kill.killer,
        victim: kill.victim,
        killerSide: kill.killerSide === result.ourSide ? 'us' : 'them',
        victimSide: kill.victimSide === result.ourSide ? 'us' : 'them',
      })),
      // The same utility assists the live Tab table showed, so the post-match
      // A column and ADR match what the manager watched.
      assists: result.kills.flatMap((kill) => (kill.assist
        ? [{ name: kill.assist.name, side: kill.assist.side === result.ourSide ? 'us' as const : 'them' as const }]
        : [])),
    }));
    const board = remapReportBoard(
      (!skippedRef.current || Boolean(matchPlan?.replay)) && boardRounds.length > 0
        ? buildScoreboardFromRounds(squad, scoreboardOpponent, finalScore, radarEvents)
        : buildScoreboard(squad, scoreboardOpponent, finalScore),
      { ours: squad.map((player) => player.name), theirs: opponentRosterNames },
    );
    onSaveMatchReport({
      id: `${matchPlan?.matchId ?? `quick-${Date.now()}`}:${finalScore.us}-${finalScore.them}`,
      at: Date.now(),
      kind: leagueLive ? 'league' : challengeLive ? 'challenge' : 'scrim',
      division: leagueLive ? (liveFixtureRef.current?.division ?? league.division) : undefined,
      opponent: opponent.name,
      map: radarMap,
      score: finalScore,
      won,
      draw: drew,
      board,
    });
    // A practice friend series (daily friendly cap reached) pays nothing, so
    // the career record and the card XP it grants are skipped with it.
    const practiceChallenge = challengeLive && challengePracticeRef.current;
    const bo3 = challengeLive && challengeBo3Ref.current?.active ? challengeBo3Ref.current : null;
    let seriesComplete = false;
    if (bo3) {
      bo3.us += won ? 1 : 0;
      if (!won && !drew) bo3.them += 1;
      const lastRound = radarRoundsRef.current[radarRoundsRef.current.length - 1];
      bo3.rounds.push({
        round: bo3.map,
        usWon: won,
        usAlive: lastRound?.usAlive ?? 5,
        themAlive: lastRound?.themAlive ?? 5,
        mvp: lastRound?.mvp || board.mvp.name,
      });
      bo3.map += 1;
      seriesComplete = bo3.us >= 2 || bo3.them >= 2 || bo3.rounds.length >= 3;
      setChallengeSeries({ opponent: bo3.opponent, rounds: [...bo3.rounds], us: bo3.us, them: bo3.them, practice: practiceChallenge });
    }
    if (!practiceChallenge && !bo3) onCareerMatch(won, radarMap, finalScore, opponent.name, board, scrimLive, drew);
    setScoreboard(board);
    // Match MVP pays only when our team owns the award, never on a practice
    // challenge (daily scrim limit reached) and never on a lost scrim. A drawn
    // scrim still pays our MVP; the losing side never owns the award anyway.
    const mvpBonusEligible = board.mvp.team === 'us' && !practiceChallenge && !(scrimLive && !won && !drew);
    if (mvpBonusEligible) onMvpBonus(board.bonus || MVP_BONUS);
    let finalNote = '';
    if (leagueLive) {
      // A reload during the map restores the slot start from the snapshot, and
      // a match that ends in the live window still owns the current :30 slot.
      const start = slotStartRef.current ?? restoredLive?.slotStart ?? (liveHour !== null ? liveWindowStart : null);
      const settled = start === null ? null : settleLiveLeagueSlot(league, start, teamRating, outcome, finalScore, ownLineup, canonicalRival ? null : undefined);
      liveSlotRef.current = null;
      // Freeze the score that was actually played for this :30 before the hourly
      // pass can claim the same fixture. `league_rounds` is insert-only and
      // first-writer-wins, so without this lock the engine's score was recorded
      // instead of the match — and the manager's own row disagreed with it.
      // The server replay Edge Function already wrote the canonical score and
      // K/D/A to `league_rounds`; the client never writes human results here.
      if (settled && settled.league !== league) {
        setLeague(settled.league);
        const leagueXp = won ? MANAGER_XP.leagueWin : drew ? MANAGER_XP.leagueDraw : MANAGER_XP.leagueLoss;
        const leagueLabel = won ? t('League win') : drew ? t('League draw') : t('League loss');
        onWin(settled.coins, leagueXp, `${leagueLabel}: +${settled.coins.toLocaleString()} ${t('coins')} · +${leagueXp} XP`, won ? 'league_win' : drew ? 'league_draw' : 'league_loss', settled.roundRef);
        if (settled.dayResult) setDayResult(settled.dayResult);
        const movementNote = settled.dayResult?.promoted
          ? ` · ${t('PROMOTED to')} ${t(divisions[settled.league.division].name)}!`
          : settled.dayResult?.relegated ? ` · ${t('Relegated to')} ${t(divisions[settled.league.division].name)}` : '';
        finalNote = `${leagueLabel} · +${settled.coins.toLocaleString()} ${t('coins')} · ${t('table updated')}${movementNote}`;
      } else {
        finalNote = `${won ? t('League win') : drew ? t('League draw') : t('League loss')} · ${t('this slot was already settled by the league clock')}`;
      }
    } else if (scrimLive) {
      onScrimmage(won, true, opponent.id);
      finalNote = drew
        ? t('Friendly match drawn 12–12 · the daily quest still counted')
        : won
          ? scrimWins >= SCRIM_WIN_CAP ? `${t('Friendly win')} · ${t('daily paid-win cap reached')} (${SCRIM_WIN_CAP}/${SCRIM_WIN_CAP}) — ${t('no coins this time')}` : `${t('Friendly win')} · +${opponent.reward} ${t('coins')} · ${scrimWins + 1}/${SCRIM_WIN_CAP} ${t('paid wins today')}`
          : t('Friendly match lost · the daily quest still counted');
    } else if (challengeLive) {
      if (bo3) {
        const seriesLabel = `${t('Series')} ${bo3.us}–${bo3.them}`;
        if (practiceChallenge) {
          finalNote = `${t('Daily Scrim Limit Reached')} · ${t('Practice match — 0 Coins · 0 Manager XP · 0 MY PRO XP')}${seriesComplete ? '' : ` · ${seriesLabel}`}`;
        } else if (!seriesComplete) {
          finalNote = `${t('MAP')} ${bo3.rounds.length} · ${outcome === 'win' ? t('VICTORY') : outcome === 'draw' ? t('DRAW') : t('DEFEAT')} ${finalScore.us}–${finalScore.them} · ${seriesLabel}`;
        } else {
          // A BO3 uses one scrim credit and records one career series result,
          // settled only when the series is decided (first to two maps).
          const seriesWon = bo3.us > bo3.them;
          onScrimmage(seriesWon, true);
          onCareerMatch(seriesWon, radarMap, { us: bo3.us, them: bo3.them }, opponent.name);
          finalNote = seriesWon
            ? `${t('Friendly challenge won vs')} ${opponent.name} · ${seriesLabel} · +${MANAGER_XP.scrimWin} ${t('Manager XP')} · ${t('cards levelled up')}`
            : `${t('Friendly challenge lost vs')} ${opponent.name} · ${seriesLabel} · +${MANAGER_XP.scrimLoss} ${t('Manager XP')} · ${t('the daily quest still counted')}`;
        }
      } else if (practiceChallenge) {
        finalNote = `${t('Daily Scrim Limit Reached')} · ${t('Practice match — 0 Coins · 0 Manager XP · 0 MY PRO XP')}`;
      } else {
        onScrimmage(won, true);
        finalNote = drew
          ? `${t('Friendly challenge drawn 12–12 vs')} ${opponent.name} · +${MANAGER_XP.scrimLoss} ${t('Manager XP')}`
          : won
            ? `${t('Friendly challenge won vs')} ${opponent.name} · +${MANAGER_XP.scrimWin} ${t('Manager XP')} · ${t('cards levelled up')}`
            : `${t('Friendly challenge lost vs')} ${opponent.name} · +${MANAGER_XP.scrimLoss} ${t('Manager XP')} · ${t('the daily quest still counted')}`;
      }
    } else if (won) {
      onWin(opponent.reward, 100 + opponent.reward / 10, undefined, 'scrim_win');
    }
    setResultNote(finalNote);
    // Keep the finished result on disk so a refresh replays the exact same
    // result screen (opponent, score, K/D/A board, MVP, round log, map, seed,
    // kind) instead of starting a new match.
    const finishedSnapshot: LiveResultSnapshot = {
      userId,
      at: Date.now(),
      kind: leagueLive ? 'league' : challengeLive ? 'challenge' : scrimLive ? 'scrim' : 'quick',
      outcome,
      score: finalScore,
      round: Math.max(1, matchRef.current.round),
      roundLog: [...roundLogRef.current],
      resultNote: finalNote,
      opponent: { name: opponent.name, ovr: opponent.ovr, reward: opponent.reward },
      radarMap,
      seed: matchPlan?.seed,
      matchPlan,
      board,
      alive,
    };
    writeLiveResult(userId, finishedSnapshot);
    setFinished(finishedSnapshot);
  };

  // MR12: the live match runs to 13 rounds. The refs keep the score/round
  // authoritative across renders so the 1.5s tick can never replay a round.
  // The refs are the authoritative scoreboard, so a resumed map takes them from
  // the snapshot too: otherwise the first settled round would replay R1 on top
  // of a restored score.
  const matchRef = useRef<{ score: { us: number; them: number }; round: number }>({
    score: restoredLive?.score ?? { us: 0, them: 0 },
    round: restoredLive?.round ?? 1,
  });
  const restoredRoundNames = (() => {
    const oursNames = squad.map((player) => player.name);
    if (matchPlan?.replay) {
      return matchPlan.weAreHome
        ? { home: oursNames, away: opponentRosterNames }
        : { home: opponentRosterNames, away: oursNames };
    }
    // Friendly/local radar rounds never had neutral home names; any old H/A
    // placeholder came from the opponent roster.
    return { home: opponentRosterNames, away: opponentRosterNames };
  })();
  const radarRoundsRef = useRef<RadarRoundResult[]>(
    restoredLive?.roundEvents
      ? restoredLive.roundEvents.map((entry) => remapRoundPlaceholders(entry, restoredRoundNames))
      : [],
  );
  const skippedRef = useRef(false);
  // finish() depends on the whole league state, so hold it in a ref: the round
  // timer must not be rebuilt by the 1s arena clock re-render.
  const finishRef = useRef(finish);
  finishRef.current = finish;
  const liveKind: 'quick' | 'league' | 'scrim' | 'challenge' = leagueLive ? 'league' : challengeLive ? 'challenge' : scrimLive ? 'scrim' : 'quick';
  const [roundLog, setRoundLog] = useState<Array<{ round: number; usWon: boolean; us: number; them: number }>>(restoredResult?.roundLog ?? restoredLive?.roundLog ?? []);
  const roundLogRef = useRef<Array<{ round: number; usWon: boolean; us: number; them: number }>>(restoredResult?.roundLog ?? restoredLive?.roundLog ?? []);
  // A reload during a live league match must keep holding the slot from the
  // parent clock and settle that same slot when the map ends.
  useEffect(() => {
    if (!restoredLive || restoredLive.kind !== 'league' || restoredLive.slotStart == null) return;
    slotStartRef.current = restoredLive.slotStart;
    liveSlotRef.current = restoredLive.slotStart;
  }, []);
  // Write the live map to disk on every scoreboard change, so a reload resumes
  // the same fixture, round and score instead of restarting at R1.
  useEffect(() => {
    if (!live || result) return;
    const snapshot: LiveMatchSnapshot = {
      userId,
      at: Date.now(),
      kind: liveKind,
      opponentId,
      opponentStance,
      scrimOpponent,
      challengeOpponent,
      challengePractice: challengePracticeRef.current,
      challengeBo3: challengeBo3Ref.current ? { ...challengeBo3Ref.current, rounds: [...challengeBo3Ref.current.rounds] } : null,
      matchPlan,
      fixture: liveFixtureRef.current,
      radarMap,
      round,
      score,
      alive,
      roundLog,
      paused,
      slotStart: slotStartRef.current,
      roundEvents: [...radarRoundsRef.current],
    };
    try {
      window.localStorage.setItem(liveMatchKey(userId), JSON.stringify(snapshot));
    } catch { /* storage unavailable */ }
  }, [live, result, userId, liveKind, opponentId, opponentStance, scrimOpponent, challengeOpponent, matchPlan, radarMap, round, score, alive, roundLog, paused]);

  const simForRound = useCallback((roundNumber: number, current: { us: number; them: number }) => {
    const roundEconomy = economyForRound(roundNumber);
    const antiEco = tactic === 'Defensive' && roundEconomy.theirs === 'Eco' ? 2 : 0;
    const ourBuy = economyPower(roundEconomy.ours) + antiEco;
    const theirBuy = economyPower(roundEconomy.theirs);
    const roundSquad = ourBuy === 0 ? squad : squad.map((player) => ({ ...player, ovr: withEconomy(player.ovr, ourBuy), aim: withEconomy(player.aim, ourBuy), rfl: withEconomy(player.rfl, ourBuy), sns: withEconomy(player.sns, ourBuy), clt: withEconomy(player.clt, ourBuy) }));
    const synced = Boolean(matchPlan && (leagueLive || challengeLive));
    const rng = synced && matchPlan ? mulberry32(matchPlan.seed + roundNumber * 7919) : Math.random;
    const sim = simulateRound({ squad: roundSquad, teamRating: teamRating > 0 ? withEconomy(teamRating, ourBuy) : teamRating, chemistry, perks, opponentName: opponent.name, opponentOvr: withEconomy(opponent.ovr, theirBuy), round: roundNumber, tactic, coachTactical }, rng);
    // The shared plan is authoritative: it is what both managers' screens read.
    const planned = synced && matchPlan ? matchPlan.localPlan[roundNumber - 1] : undefined;
    if (planned !== undefined) sim.usWon = planned;
    return { sim, roundEconomy, nextScore: { us: current.us + (sim.usWon ? 1 : 0), them: current.them + (sim.usWon ? 0 : 1) } };
  }, [squad, teamRating, chemistry, perks, opponent.name, opponent.ovr, tactic, coachTactical, matchPlan, leagueLive, challengeLive]);

  const playRound = useCallback((radarResultArg?: RadarRoundResult): void => {
    if (!live || paused || result) return;
    const roundNumber = matchRef.current.round;
    const currentScore = matchRef.current.score;
    const simulated = simForRound(roundNumber, currentScore);
    const { sim, roundEconomy } = simulated;
    let nextScore = simulated.nextScore;
    // A human league match is scored only from the stored server replay: the
    // radar animation is a view, the Edge Function result is authoritative.
    const replay = leagueLive && matchPlan?.replay ? matchPlan.replay : null;
    const storedEntry = replay ? replay.rounds.find((entry) => entry.round === roundNumber) ?? null : null;
    const storedLocal = replay && storedEntry && matchPlan
      ? localizeReplayRound(replay, roundNumber, {
        weAreHome: matchPlan.weAreHome,
        ...replayLocalNames(replay, matchPlan.weAreHome, squad, opponentRosterNames.map((name) => ({ name }))),
      })
      : null;
    if (replay && !storedLocal) {
      // Never fall back to the local radar/sim when the stored replay is incomplete.
      setReplayError('The stored league replay is incomplete.');
      setPaused(true);
      return;
    }
    const radarResult = storedLocal ?? radarResultArg;
    // The radar owns the live round: its kill events decide the winner, the
    // survivor counts, the MVP and every K/D on the final report.
    if (radarResult) {
      radarRoundsRef.current.push(radarResult);
      sim.usWon = radarResult.usWon;
      sim.usAlive = radarResult.usAlive;
      sim.themAlive = radarResult.themAlive;
      sim.mvp = radarResult.mvp;
      nextScore = storedEntry && matchPlan
        ? (matchPlan.weAreHome
          ? { us: storedEntry.score.home, them: storedEntry.score.away }
          : { us: storedEntry.score.away, them: storedEntry.score.home })
        : { us: currentScore.us + (radarResult.usWon ? 1 : 0), them: currentScore.them + (radarResult.usWon ? 0 : 1) };
    }
    // The match-clinching 13th round gets the fanfare in finish(), not both cues.
    if (sim.usWon && nextScore.us < 13) playRadarRoundWin();
    matchRef.current = { score: nextScore, round: roundNumber + 1 };
    if (matchPlan && userId && (leagueLive || challengeLive)) {
      void broadcastMatchEvent({ type: 'round', matchId: matchPlan.matchId, season: matchPlan.season, round: roundNumber, seed: matchPlan.seed, score: nextScore, usWon: sim.usWon, homeId: matchPlan.homeId, senderId: userId });
    }
    const ecoUpset = (roundEconomy.ours === 'Eco' && roundEconomy.theirs === 'Full Buy' && sim.usWon)
      || (roundEconomy.theirs === 'Eco' && roundEconomy.ours === 'Full Buy' && !sim.usWon);
    if (ecoUpset) {
      showHighlight({
        kind: 'thrifty',
        title: t('THRIFTY!'),
        note: roundEconomy.ours === 'Eco' ? `${t('Eco buy upsets')} ${opponent.name} ${t("full buy.")}` : `${opponent.name} ${t('steals the round on an eco.')}`,
      });
    }
    const radarClutch = radarResult?.event.includes('CLUTCH') ? /1v(\d+)/.exec(radarResult.event) : null;
    if (radarClutch && Number(radarClutch[1]) >= 2) {
      showHighlight({ kind: 'clutch', title: `1v${radarClutch[1]} ${t('CLUTCH!')}`, note: `${sim.mvp} ${t('takes the impossible round.')}` });
    }
    const summary: FeedLine = { tag: 'ROUND', text: `${t('R')}${roundNumber} [${t(roundEconomy.ours)}] ${sim.usWon ? t('ROUND WON') : t('ROUND LOST')} · ${t('survivors')} ${sim.usAlive}—${sim.themAlive} · ${nextScore.us}:${nextScore.them} · MVP ${sim.mvp}` };
    const radarLine: FeedLine | null = radarResult ? { tag: 'ROUND', text: radarResult.event } : null;
    const halftime: FeedLine | null = roundNumber === 12 && nextScore.us < 13 && nextScore.them < 13
      ? { tag: 'ROUND', text: `${t('R12 HALF-TIME')} · ${nextScore.us}:${nextScore.them} · ${t('sides swap — CT and T switch.')}` }
      : null;
    setAlive({ us: sim.usAlive, them: sim.themAlive });
    setFeed((current) => [summary, ...(radarLine ? [radarLine] : []), ...(halftime ? [halftime] : []), ...current].slice(0, 14));
    setScore(nextScore); setRound(roundNumber + 1);
    roundLogRef.current = [...roundLogRef.current, { round: roundNumber, usWon: sim.usWon, us: nextScore.us, them: nextScore.them }];
    setRoundLog(roundLogRef.current);
    // MR12: first to 13 wins in regulation. A 12:12 series goes to overtime,
    // where the shared plan finishes 16:14 or later — a map never ends level.
    const decided = nextScore.us + nextScore.them <= 24
      ? nextScore.us >= 13 || nextScore.them >= 13
      : Math.max(nextScore.us, nextScore.them) >= 16 && Math.abs(nextScore.us - nextScore.them) >= 2;
    if (decided) {
      const outcome = nextScore.us > nextScore.them ? 'win' : nextScore.us < nextScore.them ? 'loss' : 'draw';
      finishRef.current(outcome, nextScore);
    }
  }, [live, paused, result, simForRound, opponent.name, showHighlight, opponentRosterNames, squad, matchPlan, leagueLive]);

  /** Fast-forward the rest of the MR12 map without skipping the result calculation. */
  const skipToResult = useCallback((): void => {
    if (!live || result) return;
    const synced = leagueLive || challengeLive;
    // A human league Skip does no calculation at all: it reads the stored
    // server replay's final score and K/D/A and opens the same result modal.
    if (leagueLive && matchPlan?.replay && userId) {
      skippedRef.current = true;
      const replay = matchPlan.replay;
      const weAreHome = matchPlan.weAreHome;
      const names = {
        weAreHome,
        ...replayLocalNames(replay, weAreHome, squad, opponentRosterNames.map((name) => ({ name }))),
      };
      const replayRounds = localizeReplayRounds(replay, names);
      const storedLog = localRoundLogFromReplay(replay, weAreHome);
      const startRound = matchRef.current.round;
      const finalScore = localReplayScore(replay, weAreHome);
      const summaries: FeedLine[] = [];
      storedLog.filter((entry) => entry.round >= startRound).forEach((entry) => {
        const roundEconomy = economyForRound(entry.round);
        const localized = replayRounds[entry.round - 1];
        const mvp = localized?.mvp ?? '';
        summaries.push({ tag: 'ROUND', text: `${t('R')}${entry.round} [${t(roundEconomy.ours)}] ${entry.usWon ? t('ROUND WON') : t('ROUND LOST')} · ${entry.us}:${entry.them} · MVP ${mvp}` });
        if (entry.round === 12 && entry.us < 13 && entry.them < 13) summaries.push({ tag: 'ROUND', text: `${t('R12 HALF-TIME')} · ${entry.us}:${entry.them} · ${t('sides swap — CT and T switch.')}` });
      });
      const last = replayRounds[replayRounds.length - 1];
      radarRoundsRef.current = replayRounds;
      matchRef.current = { score: finalScore, round: replay.rounds.length + 1 };
      setScore(finalScore);
      setRound(replay.rounds.length + 1);
      setAlive(last ? { us: last.usAlive, them: last.themAlive } : { us: 5, them: 5 });
      roundLogRef.current = storedLog;
      setRoundLog(storedLog);
      setFeed((current) => [...summaries.slice(-8).reverse(), ...current].slice(0, 14));
      playSound('click');
      const outcome = finalScore.us > finalScore.them ? 'win' : finalScore.us < finalScore.them ? 'loss' : 'draw';
      finishRef.current(outcome, finalScore);
      return;
    }
    // A signed-in league/challenge match must run on its canonical matchPlan.
    // Without it the skip would fall back to random or local-room data.
    if (userId && synced && !matchPlan) return;
    const localPlan = synced && matchPlan ? matchPlan.localPlan : null;
    skippedRef.current = true;
    let state = { score: { ...matchRef.current.score }, round: matchRef.current.round };
    const summaries: FeedLine[] = [];
    const log: Array<{ round: number; usWon: boolean; us: number; them: number }> = [];
    let alive = { us: 5, them: 5 };
    const pushRound = (round: number, usWon: boolean, nextScore: { us: number; them: number }, economy: string, mvp: string) => {
      summaries.push({ tag: 'ROUND', text: `${t('R')}${round} [${t(economy)}] ${usWon ? t('ROUND WON') : t('ROUND LOST')} · ${nextScore.us}:${nextScore.them} · MVP ${mvp}` });
      log.push({ round, usWon, us: nextScore.us, them: nextScore.them });
      if (round === 12 && nextScore.us < 13 && nextScore.them < 13) summaries.push({ tag: 'ROUND', text: `${t('R12 HALF-TIME')} · ${nextScore.us}:${nextScore.them} · ${t('sides swap — CT and T switch.')}` });
    };
    if (localPlan) {
      // Every remaining round comes from the shared canonical plan only.
      const outcome = skipScoreFromPlan(localPlan, { score: state.score, round: state.round });
      let previous = state.score;
      for (const entry of outcome.rounds) {
        const { sim, roundEconomy } = simForRound(entry.round, previous);
        sim.usWon = entry.usWon;
        pushRound(entry.round, entry.usWon, { us: entry.us, them: entry.them }, roundEconomy.ours, sim.mvp);
        alive = { us: sim.usAlive, them: sim.themAlive };
        previous = { us: entry.us, them: entry.them };
      }
      state = { score: outcome.score, round: state.round + outcome.rounds.length };
    } else {
      let guard = 60;
      const isDecided = (score: { us: number; them: number }): boolean => (score.us + score.them <= 24
        ? score.us >= 13 || score.them >= 13
        : Math.max(score.us, score.them) >= 16 && Math.abs(score.us - score.them) >= 2);
      while (!isDecided(state.score) && guard-- > 0) {
        const { sim, roundEconomy, nextScore } = simForRound(state.round, state.score);
        pushRound(state.round, sim.usWon, nextScore, roundEconomy.ours, sim.mvp);
        alive = { us: sim.usAlive, them: sim.themAlive };
        state = { score: nextScore, round: state.round + 1 };
      }
    }
    matchRef.current = state;
    setScore(state.score); setRound(state.round); setAlive(alive);
    roundLogRef.current = [...roundLogRef.current, ...log];
    setRoundLog(roundLogRef.current);
    setFeed((current) => [...summaries.slice(-8).reverse(), ...current].slice(0, 14));
    playSound('click');
    finishRef.current(state.score.us > state.score.them ? 'win' : 'loss', state.score);
  }, [live, result, userId, leagueLive, challengeLive, matchPlan, simForRound, t, squad, opponentRosterNames]);

  // Rival-side sync: adopt the other manager's settled rounds for the same
  // fixture. The seeded plan already matches; this covers a paused/slow client.
  useEffect(() => {
    if (!userId || !matchPlan || (!leagueLive && !challengeLive)) return;
    return subscribeMatchSync((event: MatchSyncEvent) => {
      if (event.senderId === userId || event.matchId !== matchPlan.matchId) return;
      if (event.seed !== matchPlan.seed) return;
      if (event.type !== 'round') return;
      if (settledRef.current) return;
      const mirrored = (event.homeId === event.senderId) !== matchPlan.weAreHome;
      const next = mirrored ? { us: event.score.them, them: event.score.us } : event.score;
      const current = matchRef.current.score;
      if (next.us + next.them <= current.us + current.them) return;
      matchRef.current = { score: next, round: event.round + 1 };
      setScore(next);
      setRound(event.round + 1);
      setAlive({ us: 5, them: 5 });
      const settled = next.us + next.them <= 24
        ? next.us >= 13 || next.them >= 13
        : Math.max(next.us, next.them) >= 16 && Math.abs(next.us - next.them) >= 2;
      if (settled) {
        const storedFinal = leagueLive && matchPlan.replay
          ? localReplayScore(matchPlan.replay, matchPlan.weAreHome)
          : next;
        if (storedFinal.us !== next.us || storedFinal.them !== next.them) {
          matchRef.current = { score: storedFinal, round: event.round + 1 };
          setScore(storedFinal);
        }
        finishRef.current(storedFinal.us > storedFinal.them ? 'win' : 'loss', storedFinal);
      }
    });
  }, [userId, matchPlan, leagueLive, challengeLive]);

  // No scoreboard clock: playRound is invoked by the radar's onRoundEnd callback only.

  const findChallengers = (term: string): void => {
    if (!userId) { setChallengeResults([]); return; }
    setChallengeBusy(true);
    void challengeService.search(term, userId).then(async (results) => {
      // The search row lists the same canonical Team OVR as the standings
      // (cards + coach + chemistry), and the friendly series plays that value.
      const rated = await Promise.all(results.map(async (manager) => {
        const rating = await resolveRemoteClubRating(manager.userId);
        return rating ? { ...manager, ovr: rating.ovr } : manager;
      }));
      setChallengeResults(rated); setChallengeBusy(false);
    });
  };
  const openChallenge = (): void => {
    setChallengeOpen(true); setChallengeRulesOpen(false); setChallengeSeries(null); setChallengeTerm(''); setChallengeResults(null); findChallengers('');
  };
  const startChallenge = (opponent: ChallengeManager): void => {
    // The Challenge window plays a live Best-of-3 on the radar: every map is a
    // live MR12 map and the first club to two map wins takes the series.
    // After the daily 5/5 allowance the series is practice only: no scrimmage
    // counter, coins, Manager XP or MY PRO XP are awarded.
    challengePracticeRef.current = scrimLimitReached;
    challengeBo3Ref.current = { active: true, opponent, map: 1, us: 0, them: 0, rounds: [] };
    setChallengeSeries(null);
    setChallengeOpponent(opponent);
    setChallengeLive(true);
    setChallengeOpen(false);
    setChallengeRulesOpen(false);
    beginMatch('challenge', opponent, undefined, 1);
  };
  const closeChallenge = (): void => { setChallengeOpen(false); setChallengeRulesOpen(false); setChallengeSeries(null); setChallengeResults(null); setChallengeTerm(''); };
  const challengeModal = challengeOpen ? <div className="league-overlay" onClick={closeChallenge}><div className="challenge-modal challenge-friend-modal" onClick={(event) => event.stopPropagation()}>
    {challengeSeries ? <>
      <div className="eyebrow orange">{t('FRIEND CHALLENGE · BEST OF 3')}</div>
      <h2>{challengeSeries.us > challengeSeries.them ? t('You won the series.') : t('Your friend took the series.')}</h2>
      {challengeSeries.practice && <div className="challenge-practice-note">🛡 {t('Daily Scrim Limit Reached')} · {t('Practice match — 0 Coins · 0 Manager XP · 0 MY PRO XP')} · {t('Practice only · rewards resume after the daily reset')}</div>}
      <div className="challenge-scoreline"><div className="challenge-side"><span className="team-emblem"><ClubCrest seed={teamName} size={28} /></span><strong>{clubLabel(teamName)}</strong><small>OVR {displayOvr && displayOvr > 0 ? displayOvr : teamRating || '--'}</small></div><b className="challenge-series-score">{challengeSeries.us} <i>:</i> {challengeSeries.them}</b><div className="challenge-side"><span className="team-emblem"><ClubCrest seed={challengeSeries.opponent.clubName} size={28} /></span><strong>{challengeSeries.opponent.clubName}</strong><small>{challengeSeries.opponent.managerName} · OVR {challengeSeries.opponent.ovr}</small></div></div>
      <div className="challenge-rounds">{challengeSeries.rounds.map((item) => <div key={item.round} className={`challenge-round ${item.usWon ? 'won' : 'lost'}`}><span>{t('MAP')} {item.round}</span><strong>{item.usWon ? t('ROUND WON') : t('ROUND LOST')}</strong><small>{t('survivors')} {item.usAlive}—{item.themAlive} · MVP {item.mvp}</small></div>)}</div>
      {challengeSeries.opponent.roster.length > 0 && <div className="challenge-opponent-roster"><span>{t('THEIR ACTIVE FIVE')}</span><div>{challengeSeries.opponent.roster.map((spot) => <span key={`${spot.name}-${spot.role}`}><b>{spot.name}</b><small>{t(roleLabel(spot.role))} · {spot.ovr}</small></span>)}</div></div>}
      <div className="confirm-actions"><button className="league-ghost" onClick={() => { setChallengeSeries(null); findChallengers(challengeTerm); }}>{t('Challenge another club')}</button><button className="primary-button" onClick={closeChallenge}>{t('Close')}</button></div>
    </> : <>
      <div className="eyebrow orange">{t('FRIEND CHALLENGE · INSTANT BO3')}</div>
      <div className="challenge-title-row">
        <h2>{t('Find a real club to face.')}</h2>
        <button type="button" className={`challenge-rules-toggle ${challengeRulesOpen ? 'active' : ''}`} aria-expanded={challengeRulesOpen} aria-controls="challenge-rules-popover" aria-label={t('Challenge rules')} title={t('Challenge rules')} onClick={() => setChallengeRulesOpen((value) => !value)}>?</button>
      </div>
      {challengeRulesOpen && <p id="challenge-rules-popover" className="challenge-sub challenge-rules-popover">{t("Search any manager's Club Name. Their active five plays you immediately in a Best-of-3 radar series — friendly rules, daily paid-win cap applies.")}</p>}
      {scrimLimitReached && <div className="challenge-practice-note">🛡 {t('Daily Scrim Limit Reached')} · {t('Practice match — 0 Coins · 0 Manager XP · 0 MY PRO XP')}</div>}
      {!userId ? <div className="challenge-offline"><Globe size={20} /><span>{t('Connect Supabase and sign in to challenge real managers. League, packs and AI scrimmages are unaffected.')}</span></div> : <>
        <form className="challenge-search" onSubmit={(event) => { event.preventDefault(); findChallengers(challengeTerm); }}><Search size={15} /><input autoFocus value={challengeTerm} onChange={(event) => setChallengeTerm(event.target.value)} placeholder={t('Search club name...')} /><button type="submit" className="primary-button">{challengeBusy ? t('Searching...') : t('Search')}</button></form>
        <div className="challenge-results">{challengeResults === null ? <div className="challenge-empty">{challengeBusy ? t('Looking up clubs...') : t('Type a club name or press Search for the top clubs.')}</div> : challengeResults.length ? challengeResults.map((manager) => <div className="challenge-row" key={manager.userId}>
          <span className="team-emblem"><ClubCrest seed={manager.clubName} size={28} /></span>
          <div className="challenge-row-copy"><strong>{manager.clubName}</strong><small>{manager.managerName} · {t('Div')} {manager.division + 1} · OVR {manager.ovr} · {manager.roster.length}/5 {t('fielded')}</small>{manager.roster.length > 0 && <em>{manager.roster.map((spot) => `${spot.name} (${spot.ovr})`).join(' · ')}</em>}</div>
          <button className="primary-button" onClick={() => startChallenge(manager)}><Swords size={14} /> {t('Challenge')}</button>
        </div>) : <div className="challenge-empty">{t('No club matched')} &ldquo;{challengeTerm || t('any')}&rdquo;. {t('Try part of the name.')}</div>}</div>
      </>}
      <div className="confirm-actions"><button className="league-ghost" onClick={closeChallenge}>{t('Close')}</button></div>
    </>}
  </div></div> : null;
  const scoreboardModal = scoreboard ? <PostMatchScoreboard board={scoreboard} teamName={teamName} emblem={emblem} accent={accent} opponentName={scoreboard.opponentName} onClose={() => setScoreboard(null)} /> : null;
  // A report saved before the roster fix can still hold H1..H5 / A1..A5 rows:
  // map those slots to the real names of that opponent's roster on display.
  const lastReportBoard = lastMatchReport
    ? remapReportBoard(lastMatchReport.board, {
      ours: squad.map((player) => player.name),
      theirs: (() => {
        const reportName = (lastMatchReport.opponent || '').trim();
        const quick = quickOpponents.find((item) => item.name === reportName || item.ecoName === reportName);
        const eco = ecosystem.find((team) => team.name === reportName || team.name === quick?.ecoName)
          ?? ecoTeamsInDivision(ecosystem, league.division).find((team) => team.name === reportName);
        if (eco) return teamRoster(eco).map((player) => player.name);
        if (reportName === opponent.name) return opponentRosterNames;
        return Array.from({ length: 5 }, (_, index) => reportName ? `${reportName} #${index + 1}` : `Stand-in ${index + 1}`);
      })(),
    })
    : null;

  const recapModal = dayResult ? <MatchRecapModal info={{ matches: [], coins: dayResult.coins, day: dayResult }} onClose={() => setDayResult(null)} /> : null;
  const startScrim = (): void => {
    if (scrimLimitReached) return;
    setScrimOpen(false);
    beginMatch('scrim');
  };
  const scrimModal = scrimOpen ? <div className="league-overlay" onClick={() => setScrimOpen(false)}><div className="challenge-modal" onClick={(event) => event.stopPropagation()}>
    <div className="eyebrow orange">{t('ARENA MATCHMAKING · FRIENDLY')}</div>
    <h2>{scrimLimitReached ? t('Daily scrim limit reached.') : t('Choose your opponent.')}</h2>
    <p className="challenge-sub">{t('Your active five, chemistry and manager perks shape every round. Each friendly consumes one of your')} {SCRIM_DAILY_LIMIT} {t('daily scrims, win or loss — the counter resets with the daily quests.')}</p>
    <div className="arena-stat-line"><span><small>{t('TEAM OVR')}</small><strong>{displayOvr && displayOvr > 0 ? displayOvr : teamRating || '--'}</strong></span><span><small>{t('CHEMISTRY')}</small><strong>{chemistry}</strong></span><span><small>{t('Daily Scrims').toUpperCase()}</small><strong>{scrimsToday}/{SCRIM_DAILY_LIMIT}</strong></span></div>
    <div className="opponent-list">{quickOpponents.map((item) => <button key={item.id} className={`opponent-option ${opponentId === item.id ? 'selected' : ''}`} onClick={() => setOpponentId(item.id)}><span className={`opponent-tier ${item.color}`}>{item.ovr}</span><span><strong>{t(item.name)}</strong><small>{item.ovr} OVR {t('AI opponent')}</small></span><b><Coins size={13} /> +{item.reward.toLocaleString()}</b></button>)}</div>
    {scrimLimitReached && <div className="auth-message error" role="status">{scrimLimitLabel}</div>}
    <div className="confirm-actions"><button className="league-ghost" onClick={() => setScrimOpen(false)}>{t('Cancel')}</button><button className="primary-button" disabled={scrimLimitReached} onClick={startScrim}><Play size={15} fill="currentColor" /> {scrimLimitReached ? `${t('LIMIT REACHED')} (${SCRIM_DAILY_LIMIT}/${SCRIM_DAILY_LIMIT})` : `${t('START MATCH ·')} ${scrimsToday}/${SCRIM_DAILY_LIMIT} ${t('SCRIMS USED')}`}</button></div>
  </div></div> : null;
  if (live || result) return <><ArenaLive teamName={teamName} emblem={emblem} accent={accent} lineup={radarLineup} opponentRoster={radarOpponentRoster} economy={matchPlan?.replay && leagueLive && !matchPlan.weAreHome ? { ours: economy.theirs, theirs: economy.ours } : economy} tactic={radarTactic} coachTactical={radarCoachTactical} chemistry={radarChemistry} opponentChemistry={radarOpponentChemistry} opponentCoachTactical={radarOpponentCoachTactical} opponentStance={radarOpponentTactic} seed={matchPlan?.seed} radarStorageKey={liveRadarKey(userId)} radarMap={radarMap} highlight={highlight} broadcast={leagueLive} resultNote={resultNote} opponent={displayOpponent} score={score} round={round} roundLog={roundLog} ourSide={ourSide} alive={alive} paused={paused} speed={speed} setSpeed={setSpeed} onPause={() => setPaused((current) => !current)} onRound={playRound} onSkip={skipToResult} result={result} onExit={() => {
    matchLockRef.current = false;
    const series = challengeLive && challengeBo3Ref.current?.active ? challengeBo3Ref.current : null;
    if (series && challengeOpponent) {
      const seriesDone = series.us >= 2 || series.them >= 2 || series.rounds.length >= 3;
      if (!seriesDone) {
        // Continue the BO3 with the next live radar map.
        setResult(null); setFinished(null); setScoreboard(null); setResultNote('');
        clearLiveResult(userId);
        beginMatch('challenge', challengeOpponent, undefined, series.map);
        return;
      }
      // The series is decided: close the live view and show the BO3 result modal.
      setChallengeSeries({ opponent: series.opponent, rounds: [...series.rounds], us: series.us, them: series.them, practice: challengePracticeRef.current });
      challengeBo3Ref.current = null;
      setLive(false); setResult(null); setFinished(null); setScoreboard(null); setLeagueLive(false); setScrimLive(false); setChallengeLive(false); setChallengeOpponent(null); liveSlotRef.current = null; slotStartRef.current = null; liveFixtureRef.current = null; clearLiveMatch(userId); clearLiveResult(userId);
      setChallengeOpen(true);
      return;
    }
    setLive(false); setResult(null); setFinished(null); setScoreboard(null); setLeagueLive(false); setScrimLive(false); setChallengeLive(false); setChallengeOpponent(null); liveSlotRef.current = null; slotStartRef.current = null; liveFixtureRef.current = null; clearLiveMatch(userId); clearLiveResult(userId);
  }} exitLabel={challengeLive && challengeBo3Ref.current?.active && !(challengeBo3Ref.current.us >= 2 || challengeBo3Ref.current.them >= 2 || challengeBo3Ref.current.rounds.length >= 3) ? t('Next map') : undefined} />{scoreboardModal}{recapModal}</>;
  const seasonCode = String(Math.max(0, Number(league.season) || 0)).padStart(2, '0');
  const scheduleDayKey = league.dayKey ?? leagueDayKey(now);
  const scheduleRows = canonicalRowsRef.current;
  const scheduleTeams: LeagueTeam[] = scheduleRows.length >= 2
    ? scheduleRows.map((row) => ({
      id: row.clubId,
      name: row.userId === userId ? (clubLabel(teamName) || row.clubName) : row.clubName,
      kind: row.userId ? 'human' as const : 'bot' as const,
      ovr: row.ovr,
      played: 0, wins: 0, losses: 0, draws: 0, roundDiff: 0, points: 0,
    }))
    : league.teams.map((team) => (team.id === 'user' ? { ...team, name: clubLabel(teamName) || team.name } : team));
  const scheduleOwnId = scheduleRows.find((row) => row.userId === userId)?.clubId ?? 'user';
  const scheduleRecorded = divisionFixtures.dayKey === scheduleDayKey && divisionFixtures.division === league.division
    ? divisionFixtures.rows
    : [];
  const scheduleCurrentRound = Math.min(SLOTS_PER_DAY, Math.max(1, liveHour !== null ? liveHour + 1 : slot));
  const recentFormEntries = (() => {
    const leagueDay = divisionFixtures.dayKey || leagueDayKey(now);
    const canonical = canonicalRowsRef.current;
    const ownClubId = canonical.find((row) => row.userId === userId)?.clubId ?? '';
    const names = new Map(canonical.map((row) => [row.clubId, row.clubName]));
    const dayStart = Date.parse(`${leagueDay}T00:00:00+08:00`);
    const leagueMatches = ownClubId
      ? divisionFixtures.rows
        .filter((fixture) => fixture.homeId === ownClubId || fixture.awayId === ownClubId)
        .map((fixture) => {
          const home = fixture.homeId === ownClubId;
          const us = home ? fixture.homeScore : fixture.awayScore;
          const them = home ? fixture.awayScore : fixture.homeScore;
          const at = (Number.isFinite(dayStart) ? dayStart : Date.now()) + (fixture.round * 60 + SLOT_OFFSET_MIN) * 60000;
          return {
            at,
            form: {
              result: (us > them ? 'W' : us === them ? 'D' : 'L') as MatchForm['result'],
              us,
              them,
              opponent: names.get(home ? fixture.awayId : fixture.homeId) ?? 'Club',
            },
          };
        })
      : [];
    const scrimMatches = matchHistory
      .filter((report) => report.kind === 'scrim' && Number.isFinite(report.at))
      .map((report) => ({
        at: report.at,
        form: {
          result: (report.won ? 'W' : report.draw ? 'D' : 'L') as MatchForm['result'],
          us: report.score.us,
          them: report.score.them,
          opponent: report.opponent,
        },
      }));
    const remaining = new Map<string, number>();
    [...leagueMatches, ...scrimMatches].forEach((entry) => {
      const key = `${entry.form.opponent}|${entry.form.us}|${entry.form.them}`;
      remaining.set(key, (remaining.get(key) ?? 0) + 1);
    });
    const recentMatches = recentForm.flatMap((entry) => {
      const key = `${entry.opponent}|${entry.us}|${entry.them}`;
      const left = remaining.get(key) ?? 0;
      if (left > 0) {
        remaining.set(key, left - 1);
        return [];
      }
      return [{ at: Number.isFinite(entry.at) ? Number(entry.at) : 0, form: entry }];
    });
    return [...leagueMatches, ...scrimMatches, ...recentMatches]
      .sort((a, b) => a.at - b.at)
      .map((entry) => entry.form)
      .slice(-5);
  })();
  return <><PageTitle eyebrow="COMPETITIVE PLAY" title="Play Arena"  action={<span className={`arena-countdown-pill ${liveReady ? 'is-live' : ''}`}><Timer size={13} /> {liveReady ? t('League match LIVE now') : <>{t('Next League Match:')} <b>{countdown}</b></>}</span>} />
    {replayError && !live && !result && <div className="auth-message error" role="alert">{t('League match replay failed. Retrying...')} {replayError}</div>}
    <div className="league-shell">
      <div className="league-summary-card">
        <div className="league-hero"><div className="league-rank-badge"><img src={`/ranks/rank-${league.division + 1}.png`} alt={t(division.name)} /></div><div className="league-hero-copy"><div className="eyebrow orange">{t('DIVISION')} {league.division + 1} / 15 · {t(zoneLabel(zoneIndex)).toUpperCase()} · {t('Season')} {seasonCode}{league.season === 0 ? ` · ${t('Pre-Season')}` : ''} · {t('ENDS IN')} {seasonCountdown(Date.now()).toUpperCase()}</div><h2>{t(division.name)}</h2><p>{humanCount} {t('REAL MANAGERS')} · {ZONE_SIZE - humanCount} {t('BOTS')} · OVR {division.ovrMin}–{division.ovrMax} · Ялалт: +{LEAGUE_WIN_COINS} Зоос{league.division === divisions.length - 1 ? ` · ${t('Top 16 World Elite')}` : ''}</p></div><div className="league-progress"><span>{t('TODAY')}</span><strong>{Math.min(slot, SLOTS_PER_DAY)} / {SLOTS_PER_DAY}</strong><div className="league-progress-bar"><i style={{ width: `${Math.round((Math.min(slot, SLOTS_PER_DAY) / SLOTS_PER_DAY) * 100)}%` }} /></div>{leagueOpponentTeam ? <button type="button" className="league-next-opponent" onClick={() => openNextOpponent()}><small>{`${t('Next:')} ${leagueOpponentTeam.name} · ${leagueOpponentTeam.ovr} OVR`}</small></button> : <small>{t('Next opponent loading')}</small>}</div></div>
        <div className={`league-season-progress ${ourRank <= promoteCount ? 'in-zone' : ''}`}><div className="season-progress-metrics"><div><small>{t('PROMOTION ZONE')}</small><strong>{t('TOP')} {promoteCount}</strong></div><div><small>{t('YOUR POSITION')}</small><strong>#{ourRank}</strong></div><div><small>{t('SEASON PRIZE')}</small>{seasonPrize > 0 ? <strong><Coins size={12} /> {seasonPrize.toLocaleString()}</strong> : <strong className="season-prize-empty">{t('NO PRIZE')}</strong>}</div><div><small>{t('PROMOTION REWARD')}</small>{promotionReward > 0 ? <strong><Coins size={12} /> +{promotionReward.toLocaleString()}</strong> : <strong className="season-prize-empty">{t('NO REWARD')}</strong>}</div></div><div className="league-progress-bar season"><i style={{ width: `${seasonMonthProgress}%` }} /></div></div>
      </div>
      <RecentForm entries={recentFormEntries} />
      {lastMatchReport && lastReportBoard && <button type="button" className="last-report-card" onClick={() => setScoreboard(lastReportBoard)} aria-label={`${t('Last match report')} · ${lastMatchReport.opponent}`}>
        <span className="last-report-copy"><small>СҮҮЛИЙН ТОГЛОЛТЫН ТОЙМ · VERIFIED</small><strong>{lastMatchReport.opponent}</strong><em>{lastReportBoard.mvp.name} · {t('MVP')} · {lastMatchReport.map.toUpperCase()}</em></span>
        <b>{lastMatchReport.score.us}–{lastMatchReport.score.them}</b>
        <span className={`last-report-state ${lastMatchReport.won ? 'win' : lastMatchReport.draw ? 'draw' : 'loss'}`}>{lastMatchReport.won ? t('VICTORY') : lastMatchReport.draw ? t('DRAW') : t('DEFEAT')}</span>
        <span className="last-report-open">{t('View report')} <ChevronRight size={13} /></span>
      </button>}
      <div className="league-actions"><button className="primary-button" onClick={() => setScrimOpen(true)}><Swords size={16} /> {scrimLimitReached ? <span className="scrim-limit-label">{t(scrimLimitLabel)}</span> : <>{t('Play Scrimmage (Friendly)')} <span className="scrim-count">{scrimsToday}/{SCRIM_DAILY_LIMIT} {t('Daily Scrims')}</span></>}</button><button className="league-ghost" onClick={openChallenge}><Users size={15} /> {t('Challenge Friend')}</button><button className="league-ghost" onClick={() => setShowTopClubs(true)}><Globe size={15} /> {t('Global Top Clubs')}</button><button className="league-ghost league-schedule-button" onClick={() => setShowSchedule(true)}><Calendar size={15} /> {t('Schedule')}</button></div>
      <LeagueStandings teams={standingsRows} division={standingsDivision} divisionName={t(divisions[standingsDivision].name)} zone={t(zoneLabel(standingsDivision === league.division ? zoneIndex : 0))} teamName={teamName} emblem={emblem} accent={accent} managerTitle={managerTitle} onTeam={openStandingsTeam} onDivision={setStandingsDivision} loading={standingsLoading} />
    </div>
    {scrimModal}
    {challengeModal}
    {showSchedule && <LeagueScheduleModal teams={scheduleTeams} ownId={scheduleOwnId} dayKey={scheduleDayKey} division={league.division} season={league.season} slot={slot} currentRound={scheduleCurrentRound} recorded={scheduleRecorded} onClose={() => setShowSchedule(false)} />}
    {showTopClubs && <GlobalClubsBoard userId={userId} selfClub={ownClubRow} managerTitle={managerTitle} botsByDivision={standingsBots} season={league.season} onTrade={onTrade} onClose={() => setShowTopClubs(false)} onChallenge={(manager) => { setShowTopClubs(false); beginChallenge(manager); }} />}
    {browseDivision !== null && <DivisionBrowser teamName={teamName} division={browseDivision} ecosystem={ecosystem} liveTeams={browseDivision === league.division && sortedTeams.length ? sortedTeams : null} onDivision={setBrowseDivision} onTeam={(team, standing) => setScoutTeam({ team, standing })} onClose={() => setBrowseDivision(null)} />}
    {scoutTeam && <TeamRosterModal team={scoutTeam.team} standing={scoutTeam.standing} onClose={() => setScoutTeam(null)} />}
    {managerTeam && <ManagerRosterModal team={managerTeam} division={managerTeamDivision} zone={zoneLabel(managerTeamDivision === league.division ? zoneIndex : 0)} userId={userId} onTrade={onTrade} onClose={() => setManagerTeam(null)} />}
    {recapModal}
    {scoreboardModal}
  </>;
}


/** Own-division 24-round schedule: fixed rounds 1–15, ranked rounds 16–24. */
function LeagueScheduleModal({ teams, ownId, dayKey, division, season, slot, currentRound, recorded, onClose }: {
  teams: LeagueTeam[];
  ownId: string;
  dayKey: string;
  division: number;
  season: number;
  slot: number;
  currentRound: number;
  recorded: LockedFixture[];
  onClose: () => void;
}) {
  const { t } = useI18n();
  const twoStageDay = isTwoStageSlot(dayKey, 15);
  const fixtures = useMemo(() => planLeagueRoundFixtures({
    teams, round: SLOTS_PER_DAY, dayKey, division, season, existing: recorded,
  }).fixtures, [teams, dayKey, division, season, recorded]);
  const rankBySlot = useMemo(() => {
    const ranks = new Map<number, Map<string, number>>();
    if (!twoStageDay) return ranks;
    for (let rankSlot = 15; rankSlot < SLOTS_PER_DAY; rankSlot += 1) {
      // At the start of each round the rank comes from every round before it.
      const prior = fixtures.filter((fixture) => fixture.round < rankSlot);
      const table = simulateLeagueTable(teams, rankSlot, dayKey, division, season, undefined, prior);
      ranks.set(rankSlot, new Map(rankLeagueTeams(table).map((teamId, index) => [teamId, index + 1])));
    }
    return ranks;
  }, [teams, dayKey, division, season, fixtures, twoStageDay]);
  const byRound = new Map<number, typeof fixtures>();
  fixtures.forEach((fixture) => {
    const group = byRound.get(fixture.round);
    if (group) group.push(fixture); else byRound.set(fixture.round, [fixture]);
  });
  const nameById = new Map(teams.map((team) => [team.id, team.name]));
  const rounds = Array.from({ length: SLOTS_PER_DAY }, (_, index) => ({
    slot: index,
    number: index + 1,
    time: `${String(index).padStart(2, '0')}:30`,
    fixtures: byRound.get(index) ?? [],
  }));
  return <div className="league-overlay division-overlay" onClick={onClose}>
    <div className="division-modal league-schedule-modal" onClick={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-label={t('Schedule')}>
      <button type="button" className="overlay-close" onClick={onClose} aria-label={t('Close')}><X size={18} /></button>
      <div className="division-modal-head">
        <div className="division-modal-copy">
          <div className="eyebrow orange">{t('DIVISION')} {division + 1} · {SLOTS_PER_DAY} {t('Rounds')}</div>
          <h2>{t('Schedule')}</h2>
          <p>{t('League time (UTC+8)')} · {t('Round')} 1 00:30 – 24 23:30</p>
        </div>
      </div>
      {twoStageDay && <div className="schedule-stage-intro">{t('Rounds 16–24 are paired by rank (#1 vs #10).')}</div>}
      <div className="schedule-rounds">
        {rounds.map((round) => (
          <Fragment key={round.slot}>
            {twoStageDay && round.slot === 15 && <div className="schedule-stage-note">{t('Rankings refresh at the start of every round from the current table.')}</div>}
            <article className={`schedule-round ${round.number === currentRound ? 'is-current' : ''}`}>
              <header className="schedule-round-head">
                <span>{t('Round')} {round.number}</span>
                <b>{round.time}</b>
                {round.number === currentRound && <em>{t('Current round')}</em>}
                <small>{round.fixtures.length} {t('Fixtures')}</small>
              </header>
              <div className="schedule-round-pairs">
                {round.fixtures.map((fixture) => {
                  const homeOwn = fixture.homeId === ownId;
                  const awayOwn = fixture.awayId === ownId;
                  const showRank = twoStageDay && round.slot >= 15;
                  const rankById = showRank ? rankBySlot.get(round.slot) : undefined;
                  const homeRank = rankById?.get(fixture.homeId);
                  const awayRank = rankById?.get(fixture.awayId);
                  return <div className="schedule-pair" key={`${round.slot}|${fixture.homeId}|${fixture.awayId}`}>
                    <span className={`schedule-team ${homeOwn ? 'is-own' : ''}`}>
                      <span className="schedule-team-name">{nameById.get(fixture.homeId) ?? 'BYE'}</span>
                      {homeRank !== undefined && <span className="schedule-rank">#{homeRank}</span>}
                    </span>
                    <i>vs</i>
                    <span className={`schedule-team ${awayOwn ? 'is-own' : ''}`}>
                      <span className="schedule-team-name">{nameById.get(fixture.awayId) ?? 'BYE'}</span>
                      {awayRank !== undefined && <span className="schedule-rank">#{awayRank}</span>}
                    </span>
                  </div>;
                })}
              </div>
            </article>
          </Fragment>
        ))}
      </div>
      <div className="confirm-actions"><button type="button" className="league-ghost" onClick={onClose}>{t('Close')}</button></div>
    </div>
  </div>;
}

function PostMatchScoreboard({ board, teamName, emblem, accent, opponentName, onClose }: { board: MatchScoreboard; teamName: string; emblem?: EmblemId; accent?: string; opponentName: string; onClose: () => void }) {
  const { t } = useI18n();
  const rowsFor = (side: 'us' | 'them') => board.rows.filter((row) => row.team === side);
  const mvpOnOurTeam = board.mvp.team === 'us';
  const opponentLabel = opponentName || board.opponentName;
  return <div className="league-overlay postmatch-overlay" onClick={onClose}>
    <div className="postmatch-modal" onClick={(event) => event.stopPropagation()}>
      <button className="overlay-close" onClick={onClose} aria-label={t('Close scoreboard')}><X size={18} /></button>
      <div className="postmatch-head">
        <div><div className="eyebrow orange">{t('POST-MATCH REPORT ·')} {board.rounds} {t('ROUNDS')}</div><h2>{board.score.us > board.score.them ? t('Victory') : t('Defeat')} · {board.score.us}–{board.score.them}</h2></div>
        <span className={`postmatch-bonus ${mvpOnOurTeam ? 'paid' : ''}`}>{mvpOnOurTeam ? `+50 ${t('MVP BONUS')}` : t('MATCH COMPLETE')}</span>
      </div>
      <div className="postmatch-teams">
        <div className="postmatch-team"><TeamEmblem emblem={emblem} accent={accent} size={26} /><div><strong>{clubLabel(teamName)}</strong><small>{t('ACTIVE FIVE')}</small></div><b>{board.score.us}</b></div>
        <span className="postmatch-vs">VS</span>
        <div className="postmatch-team opponent"><b>{board.score.them}</b><div><strong>{opponentLabel}</strong><small>{t('OPPONENT')}</small></div><span className="team-emblem"><ClubCrest seed={opponentLabel} size={28} /></span></div>
      </div>
      {(['us', 'them'] as const).map((side) => <div className="postmatch-block" key={side}>
        <div className="postmatch-block-head"><span>{t('PLAYER')}</span><span>K</span><span>A</span><span>D</span><span>ADR</span><span>{t('RATING')}</span></div>
        {rowsFor(side).map((row, index, rows) => <div key={`${row.team}-${row.name}`} className={`scoreboard-row ${row.mvp ? 'is-mvp' : ''} ${index === rows.length - 1 ? 'scoreboard-row-last pb-3' : ''}`}>
          <span className="scoreboard-player">{row.mvp && <i className="mvp-badge">★ {t('MATCH MVP')}</i>}<b>{row.name}</b><small>{t(roleLabel(row.role))}</small></span>
          <span>{row.kills}</span><span>{row.assists}</span><span>{row.deaths}</span><span>{row.adr}</span><strong>{row.rating.toFixed(2)}</strong>
        </div>)}
      </div>)}
      <div className="postmatch-foot">{mvpOnOurTeam ? <>★ <b>{board.mvp.name}</b> {t('is your Match MVP — +50 coins added.')}</> : <>★ <b>{board.mvp.name}</b> {t('won the Match MVP award.')}</>}</div>
      <button className="primary-button postmatch-continue" onClick={onClose}>{t('Continue')}</button>
    </div>
  </div>;
}

function GlobalClubsBoard({ userId, selfClub, managerTitle, botsByDivision, season, onTrade, onClose, onChallenge }: { userId: string | null; selfClub?: { userId: string; clubName: string; managerName: string; division: number; ovr: number; strength?: number; joinRound?: number } | null; managerTitle?: string; botsByDivision?: Array<Array<{ id: string; name: string; ovr: number }>>; season?: number; onTrade?: (target: TradeTarget) => void; onClose: () => void; onChallenge?: (manager: ChallengeManager) => void }) {
  const { t } = useI18n();
  const [rows, setRows] = useState<TopClubRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [previewClub, setPreviewClub] = useState<TopClubRow | null>(null);
  useEffect(() => {
    let active = true;
    let delivered = false;
    // Whatever Supabase answers (or fails to answer), this window stops showing
    // "loading" and always renders a state a manager can act on.
    const failsafe = window.setTimeout(() => {
      if (!active || delivered) return;
      delivered = true;
      setFailed(true);
      setRows([]);
    }, 15000);
    // The leaderboard reads the canonical Division Standings, so its
    // Div / W-D-L / RD / PTS / OVR match the league table exactly, while the
    // registered clubs are rendered as soon as their registry rows arrive.
    void (async () => {
      try {
        const result = await standingsService.fetchGlobalClubs(500, leagueDayKey(), botsByDivision, {
          self: selfClub,
          season,
          onRegistry: (registered) => {
            if (!active) return;
            delivered = true;
            setRows((current) => chooseLeaderboardSnapshot(current, registered));
          },
        });
        if (!active) return;
        delivered = true;
        setRows(result);
        // A stored OVR can predate the five-card + coach TACTICAL formula (the old
        // 50 placeholder), so every listed club is re-read from the lineup it
        // publishes. Small batches keep a full registry from firing every read at
        // once, the result is cached for 5 minutes per club, and a failed preview
        // leaves the club listed with its registry rating.
        const patched = [...result];
        const batchSize = 6;
        for (let index = 0; index < patched.length; index += batchSize) {
          const batch = await Promise.all(patched.slice(index, index + batchSize).map(async (club) => {
            try {
              const ovr = await resolveRemoteTeamOvr(club.userId);
              return ovr > 0 ? { ...club, teamOvr: ovr } : club;
            } catch { return club; }
          }));
          if (!active) return;
          patched.splice(index, batch.length, ...batch);
          setRows([...patched]);
        }
      } catch (error) {
        if (!active || delivered) return;
        delivered = true;
        console.warn('[leaderboard] Could not load the global clubs.', error);
        setFailed(true);
        setRows([]);
      } finally {
        if (active) window.clearTimeout(failsafe);
      }
    })();
    return () => { active = false; window.clearTimeout(failsafe); };
  }, []);
  return <div className="league-overlay division-overlay" onClick={onClose}><div className="division-modal" onClick={(event) => event.stopPropagation()}>
    <button className="overlay-close" onClick={onClose}><X size={18} /></button>
    <div className="division-modal-head">
      <div className="division-modal-copy"><div className="eyebrow orange">{t('GLOBAL LEADERBOARD')} · {rows?.length ?? 0} {t('CLUBS')}</div><h2>{t('Global Top Clubs')}</h2><p>{t('Ranked by division, then points, then team rating (OVR).')}</p><p>{t('Click a club to preview its lineup and challenge it.')}</p></div>
    </div>
    <div className="league-table division-table global-clubs-table">
      <div className="league-table-head"><span>#</span><span>{t('CLUB')}</span><span>{t('DIV')}</span><span>{t('W/L')}</span><span>{t('RD')}</span><span>{t('PTS')}</span></div>
      {rows?.map((club) => { const emblem = club.emblem as EmblemId; const isUser = Boolean(userId && club.userId === userId); return <button type="button" key={club.userId} className={`league-row league-row-button ${isUser ? 'is-user' : ''}`} onClick={() => setPreviewClub(club)} aria-label={`${club.clubName} · ${club.managerName} · ${t('Club squad')}`}>
        <span className="league-rank">{club.rank}</span>
        <span className="league-club"><TeamEmblem emblem={emblem} size={16} /><b>{clubLabel(club.clubName)}</b>{isUser && <i>{t('YOU')}</i>}<small>{club.managerName}{isUser && managerTitle ? <em className="manager-title-badge">🏅 {t(managerTitle)}</em> : null} · OVR {club.teamOvr}</small></span>
        <span>{club.division + 1}</span><span>{club.wins}/{club.losses}</span><span>{club.roundDiff > 0 ? `+${club.roundDiff}` : club.roundDiff}</span><strong>{club.points}</strong>
      </button>; })}
      {rows && !rows.length && <div className="division-empty">{failed ? t('The global leaderboard could not load. Reopen this window to retry.') : t('No clubs on the global leaderboard yet.')}</div>}
      {!rows && <div className="division-empty">{t('Loading the global leaderboard…')}</div>}
    </div>
    {previewClub && <ClubSquadPreviewModal club={previewClub} userId={userId} onTrade={onTrade} onClose={() => setPreviewClub(null)} onChallenge={onChallenge} />}
  </div></div>;
}

/**
 * World Leaderboard club preview: the manager's active five plus head coach,
 * team rating and division record, with a direct Best-of-3 challenge.
 */
function ClubSquadPreviewModal({ club, userId, onTrade, onClose, onChallenge }: { club: TopClubRow; userId: string | null; onTrade?: (target: TradeTarget) => void; onClose: () => void; onChallenge?: (manager: ChallengeManager) => void }) {
  const { t } = useI18n();
  const [preview, setPreview] = useState<ClubPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [inspect, setInspect] = useState<InspectCard | null>(null);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setPreview(null);
    void fetchClubPreview(club.userId).then((result) => {
      if (!active) return;
      setPreview(result);
      setLoading(false);
    });
    return () => { active = false; };
  }, [club.userId]);

  const owned = useMemo(() => (preview?.players ?? []).flatMap((player: ClubPreviewPlayer) => {
    const card = cardFromSnapshot({ ...player, id: player.instanceId }, 'preview');
    return card ? [card] : [];
  }), [preview]);
  // Every club always fields a coach; an empty id only means the rival's save
  // predates coach persistence, so fall back to the Starter Coach.
  const coach = preview ? remoteCoachFor(preview.coachId, preview.coachStars) : undefined;
  const baseChemistry = calculateChemistry(owned, []);
  const chemistry = Math.min(100, baseChemistry + (coach?.chemBonus ?? 0));
  // Team OVR is the five-player average + coach TACTICAL + chemistry, never a
  // stale 50, and it is the same value the standings row lists.
  const teamOvr = preview?.players.length ? squadTeamOvr(preview.players, coach?.tacticalBonus ?? 0, chemistry) : club.teamOvr;
  const divisionInfo = divisions[Math.max(0, Math.min(divisions.length - 1, preview?.division ?? club.division))];
  const isSelf = Boolean(userId && club.userId === userId);
  const manager: ChallengeManager = {
    userId: club.userId,
    clubName: preview?.clubName ?? club.clubName,
    managerName: preview?.managerName ?? club.managerName,
    avatar: preview?.avatar ?? 'falcon',
    division: preview?.division ?? club.division,
    xp: 0,
    ovr: teamOvr,
    roster: preview?.roster?.length
      ? preview.roster
      : owned.map((card) => {
        const power = cardPower(card);
        return { role: card.role, name: card.name, team: card.team, tier: card.tier, ovr: power.ovr, aim: power.aim, rfl: power.rfl, sns: power.sns, clt: power.clt };
      }),
  };

  return <div className="league-overlay roster-overlay club-preview-overlay" onClick={onClose}><div className="roster-modal club-preview-modal" onClick={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-label={`${club.clubName} ${t('Club squad')}`}>
    <button className="overlay-close" onClick={onClose} aria-label={t('Close')}><X size={18} /></button>
    <div className="roster-head">
      <div className="club-preview-emblem"><TeamEmblem emblem={club.emblem as EmblemId} accent={DEFAULT_ACCENT} size={34} /></div>
      <div className="roster-head-copy">
        <div className="eyebrow orange">{t('CLUB SQUAD')} · {t('DIV')} {(preview?.division ?? club.division) + 1}</div>
        <h2>{clubLabel(preview?.clubName ?? club.clubName)}</h2>
        <p>{t('Manager')} <strong>{preview?.managerName ?? club.managerName}</strong> · {t(divisionInfo.name)} · {club.wins}{t('W')}–{club.losses}{t('L')} · {club.roundDiff >= 0 ? '+' : ''}{club.roundDiff} {t('RD')} · {club.points} {t('PTS')}</p>
      </div>
    </div>
    <div className="club-preview-stats">
      <span><small>{t('TEAM OVR')}</small><strong>{teamOvr}</strong></span>
      <span><small>{t('CHEMISTRY')}</small><strong>{chemistry}</strong></span>
      <span><small>{t('DIVISION RECORD')}</small><strong>{club.wins}–{club.losses}</strong></span>
      <span><small>{t('POINTS')}</small><strong>{club.points}</strong></span>
    </div>
    <div className="club-preview-heading"><span>{t('ACTIVE FIVE')}</span>{owned.length > 0 && <small>{owned.length}/5 {t('fielded')}</small>}</div>
    <div className="roster-grid">
      {owned.map((card) => <FutCard key={card.instanceId} card={card} compact onClick={() => setInspect(card)} />)}
    </div>
    {loading && <div className="division-empty">{t('Loading the club…')}</div>}
    {!loading && !owned.length && <div className="division-empty">{t('This club has not published a lineup yet.')}</div>}
    <div className="club-preview-heading club-preview-coach-heading">
      <span>{t('HEAD COACH · 6TH CARD')}</span>
      {coach && <small>+{coach.chemBonus} {t('CHEM')} · +{coach.tacticalBonus} {t('TAC')}</small>}
    </div>
    {coach
      ? <div className="club-preview-coach-slot"><CoachCollectibleCard coach={coach} /></div>
      : <div className="club-preview-coach">
        <span className="club-preview-coach-label">{t('Head Coach')}</span>
        <strong>{loading ? '—' : t('No coach equipped')}</strong>
        <small>{t('No chemistry or tactical bonus')}</small>
      </div>}
    <div className="confirm-actions club-preview-actions">
      <button type="button" className="league-ghost" onClick={onClose}>{t('Close')}</button>
      {onTrade && !isSelf && <button type="button" className="league-ghost trade-open-button" onClick={() => { onTrade({ userId: club.userId, managerName: preview?.managerName ?? club.managerName, clubName: preview?.clubName ?? club.clubName }); onClose(); }}>🤝 {t('Offer Trade')}</button>}
      <button type="button" className="primary-button" disabled={isSelf || !owned.length || !onChallenge} onClick={() => onChallenge?.(manager)}><Swords size={14} /> {t('Challenge')}</button>
    </div>
    {isSelf && <div className="division-note"><span>{t('This is your own club.')}</span></div>}
  </div>
    {inspect && <CardInspectModal card={inspect} onClose={() => setInspect(null)} />}
  </div>;
}

function DivisionBrowser({ division, ecosystem, liveTeams, onDivision, onTeam, onClose, teamName }: { division: number; ecosystem: EcoTeam[]; teamName?: string; liveTeams: LeagueTeam[] | null; onDivision: (division: number) => void; onTeam: (team: EcoTeam, standing?: LeagueTeam) => void; onClose: () => void }) {
  const { t } = useI18n();
  const info = divisions[division];
  const ecoRoster = ecoTeamsInDivision(ecosystem, division).map(displayEcoTeam);
  // Browsed divisions use the same division-local, 16-club schedule as the live
  // room: every club reports the exact elapsed round with consistent W/L/RD.
  const ecoSimulation = simulateLeagueTable(
    ecoRoster.map((team) => ({ ...team, kind: 'bot' as const })),
    leagueRoundsElapsed(),
    leagueDayKey(),
    division,
  );
  const ecoById = new Map(ecoRoster.map((team) => [team.id, team]));
  const ecoTable = sortLeague(ecoSimulation).map((row) => ({
    ...(ecoById.get(row.id) ?? ecoRoster[0]),
    ...row,
    // Scouting rows keep the legacy W/L strip; D 12–12 is a standings badge.
    form: (row.form ?? []).filter((entry): entry is 'W' | 'L' => entry === 'W' || entry === 'L'),
  }));
  const clubs = liveTeams ?? ecoTable;
  return <div className="league-overlay division-overlay" onClick={onClose}><div className="division-modal" onClick={(event) => event.stopPropagation()}>
    <button className="overlay-close" onClick={onClose}><X size={18} /></button>
    <div className="division-modal-head">
      <div className="division-modal-copy"><div className="eyebrow orange">{t('DIVISION')} {division + 1} / 15 · {clubs.length} {t('CLUBS')}</div><h2>{t(info.name)}</h2><p>OVR {info.ovrMin}–{info.ovrMax} · {t('Season prize')} <Coins size={12} /> {info.reward.toLocaleString()}</p><p className="division-prize-split">1–3-Р БАЙР ШАГНАЛТАЙ · 1st 100% · 2nd 65% · 3rd 40%</p><p>{t('Click any club to open its scouting report.')}</p></div>
      <div className="division-switch"><button onClick={() => onDivision(Math.max(0, division - 1))} disabled={division === 0} aria-label={t('Lower division')}>−</button><span><b>{division + 1}</b><small>/ 15</small></span><button onClick={() => onDivision(Math.min(divisions.length - 1, division + 1))} disabled={division === divisions.length - 1} aria-label={t('Higher division')}>+</button></div>
    </div>
    <div className="league-table division-table">
      <div className="league-table-head"><span>#</span><span>{t('CLUB')}</span><span>{t('P')}</span><span>{t('W')}</span><span>{t('L')}</span><span>{t('RD')}</span><span>{t('PTS')}</span></div>
      {liveTeams ? liveTeams.map((team, index) => { const rank = index + 1; const zone = rank <= 3 ? 'promotion' : division > 0 && rank >= 14 ? 'relegation' : ''; const eco = ecoTeamById(ecosystem, ecoIdOf(team)); return <div key={team.id} className={`league-row ${zone} ${team.id === 'user' ? 'is-user' : ''}`}>
        <span className="league-rank">{rank}</span>
        <span className="league-club">{team.id !== 'user' && <ClubCrest seed={team.id || team.name} size={18} />}{eco ? <button className="team-link" onClick={() => onTeam(eco, team)}>{team.id === 'user' ? clubLabel(teamName) : team.name}</button> : <b>{team.id === 'user' ? clubLabel(teamName) : team.name}</b>}<em className={`seat-badge ${teamKind(team) === 'bot' ? 'bot' : 'player'}`}>{teamKind(team) === 'bot' ? t('BOT') : t('PLAYER')}</em>{team.id === 'user' && <i>{t('YOU')}</i>}<small>{team.manager ? `${team.manager} · ` : ''}OVR {team.ovr}</small></span>
        <span>{team.played}</span><span>{team.wins}</span><span>{team.losses}</span><span>{team.roundDiff > 0 ? `+${team.roundDiff}` : team.roundDiff}</span><strong>{team.points}</strong>
      </div>; }) : ecoTable.map((team, index) => { const rank = index + 1; const zone = rank <= 3 ? 'promotion' : division > 0 && rank >= 14 ? 'relegation' : ''; return <div key={team.id} className={`league-row ${zone}`}>
        <span className="league-rank">{rank}</span>
        <span className="league-club"><ClubCrest seed={team.id || team.name} size={18} /><button className="team-link" onClick={() => onTeam(team, team)}>{team.name}</button><small>OVR {team.ovr} · {t('FORM')} {formForTeam(team).length ? formForTeam(team).join(' · ') : '—'}</small></span>
        <span>{team.played}</span><span>{team.wins}</span><span>{team.losses}</span><span>{team.roundDiff > 0 ? `+${team.roundDiff}` : team.roundDiff}</span><strong>{team.points}</strong>
      </div>; })}
      {!clubs.length && <div className="division-empty">{t('No clubs registered in this division yet.')}</div>}
    </div>
    <div className="division-note"><span className="promotion">{t('1–3 promote at 00:00')}</span>{division > 0 && <span className="relegation">{t('14–16 relegate at 00:00')}</span>}<span>{t('All 15 divisions move every midnight')}</span></div>
  </div></div>;
}

function ManagerRosterModal({ team, division, zone, userId, onTrade, onClose }: { team: LeagueTeam; division: number; zone: string; userId: string | null; onTrade?: (target: TradeTarget) => void; onClose: () => void }) {
  const { t } = useI18n();
  const localSquad = team.squad ?? [];
  // A live standings seat carries no cards: read the manager's real active five
  // and head coach from their Supabase profile / save_data instead of claiming
  // they never locked a squad.
  const remoteUserId = team.userId || (team.id.startsWith('online-') ? team.id.slice('online-'.length) : '');
  const [preview, setPreview] = useState<ClubPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [inspect, setInspect] = useState<InspectCard | null>(null);
  useEffect(() => {
    if (localSquad.length || !remoteUserId) { setPreview(null); setLoading(false); return; }
    let active = true;
    setLoading(true);
    void fetchClubPreview(remoteUserId).then((result) => {
      if (!active) return;
      setPreview(result);
      setLoading(false);
    });
    return () => { active = false; };
  }, [remoteUserId, localSquad.length]);
  const avatar = avatarDetails[(team.avatar ?? 'ghost') as Avatar] ?? avatarDetails.ghost;
  const info = divisions[Math.max(0, Math.min(divisions.length - 1, division))];
  const managerPerks = [team.perk, team.perk2].filter((perk): perk is string => Boolean(perk));
  // Every club always fields a coach; an empty id only means the rival's save
  // predates coach persistence, so fall back to the club/Starter Coach.
  const equippedCoach = preview ? coachFor(preview.coachId) : undefined;
  const coach = equippedCoach
    ? coachWithStars(equippedCoach, preview?.coachStars?.[equippedCoach.id])
    : coachForClub(team.name, team.ovr);
  const remotePlayers = preview?.players ?? [];
  // Header Team OVR: true average of the five active cards + coach TACTICAL +
  // chemistry, the one number every other club screen shows.
  const previewOwned = useMemo(() => (preview?.players ?? []).flatMap((player) => {
    const card = cardFromSnapshot({ ...player, id: player.instanceId }, 'rating');
    return card ? [card] : [];
  }), [preview]);
  const previewChemistry = previewOwned.length
    ? Math.min(100, calculateChemistry(previewOwned, []) + coach.chemBonus)
    : 0;
  const squadOvr = remotePlayers.length ? squadTeamOvr(remotePlayers, coach.tacticalBonus, previewChemistry) : team.ovr;
  return <div className="league-overlay roster-overlay" onClick={onClose}><div className="roster-modal manager-modal" onClick={(event) => event.stopPropagation()}>
    <button className="overlay-close" onClick={onClose}><X size={18} /></button>
    <div className="roster-head">
      <div className="manager-portrait" style={{ backgroundColor: avatar.color }}>{avatar.icon}</div>
      <div className="roster-head-copy"><div className="eyebrow orange">{t('REAL MANAGER · DIV')} {division + 1} • {zone.toUpperCase()}</div><h2>{team.name}</h2><p>{t('Manager')} <strong>{preview?.managerName ?? team.manager ?? t('MANAGER')}</strong> · {t(info.name)} · {t('Team OVR')} {squadOvr} · {team.points} PTS · {team.wins}W · {team.losses}L</p>
        <div className="manager-perks">{managerPerks.length ? managerPerks.map((perk) => <span key={perk} className="perk-chip"><Target size={12} /> {t(perk)}{perk in perkDetails ? ` · ${t(perkDetails[perk as Perk])}` : ''}</span>) : <span className="perk-chip">{t('No manager perks')}</span>}</div>
      </div>
    </div>
    <div className="roster-card-grid">
      {localSquad.length
        ? localSquad.map((card) => { const visual = { ...rosterVisualCard(card, team.name, card.name.length * 11 + card.ovr), level: Math.max(1, card.level) }; return <FutCard key={`${card.name}-${card.role}`} card={visual} compact onClick={() => setInspect(visual)} />; })
        : remotePlayers.map((player) => { const visual = { ...rosterVisualCard(player, team.name, player.name.length * 13 + player.ovr), level: Math.max(1, player.level) }; return <FutCard key={`${player.instanceId}-${player.role}`} card={visual} compact onClick={() => setInspect(visual)} />; })}
      <CoachCollectibleCard coach={coach} compact />
    </div>
    {loading && <div className="division-empty">{t('Loading the club…')}</div>}
    {!loading && !localSquad.length && !remotePlayers.length && <div className="division-empty">{t('This manager has not locked a 5-card squad yet.')}</div>}
    <div className="club-preview-heading club-preview-coach-heading">
      <span>{t('HEAD COACH · 6TH CARD')}</span>
      <small>+{coach.chemBonus} {t('CHEM')} · +{coach.tacticalBonus} {t('TAC')}</small>
    </div>
    <div className="division-note"><span className="promotion">{t('Promote')} 1–{promotionSlots(division, 1)} {t('after')} {SLOTS_PER_DAY} {t('matches')}</span>{division > 0 && <span className="relegation">{t('Relegate')} 14–16 {t('when the table closes')}</span>}{division === 0 && <span>{t('Division 1 is the floor — no relegation')}</span>}<span>{t('Team OVR = 5-player average + coach power + chemistry')}</span>{onTrade && remoteUserId && remoteUserId !== userId && <button type="button" className="league-ghost trade-open-button" onClick={() => { onTrade({ userId: remoteUserId, managerName: preview?.managerName ?? team.manager ?? t('Manager'), clubName: preview?.clubName ?? team.name }); onClose(); }}>🤝 {t('Offer Trade')}</button>}</div>
  </div>
    {inspect && <CardInspectModal card={inspect} onClose={() => setInspect(null)} />}
  </div>;
}

/** Converts a scouting roster entry into a full visual card (portrait + flag). */
const rosterVisualCard = (input: {
  name: string;
  role?: string;
  ovr: number;
  level?: number;
  team?: string;
  country?: string;
  aim?: number;
  rfl?: number;
  sns?: number;
  clt?: number;
  portrait?: string;
  serial?: string;
  rarity?: string;
  oneOfOne?: boolean;
  myPro?: boolean;
  myProXp?: number;
  myProClub?: string;
  myProStyle?: string;
  myProCrest?: string;
  myProPhoto?: string;
  pulledBy?: string;
  pulledAt?: number;
  packSource?: string;
  matches?: number;
  mvps?: number;
  wins?: number;
  kills?: number;
  xp?: number;
}, fallbackTeam: string, seed: number): PlayerCard & { myPro?: boolean; myProXp?: number; myProClub?: string; myProStyle?: Avatar; myProCrest?: EmblemId; myProPhoto?: string; kills?: number; wins?: number; xp?: number } => {
  const base = database.find((card) => card.name.trim().toLowerCase() === input.name.trim().toLowerCase());
  const ovr = Math.max(40, Math.min(99, Math.round(input.ovr) || 60));
  const role = (['AWPer', 'Entry', 'IGL', 'Rifler', 'Lurker'] as Role[]).includes(input.role as Role)
    ? input.role as Role
    : base?.role ?? 'Rifler';
  const stats = roleSubStats(ovr, role, input.name || seed);
  const isMyPro = Boolean(input.myPro);
  return {
    id: base?.id ?? `roster-${input.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    name: input.name,
    team: input.team || base?.team || fallbackTeam,
    country: input.country || base?.country || '',
    role,
    // A club-crafted MY PRO keeps its own frame; every player card reads its OVR tier.
    tier: tierFromOvr(ovr),
    ovr,
    aim: Math.max(1, Math.min(99, Math.round(input.aim ?? stats.aim))),
    rfl: Math.max(1, Math.min(99, Math.round(input.rfl ?? stats.rfl))),
    sns: Math.max(1, Math.min(99, Math.round(input.sns ?? stats.sns))),
    clt: Math.max(1, Math.min(99, Math.round(input.clt ?? stats.clt))),
    portrait: proPortraitFor(input.name) || input.portrait || base?.portrait,
    serial: isMyPro ? 'MY PRO' : (Boolean(input.oneOfOne) ? '1 OF 1' : normalizeSerialForOvr(ovr, input.serial, `roster-${input.name}`)),
    rarity: isMyPro ? undefined : cardTagForCard({ ovr, oneOfOne: Boolean(input.oneOfOne), serial: input.serial }).name,
    oneOfOne: isMyPro ? false : Boolean(input.oneOfOne),
    myPro: isMyPro,
    myProXp: Math.max(0, Math.floor(Number(input.myProXp) || 0)),
    myProClub: input.myProClub,
    myProStyle: input.myProStyle as Avatar | undefined,
    myProCrest: input.myProCrest as EmblemId | undefined,
    myProPhoto: input.myProPhoto,
    pulledBy: input.pulledBy,
    pulledAt: Number.isFinite(Number(input.pulledAt)) && Number(input.pulledAt) > 0 ? Number(input.pulledAt) : undefined,
    packSource: input.packSource,
    matches: Math.max(0, Math.floor(Number(input.matches) || 0)),
    mvps: Math.max(0, Math.floor(Number(input.mvps) || 0)),
    kills: Math.max(0, Math.floor(Number(input.kills) || 0)),
    wins: Math.max(0, Math.floor(Number(input.wins) || 0)),
    xp: input.xp,
  };
};
/** Every scouted club fields a head coach; use the club's real coach when known. */
const coachForClub = (club: string, ovr: number): CoachCard => {
  const norm = club.trim().toLowerCase();
  const exact = ELITE_COACHES.find((coach) => coach.team.trim().toLowerCase() === norm)
    ?? ELITE_COACHES.find((coach) => {
      const team = coach.team.trim().toLowerCase();
      return norm.includes(team) || team.includes(norm);
    });
  if (exact) return exact;
  return [...ELITE_COACHES].sort((left, right) => Math.abs(left.ovr - ovr) - Math.abs(right.ovr - ovr))[0] ?? STARTER_COACH;
};

/** Five bronze cards whose exact average is the club's 40–46 Division 1 rating. */
const bronzeDivisionRoster = (team: EcoTeam): EcoPlayer[] => {
  const target = Math.max(BRONZE_DIVISION_MIN, Math.min(BRONZE_DIVISION_MAX, Math.round(team.ovr)));
  // Every card gains +1 at level 1, so store one point below the displayed target.
  const baseOvr = target - 1;
  return teamRoster(team).map((player) => {
    const role = roleFromEco(player.role);
    const stats = roleSubStats(baseOvr, role, player.name);
    return { ...player, ovr: baseOvr, ...stats };
  });
};

function TeamRosterModal({ team, standing, onClose }: { team: EcoTeam; standing?: LeagueTeam; onClose: () => void }) {
  const { t } = useI18n();
  const bronzeDivision = team.division === 0;
  const roster = bronzeDivision ? bronzeDivisionRoster(team) : teamRoster(team);
  const form = formForTeam(standing ?? team);
  const wins = standing ? standing.wins : team.wins;
  const losses = standing ? standing.losses : team.losses;
  const roundDiff = standing ? standing.roundDiff : team.roundDiff;
  const played = standing ? standing.played : team.played;
  const average = ecoTeamOvr(team);
  const coachPower = ecoCoachPower(team);
  const divisionInfo = divisions[team.division];
  const coach = coachForClub(team.name, teamAvgOvr(team));
  return <div className="league-overlay roster-overlay" onClick={onClose}><div className="roster-modal" onClick={(event) => event.stopPropagation()}>
    <button className="overlay-close" onClick={onClose}><X size={18} /></button>
    <div className="roster-head">
      <div className="roster-badge" style={{ '--tier-color': forOvr(average).color } as React.CSSProperties}><span>{t('DIV')} {team.division + 1}</span><strong>{average}</strong><small>{t('TEAM OVR')}</small></div>
      <div className="roster-head-copy"><div className="eyebrow orange">{t('TEAM ROSTER & SCOUTING')}</div><h2>{team.name}</h2><p>{t(divisionInfo.name)} · {t('Division')} {team.division + 1} / 15 · {wins}W · {losses}L{standing ? ` · ${standing.points} ${t('PTS')}` : ''} · {roundDiff >= 0 ? '+' : ''}{roundDiff} {t('round diff')}{coachPower > 0 ? ` · +${coachPower} OVR ${t('coach power')}` : ''}</p>
        <div className="roster-form"><span>{t('RECENT FORM')}</span>{form.length ? form.map((entry, index) => <b key={`${entry}-${index}`} className={entry === 'W' ? 'win' : 'loss'}>{entry}</b>) : <em>—</em>}</div>
      </div>
    </div>
    <div className="roster-card-grid">
      {roster.map((player) => <FutCard key={`${player.name}-${player.role}`} card={rosterVisualCard(player as EcoPlayer, team.name, player.name.length * 7 + player.ovr)} compact />)}
      <CoachCollectibleCard coach={coach} compact />
    </div>
    <div className="roster-foot"><span><Shield size={13} /> {played} {t('matches played this season')}</span><span>{t('5 PLAYERS + 1 HEAD COACH')} · {t('Ranks 1–3 promote · 14–16 relegate after')} {SLOTS_PER_DAY} {t('matches')} · {t('Team OVR = 5-player average + coach power')}</span></div>
  </div></div>;
}

function MatchRecapModal({ info, onClose }: { info: { matches: LeagueMatchLog[]; coins: number; day: LeagueDayResult | null }; onClose: () => void }) {
  const { t } = useI18n();
  const hasMatches = info.matches.length > 0;
  const wins = hasMatches ? info.matches.filter((match) => match.won).length : Math.max(0, Math.floor(Number(info.day?.wins) || 0));
  // A 12:12 draw is a real league result, so it is never counted as a loss.
  const draws = hasMatches ? info.matches.filter((match) => match.draw && !match.won).length : 0;
  const losses = hasMatches ? info.matches.length - wins - draws : Math.max(0, Math.floor(Number(info.day?.losses) || 0));
  const matchCount = hasMatches ? info.matches.length : wins + draws + losses;
  const record = draws ? `${wins}W — ${draws}D — ${losses}L` : `${wins}W — ${losses}L`;
  const day = info.day;
  const nextDivision = day ? (day.promoted ? day.division + 2 : day.relegated ? day.division : day.division + 1) : 0;
  const eliteBonus = Boolean(day && !day.promoted && day.division === divisions.length - 1 && day.rank <= promotionSlots(day.division, 1) && day.coins > 0);
  return <div className="league-overlay"><div className="recap-modal">
    <div className={`recap-emblem ${day?.promoted ? 'up' : day?.relegated ? 'down' : ''}`}>{day?.promoted ? <Sparkles size={26} /> : day?.relegated ? <RotateCcw size={26} /> : <Trophy size={26} />}</div>
    <div className="eyebrow orange">{t('MATCH RECAP')}{day ? ` · ${day.dayKey}` : ''}</div>
    <h2>{day?.promoted ? `🎉 ${t('PROMOTED!')}` : day?.relegated ? t('RELEGATED') : matchCount ? `${record} ${t('while you were away')}` : t('Daily league report')}</h2>
    <p>{day ? (day.promoted ? t('Top 3 in your division — the next tier is waiting.') : day.relegated ? t('Bottom 3 finish — rebuild and climb back.') : t('The table closed and your division seat is secured.')) : t('Missed hourly :30 league matches were simulated automatically and the 16-team table is up to date.')}</p>
    <div className="recap-stats"><span><small>{t('MATCHES')}</small><strong>{matchCount}</strong></span><span><small>{draws ? t('W/D/L') : t('WIN / LOSS')}</small><strong>{draws ? `${wins} / ${draws} / ${losses}` : `${wins} / ${losses}`}</strong></span><span><small>{t('COINS')}</small><strong><Coins size={13} /> +{info.coins.toLocaleString()}</strong></span></div>
    {info.matches.length > 0 && <div className="match-recap-list">{info.matches.slice(-12).map((match, index) => <div key={`${match.dayKey}-${match.slot}-${index}`} className={`recap-row ${match.won ? 'win' : match.draw ? 'draw' : 'loss'}`}><span className="recap-slot">{slotClockLabel(match.slot)}</span><b>{match.opponent}</b><span className="recap-score">{match.us} : {match.them}</span><span className="recap-coins">+{match.coins.toLocaleString()}</span></div>)}</div>}
    {day && <div className={`recap-day ${day.promoted ? 'up' : day.relegated ? 'down' : ''}`}><div><strong>{day.promoted ? `🎉 ${t('PROMOTED!')}` : day.relegated ? t('RELEGATED') : t('SEASON COMPLETE')} · {day.promoted || day.relegated ? t('division movement confirmed') : t('standings finalized')}</strong><small>{t('Division')} {day.division + 1} · {t('rank')} #{day.rank} / 16 · {day.wins}W {day.losses}L</small></div><b>{day.promoted ? <><Sparkles size={14} /> {t('Promoted to Division')} {nextDivision} · +{day.coins.toLocaleString()} {t('coins')}</> : day.relegated ? <><RotateCcw size={14} /> {t('Relegated to Division')} {nextDivision}</> : <><BadgeCheck size={14} /> {t('Stayed in Division')} {nextDivision}{eliteBonus ? <> · +{day.coins.toLocaleString()} {t('coins')}</> : null}</>}</b></div>}
    <button className="primary-button season-continue" onClick={onClose}>{t('Continue')} <ChevronRight size={15} /></button>
  </div></div>;
}

function ArenaLive({ opponent, score, round, roundLog, ourSide, alive, paused, speed, setSpeed, onPause, onRound, onSkip, result, onExit, exitLabel, broadcast, resultNote, teamName, emblem, accent, lineup, opponentRoster, economy, tactic, coachTactical, chemistry, opponentChemistry, opponentCoachTactical, opponentStance, radarMap, radarStorageKey, highlight, seed }: { opponent: { name: string; ovr: number; reward: number }; teamName: string; emblem?: EmblemId; accent?: string; lineup: Duelist[]; opponentRoster: RadarDuelist[]; economy: RoundEconomy; tactic: Tactic; coachTactical: number; chemistry: number; opponentChemistry?: number; opponentCoachTactical?: number; opponentStance: Tactic; radarMap: RadarMapId; radarStorageKey: string; highlight: MatchHighlight; seed?: number; score: { us: number; them: number }; round: number; roundLog: Array<{ round: number; usWon: boolean; us: number; them: number }>; ourSide: 'ct' | 't'; alive: { us: number; them: number }; paused: boolean; speed: number; setSpeed: (speed: number) => void; onPause: () => void; onRound: (result: RadarRoundResult) => void; onSkip: () => void; result: 'win' | 'loss' | 'draw' | null; onExit: () => void; exitLabel?: string; broadcast?: boolean; resultNote?: string }) {
  const { t } = useI18n();
  const matchPoint = score.us >= 12 || score.them >= 12;
  return <div className="arena-live-page">{highlight && <div className={`match-highlight ${highlight.kind}`}><span className="match-highlight-icon">{highlight.kind === 'thrifty' ? <Coins size={20} /> : <Flame size={20} />}</span><div><strong>{highlight.title}</strong><small>{highlight.note}</small></div></div>}
    <div className="arena-live-head"><div><div className="eyebrow orange">{broadcast ? <><span className="broadcast-dot" /> {t('LIVE LEAGUE BROADCAST')}</> : t('LIVE ARENA')} · MR12 · {t('ROUND')} {Math.min(round, 24)} / 24 · {ourSide.toUpperCase()} {t('SIDE')}</div><div className="live-score"><strong className="live-club-name"><TeamEmblem emblem={emblem} accent={accent} size={20} /> {clubLabel(teamName)}</strong><b>{score.us}</b><span>:</span><b className="enemy-score">{score.them}</b><strong>{opponent.name.toUpperCase()}</strong></div></div><div className="arena-live-meta"><span><small>{t('ALIVE')}</small><b>{alive.us} — {alive.them}</b></span><span><small>{t('ECONOMY')}</small><b>{t(economy.ours)} / {t(economy.theirs)}</b></span><span><small>{t('AI OVR')}</small><b>{opponent.ovr}</b></span><span><small>{t('FIRST TO')}</small><b>13</b></span></div></div>
    <div className={`mr12-track ${matchPoint ? 'match-point' : ''}`}>
      <div className="mr12-track-head"><span>{t('ROUND BY ROUND · FIRST TO 13')}</span><b>{score.us} : {score.them}</b></div>
      <div className="mr12-cells">
        {Array.from({ length: 24 }, (_, index) => {
          const number = index + 1;
          const entry = roundLog.find((item) => item.round === number);
          const live = !entry && !result && number === round;
          const pending = !entry && !live;
          return <span key={number} className={`mr12-cell ${entry ? (entry.usWon ? 'win' : 'loss') : pending ? 'pending' : 'live'} ${number === 12 ? 'half-end' : ''}`} title={entry ? `Round ${number} · ${entry.usWon ? 'WON' : 'LOST'} · ${entry.us}:${entry.them}` : `Round ${number}`}>{entry ? (entry.usWon ? 'W' : 'L') : number}</span>;
        })}
      </div>
      <div className="mr12-track-foot"><span>{t('CT HALF · R1–12')}</span><span>{t('HALF-TIME SIDE SWAP')}</span><span>{t('T HALF · R13–24')}</span></div>
    </div>
    <div className="arena-live-grid"><div><TacticalRadar mapId={radarMap} ours={lineup} theirs={opponentRoster} opponentName={opponent.name} round={round} score={score} paused={paused || Boolean(result)} speed={speed} broadcast={broadcast} economy={economy} tactic={tactic} coachTactical={coachTactical} chemistry={chemistry} opponentChemistry={opponentChemistry} opponentCoachTactical={opponentCoachTactical} opponentTactic={opponentStance} swapSides={ourSide === 't'} seed={seed} storageKey={radarStorageKey} onRoundEnd={onRound} /><div className="arena-round-history"><span className="arena-round-history-label">{t('ROUND HISTORY')}</span><div className="arena-round-history-strip">{roundLog.length === 0 ? <span className="arena-round-history-empty">{t('R1')} — · {t('R2')} —</span> : roundLog.slice(-16).map((entry) => <span key={entry.round} className={`arena-history-pill ${entry.usWon ? 'win' : 'loss'}`} title={`Round ${entry.round} · ${entry.us}:${entry.them}`}><b>R{entry.round}</b><i>{entry.usWon ? 'W' : 'L'}</i></span>)}</div></div><div className="arena-controls"><button onClick={onPause} className="control-button">{paused ? <Play size={14} fill="currentColor" /> : <span>Ⅱ</span>} {paused ? t('Play') : t('Pause')}</button>{broadcast && <span className="broadcast-controls"><span className="broadcast-dot" /> {t('LIVE')} · {speed}x {t('speed')}</span>}<button onClick={() => setSpeed(speed === 1 ? 2 : speed === 2 ? 4 : 1)} className={`control-button ${speed > 1 ? 'selected' : ''}`}><Zap size={14} /> {speed}x {t('Speed')}</button><button onClick={onSkip} className="control-button accent">{t('Skip to Result')} <Trophy size={14} /></button></div></div></div>{result && <div className="arena-result"><div className={`result-icon ${result}`}>{result === 'win' ? <Trophy size={28} /> : result === 'draw' ? <BadgeCheck size={28} /> : <Shield size={28} />}</div><div className="eyebrow">{t('MATCH COMPLETE · MR12')}</div><h2>{result === 'win' ? t('VICTORY') : result === 'draw' ? t('DRAW') : t('DEFEAT')}</h2><p>{resultNote || (result === 'draw' ? `${score.us}–${score.them} · ${t('Both clubs take 1 point from the 12–12 draw.')}` : result === 'win' ? `${t('You beat')} ${opponent.name} ${score.us}–${score.them} ${t('and earned')} ${opponent.reward.toLocaleString()} ${t('coins')}.` : `${opponent.name} ${t('takes the map')} ${score.them}–${score.us}. ${t('Rebuild and try again.')}`)}</p><button className="primary-button" onClick={onExit}>{exitLabel || t('Return to Arena')} <ChevronRight size={15} /></button></div>}</div>;
}

function ProfilePage({ profile, setProfile, managerXp, trophies, career, myPro, onCreateMyPro, onInspectMyPro, onAbsorbMyPro, onMyProPhotoChange, albumMilestoneClaims, achievements, achievementCtx, onClaimAchievement, onEquipTitle, matchHistory = [], leagueHistory = [], division = 0 }: { profile: Profile; setProfile: (profile: Profile) => void; managerXp: number; trophies: LeagueTrophy[]; career: CareerStats; myPro: OwnedCard | null; onCreateMyPro: () => void; onInspectMyPro: () => void; onAbsorbMyPro: () => void; onMyProPhotoChange: MyProPhotoChange; albumMilestoneClaims: number[]; achievements: AchievementState; achievementCtx: AchievementContext; onClaimAchievement: (id: string) => void; onEquipTitle: (title?: string) => void; matchHistory?: SavedMatchReport[]; leagueHistory?: LeagueAutoMatch[]; division?: number }) {
  const { t } = useI18n();
  // Every value below can arrive from an older local save or cloud row, so the
  // Profile view never trusts a prop to be the shape it was typed as.
  const safeCareer = normalizeCareer(career);
  const safeTrophies = Array.isArray(trophies) ? trophies : [];
  const safeClaims = Array.isArray(albumMilestoneClaims) ? albumMilestoneClaims : [];
  const safeAchievements = normalizeAchievements(achievements);
  const safeAvatar = avatarDetails[profile?.avatar] ?? avatarDetails.falcon;
  const totalMatches = Math.max(0, Number(safeCareer.matches) || 0);
  const totalWins = Math.max(0, Number(safeCareer.wins) || 0);
  const winRate = totalMatches > 0 ? Math.round((totalWins / totalMatches) * 100) : 0;
  const safeHistory = normalizeMatchHistory(matchHistory);
  // Live reports and auto league rounds share the league day|slot key, so a
  // match that appears in both sources is shown only once.
  const historyRows: Array<{ key: string; at: number; kind: SavedMatchReport['kind']; division?: number; opponent: string; map: RadarMapId; score: { us: number; them: number }; won: boolean; draw?: boolean }> = [];
  const historyKeys = new Set<string>();
  safeHistory.forEach((report) => {
    const round = report.kind === 'league' ? liveLeagueRound(report) : null;
    const key = round ? leagueRoundKey(round.dayKey, round.slot) : `live|${report.id}`;
    if (historyKeys.has(key)) return;
    historyKeys.add(key);
    historyRows.push({ key: `live-${report.id}`, at: report.at, kind: report.kind, division: report.division, opponent: report.opponent, map: report.map, score: report.score, won: report.won, draw: report.draw });
  });
  (Array.isArray(leagueHistory) ? leagueHistory : []).forEach((entry) => {
    if (!entry || typeof entry !== 'object' || !entry.id) return;
    if (historyKeys.has(entry.id)) return;
    historyKeys.add(entry.id);
    historyRows.push({ key: `auto-${entry.id}`, at: Number(entry.at) || 0, kind: 'league', division: entry.division, opponent: String(entry.opponent || 'Club'), map: entry.map, score: entry.score, won: Boolean(entry.won), draw: Boolean(entry.draw) });
  });
  const recentHistory = historyRows.sort((a, b) => b.at - a.at).slice(0, 20);
  const mapCounts = safeCareer.mapCounts ?? {};
  const favoriteMap = Object.entries(mapCounts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? '—';
  const [draft, setDraft] = useState<Profile>(profile);
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const [rewardsOpen, setRewardsOpen] = useState(false);
  const [xpGuideOpen, setXpGuideOpen] = useState(false);
  const saveTimer = useRef<number | null>(null);
  useEffect(() => () => { if (saveTimer.current) window.clearTimeout(saveTimer.current); }, []);
  const level = managerLevel(managerXp);
  const progress = levelProgress(managerXp);
  const activeEmblem = EMBLEMS.find((item) => item.id === profile?.emblem) ?? EMBLEMS[0];
  const beginEdit = (): void => { setDraft(profile); setEditing(true); };
  const save = (): void => {
    const next: Profile = { ...draft, nickname: draft.nickname.trim() || t('Manager'), teamName: draft.teamName.trim() };
    setProfile(next);
    setDraft(next);
    setEditing(false);
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    setSaved(true);
    saveTimer.current = window.setTimeout(() => { setSaved(false); saveTimer.current = null; }, 3000);
  };
  return <>
    <PageTitle eyebrow="MANAGER HUB" title="Profile" action={<div className="page-title-actions"><button className="outline-button level-rewards-button" onClick={() => setRewardsOpen(true)}><Gift size={14} /> {t('Level Rewards')}</button><button className="outline-button profile-edit-toggle" onClick={() => editing ? setEditing(false) : beginEdit()}><Pencil size={14} /> {editing ? t('Close Editor') : t('Edit Profile')}</button></div>} />
    <div className="profile-layout">
      <div className="profile-left">
      <div className="profile-card">
        <div className="profile-portrait" style={{ backgroundColor: safeAvatar.color }}>{safeAvatar.icon}</div>
        <h2>{profile.nickname || t('New Manager')}</h2>
        {profile.title && <span className="profile-title-badge">🏅 {t(profile.title)}</span>}
        <p className="profile-club-line"><TeamEmblem emblem={profile.emblem} accent={profile.accent} size={16} /> {clubLabel(profile.teamName)}</p>
        <div className="profile-level">
          <span>{t('MANAGER LEVEL')}</span>
          <button type="button" className="xp-guide-toggle" aria-expanded={xpGuideOpen} aria-label={t('How to earn XP')} title={t('How to earn XP')} onClick={() => setXpGuideOpen((open) => !open)}>?</button>
          <strong>{level >= MANAGER_MAX_LEVEL ? t('50 MAX') : `${level} / ${MANAGER_MAX_LEVEL}`}</strong>
          <div><i style={{ width: `${progress}%` }} /></div>
          <small>{level >= MANAGER_MAX_LEVEL ? t('MAX LEVEL') : `${levelXpInto(managerXp)} / ${levelXpNeeded(managerXp)} XP · ${t('next level')} +${levelReward(level + 1).toLocaleString()} ${t('coins')}`}</small>
          {xpGuideOpen && <aside className="xp-guide-popover" role="dialog" aria-label={t('How to earn XP')}>
            <div className="xp-guide-head"><strong>{t('HOW TO EARN MANAGER XP')}</strong><button type="button" className="xp-guide-close" aria-label={t('Close')} onClick={() => setXpGuideOpen(false)}><X size={13} /></button></div>
            <ul>
              <li><span>{t('League match')}</span><b>+{MANAGER_XP.leagueWin} {t('win')} / +{MANAGER_XP.leagueLoss} {t('loss')}</b></li>
              <li><span>{t('Friend Scrimmage')}</span><b>+{MANAGER_XP.scrimWin} {t('win')} / +{MANAGER_XP.scrimLoss} {t('loss')}</b></li>
              <li><span>{t('Quick Arena win')}</span><b>+100 XP + {t('reward bonus')}</b></li>
              <li><span>{t('Free Daily Pack')}</span><b>+{PACK_XP.daily} XP</b></li>
              <li><span>{t('Starter / Prime Pack')}</span><b>+{PACK_XP.prime} XP</b></li>
              <li><span>{t('Wonderkid / Legend Pack')}</span><b>+{PACK_XP.wonderkid} XP</b></li>
              <li><span>{t('Album Vault lock')}</span><b>+{MANAGER_XP.albumLock} XP {t('per card')}</b></li>
              <li><span>{t('Album 5/5 team')}</span><b>+{MANAGER_XP.albumTeam} XP</b></li>
              <li><span>{t('Trade-Up 10 → 1')}</span><b>+{MANAGER_XP.tradeUp} XP</b></li>
            </ul>
            <small>{t('LV 2–5 need 400 / 500 / 600 / 800 XP · then 1,000 XP per level.')}</small>
          </aside>}
        </div>
      </div>
      <div className="match-history-card">
          <div className="career-card-head"><div><div className="eyebrow orange">{t('MATCH HISTORY')}</div><h3>{t('LAST 20 MATCHES')}</h3></div><Swords size={22} /></div>
          {recentHistory.length === 0
            ? <p className="match-history-empty">{t('No finished match yet.')}</p>
            : <ul className="match-history-list">{recentHistory.map((report) => (
              <li key={report.key} className={report.won ? 'win' : report.draw ? 'draw' : 'loss'}>
                <span className="match-history-result">{report.won ? 'W' : report.draw ? 'D' : 'L'}</span>
                <span className="match-history-copy"><strong>{report.opponent}</strong><small>{String(report.map).toUpperCase()} · {report.kind === 'league' ? `${t(divisions[Math.max(0, Math.min(divisions.length - 1, report.division ?? division ?? 0))]?.name ?? divisions[0].name)} · ${t('League match')}` : report.kind === 'challenge' ? t('Challenge') : t('Scrimmage')} · {new Date(report.at).toLocaleDateString()}</small></span>
                <b>{report.score.us}–{report.score.them}</b>
              </li>
            ))}</ul>}
        </div>
      </div>
      <div className="profile-settings">
        <MyProPanel card={myPro} managerLevel={level} onCreate={onCreateMyPro} onInspect={onInspectMyPro} onAbsorb={onAbsorbMyPro} onPhotoChange={onMyProPhotoChange} />
        <div className="career-card">
          <div className="career-card-head"><div><div className="eyebrow orange">{t('CAREER STATISTICS')}</div><h3>{t('Manager record')}</h3></div><Trophy size={22} /></div>
          <div className="career-grid">
            <div><small>{t('TOTAL MATCHES PLAYED')}</small><strong>{totalMatches}</strong><span>{t('ТОГЛОЛТ')}</span></div>
            <div><small>{t('WIN RATE %')}</small><strong>{winRate}%</strong><span>{totalWins} {t('wins')}</span></div>
            <div><small>{t('FAVORITE MAP')}</small><strong>{favoriteMap}</strong><span>{Number(mapCounts[favoriteMap]) || 0} {t('matches')}</span></div>
            <div><small>{t('TOTAL TROPHIES WON')}</small><strong>{safeTrophies.length}</strong><span>{t('lifted')}</span></div>
            <div className="career-identity"><span className="career-crest-emblem"><TeamEmblem emblem={profile.emblem} accent={profile.accent} size={30} /></span><small>{t('CLUB CREST')}</small><strong>{t(activeEmblem.label)}</strong><span>{clubLabel(profile.teamName)} · {t('Accent')} <i className="profile-accent-dot" style={{ backgroundColor: profile.accent || DEFAULT_ACCENT }} /></span></div>
          </div>
        </div>
        {editing && <div className="profile-edit-panel">
          <div className="settings-block">
            <div className="eyebrow">{t('MANAGER DETAILS')}</div>
            <div className="field-grid">
              <label><span>{t('Manager Nickname')}</span><input value={draft.nickname} onChange={(event) => setDraft({ ...draft, nickname: event.target.value })} maxLength={22} /></label>
              <label><span>{t('Team Name')}</span><input value={draft.teamName} onChange={(event) => setDraft({ ...draft, teamName: event.target.value })} maxLength={22} /></label>
            </div>
          </div>
          <div className="settings-block">
            <div className="eyebrow">{t('CHOOSE AVATAR')}</div>
            <div className="avatar-picker">
              {(Object.keys(avatarDetails) as Avatar[]).map((avatar) => <button key={avatar} onClick={() => setDraft({ ...draft, avatar })} className={draft.avatar === avatar ? 'selected' : ''} style={{ '--avatar-color': avatarDetails[avatar].color } as React.CSSProperties}><span>{avatarDetails[avatar].icon}</span><small>{t(avatarDetails[avatar].label)}</small></button>)}
            </div>
          </div>
          <div className="settings-block">
            <div className="eyebrow">{t("CLUB EMBLEM & ACCENT")}</div>
            <div className="emblem-picker">{EMBLEMS.map((item) => <button key={item.id} type="button" onClick={() => setDraft({ ...draft, emblem: item.id })} className={draft.emblem === item.id ? 'selected' : ''}><TeamEmblem emblem={item.id} accent={draft.accent} size={22} /><small>{t(item.label)}</small></button>)}</div>
            <div className="accent-picker">
              {EMBLEM_ACCENTS.map((color) => <button key={color} type="button" aria-label={`${t('Accent')} ${color}`} onClick={() => setDraft({ ...draft, accent: color })} className={(draft.accent || DEFAULT_ACCENT) === color ? 'selected' : ''} style={{ backgroundColor: color }} />)}
            </div>
          </div>
          <div className="profile-edit-actions">
            <button type="button" className="league-ghost" onClick={() => setEditing(false)}>{t('Cancel')}</button>
            <button type="button" onClick={save} className="primary-button profile-save"><Pencil size={14} /> {t('Save')}</button>
          </div>
        </div>}
        <AchievementsPanel ctx={achievementCtx} state={safeAchievements} activeTitle={profile?.title} extraTitles={safeClaims.includes(ALBUM_TOTAL_CARDS) ? [GRAND_COLLECTOR_TITLE] : []} onClaim={onClaimAchievement} onEquipTitle={onEquipTitle} />
      </div>
    </div>
    {saved && <div className="toast profile-save-toast" role="status"><BadgeCheck size={17} /> {t('Profile Saved!')}</div>}
    {rewardsOpen && <LevelRewardsModal managerXp={managerXp} onClose={() => setRewardsOpen(false)} />}
  </>;
}

function LevelRewardsModal({ managerXp, onClose }: { managerXp: number; onClose: () => void }) {
  const { t } = useI18n();
  const level = managerLevel(managerXp);
  const milestones = [
    { level: 5, label: 'My Pro' },
    { level: 10, label: 'Prime Pack' },
    { level: 20, label: 'Wonderkid Pack' },
    { level: 35, label: 'Mythic Emblem' },
    { level: 50, label: 'Legend Pack + Hall of Fame Title' },
  ];
  return <ModalPortal><div className="league-overlay level-rewards-overlay" onClick={onClose}>
    <div className="level-rewards-modal" role="dialog" aria-modal="true" aria-label={t('Level Rewards')} onClick={(event) => event.stopPropagation()}>
      <button className="overlay-close" onClick={onClose} aria-label={t('Close')}><X size={18} /></button>
      <div className="eyebrow orange">{t('LEVEL REWARDS')}</div>
      <h2>{t('Level Rewards')}</h2>
      <p className="level-rewards-lead">{t('Every level pays coins. Milestones add permanent unlocks.')}</p>
      <div className="level-rewards-summary"><span>{t('CURRENT LEVEL')}</span><strong>LV {level} <small>/ {MANAGER_MAX_LEVEL}</small></strong><em>{level >= MANAGER_MAX_LEVEL ? t('MAX LEVEL') : `+${levelReward(level + 1).toLocaleString()} ${t('Coins')} ${t('next level')}`}</em></div>
      <div className="level-rewards-list">{milestones.map((milestone) => {
        const unlocked = level >= milestone.level;
        return <div className={`level-reward-row ${unlocked ? 'unlocked' : ''}`} key={milestone.level}>
          <span className="level-reward-level">LV {milestone.level}</span>
          <div className="level-reward-copy"><strong>{t(milestone.label)}</strong><small>{t(unlocked ? 'UNLOCKED' : 'LOCKED')}</small></div>
          <span className="level-reward-coins">+{levelReward(milestone.level).toLocaleString()} {t('Coins')}</span>
          {unlocked ? <BadgeCheck size={16} /> : <Lock size={14} />}
        </div>;
      })}</div>
      <div className="level-rewards-foot">{t('Level-ups also pay 500 + 150 × level coins automatically.')}</div>
    </div>
  </div></ModalPortal>;
}

function CreationModal({ onComplete }: { onComplete: (profile: Profile) => void }) {
  const { t } = useI18n();
  const [profile, setProfile] = useState<Profile>(createProfile);
  const [error, setError] = useState('');
  const complete = (): void => {
    const nickname = profile.nickname.trim();
    const teamName = profile.teamName.trim();
    if (!nickname || !teamName) { setError(t('Enter both your manager name and club name to continue.')); return; }
    if (IDENTITY_PLACEHOLDER.test(nickname) || IDENTITY_PLACEHOLDER.test(teamName)) { setError(t('Enter a different manager name and club name.')); return; }
    setError('');
    onComplete({ ...profile, nickname, teamName });
  };
  return <div className="creation-screen"><div className="creation-panel"><div className="creation-intro"><div className="ut-logo centered"><div className="ut-logo-icon"><Crosshair size={22} /></div><div><strong>CS2</strong><span>ULTIMATE TEAM</span></div></div><div className="eyebrow orange">{t('WELCOME TO')} {t('Season').toUpperCase()} 00</div><h1>{t('Build your legacy.')}</h1><p>{t('Assemble a squad from the biggest names in Counter-Strike and take your club to the Major.')}</p><div className="intro-points"><span><Sparkles size={15} /> {database.length} {t('real player cards')}</span><span><Trophy size={15} /> 9 {t('card tiers')}</span><span><Coins size={15} /> 300 {t('starter coins')}</span></div></div><div className="creation-form"><div className="eyebrow">{t('MANAGER SETUP · 01')}</div><h2>{t('Who is calling the shots?')}</h2><label className="creation-label"><span>{t('Manager Nickname')}</span><input autoFocus value={profile.nickname} onChange={(event) => { setError(''); setProfile({ ...profile, nickname: event.target.value }); }} placeholder={t('Enter your nickname')} maxLength={22} /></label><label className="creation-label"><span>{t('Team Name')}</span><input value={profile.teamName} onChange={(event) => { setError(''); setProfile({ ...profile, teamName: event.target.value }); }} placeholder={t('Enter your club name')} maxLength={22} /></label><div className="creation-label"><span>{t('Choose your manager avatar')}</span><div className="avatar-picker creation-avatars">{(Object.keys(avatarDetails) as Avatar[]).map((avatar) => <button key={avatar} onClick={() => setProfile({ ...profile, avatar })} className={profile.avatar === avatar ? 'selected' : ''} style={{ '--avatar-color': avatarDetails[avatar].color } as React.CSSProperties}><span>{avatarDetails[avatar].icon}</span><small>{t(avatarDetails[avatar].label)}</small></button>)}</div></div><div className="creation-label"><span>{t('Select your team perk')}</span><div className="perk-picker creation-perks">{SLOT1_PERKS.map((perk) => <button key={perk} onClick={() => setProfile({ ...profile, perk })} className={profile.perk === perk ? 'selected' : ''}><span className="perk-icon">{perk === 'Tactical Genius' ? <Target size={16} /> : perk === 'Aim Coach' ? <Crosshair size={16} /> : <Search size={16} />}</span><span><strong>{t(perk)}</strong><small>{t(perkDetails[perk])}</small></span></button>)}</div></div>{error && <div className="auth-message error" role="alert">{error}</div>}<button className="primary-button creation-submit" onClick={complete}>{t('Create manager & open starter squad')} <ChevronRight size={16} /></button></div></div></div>;
}

function PackOverlay({ pack, coaches, onClose, onReveal, onContinue, onAgain, onChoosePack, againDisabled, againNote }: { pack: PackCard[]; coaches: CoachCard[]; onClose: () => void; onReveal: (instanceId: string) => void; onContinue: () => void; onAgain: () => void; onChoosePack: () => void; againDisabled: boolean; againNote: string }) {
  const { t } = useI18n();
  const [walkout, setWalkout] = useState<{ card: PackCard; step: number } | null>(null);
  // Coaches pulled from the pack join the same tap-to-reveal row as a face-down card.
  const [revealedCoaches, setRevealedCoaches] = useState<number[]>([]);
  useEffect(() => { setRevealedCoaches([]); }, [pack, coaches]);
  const revealCoach = (index: number): void => {
    if (walkout) return;
    setRevealedCoaches((current) => current.includes(index) ? current : [...current, index]);
  };
  useEffect(() => {
    if (!walkout) return;
    if (walkout.step >= 4) { setWalkout(null); return; }
    const timer = window.setTimeout(() => setWalkout((current) => current ? { ...current, step: current.step + 1 } : null), 950);
    return () => window.clearTimeout(timer);
  }, [walkout]);
  // A card reveals only when tapped. A 90+ OVR pull plays its tier walkout
  // over the pack, then leaves the card in its normal revealed state.
  const revealCard = (card: PackCard): void => {
    if (walkout || card.revealed) return;
    onReveal(card.instanceId);
    if (cardTagForCard(card).min >= 90) setWalkout({ card, step: 0 });
  };
  const revealedCoachCount = coaches.filter((_, index) => revealedCoaches.includes(index)).length;
  const totalPulls = pack.length + coaches.length;
  const revealedCount = pack.filter((card) => card.revealed).length + revealedCoachCount;
  return <div className="pack-overlay"><div className="pack-modal"><button className="overlay-close" onClick={onClose}><X size={18} /></button><div className="eyebrow orange">{t('PACK OPENING · SAVED TO CLUB')}</div><h2>{t('Reveal your players')}</h2><p>{t('Every card is already secured in My Club. Flip them one by one — Rare, Legendary and Mythic pulls get a tag walkout.')}</p><div className="pack-cards">{pack.map((card, index) => <div className="reveal-wrap" key={card.instanceId} style={{ '--deal-index': index } as React.CSSProperties}>{card.revealed ? <div className="revealed-card" key={`${card.instanceId}-revealed`}><FutCard card={card} isNew /><div className="revealed-actions"><span className="actioned"><BadgeCheck size={14} /> {t('Saved to My Club')}</span></div></div> : <button className="face-down" onClick={() => revealCard(card)}><div className="face-logo"><Crosshair size={30} /><span>CS2</span></div><div className="face-lines" /><span>{t('CLICK TO REVEAL')}</span></button>}</div>)}{coaches.map((coach, index) => {
    const coachGrade = forOvr(coach.ovr);
    const coachRevealed = revealedCoaches.includes(index);
    return <div className={`reveal-wrap is-coach${coachRevealed ? ' is-revealed' : ''}`} key={`${coach.instanceId ?? coach.id}-${index}`} style={{ '--deal-index': pack.length + index } as React.CSSProperties}>{coachRevealed ? <div className="revealed-card coach-revealed-card"><CoachCollectibleCard coach={coach} /><div className="coach-revealed-meta"><span className="coach-revealed-line">{t('Coach pull:')} {coach.name}</span><span className={`coach-revealed-rarity grade-${coachGrade.slug}`}>{t(coachGrade.name)} · OVR {coach.ovr} · {t('COACH')}</span><span className="actioned"><BadgeCheck size={14} /> {t('Saved to My Club')}</span></div></div> : <button className="face-down coach-face-down" onClick={() => revealCoach(index)}><div className="coach-face-badge">{t('COACH')}</div><div className="face-logo"><Crosshair size={30} /><span>CS2</span></div><div className="face-lines" /><span>{t('CLICK TO REVEAL')}</span></button>}</div>;
  })}</div><div className="reveal-footer"><span>{revealedCount} / {totalPulls} {t('revealed')}</span>{revealedCount < totalPulls ? <span className="reveal-hint">{t('Tap each card to reveal')}</span> : <div className="reveal-actions"><button className="primary-button" onClick={onAgain} disabled={againDisabled}><Sparkles size={15} /> {t('Open Again')}</button><button className="reveal-link" onClick={onChoosePack}>{t('Choose Pack')}</button><button className="primary-button" onClick={onContinue}>{t('Continue to Collection')} <ChevronRight size={15} /></button>{againNote && <small className="reveal-note">{againNote}</small>}</div>}</div></div>{walkout && (() => {
    const walkoutCard = walkout.card;
    const step = walkout.step;
    const walkoutGrade = cardTagForCard(walkoutCard);
    return <div className="walkout-backdrop"><div className={`walkout walkout-${walkoutGrade.slug} grade-${walkoutGrade.slug}`} style={{ '--tag-color': walkoutGrade.color, '--tag-accent': walkoutGrade.accent ?? walkoutGrade.color } as React.CSSProperties}>
      <button className="walkout-skip" onClick={() => setWalkout(null)}>{t('Skip')} <ChevronRight size={13} /></button>
      <div className="walkout-flash" key={step} />
      <div className={`walkout-rays grade-${walkoutGrade.slug}`} />
      <div className="walkout-effects" aria-hidden="true">{Array.from({ length: 8 }, (_, index) => <i key={index} style={{ '--spark-index': index } as React.CSSProperties} />)}</div>
      <div className="walkout-tier">{t(walkoutGrade.name).toUpperCase()} {t('WALKOUT')}</div>
      {step === 0 && <div className="walkout-flag"><CountryFlag code={walkoutCard.country} /></div>}
      {step === 1 && <div className="walkout-role"><span className={`tier-emblem grade-${walkoutGrade.slug}`}>{walkoutGrade.name === 'Epic' ? <Crown size={40} /> : walkoutGrade.name === 'Rare' || walkoutGrade.name === 'Uncommon' ? <Star size={40} /> : <Trophy size={40} />}</span>{t(roleLabel(walkoutCard.role))}</div>}
      {step === 2 && <div className="walkout-team">{walkoutCard.team}</div>}
      {step === 3 && <div className="walkout-card"><FutCard card={walkoutCard} isNew /></div>}
      <div className="walkout-progress">{[0, 1, 2, 3].map((index) => <i key={index} className={index <= step ? 'on' : ''} />)}</div>
    </div></div>;
  })()}</div>;
}


function HltvSyncBadge({ sync }: { sync: RosterSyncState }) {
  const live = sync.source === 'hltv';
  const state = live ? 'Live HLTV ratings' : sync.source === 'seed' ? 'Seeded monthly snapshot' : sync.applied ? 'Cached monthly snapshot' : 'Built-in ratings; monthly snapshot unavailable';
  const generated = sync.generatedAt ? new Date(sync.generatedAt) : null;
  const updated = generated && !Number.isNaN(generated.getTime()) ? ` · updated ${generated.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : '';
  return <span className={`hltv-sync-badge ${live ? 'live' : ''}`} title={`${state}${sync.matched ? ` · ${sync.matched} HLTV rating matches` : ''}${updated}`}>
    <Radio size={12} /><i aria-hidden="true" />HLTV LIVE SYNC · {monthYearLabel(sync.month).toUpperCase()}
  </span>;
}

function PageTitle({ eyebrow, title, subtitle, action }: { eyebrow?: string; title: string; subtitle?: string; action?: ReactNode }) { const { t } = useI18n(); return <div className="page-title-row"><div>{eyebrow ? <div className="eyebrow">{t(eyebrow)}</div> : null}<h1>{t(title)}</h1>{subtitle ? <p>{t(subtitle)}</p> : null}</div>{action}</div>; }
const CHEM_REGION: Record<string, string> = {
  SK: 'Europe/CIS', UA: 'Europe/CIS', RU: 'Europe/CIS', DE: 'Europe/CIS', PL: 'Europe/CIS', RO: 'Europe/CIS', IL: 'Europe/CIS',
  LT: 'Europe/CIS', FI: 'Europe/CIS', DK: 'Europe/CIS', HU: 'Europe/CIS', EE: 'Europe/CIS', BA: 'Europe/CIS', FR: 'Europe/CIS',
  LV: 'Europe/CIS', NO: 'Europe/CIS', SE: 'Europe/CIS', TR: 'Europe/CIS', PT: 'Europe/CIS', BY: 'Europe/CIS', GB: 'Europe/CIS',
  MK: 'Europe/CIS', ES: 'Europe/CIS', CZ: 'Europe/CIS', GR: 'Europe/CIS', RS: 'Europe/CIS', XK: 'Europe/CIS',
  MN: 'Asia-Pacific', KZ: 'Asia-Pacific', AU: 'Asia-Pacific', CN: 'Asia-Pacific',
  BR: 'Americas', CA: 'Americas', US: 'Americas', AR: 'Americas', GT: 'Americas',
};
const chemistryRegion = (country: string): string => CHEM_REGION[country.trim().toUpperCase()] ?? '';
const isUniversalIcon = (card: OwnedCard): boolean => {
  if (card.myPro) return false;
  const tag = cardTagForCard({ ovr: cardPower(card).ovr, oneOfOne: card.oneOfOne, rarity: card.rarity, serial: card.serial });
  return tag.min >= 90;
};
function calculateChemistry(cards: OwnedCard[], perks: Perk[], tactChemBonus = 0, coachChemBonus = 0, myProChemBonus = 0): number {
  if (!cards.length) return 0;
  let pairPoints = 0;
  cards.forEach((card, index) => {
    cards.slice(index + 1).forEach((other) => {
      pairPoints += chemistryLink(card, other).points;
    });
  });
  const tactical = perks.includes('Tactical Genius') ? Math.max(3, tactChemBonus) : tactChemBonus;
  const raw = (cards.length / 5) * CHEM_ROLE_POINTS + pairPoints + Math.max(0, tactical) + Math.max(0, coachChemBonus) + Math.max(0, myProChemBonus);
  return Math.min(100, Math.round(raw));
}

export default App;
