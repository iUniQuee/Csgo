import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  planLeagueRoundFixtures,
  simulateLeagueTable,
  buildSchedule,
  leagueRoundFixtures,
  leagueRoundsElapsed,
  rankLeagueTeams,
  type LeagueFixture,
} from '../src/utils/leagueTable';
import {
  autoLeagueDayKey,
  autoLeagueRoundsElapsed,
  buildAutoSchedule,
  isHumanAutoClub,
  planAutoRoundFixtures,
  type AutoFixtureRow,
  type AutoStandingRow,
} from '../src/utils/leagueAutoFixtures';
import {
  handleLeagueRoundAuto,
  type AutoDeps,
} from '../supabase/functions/league-round-replay/auto';
import { dayClubDivisions, divisionSeats, fetchAllPages, humanStandingMatchesFixtures, recordedPlayedByClub, type SharedStanding } from '../src/services/standingsService';
import { repairSeasonNumber } from '../src/utils/seasonNumber';
import { reconcileSerialCards, serialClaimKey } from '../src/services/cardSerialService';
import { dedupeOwnedCards } from '../src/utils/cardCollection';
import { mergeUniqueLiveDrops } from '../src/utils/liveDropDedupe';
import {
  addLedgerKill,
  clearTabLedger,
  createTabLedger,
  ledgerFromTotals,
  ledgerTotals,
  parseTabLedger,
  readTabLedger,
  tabLedgerKey,
  writeTabLedger,
  type TabStorage,
} from '../src/utils/radarTabLedger';
import { COIN_REASONS, coinReasonForQuest } from '../src/utils/coinReason';
import { PACK_ODDS, packOddsTotal } from '../src/data/packOdds';
import { rollSerialForOvr, serialTotalForOvr } from '../src/data/cardTags';
import {
  PACK_PRICES,
  PACK_XP,
  PACK_PITY_LIMIT,
  planPackOpen,
  packUnitPrice,
  storeDiscount,
  managerLevel,
  isDailyClaimedToday,
  PACK_CARD_DATABASE,
  FREE_STARTER_POOL,
} from '../src/services/packEngine';
import { handleOpenPack } from '../supabase/functions/open-pack/handler';
import type { LiveDrop } from '../src/services/liveSocialService';
import { matchSeed } from '../src/matchEngine';
import { radarRoundPlan } from '../src/utils/radarSeries';
import { teamPower } from '../src/utils/tacticalPower';
import { skipScoreFromPlan } from '../src/utils/liveMatchPlan';
import {
  LEAGUE_ROLES,
  REPLAY_ENGINE,
  botReplaySide,
  leagueReplaySeed,
  localPlanFromReplay,
  localReplayScore,
  localRoundLogFromReplay,
  localizeReplayRounds,
  neutralReplaySide,
  profileReplaySide,
  replayEconomyForRound,
  replayTacticFor,
  resolveReplayMatchup,
  resolveReplaySide,
  runLeagueReplay,
  type LeagueProfileRow,
  type ReplayMatchup,
} from '../src/utils/radarReplay';
import { roleSubStats } from '../src/utils/cardStats';
import {
  handleLeagueRoundReplay,
  type ReplayStanding,
  type StoredReplayRow,
} from '../supabase/functions/league-round-replay/handler';
import type { LeagueTeam } from '../src/utils/matchmakingEngine';
import {
  advanceRadar,
  createRadarRound,
  radarMapById,
  radarRngFor,
  runRadarHeadless,
  type RadarCtAdaptation,
  type RadarDuelist,
  type RadarMatchMemory,
  type RadarState,
} from '../src/radarEngine';

const dayKey = '2026-12-15';
const season = 1;

const makeTeams = (): LeagueTeam[] => Array.from({ length: 16 }, (_, index) => ({
  id: index === 14 ? 'eco-teamsolid' : `eco-club-${String(index + 1).padStart(2, '0')}`,
  name: index === 14 ? 'TeamSolid' : `Club ${index + 1}`,
  ovr: 58 + index,
  played: 0,
  wins: 0,
  losses: 0,
  draws: 0,
  roundDiff: 0,
  points: 0,
  form: [],
  kind: 'bot' as const,
}));

// 1. Reset day: rounds 16-23 only, 8 fixtures per round, every club plays 8.
{
  const teams = makeTeams();
  const plan = planLeagueRoundFixtures({
    teams,
    round: 24,
    dayKey,
    division: 7,
    season,
    fromRound: 16,
  });
  assert.equal(plan.fixtures.length, 64, '8 rounds x 8 fixtures');
  assert.equal(plan.missing.length, 64, 'all reset-day fixtures are new');
  const byRound = new Map<number, LeagueFixture[]>();
  for (const fixture of plan.fixtures) {
    assert.ok(fixture.round >= 16 && fixture.round <= 23, `round ${fixture.round} must be in 16-23`);
    assert.notEqual(fixture.homeId, fixture.awayId, 'a club cannot play itself');
    byRound.set(fixture.round, [...(byRound.get(fixture.round) ?? []), fixture]);
  }
  assert.deepEqual([...byRound.keys()].sort((a, b) => a - b), [16, 17, 18, 19, 20, 21, 22, 23]);
  for (let round = 16; round <= 23; round += 1) {
    const fixtures = byRound.get(round) ?? [];
    assert.equal(fixtures.length, 8, `round ${round} has 8 fixtures for 16 clubs`);
    const clubs = new Set(fixtures.flatMap((fixture) => [fixture.homeId, fixture.awayId]));
    assert.equal(clubs.size, 16, `round ${round} uses all 16 clubs exactly once`);
  }
  const played = new Map<string, number>();
  for (const fixture of plan.fixtures) {
    played.set(fixture.homeId, (played.get(fixture.homeId) ?? 0) + 1);
    played.set(fixture.awayId, (played.get(fixture.awayId) ?? 0) + 1);
  }
  for (const team of teams) {
    assert.equal(played.get(team.id), 8, `${team.id} plays 8 fixtures`);
  }
  assert.ok(played.has('eco-teamsolid'), 'TeamSolid is part of the 16-club reset day');

  // No round before 16 is generated at all.
  const early = planLeagueRoundFixtures({
    teams,
    round: 16,
    dayKey,
    division: 7,
    season,
    fromRound: 16,
  });
  assert.equal(early.fixtures.length, 0, 'round 16 elapsed count generates nothing before round 16');
  assert.equal(early.missing.length, 0, 'no missing fixture before round 16');
}

// 2. Table after the reset day: every club 8 played, total wins = total losses.
{
  const teams = makeTeams();
  const plan = planLeagueRoundFixtures({
    teams, round: 24, dayKey, division: 7, season, fromRound: 16,
  });
  const table = simulateLeagueTable(teams, 24, dayKey, 7, season, undefined, plan.fixtures, 16);
  assert.equal(table.length, 16);
  for (const team of table) {
    assert.equal(team.played, 8, `${team.id} has 8 played`);
    assert.equal(team.played, team.wins + team.losses + (team.draws ?? 0));
    assert.equal(team.points, team.wins * 3 + (team.draws ?? 0));
  }
  const wins = table.reduce((sum, team) => sum + team.wins, 0);
  const losses = table.reduce((sum, team) => sum + team.losses, 0);
  assert.equal(wins, losses, 'total wins equals total losses');
  assert.equal(wins, 64, '64 fixtures give 64 wins');
  assert.equal(losses, 64, '64 fixtures give 64 losses');
  assert.equal(table.reduce((sum, team) => sum + team.roundDiff, 0), 0, 'total round diff is 0');

  // At round 16 (nothing elapsed in the reset window yet) the table is all 0.
  const zero = simulateLeagueTable(teams, 16, dayKey, 7, season, undefined, [], 16);
  for (const team of zero) {
    assert.equal(team.played, 0);
    assert.equal(team.wins, 0);
    assert.equal(team.losses, 0);
    assert.equal(team.points, 0);
  }
}

// 3. Old recorded rows before the reset marker can never count or reappear.
{
  const teams = makeTeams();
  const schedule = buildSchedule(teams.map((team) => team.id));
  const staleRound0: LeagueFixture[] = schedule[0].map(([homeId, awayId]) => ({
    round: 0, homeId, awayId, homeScore: 13, awayScore: 5,
  }));
  const plan = planLeagueRoundFixtures({
    teams,
    round: 24,
    dayKey,
    division: 7,
    season,
    existing: staleRound0,
    frozenRounds: [0],
    fromRound: 16,
  });
  assert.ok(plan.fixtures.every((fixture) => fixture.round >= 16), 'round 0 is ignored');
  assert.equal(plan.fixtures.length, 64);
  const table = simulateLeagueTable(teams, 24, dayKey, 7, season, undefined, [...staleRound0, ...plan.fixtures], 16);
  for (const team of table) assert.equal(team.played, 8, 'stale round 0 does not add a 9th match');
}

// 4. Other days/divisions stay normal: no marker means round 0 is generated.
{
  const teams = makeTeams();
  const plan = planLeagueRoundFixtures({ teams, round: 5, dayKey: '2026-12-16', division: 3, season });
  assert.equal(plan.fixtures.length, 40, 'normal day: 5 rounds x 8 fixtures');
  assert.equal(plan.missing.length, 40);
  assert.ok(plan.fixtures.some((fixture) => fixture.round === 0));
  const table = simulateLeagueTable(teams, 5, '2026-12-16', 3, season, undefined, plan.fixtures);
  for (const team of table) assert.equal(team.played, 5);
}

// 5. A partial day roster is no longer discarded; it supplies the day's clubs
//    (TeamSolid enters) and the local pool fills only the remaining seats.
{
  const teams = makeTeams();
  const roster: SharedStanding[] = teams.slice(0, 14).map((team, index) => ({
    season,
    dayKey,
    division: 7,
    clubId: team.id,
    userId: null,
    clubName: team.name,
    managerName: 'AI MANAGER',
    kind: 'bot',
    ovr: team.ovr,
    played: index === 0 ? 7 : 0,
    wins: 0,
    draws: 0,
    losses: 0,
    roundDiff: 0,
    points: 0,
    form: [],
    updatedAt: 0,
  }));
  const seats = divisionSeats({
    division: 7,
    bots: teams.map((team) => ({ id: team.id, name: team.name, ovr: team.ovr })),
    managers: [],
    roster,
  });
  assert.equal(seats.length, 16);
  const ids = new Set(seats.map((seat) => seat.id));
  for (const row of roster) assert.ok(ids.has(row.clubId), `${row.clubId} stays seated`);
  assert.ok(ids.has('eco-teamsolid'), 'TeamSolid from the registry roster is seated');
}

// 6. 16 club ids always make 15 rounds x 8 pairs, and each round uses every club once.
{
  const ids = [
    'eco-arcred', 'eco-budapest-five', 'eco-cybershoke', 'eco-ez-esports',
    'eco-havu-gaming', 'eco-hype-gaming', 'eco-jano-esports', 'eco-k23',
    'eco-noble', 'eco-reason-gaming', 'eco-rebels-gaming', 'eco-ruby',
    'eco-team-secret', 'eco-teamsolid', 'eco-wolsung',
    'online-435f631b-d2ab-499a-a278-ba2d77a50b65',
  ];
  const schedule = buildSchedule(ids);
  assert.equal(schedule.length, 15, '16 clubs make 15 rounds');
  for (const pairs of schedule) {
    assert.equal(pairs.length, 8, 'each round has 8 pairs');
    const clubs = new Set(pairs.flat());
    assert.equal(clubs.size, 16, 'each round uses all 16 clubs once');
  }
  const round16 = schedule[16 % schedule.length];
  assert.equal(round16.length, 8, 'round 16 has 8 pairs');
  assert.ok(round16.some((pair) => pair.includes('eco-teamsolid')), 'TeamSolid plays round 16');
  assert.ok(round16.some((pair) => pair.includes('online-435f631b-d2ab-499a-a278-ba2d77a50b65')), 'MonQue plays round 16');
}

// 7. The day's persisted roster beats a stale local/manager division, so a
//    reset-day fixture is not treated as a mid-day move and deleted.
{
  const monque = 'online-435f631b-d2ab-499a-a278-ba2d77a50b65';
  const roster: SharedStanding[] = [
    { season, dayKey, division: 7, clubId: 'eco-teamsolid', userId: null, clubName: 'TeamSolid', managerName: 'AI MANAGER', kind: 'bot', ovr: 60, played: 0, wins: 0, draws: 0, losses: 0, roundDiff: 0, points: 0, form: [], updatedAt: 0 },
    { season, dayKey, division: 7, clubId: monque, userId: monque.slice('online-'.length), clubName: 'MonQue', managerName: 'MONQUE', kind: 'human', ovr: 60, played: 0, wins: 0, draws: 0, losses: 0, roundDiff: 0, points: 0, form: [], updatedAt: 0 },
  ];
  const divisions = dayClubDivisions({
    rosters: new Map([[7, roster]]),
    // Stale local ladder and manager seats put both clubs in division 0.
    botsByDivision: Array.from({ length: 15 }, (_, division) => division === 0
      ? [{ id: 'eco-teamsolid', name: 'TeamSolid', ovr: 60 }]
      : []),
    managers: [{ userId: monque.slice('online-'.length), clubName: 'MonQue', managerName: 'MONQUE', division: 0, squadOvr: 60, wins: 0, losses: 0, draws: 0, roundDiff: 0, points: 0 }],
    own: { userId: monque.slice('online-'.length), division: 0 },
  });
  assert.equal(divisions.get('eco-teamsolid'), 7, 'TeamSolid stays in the roster division');
  assert.equal(divisions.get(monque), 7, 'MonQue stays in the roster division');
}

// 8. Live Season 1 save with a stale Season 0 number is repaired to 1.
//    Pre-season saves (epoch 0) stay 0, and no other field changes.
{
  assert.equal(repairSeasonNumber(0, 1, true), 1, 'live Season 1 with season 0 becomes 1');
  assert.equal(repairSeasonNumber(0, 0, true), 0, 'pre-season save stays at 0');
  assert.equal(repairSeasonNumber(1, 1, true), 1, 'Season 1 save stays at 1');
  assert.equal(repairSeasonNumber(0, 1, false), 0, 'Season 1 not live yet stays at 0');
  assert.equal(repairSeasonNumber(2, 1, true), 2, 'later seasons are unchanged');

  const save = {
    coins: 1500,
    managerXp: 42,
    seasonZero: true,
    seasonEpoch: 1,
    league: {
      season: 0,
      division: 6,
      slot: 17,
      dayKey: '2026-12-15',
      monthKey: '2026-12',
      lastSlotAt: 1700000000000,
      teams: [{ id: 'user', wins: 3, losses: 2 }],
    },
  };
  const repaired = {
    ...save,
    league: {
      ...save.league,
      season: repairSeasonNumber(save.league.season, save.seasonEpoch, true),
    },
  };
  assert.equal(repaired.league.season, 1);
  assert.deepEqual(
    repaired,
    { ...save, league: { ...save.league, season: 1 } },
    'only league.season changes; cards, coins, clock, day and records stay',
  );
  assert.deepEqual(repaired.league.teams, save.league.teams, 'league records stay unchanged');
}

// 9. Owned serials must exist in the server registry: an unclaimed serial is
//    stripped to Standard, a claimed one stays, and an unclaimed duplicate of
//    a card with a claimed copy is removed.
{
  const claimed = new Set([
    serialClaimKey('player-23', '25/149'),
    serialClaimKey('player-12', '64/75'),
  ]);
  const cards = [
    { id: 'player-23', name: 'kyousuke', ovr: 86, serial: '25/149', instanceId: 'k-25', level: 1 },
    { id: 'player-23', name: 'kyousuke', ovr: 86, serial: '26/149', instanceId: 'k-26', level: 1 },
    { id: 'player-72', name: 'nafany', ovr: 85, serial: '133/149', instanceId: 'n-1', level: 3, xp: 40 },
    { id: 'player-12', name: 'ropz', ovr: 94, serial: '64/75', instanceId: 'r-1', level: 2 },
    { id: 'player-99', name: 'standard', ovr: 86, instanceId: 's-1', level: 1 },
  ];
  const verified = reconcileSerialCards(cards, claimed);

  assert.equal(verified.length, 4, 'unclaimed duplicate kyousuke 26/149 is removed');
  assert.deepEqual(verified.map((card) => card.instanceId), ['k-25', 'n-1', 'r-1', 's-1']);
  assert.equal(verified.find((card) => card.instanceId === 'k-25')?.serial, '25/149', 'registered kyousuke 25/149 stays');
  assert.equal(verified.find((card) => card.instanceId === 'r-1')?.serial, '64/75', 'registered serial stays');
  const nafany = verified.find((card) => card.instanceId === 'n-1');
  assert.ok(nafany, 'unclaimed single card stays in the collection');
  assert.equal('serial' in (nafany ?? {}), false, 'unclaimed serial is removed');
  assert.equal(nafany?.id, 'player-72', 'card identity is unchanged');
  assert.equal(nafany?.level, 3, 'card level is unchanged');
  assert.equal(nafany?.xp, 40, 'card xp is unchanged');
  assert.equal(verified.find((card) => card.instanceId === 's-1')?.serial, undefined, 'Standard card is unchanged');
  assert.equal(reconcileSerialCards(verified, claimed), verified, 'a verified collection is not rebuilt');
  assert.equal(verified.filter((card) => card.id === 'player-23').length, 1, 'only verified kyousuke remains');
}

// 10. Duplicate owned cards and duplicate drop-history rows collapse to one.
{
  const first = { instanceId: 'k-25', name: 'kyousuke', serial: '25/149', level: 1 };
  const sameInstance = { instanceId: 'k-25', name: 'kyousuke', serial: '25/149', level: 9 };
  const otherCopy = { instanceId: 'k-26', name: 'kyousuke', serial: '26/149', level: 1 };
  const owned = dedupeOwnedCards([first, sameInstance, otherCopy]);
  assert.equal(owned.length, 2, 'duplicate instanceId is removed');
  assert.equal(owned[0], first, 'the first copy is kept');
  assert.equal(owned[1], otherCopy, 'a different card copy stays');
  assert.equal(dedupeOwnedCards(owned), owned, 'a clean collection is not rebuilt');

  const baseDrop = (overrides: Partial<LiveDrop>): LiveDrop => ({
    id: 'owned-k-25',
    playerName: 'kyousuke',
    cardName: 'kyousuke',
    puller: 'MONQUE',
    clubName: 'MonQue',
    serial: '25/149',
    tier: 'Epic',
    rarity: 'Epic',
    ovr: 86,
    card: { instanceId: 'k-25', ovr: 86 },
    createdAt: 1_000_000,
    ...overrides,
  });
  const localDrop = baseDrop({});
  const duplicateLocal = baseDrop({ id: 'drop-copy' });
  const serverEcho = baseDrop({
    id: 'remote-echo',
    puller: 'A manager',
    clubName: 'Club',
    card: { ovr: 86 },
    createdAt: 1_001_000,
  });
  const anotherCard = baseDrop({
    id: 'owned-r-1',
    playerName: 'ropz',
    cardName: 'ropz',
    serial: '64/75',
    card: { instanceId: 'r-1', ovr: 94 },
  });
  const merged = mergeUniqueLiveDrops([localDrop, duplicateLocal, serverEcho, anotherCard], 10);
  assert.equal(merged.length, 2, 'the same pull appears once; another card stays');
  assert.equal(merged.find((drop) => drop.playerName === 'kyousuke')?.id, 'owned-k-25', 'the saved copy wins over its server echo');

  const standardLocal = baseDrop({
    id: 'owned-n-1',
    playerName: 'nafany',
    cardName: 'nafany',
    serial: '',
    card: { instanceId: 'n-1', ovr: 85 },
    createdAt: 2_000_000,
  });
  const standardEcho = baseDrop({
    id: 'remote-n-1',
    playerName: 'nafany',
    cardName: 'Unknown card',
    serial: '',
    puller: 'A manager',
    clubName: 'Club',
    card: { ovr: 85 },
    createdAt: 2_001_000,
  });
  const standardMerged = mergeUniqueLiveDrops([standardLocal, standardEcho], 10);
  assert.equal(standardMerged.length, 1, 'a Standard pull and its server echo collapse');
  assert.equal(standardMerged[0].id, 'owned-n-1', 'the saved Standard pull is kept');

  const secondStandard = baseDrop({
    id: 'owned-n-2',
    playerName: 'nafany',
    cardName: 'nafany',
    serial: '',
    card: { instanceId: 'n-2', ovr: 85 },
    createdAt: 2_100_000,
  });
  assert.equal(
    mergeUniqueLiveDrops([standardLocal, secondStandard], 10).length,
    2,
    'two distinct saved Standard copies stay separate pulls',
  );
}

// 10. Radar Tab K/D/A ledger: totals survive a refresh per round and player,
// and a new match clears the saved numbers.
{
  const ledger = createTabLedger();
  addLedgerKill(ledger, 1, 'us#0', 'them#0', 'us#1');
  addLedgerKill(ledger, 1, 'them#2', 'us#2');
  addLedgerKill(ledger, 2, 'us#0', 'them#3');
  addLedgerKill(ledger, 2, 'us#0', 'them#4');
  const round1 = ledger.rounds['1'];
  assert.equal(round1['us#0'].kills, 1, 'round 1 keeps the killer line');
  assert.equal(round1['them#0'].deaths, 1, 'round 1 keeps the victim line');
  assert.equal(round1['us#1'].assists, 1, 'round 1 keeps the assist line');
  assert.equal(ledger.rounds['2']['us#0'].kills, 2, 'round 2 keeps its own kills');
  const totals = ledgerTotals(ledger);
  assert.deepEqual(totals.get('us#0'), { kills: 3, deaths: 0, assists: 0 }, 'totals add every round for the player');
  assert.equal(totals.get('us#2')?.deaths, 1, 'totals add every round for the victim');
  assert.equal(totals.get('them#3')?.deaths, 1, 'second round victim is counted');
  const restored = parseTabLedger(JSON.stringify(ledger));
  assert.deepEqual(ledgerTotals(restored ?? createTabLedger()).get('us#0'), { kills: 3, deaths: 0, assists: 0 }, 'refresh restores the same totals');

  const memory = new Map<string, string>();
  const storage: TabStorage = {
    getItem: (key) => memory.get(key) ?? null,
    setItem: (key, value) => { memory.set(key, value); },
    removeItem: (key) => { memory.delete(key); },
  };
  writeTabLedger(storage, 'live-radar', ledger);
  assert.equal(readTabLedger(storage, 'live-radar')?.rounds['2']['us#0'].kills, 2, 'stored ledger reads back');
  assert.equal(memory.has(tabLedgerKey('live-radar')), true, 'ledger uses its own storage key');
  clearTabLedger(storage, 'live-radar');
  assert.equal(readTabLedger(storage, 'live-radar'), null, 'new match clears the old ledger');
  assert.deepEqual(ledgerTotals(createTabLedger()).size, 0, 'new match starts with empty totals');

  const legacy = new Map([['us#4', { kills: 4, deaths: 2, assists: 1 }]]);
  assert.deepEqual(ledgerTotals(ledgerFromTotals(legacy)).get('us#4'), { kills: 4, deaths: 2, assists: 1 }, 'older saved tabs still restore');
}

// 11. Coin ledger reasons cover every client action and quest id.
{
  for (const reason of ['league_win', 'league_loss', 'league_draw', 'scrim_win', 'quest_scrim', 'quest_packs', 'quest_train', 'level_reward', 'streak', 'achievement', 'album_milestone', 'pack_buy', 'market_buy', 'market_sell', 'quick_sell', 'trade_up', 'promotion', 'other']) {
    assert.ok((COIN_REASONS as readonly string[]).includes(reason), `missing coin reason ${reason}`);
  }
  assert.equal(coinReasonForQuest('packs'), 'quest_packs');
  assert.equal(coinReasonForQuest('train'), 'quest_train');
  assert.equal(coinReasonForQuest('scrim'), 'quest_scrim');
}

// 12. Pack opening rules: the server engine matches the client odds, prices,
//     pity and serial rules.
{
  for (const [id, odds] of Object.entries(PACK_ODDS)) {
    assert.ok(Math.abs(packOddsTotal(id as keyof typeof PACK_ODDS) - 1) < 1e-9, `${id} chances sum to 100%`);
    assert.ok(odds.bands.every((band) => band.min <= band.max && band.chance > 0), `${id} bands are valid`);
  }
  assert.deepEqual(PACK_PRICES, { daily: 0, starter: 1500, prime: 4000, wonderkid: 7500, legend: 25000 });
  assert.deepEqual(PACK_XP, { daily: 40, starter: 75, prime: 75, wonderkid: 150, legend: 150 });
  assert.equal(PACK_PITY_LIMIT, 30, 'pity limit stays 30');
  assert.equal(storeDiscount(1), 0);
  assert.equal(storeDiscount(10), 0.15);
  assert.equal(storeDiscount(35), 0.25);
  assert.equal(packUnitPrice('starter', 1), 1500);
  assert.equal(packUnitPrice('starter', 10), 1275);
  assert.equal(packUnitPrice('starter', 35), 1125);
  assert.equal(packUnitPrice('prime', 1), 4000);
  assert.equal(packUnitPrice('wonderkid', 1), 7500);
  assert.equal(packUnitPrice('legend', 35), 18750);
  assert.equal(managerLevel(0), 1);
  assert.equal(managerLevel(2300), 5, '400+500+600+800 XP reaches level 5');
  assert.equal(managerLevel(3300), 6, 'later levels cost 1000 XP');

  // Serial rules: lucky chance per tier, exact print runs, 1 OF 1 fixed.
  assert.equal(rollSerialForOvr(86, 0.1, 0.5), '75/149');
  assert.equal(rollSerialForOvr(86, 0.3, 0.5), undefined, 'Epic lucky roll misses at 30% (25% chance)');
  assert.equal(rollSerialForOvr(90, 0.1, 0), '01/99');
  assert.equal(rollSerialForOvr(93, 0.1, 0), '01/75');
  assert.equal(rollSerialForOvr(95, 0.05, 0), '01/25');
  assert.equal(rollSerialForOvr(99, 0.99, 0.99), '1 OF 1');
  assert.equal(serialTotalForOvr(86), 149);
  assert.equal(serialTotalForOvr(91), 99);
  assert.equal(serialTotalForOvr(94), 75);
  assert.equal(serialTotalForOvr(96), 25);
  assert.equal(serialTotalForOvr(80), undefined);

  // Seeded deterministic RNG for repeatable rolls.
  const seeded = (start: number): (() => number) => {
    let state = start >>> 0;
    return () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 0x100000000;
    };
  };
  const packProfile = { coins: 50000, managerXp: 0, pity: 0, ownedCoachIds: [], managerName: 'MONQUE', clubName: 'MonQue', freePacks: [] };
  for (const id of ['daily', 'starter', 'prime', 'wonderkid', 'legend'] as const) {
    for (let seed = 1; seed <= 30; seed += 1) {
      const plan = planPackOpen(packProfile, { requestId: `req-${id}-${seed}`, packId: id, quantity: 1, source: id === 'daily' ? 'daily' : 'paid' }, {
        now: 1_800_000_000_000,
        rng: seeded(seed * 97 + id.length),
        nextInstanceId: (() => { let n = 0; return () => `inst-${id}-${seed}-${n++}`; })(),
      });
      assert.equal(plan.ok, true, `${id} plan succeeds`);
      if (!plan.ok) continue;
      assert.equal(plan.cards.length, 3, `${id} gives 3 cards`);
      const band = PACK_ODDS[id];
      for (const card of plan.cards) {
        assert.ok(card.ovr >= band.minOvr && card.ovr <= band.maxOvr, `${id} card OVR ${card.ovr} stays in ${band.minOvr}-${band.maxOvr}`);
        assert.ok(PACK_CARD_DATABASE.some((base) => base.id === card.id), 'rolled card comes from the catalog');
        assert.ok(card.pulledBy === 'MONQUE' && card.packSource.length > 0, 'server stamps the certificate');
        if (card.oneOfOne) {
          assert.equal(card.serial, '1 OF 1');
          assert.ok(card.fallbackCard, '1 OF 1 carries an OTW fallback');
          assert.equal(card.fallbackCard?.instanceId, card.instanceId);
        } else if (card.serial) {
          const total = serialTotalForOvr(card.ovr);
          assert.equal(Number(card.serial.split('/')[1]), total, 'serial print run matches OVR');
        }
      }
      if (id === 'daily') assert.ok(plan.cards.every((card) => card.ovr <= 59), 'Daily never drops 60+');
      if (id === 'starter') assert.ok(plan.cards.every((card) => card.ovr <= 69), 'Starter never drops 70+');
      if (id === 'prime') assert.ok(plan.cards.every((card) => card.ovr <= 79), 'Prime never drops 80+');
      if (id === 'wonderkid') assert.ok(plan.cards.every((card) => card.ovr >= 60 && card.ovr <= 92), 'Wonderkid band');
      if (id === 'legend') assert.ok(plan.cards.every((card) => card.ovr >= 80), 'Legend never drops below 80');
    }
  }
  assert.ok(FREE_STARTER_POOL.length > 0 && FREE_STARTER_POOL.every((card) => card.ovr <= 79), 'academy pool stays <= 79');

  // PITY: at 30 the pack pays the legal guarantee and resets on a Mythic.
  const pityPlan = planPackOpen({ ...packProfile, pity: 30 }, { requestId: 'pity', packId: 'legend', source: 'paid' }, {
    now: 1_800_000_000_000,
    rng: seeded(7),
    nextInstanceId: (() => { let n = 0; return () => `pity-${n++}`; })(),
  });
  assert.equal(pityPlan.ok, true);
  if (pityPlan.ok) {
    assert.equal(pityPlan.pityHit, true, 'pity triggers at 30');
    assert.ok(pityPlan.cards[0].ovr >= 95 && pityPlan.cards[0].ovr <= 96, 'Legend pity pays OTW 95-96');
    assert.equal(pityPlan.pity, 0, 'a Mythic+ card resets pity');
  }

  // Daily free pack: zero coins, once per UTC+8 day; no coin change, no price.
  const dayNow = Date.parse('2026-12-16T09:00:00+08:00');
  const dailyPlan = planPackOpen({ ...packProfile, coins: 0, dailyClaimedToday: false }, { requestId: 'daily', packId: 'daily', source: 'daily' }, {
    now: dayNow, rng: seeded(11), nextInstanceId: (() => { let n = 0; return () => `daily-${n++}`; })(),
  });
  assert.equal(dailyPlan.ok, true);
  if (dailyPlan.ok) {
    assert.equal(dailyPlan.totalPrice, 0, 'Daily pack is free');
    assert.equal(dailyPlan.coinsAfter, 0, 'Daily pack does not touch coins');
    assert.equal(dailyPlan.dailyClaimAt, dayNow, 'server records the claim time');
    assert.equal(dailyPlan.xpGain, 40);
  }
  assert.equal(isDailyClaimedToday(dayNow, dayNow), true);
  assert.equal(isDailyClaimedToday(dayNow, Date.parse('2026-12-17T00:00:01+08:00')), false, 'next day unlocks');
  assert.equal(isDailyClaimedToday(dayNow, Date.parse('2026-12-16T23:59:00+08:00')), true, 'same UTC+8 day');

  // Insufficient coins: rejected with no card, no balance change and no mutation.
  const poor = { ...packProfile, coins: 1000, pity: 5 };
  const poorSnapshot = JSON.stringify(poor);
  const rejected = planPackOpen(poor, { requestId: 'poor', packId: 'legend', quantity: 1, source: 'paid' });
  assert.equal(rejected.ok, false, 'legend pack is rejected when coins are short');
  if (!rejected.ok) assert.equal(rejected.error.code, 'INSUFFICIENT_COINS');
  assert.equal(JSON.stringify(poor), poorSnapshot, 'rejected request never mutates the profile');
  assert.equal(planPackOpen(poor, { requestId: 'qty', packId: 'starter', quantity: 6, source: 'paid' }).ok, false, 'quantity over 5 is rejected');
  assert.equal(planPackOpen({ ...poor, dailyClaimedToday: true }, { requestId: 'daily2', packId: 'daily', source: 'daily' }).ok, false, 'second daily claim is rejected');
  assert.equal(planPackOpen({ ...poor, freePacks: [] }, { requestId: 'free', packId: 'prime', source: 'reward' }).ok, false, 'reward pack requires a queued free pack');
  const reward = planPackOpen({ ...poor, freePacks: ['prime', 'prime'] }, { requestId: 'free2', packId: 'prime', source: 'reward' }, { rng: seeded(13), nextInstanceId: (() => { let n = 0; return () => `free-${n++}`; })() });
  assert.equal(reward.ok, true);
  if (reward.ok) {
    assert.equal(reward.coinsAfter, 1000, 'reward pack costs no coins');
    assert.deepEqual(reward.freePacks, ['prime'], 'one queued reward is consumed');
  }
}

// 13. open-pack handler: duplicate requestId returns the first result and does
//     not deduct again; insufficient coins never calls the atomic writer.
{
  type Store = {
    coins: number;
    calls: number;
    purchases: Map<string, { user_id: string; result: Record<string, unknown> }>;
  };
  const store: Store = { coins: 5000, calls: 0, purchases: new Map() };
  const profileRow = {
    id: 'u1', coins: 5000, level: 1, xp: 0, manager_name: 'MONQUE', club_name: 'MonQue',
    save_data: { managerXp: 0, dailyClaimAt: 0, ownedCoaches: [], freePacks: [], iconPity: 0 },
  };
  const deps = {
    getProfile: async () => ({ ...profileRow, coins: store.coins, save_data: { ...(profileRow.save_data as Record<string, unknown>) } }),
    findPurchase: async (_userId: string, requestId: string) => store.purchases.get(requestId) ?? null,
    callAtomic: async (input: { requestId: string; packId: string; quantity: number; source: string; rolls: Record<string, unknown> }) => {
      store.calls += 1;
      const unit = packUnitPrice(input.packId as keyof typeof PACK_PRICES, 1);
      const price = input.source === 'paid' ? unit * input.quantity : 0;
      store.coins -= price;
      const result = {
        requestId: input.requestId,
        packId: input.packId,
        quantity: input.quantity,
        source: input.source,
        price,
        coins: store.coins,
        xpGain: PACK_XP[input.packId as keyof typeof PACK_XP] * input.quantity,
        pity: input.rolls.pity,
        pityHit: false,
        oneOfOneReplaced: false,
        dailyClaimAt: 0,
        cards: input.rolls.cards,
        coaches: input.rolls.coaches,
      };
      store.purchases.set(input.requestId, { user_id: 'u1', result });
      return { ok: true as const, result };
    },
    now: () => 1_800_000_000_000,
  };
  const requestId = '11111111-1111-4111-8111-111111111111';
  const body = { requestId, packId: 'starter', quantity: 1, source: 'paid', clientPity: 0 };
  const first = await handleOpenPack(body, 'u1', deps);
  assert.equal(first.status, 200, 'first request succeeds');
  assert.equal(store.calls, 1, 'first request writes once');
  assert.equal(store.coins, 3500, '1500 coins are deducted once');
  const replay = await handleOpenPack(body, 'u1', deps);
  assert.equal(replay.status, 200, 'duplicate request succeeds with the stored result');
  assert.deepEqual(replay.body, first.body, 'duplicate returns the first result');
  assert.equal(store.calls, 1, 'duplicate does not call the atomic writer');
  assert.equal(store.coins, 3500, 'duplicate does not deduct coins again');

  const poorId = '22222222-2222-4222-8222-222222222222';
  const poorResult = await handleOpenPack({ requestId: poorId, packId: 'legend', quantity: 1, source: 'paid', clientPity: 0 }, 'u1', deps);
  assert.equal(poorResult.status, 402, 'short balance is rejected');
  assert.equal((poorResult.body.error as { code: string }).code, 'INSUFFICIENT_COINS');
  assert.equal(store.calls, 1, 'rejected purchase never calls the atomic writer');
  assert.equal(store.coins, 3500, 'rejected purchase leaves coins untouched');
  assert.equal(store.purchases.has(poorId), false, 'rejected purchase stores no idempotency row');

  const rewardResult = await handleOpenPack({ requestId: '33333333-3333-4333-8333-333333333333', packId: 'prime', quantity: 1, source: 'reward', clientPity: 0 }, 'u1', deps);
  assert.equal(rewardResult.status, 409, 'reward pack without a queued pack is rejected');
  assert.equal(store.calls, 1, 'rejected reward never calls the atomic writer');
}

// 13. Retired Nigma Galaxy rows stay out of every pack pool, and 1 OF 1 is
// legend-only (never wonderkid, prime, starter or daily).
{
  for (const pool of [PACK_CARD_DATABASE, FREE_STARTER_POOL]) {
    assert.equal(pool.some((card) => card.name.trim().toLowerCase() === 'ana'), false, 'ANa is not in a regular pack pool');
    assert.equal(pool.some((card) => card.name.trim().toLowerCase() === 'vilga'), false, 'vilga is not in a regular pack pool');
    assert.equal(pool.some((card) => card.team === 'Nigma Galaxy'), false, 'no old Nigma Galaxy row is in a pack pool');
    for (const name of ['tory', 'kat', 'twenty3']) {
      const rows = pool.filter((card) => card.name.trim().toLowerCase() === name);
      assert.equal(rows.every((card) => card.team === 'Clutchain Fe'), true, `${name} only appears on the new Clutchain Fe card`);
    }
  }

  const highRng = (): number => 0.999999;
  const championProfile = { coins: 50000, managerXp: 0, pity: 0, ownedCoachIds: [], managerName: 'MONQUE', clubName: 'MonQue', freePacks: [] };
  const noChampionProfile = { ...championProfile, pity: 30 };
  for (const id of ['wonderkid', 'prime', 'starter', 'daily'] as const) {
    const plan = planPackOpen(noChampionProfile, { requestId: `no-1of1-${id}`, packId: id, quantity: 1, source: id === 'daily' ? 'daily' : 'paid' }, {
      now: 1_800_000_000_000,
      rng: highRng,
      nextInstanceId: (() => { let n = 0; return () => `nc-${id}-${n++}`; })(),
    });
    assert.equal(plan.ok, true, `${id} plan succeeds`);
    if (!plan.ok) continue;
    for (const card of plan.cards) {
      assert.equal(card.oneOfOne, false, `${id} never drops a 1 OF 1 champion`);
      assert.notEqual(card.serial, '1 OF 1', `${id} never prints a 1 OF 1 serial`);
      assert.ok(card.ovr < 99, `${id} never reaches 99 OVR`);
      assert.ok(card.ovr <= PACK_ODDS[id].maxOvr, `${id} stays inside its OVR ceiling`);
    }
  }

  const legendPlan = planPackOpen(championProfile, { requestId: 'legend-1of1', packId: 'legend', quantity: 1, source: 'paid' }, {
    now: 1_800_000_000_000,
    rng: highRng,
    nextInstanceId: (() => { let n = 0; return () => `lg-${n++}`; })(),
  });
  assert.equal(legendPlan.ok, true, 'legend plan succeeds');
  if (legendPlan.ok) {
    const champions = legendPlan.cards.filter((card) => card.oneOfOne);
    assert.ok(champions.length > 0, 'legend 99 band can drop a 1 OF 1 champion');
    for (const card of champions) {
      assert.equal(card.ovr, 99);
      assert.equal(card.serial, '1 OF 1');
      assert.equal(card.rarity, '1 of 1');
      assert.equal(card.champion, 'HLTV #1');
    }
  }
}

// Skip to Result reads only the canonical matchPlan of the live fixture.
// Both managers derive the same matchId, seed and home plan from the canonical
// fixture and skip to the same score from their own side.
{
  const seasonNum = 1;
  const division = 9;
  const slot = 13;
  const homeClub = 'eco-eclot';
  const awayClub = 'online-monque';
  const homeUser = 'user-monque';
  const awayUser = 'user-eclot';
  const signature = [homeClub, awayClub].sort().join('|');
  const matchIdFor = (ourId: string, rivalId: string) =>
    `league:${seasonNum}:${division}:${dayKey}:${slot}:${[ourId, rivalId].sort().join(':')}`;
  assert.equal(
    matchIdFor(homeUser, awayUser),
    matchIdFor(awayUser, homeUser),
    'canonical matchId is the same for both managers',
  );
  const seedHome = matchSeed(matchIdFor(homeUser, awayUser), seasonNum, 0, signature);
  const seedAway = matchSeed(matchIdFor(awayUser, homeUser), seasonNum, 0, signature);
  assert.equal(seedHome, seedAway, 'canonical seed is the same for both managers');
  const plan = radarRoundPlan({
    homePower: teamPower(70),
    awayPower: teamPower(70),
    seed: seedHome,
    homeEdge: 0,
  }).map((round) => round.homeWon);
  const homeLocalPlan = plan;
  const awayLocalPlan = plan.map((won) => !won);
  const homeSkip = skipScoreFromPlan(homeLocalPlan, { score: { us: 0, them: 0 }, round: 1 });
  const awaySkip = skipScoreFromPlan(awayLocalPlan, { score: { us: 0, them: 0 }, round: 1 });
  assert.equal(homeSkip.score.us + homeSkip.score.them, homeSkip.rounds.length + 0, 'skip plays every remaining round once');
  assert.ok(Math.max(homeSkip.score.us, homeSkip.score.them) >= 13, 'skipped map reaches a final score');
  assert.ok(Math.abs(homeSkip.score.us - homeSkip.score.them) > 0, 'skipped map has a winner');
  assert.equal(awaySkip.score.us, homeSkip.score.them, 'away manager sees the same score from the other side');
  assert.equal(awaySkip.score.them, homeSkip.score.us, 'away manager sees the same score from the other side');
  assert.equal(homeSkip.rounds.length, awaySkip.rounds.length, 'both sides skip the same number of rounds');
  homeSkip.rounds.forEach((entry, index) => {
    const other = awaySkip.rounds[index];
    assert.equal(other.usWon, !entry.usWon, 'each round has one winner on both sides');
    assert.equal(other.us, entry.them, 'round score agrees on both sides');
    assert.equal(other.them, entry.us, 'round score agrees on both sides');
  });
  // A completed multi-round state resumes from the same plan.
  const resumed = skipScoreFromPlan(homeLocalPlan, { score: { us: 2, them: 1 }, round: 4 });
  assert.equal(resumed.rounds[0].round, 4, 'skip resumes at the current round');
  assert.equal(resumed.score.us + resumed.score.them, homeSkip.score.us + homeSkip.score.them, 'resumed skip ends with the same total rounds');
}


const radarRoster = (prefix: string): RadarDuelist[] => [
  { name: `${prefix} Entry`, role: 'Entry', ovr: 78, aim: 80, rfl: 76, sns: 70, clt: 72 },
  { name: `${prefix} AWPer`, role: 'AWPer', ovr: 80, aim: 84, rfl: 74, sns: 68, clt: 78 },
  { name: `${prefix} IGL`, role: 'IGL', ovr: 74, aim: 72, rfl: 74, sns: 76, clt: 80 },
  { name: `${prefix} Rifler`, role: 'Rifler', ovr: 77, aim: 78, rfl: 78, sns: 72, clt: 70 },
  { name: `${prefix} Lurker`, role: 'Lurker', ovr: 76, aim: 74, rfl: 74, sns: 78, clt: 74 },
];
for (const mapId of ['Mirage', 'Ancient', 'Dust2', 'Anubis'] as const) {
  for (const seed of [101, 202, 303]) {
    const map = radarMapById(mapId);
    const ours = radarRoster('Us');
    const theirs = radarRoster('Them');
    const economy = { ours: 'Full Buy', theirs: 'Full Buy' };
    const tactic = 'Balanced' as const;
    const startNow = 1_700_000_000_000;
    // Live path: one advanceRadar tick at a time with the component's clock.
    const liveRng = radarRngFor(seed, 1);
    let live = createRadarRound(map, ours, theirs, false, 1);
    let now = startNow;
    for (let step = 0; step < 2000 && live.respawnAt === null; step += 1) {
      live = advanceRadar(live, map, ours, theirs, economy, tactic, false, 250, liveRng, undefined, now);
      now += 250;
    }
    // Headless path: the same seed, roster and initial state stepped to the end.
    const headless = runRadarHeadless({ map, ours, theirs, economy, tactic, seed, round: 1, startNow });
    assert.ok(live.respawnAt !== null, 'radar round settles');
    assert.ok(headless.respawnAt !== null, 'headless radar round settles');
    assert.equal(headless.winner, live.winner, `${mapId}/${seed}: same round winner`);
    assert.equal(headless.event, live.event, `${mapId}/${seed}: same round event`);
    assert.deepEqual(
      headless.kills.map((kill) => [kill.killer, kill.victim, kill.weapon, kill.at]),
      live.kills.map((kill) => [kill.killer, kill.victim, kill.weapon, kill.at]),
      `${mapId}/${seed}: same kills`,
    );
    assert.deepEqual(
      headless.agents.filter((agent) => agent.alive).map((agent) => agent.id),
      live.agents.filter((agent) => agent.alive).map((agent) => agent.id),
      `${mapId}/${seed}: same survivors`,
    );
    assert.equal(headless.roundElapsed, live.roundElapsed, `${mapId}/${seed}: same elapsed game clock`);
    assert.equal(headless.tick, live.tick, `${mapId}/${seed}: same tick count`);
    assert.deepEqual(headless, live, `${mapId}/${seed}: live and headless states match`);
  }
}


// ---- Radar step 2: execute group, memory, CT adaptation, AWPer, duels ----
{
  const eco = { ours: 'Full Buy', theirs: 'Full Buy' };
  const roster = (prefix: string): RadarDuelist[] => [
    { name: `${prefix} Entry`, role: 'Entry', ovr: 80, aim: 84, rfl: 78, sns: 72, clt: 72 },
    { name: `${prefix} AWPer`, role: 'AWPer', ovr: 82, aim: 88, rfl: 74, sns: 70, clt: 76 },
    { name: `${prefix} IGL`, role: 'IGL', ovr: 76, aim: 74, rfl: 76, sns: 90, clt: 82 },
    { name: `${prefix} Support`, role: 'Rifler', ovr: 78, aim: 78, rfl: 80, sns: 80, clt: 74 },
    { name: `${prefix} Lurker`, role: 'Lurker', ovr: 77, aim: 76, rfl: 76, sns: 82, clt: 76 },
  ];
  const step = (
    state: RadarState,
    map: ReturnType<typeof radarMapById>,
    ours: RadarDuelist[],
    theirs: RadarDuelist[],
    rng: () => number,
    now: number,
  ): RadarState => advanceRadar(state, map, ours, theirs, eco, 'Balanced', false, 250, rng, undefined, now);

  // Execute Group: ENTRY/SUPPORT/IGL gather on one site, LURKER flanks, AWPer mid.
  {
    const map = radarMapById('Dust2');
    const ours = roster('Us');
    const theirs = roster('Them');
    const initial = createRadarRound(map, ours, theirs, false, 1, { coachTactical: 80 });
    const tAgents = initial.agents.filter((agent) => agent.side === 't');
    const entry = tAgents.find((agent) => agent.execRole === 'entry');
    const support = tAgents.find((agent) => agent.execRole === 'support');
    const igl = tAgents.find((agent) => agent.execRole === 'igl');
    const lurker = tAgents.find((agent) => agent.execRole === 'lurker');
    const awp = tAgents.find((agent) => agent.execRole === 'awp');
    assert.ok(entry && support && igl && lurker && awp, 'execute group roles are assigned');
    assert.equal(entry.lane, initial.executeSite, 'ENTRY goes to the execute site');
    assert.equal(support.lane, initial.executeSite, 'SUPPORT goes to the execute site');
    assert.equal(igl.lane, initial.executeSite, 'IGL goes to the execute site');
    assert.notEqual(lurker.lane, initial.executeSite, 'LURKER takes the opposite flank');
    assert.equal(lurker.silent, true, 'LURKER moves silently');
    assert.equal(awp.lane, 'mid', 'AWPER watches mid');

    // Group already at the site entrance: the dive starts at once with smoke + flash.
    const gathered = createRadarRound(map, ours, theirs, false, 1, { coachTactical: 80 });
    const stageGoal = gathered.agents.find((agent) => agent.side === 't' && agent.execRole === 'entry')!.path;
    const stagePoint = stageGoal[stageGoal.length - 1];
    gathered.agents
      .filter((agent) => agent.side === 't' && (agent.execRole === 'entry' || agent.execRole === 'support' || agent.execRole === 'igl'))
      .forEach((agent) => {
        agent.x = stagePoint.x;
        agent.y = stagePoint.y;
        agent.path = [{ x: stagePoint.x, y: stagePoint.y }];
        agent.waypoint = 1;
      });
    const gatheredNext = step(gathered, map, ours, theirs, radarRngFor(7, 1), 1000);
    assert.notEqual(gatheredNext.executeStartedAt, null, 'execute group dives when gathered');
    assert.ok((gatheredNext.executeStartedAt ?? Infinity) <= 250, 'gathered group dives on the first tick');
    assert.equal(gatheredNext.executeStartedAt, gatheredNext.roundElapsed, 'execute starts on the gather tick');
    assert.ok(gatheredNext.smokes.some((smoke) => smoke.id === `t-${gatheredNext.executeSite}-smoke`), 'SUPPORT smokes first');
    assert.ok(gatheredNext.flashes.some((flash) => flash.id === `t-${gatheredNext.executeSite}-flash`), 'SUPPORT flashes first');

    // Fresh round: even if the group never gathers, the dive starts within 5 seconds.
    let waiting = createRadarRound(map, ours, theirs, false, 1, { coachTactical: 80 });
    const rng = radarRngFor(11, 1);
    let clock = 2000;
    for (let tick = 0; tick < 24 && waiting.executeStartedAt === null; tick += 1) {
      waiting = step(waiting, map, ours, theirs, rng, clock);
      clock += 250;
    }
    assert.notEqual(waiting.executeStartedAt, null, 'execute group dives without gathering');
    assert.ok((waiting.executeStartedAt ?? Infinity) <= 5000, 'execute group dives within 5 seconds');
  }

  // Match Memory: two failed executes on one site switch the site and the tactic.
  {
    const map = radarMapById('Mirage');
    const ours = roster('Us');
    const theirs = roster('Them');
    const fresh = createRadarRound(map, ours, theirs, false, 1, { coachTactical: 90 });
    const failedSite = fresh.executeSite;
    const failedTactic = fresh.executeTactic;
    const failedMemory: RadarMatchMemory = {
      recent: [
        { round: 1, site: failedSite, tactic: failedTactic, won: false },
        { round: 2, site: failedSite, tactic: failedTactic, won: false },
      ],
      failStreak: { A: failedSite === 'A' ? 2 : 0, B: failedSite === 'B' ? 2 : 0 },
      attempts: { A: failedSite === 'A' ? 2 : 0, B: failedSite === 'B' ? 2 : 0 },
    };
    const switched = createRadarRound(map, ours, theirs, false, 3, { memory: failedMemory, coachTactical: 90 });
    assert.notEqual(switched.executeSite, failedSite, 'two failed executes switch the site');
    assert.notEqual(switched.executeTactic, failedTactic, 'two failed executes switch the tactic');
    assert.deepEqual(switched.memory.recent, failedMemory.recent, 'memory is carried into the next round');

    // Tactical variety: high coach TACT + IGL SNS unlock all four calls.
    const calls = new Set<string>();
    for (let round = 1; round <= 4; round += 1) {
      calls.add(createRadarRound(map, ours, theirs, false, round, { coachTactical: 100 }).executeTactic);
    }
    assert.equal(calls.size, 4, 'coach TACT + IGL SNS unlock all four tactics');

    // A settled round records its result into Match Memory.
    let played = createRadarRound(map, ours, theirs, false, 1, { coachTactical: 80 });
    const rng = radarRngFor(31, 1);
    let clock = 5000;
    for (let tick = 0; tick < 500 && played.respawnAt === null; tick += 1) {
      played = step(played, map, ours, theirs, rng, clock);
      clock += 250;
    }
    assert.notEqual(played.respawnAt, null, 'memory test round settles');
    assert.equal(played.memory.recent.length, 1, 'settled round is saved in memory');
    assert.equal(played.memory.recent[0].site, played.executeSite, 'memory keeps the execute site');
    assert.equal(played.memory.recent[0].tactic, played.executeTactic, 'memory keeps the tactic');
  }

  // CT adaptation: stack the site the Ts keep hitting, or push early for info.
  {
    const map = radarMapById('Mirage');
    const ours = roster('Us');
    const theirs = roster('Them');
    const adapted: RadarCtAdaptation = { pressure: { A: 2, B: 0 }, stackedSite: 'A', infoPush: false };
    const stacked = createRadarRound(map, ours, theirs, false, 3, { ctAdaptation: adapted });
    const ctA = stacked.agents.filter((agent) => agent.side === 'ct' && agent.lane === 'A');
    const ctB = stacked.agents.filter((agent) => agent.side === 'ct' && agent.lane === 'B');
    assert.equal(ctA.length, 3, 'CT adaptation stacks three defenders on the hot site');
    assert.equal(ctB.length, 2, 'CT adaptation leaves two defenders on the other site');
    const holdPoints = ctA.map((agent) => agent.path[agent.path.length - 1]);
    const distinct = new Set(holdPoints.map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`));
    assert.ok(distinct.size >= 2, 'CT crossfire defenders hold different spots');
    const angles = new Set(ctA.map((agent) => agent.baseAngle.toFixed(1)));
    assert.ok(angles.size >= 2, 'CT crossfire defenders hold different angles');

    const push = createRadarRound(map, ours, theirs, false, 3, {
      ctAdaptation: { pressure: { A: 1, B: 0 }, stackedSite: null, infoPush: true },
    });
    const scout = push.agents.find((agent) => agent.side === 'ct' && agent.ctInfoPush);
    assert.ok(scout, 'CT adaptation sends one scout for early info');
    assert.equal(scout?.lane, 'mid', 'the early info push watches mid');

    let played = createRadarRound(map, ours, theirs, false, 1, { coachTactical: 80 });
    const rng = radarRngFor(41, 1);
    let clock = 9000;
    for (let tick = 0; tick < 500 && played.respawnAt === null; tick += 1) {
      played = step(played, map, ours, theirs, rng, clock);
      clock += 250;
    }
    assert.ok(played.ctAdaptation.pressure[played.executeSite] >= 1, 'CT adaptation counts enemy executes');
  }

  // Duel helper: put one pair in front of each other and park the rest far away.
  const arena = (
    map: ReturnType<typeof radarMapById>,
    ours: RadarDuelist[],
    theirs: RadarDuelist[],
    firstSide: 'ct' | 't',
    positions: { first: { x: number; y: number; facing: number }; second: { x: number; y: number; facing: number } },
  ): { state: RadarState; first: RadarState['agents'][number]; second: RadarState['agents'][number] } => {
    const state = createRadarRound(map, ours, theirs, false, 1, { coachTactical: 80 });
    const first = state.agents.find((agent) => agent.side === firstSide && agent.role === 'Entry')
      ?? state.agents.find((agent) => agent.side === firstSide)!;
    const second = state.agents.find((agent) => agent.side !== firstSide && agent.role === 'Entry')
      ?? state.agents.find((agent) => agent.side !== firstSide)!;
    state.agents.forEach((agent, index) => {
      agent.alive = true;
      agent.blindUntil = 0;
      agent.holding = false;
      agent.alert = null;
      agent.alertUntil = 0;
      agent.forcedOutUntil = 0;
      agent.x = 6 + (index % 5) * 1.5;
      agent.y = 6 + Math.floor(index / 5) * 1.5;
      agent.path = [{ x: agent.x, y: agent.y }];
      agent.waypoint = 1;
      agent.silent = true;
    });
    // Park the pair on separate corners so the parked agents never see them.
    state.agents.forEach((agent, index) => {
      if (agent.side === 'ct' && agent.id !== first.id && agent.id !== second.id) {
        agent.x = 5; agent.y = 5 + index; agent.path = [{ x: agent.x, y: agent.y }];
      }
      if (agent.side === 't' && agent.id !== first.id && agent.id !== second.id) {
        agent.x = 95; agent.y = 90 + index; agent.path = [{ x: agent.x, y: agent.y }];
      }
    });
    first.x = positions.first.x;
    first.y = positions.first.y;
    first.angle = positions.first.facing;
    first.baseAngle = positions.first.facing;
    first.halfAngle = 60;
    first.path = [{ x: first.x, y: first.y }];
    first.waypoint = 1;
    second.x = positions.second.x;
    second.y = positions.second.y;
    second.angle = positions.second.facing;
    second.baseAngle = positions.second.facing;
    second.halfAngle = 60;
    second.path = [{ x: second.x, y: second.y }];
    second.waypoint = 1;
    return { state, first, second };
  };

  // AWPer: after a shot it reloads 1.5s and retreats to cover; close enemy pulls it to a mate.
  {
    const map = radarMapById('Mirage');
    const ours = roster('Us');
    const theirs = roster('Them');
    const state = createRadarRound(map, ours, theirs, false, 1, { coachTactical: 80 });
    const awp = state.agents.find((agent) => agent.side === 'ct' && agent.role === 'AWPer')!;
    const enemy = state.agents.find((agent) => agent.side === 't' && agent.role === 'Entry')!;
    state.agents.forEach((agent, index) => {
      agent.holding = false;
      agent.alert = null;
      agent.alertUntil = 0;
      agent.forcedOutUntil = 0;
      agent.x = 5; agent.y = 5 + index;
      agent.path = [{ x: agent.x, y: agent.y }];
      agent.waypoint = 1;
      agent.silent = true;
    });
    state.agents.filter((agent) => agent.side === 't' && agent.id !== enemy.id).forEach((agent) => { agent.x = 95; agent.y = 92; agent.path = [{ x: 95, y: 92 }]; });
    awp.x = 46; awp.y = 50; awp.angle = 0; awp.baseAngle = 0; awp.halfAngle = 60; awp.path = [{ x: 46, y: 50 }]; awp.waypoint = 1;
    enemy.x = 52; enemy.y = 50; enemy.angle = 180; enemy.baseAngle = 180; enemy.halfAngle = 60; enemy.path = [{ x: 52, y: 50 }]; enemy.waypoint = 1;
    let next = state;
    const rng = () => 0;
    next = step(next, map, ours, theirs, rng, 3000); // tick 1: no duel yet
    next = step(next, map, ours, theirs, rng, 3250); // tick 2: duel fires
    const firedAwp = next.agents.find((agent) => agent.id === awp.id)!;
    assert.ok(firedAwp.nextShotAt > 0, 'AWPer fired a shot');
    assert.ok((firedAwp.awpRetreatUntil ?? 0) > next.roundElapsed, 'AWPer retreats during the 1.5s reload');
    assert.equal(firedAwp.rechamberMs, 1500, 'AWP reload is 1.5 seconds');
    const beforeRetreat = { x: firedAwp.x, y: firedAwp.y };
    next = step(next, map, ours, theirs, rng, 3500);
    next = step(next, map, ours, theirs, rng, 3750);
    const movedAwp = next.agents.find((agent) => agent.id === awp.id)!;
    assert.ok(Math.hypot(movedAwp.x - beforeRetreat.x, movedAwp.y - beforeRetreat.y) > 0.2, 'AWPer repositions instead of standing still');

    // Close enemy: the AWPer falls back toward a teammate.
    const close = arena(map, ours, theirs, 'ct', {
      first: { x: 58, y: 50, facing: 0 },
      second: { x: 65, y: 50, facing: 180 },
    });
    // The arena picks Entry first; move the CT AWPer into the fight instead.
    const ctAwp = close.state.agents.find((agent) => agent.side === 'ct' && agent.role === 'AWPer')!;
    const ctMate = close.state.agents.find((agent) => agent.side === 'ct' && agent.id !== ctAwp.id && agent.role === 'Entry')!;
    close.first.x = 95; close.first.y = 5; close.first.path = [{ x: 95, y: 5 }]; close.first.waypoint = 1;
    ctAwp.x = 58; ctAwp.y = 50; ctAwp.path = [{ x: 58, y: 50 }]; ctAwp.waypoint = 1; ctAwp.holding = false;
    ctMate.x = 50; ctMate.y = 50; ctMate.path = [{ x: 50, y: 50 }]; ctMate.waypoint = 1; ctMate.holding = false;
    const enemyAt = close.second;
    enemyAt.x = 65; enemyAt.y = 50; enemyAt.baseAngle = 180; enemyAt.angle = 180; enemyAt.path = [{ x: 65, y: 50 }]; enemyAt.waypoint = 1;
    const closeNext = step(close.state, map, ours, theirs, () => 0.99, 5000);
    const movedCtAwp = closeNext.agents.find((agent) => agent.id === ctAwp.id)!;
    const coverGoal = movedCtAwp.path[movedCtAwp.path.length - 1];
    assert.ok(
      Math.hypot(coverGoal.x - ctMate.x, coverGoal.y - ctMate.y) < 0.01,
      'AWPer falls back toward a teammate when an enemy is within 10m',
    );
    assert.ok((movedCtAwp.awpRetreatUntil ?? 0) > closeNext.roundElapsed, 'the close-enemy retreat is timed');
  }

  // Trade kill: ENTRY falls -> the second player gets the +35% window; a trade kill is tagged.
  {
    const map = radarMapById('Mirage');
    const ours = roster('Us');
    const theirs = roster('Them');
    // Front duel: rng 0 makes the CT side win, so the T ENTRY falls.
    const front = arena(map, ours, theirs, 't', {
      first: { x: 46, y: 50, facing: 0 },
      second: { x: 52, y: 50, facing: 180 },
    });
    // first is T Entry (t side), second is CT Entry.
    let next = step(front.state, map, ours, theirs, () => 0, 6000);
    next = step(next, map, ours, theirs, () => 0, 6250);
    const fallenEntry = next.agents.find((agent) => agent.id === front.first.id)!;
    const killer = next.agents.find((agent) => agent.id === front.second.id)!;
    const follower = next.agents.find((agent) => agent.side === 't' && agent.alive && (agent.execRole === 'support' || agent.execRole === 'igl'))!;
    assert.equal(fallenEntry.alive, false, 'ENTRY died in the front duel');
    assert.equal(follower.tradeFor, killer.id, 'the second player targets the entry killer');
    assert.ok((follower.tradeUntil ?? 0) > next.roundElapsed, 'the trade bonus window is open');
    const tradeKill = next.kills.find((kill) => kill.victim === fallenEntry.name);
    assert.ok(tradeKill, 'the entry kill is in the feed with its slots');
    assert.ok(tradeKill?.killerSlot && tradeKill?.victimSlot, 'kill feed keeps slot info');

    // The trade kill itself: T follower sees a CT who cannot see it back.
    const oneWay = arena(map, ours, theirs, 't', {
      first: { x: 50, y: 50, facing: 0 },
      second: { x: 52, y: 50, facing: -90 },
    });
    const supportAgent = oneWay.state.agents.find((agent) => agent.side === 't' && agent.execRole === 'support')!;
    const ctVictim = oneWay.second;
    // Swap the T Entry out of the duel and put the support attacker in front.
    const tEntry = oneWay.first;
    tEntry.x = 95; tEntry.y = 95; tEntry.path = [{ x: 95, y: 95 }];
    supportAgent.carrier = false; supportAgent.staged = false;
    supportAgent.x = 50; supportAgent.y = 50; supportAgent.baseAngle = 0; supportAgent.angle = 0;
    supportAgent.path = [{ x: 50, y: 50 }]; supportAgent.waypoint = 1;
    supportAgent.tradeFor = ctVictim.id;
    supportAgent.tradeUntil = 10000;
    let tradeState = step(oneWay.state, map, ours, theirs, () => 0, 6500);
    tradeState = step(tradeState, map, ours, theirs, () => 0, 6750);
    const tradeKillEntry = tradeState.kills[0];
    assert.ok(tradeKillEntry && tradeKillEntry.killer === supportAgent.name, 'the follower lands the trade kill');
    assert.equal(tradeKillEntry.trade, true, 'the trade kill is marked with the bonus');
  }

  // Flash utility assist: a blinded victim's kill credits the flash thrower.
  {
    const map = radarMapById('Mirage');
    const ours = roster('Us');
    const theirs = roster('Them');
    const oneWay = arena(map, ours, theirs, 't', {
      first: { x: 50, y: 50, facing: 0 },
      second: { x: 52, y: 50, facing: 180 },
    });
    const tAttacker = oneWay.first;
    const ctVictim = oneWay.second;
    const thrower = oneWay.state.agents.find((agent) => agent.side === 't' && agent.id !== tAttacker.id && agent.alive)!;
    ctVictim.blindUntil = 8000;
    ctVictim.blindedBy = thrower.id;
    let next = step(oneWay.state, map, ours, theirs, () => 0, 7000);
    next = step(next, map, ours, theirs, () => 0, 7250);
    const flashKill = next.kills.find((kill) => kill.victim === ctVictim.name);
    assert.ok(flashKill, 'the blinded victim is eliminated');
    assert.ok(flashKill?.assist, 'flash utility assist is recorded');
    assert.equal(flashKill?.assist?.name, thrower.name, 'assist credits the flash thrower');
    assert.equal(flashKill?.assist?.slot, thrower.slotId, 'assist keeps the thrower slot');
  }

  // Held-out deterministic state: live ticks and headless steps agree.
  {
    const map = radarMapById('Anubis');
    const ours = roster('Us');
    const theirs = roster('Them');
    const seed = 4242;
    const startNow = 2_500_000;
    const liveRng = radarRngFor(seed, 1);
    let live = createRadarRound(map, ours, theirs, true, 1, { coachTactical: 85 });
    let now = startNow;
    for (let tick = 0; tick < 600 && live.respawnAt === null; tick += 1) {
      live = advanceRadar(live, map, ours, theirs, eco, 'Balanced', true, 250, liveRng, undefined, now);
      now += 250;
    }
    const headless = runRadarHeadless({
      map, ours, theirs, economy: eco, tactic: 'Balanced', seed, round: 1,
      swapSides: true, startNow, coachTactical: 85,
    });
    assert.notEqual(headless.respawnAt, null, 'held-out round settles');
    assert.equal(headless.winner, live.winner, 'held-out round has the same winner');
    assert.equal(headless.event, live.event, 'held-out round has the same event');
    assert.equal(headless.executeSite, live.executeSite, 'held-out round has the same execute site');
    assert.equal(headless.executeTactic, live.executeTactic, 'held-out round has the same tactic');
    assert.deepEqual(headless.kills, live.kills, 'held-out round has the same kills');
    assert.deepEqual(headless.memory, live.memory, 'held-out round has the same match memory');
    assert.deepEqual(headless.ctAdaptation, live.ctAdaptation, 'held-out round has the same CT adaptation');
    assert.deepEqual(headless, live, 'live and headless held-out states match');
  }
}


// ---- Radar step 4: anti-stuck, post-plant override, crossfire and defuse reaction ----
{
  const eco = { ours: 'Full Buy', theirs: 'Full Buy' };
  const roster = (prefix: string): RadarDuelist[] => [
    { name: `${prefix} Entry`, role: 'Entry', ovr: 78, aim: 80, rfl: 76, sns: 70, clt: 72 },
    { name: `${prefix} AWPer`, role: 'AWPer', ovr: 80, aim: 84, rfl: 74, sns: 68, clt: 78 },
    { name: `${prefix} IGL`, role: 'IGL', ovr: 74, aim: 72, rfl: 74, sns: 76, clt: 80 },
    { name: `${prefix} Rifler`, role: 'Rifler', ovr: 77, aim: 78, rfl: 78, sns: 72, clt: 70 },
    { name: `${prefix} Lurker`, role: 'Lurker', ovr: 76, aim: 74, rfl: 74, sns: 78, clt: 74 },
  ];
  const angleBetween = (first: { x: number; y: number }, second: { x: number; y: number }): number =>
    (Math.atan2(second.y - first.y, second.x - first.x) * 180) / Math.PI;
  const angleDiff = (first: number, second: number): number =>
    Math.abs((((first - second) % 360) + 540) % 360 - 180);

  // 1) No agent stays at zero speed for more than one 250 ms tick. Defusers are
  //    excluded only while they are actually holding the bomb to defuse.
  for (const mapId of ['Mirage', 'Ancient', 'Dust2', 'Anubis'] as const) {
    for (const seed of [1, 13, 25]) {
      const map = radarMapById(mapId);
      const ours = roster('Us');
      const theirs = roster('Them');
      const rng = radarRngFor(seed, 1);
      let state = createRadarRound(map, ours, theirs, false, 1, { coachTactical: 80 });
      let now = 1_800_000_000_000;
      const previous = new Map<string, { x: number; y: number; still: number }>();
      let maxStill = 0;
      let worst = '';
      for (let step = 0; step < 3000 && state.respawnAt === null; step += 1) {
        const before = state;
        state = advanceRadar(state, map, ours, theirs, eco, 'Balanced', false, 250, rng, undefined, now);
        now += 250;
        if (state.respawnAt !== null) break;
        const defuserId = state.defuse?.agentId;
        const previousDefuserId = before.defuse?.agentId;
        for (const agent of state.agents) {
          if (!agent.alive || agent.id === defuserId || agent.id === previousDefuserId) {
            previous.delete(agent.id);
            continue;
          }
          const prev = previous.get(agent.id);
          const moved = prev ? Math.hypot(agent.x - prev.x, agent.y - prev.y) : 1;
          const still = moved < 0.01 ? (prev?.still ?? 0) + 250 : 0;
          previous.set(agent.id, { x: agent.x, y: agent.y, still });
          if (still > maxStill) {
            maxStill = still;
            worst = `${mapId}/${seed} tick ${state.tick} ${agent.name}`;
          }
        }
      }
      assert.ok(state.respawnAt !== null, `${mapId}/${seed}: anti-stuck round settles`);
      assert.ok(maxStill <= 250, `${mapId}/${seed}: no agent is stuck for >0.2s (${worst})`);
    }
  }

  // 2) Global post-plant override: every alive T (lurker/AWPer included) enters
  //    POST_PLANT_DEFEND on the plant tick, with no stacking and split sightlines.
  {
    const map = radarMapById('Mirage');
    const ours = roster('Us');
    const theirs = roster('Them');
    let plantedState: RadarState | null = null;
    // FOV-disciplined combat changes which seeds convert an execute; scan seeds
    // until one round plants so the post-plant invariants below can be checked.
    for (let seed = 1; seed <= 60 && !plantedState; seed += 1) {
      const rng = radarRngFor(1, seed);
      let state = createRadarRound(map, ours, theirs, false, seed, { coachTactical: 80 });
      let now = 1_700_000_000_000;
      for (let step = 0; step < 2000 && state.respawnAt === null && !plantedState; step += 1) {
        const before = state;
        state = advanceRadar(state, map, ours, theirs, eco, 'Balanced', false, 250, rng, undefined, now);
        now += 250;
        if (state.c4 && !before.c4 && state.agents.filter((agent) => agent.side === 't' && agent.alive).length >= 2) plantedState = state;
      }
    }
    assert.ok(plantedState && plantedState.c4, 'post-plant test round reaches a plant');
    const planted = plantedState!.c4!;
    const sitePoint = map.sites[planted.site];
    const aliveTs = plantedState!.agents.filter((agent) => agent.side === 't' && agent.alive);
    assert.ok(aliveTs.length >= 2, 'more than one T survives to defend after the plant');
    assert.ok(aliveTs.every((agent) => agent.postPlantRole === 'POST_PLANT_DEFEND'), 'every alive T enters POST_PLANT_DEFEND on the plant tick');
    assert.ok(aliveTs.every((agent) => agent.execRole === undefined), 'the old T execute role is cancelled after the plant');
    assert.ok(aliveTs.every((agent) => agent.postPlantWatch && agent.postPlantFocus && agent.postPlantSpot), 'every post-plant T gets a watch focus and crossfire spot');
    assert.ok(aliveTs.every((agent) => agent.moving && !agent.holding), 'no post-plant T is left parked away from the defence');
    assert.ok(aliveTs.every((agent) => {
      const goal = agent.path[agent.path.length - 1];
      return goal && agent.postPlantSpot && Math.hypot(goal.x - agent.postPlantSpot.x, goal.y - agent.postPlantSpot.y) < 0.5
        && Math.hypot(agent.postPlantSpot.x - planted.x, agent.postPlantSpot.y - planted.y) <= 9
        && Math.hypot(agent.postPlantSpot.x - sitePoint.x, agent.postPlantSpot.y - sitePoint.y) <= 9;
    }), 'every T paths to a floor spot around the bomb');
    const watches = new Set(aliveTs.map((agent) => agent.postPlantWatch));
    assert.ok(watches.has('bomb'), 'one post-plant defender watches the bomb');
    assert.ok(watches.has('ct-entry'), 'another post-plant defender watches the CT entry');
    const spots = new Set(aliveTs.map((agent) => `${agent.postPlantSpot!.x.toFixed(1)},${agent.postPlantSpot!.y.toFixed(1)}`));
    assert.equal(spots.size, aliveTs.length, 'post-plant defenders hold distinct crossfire spots');
    const angles = new Set(aliveTs.map((agent) => agent.baseAngle.toFixed(1)));
    assert.ok(angles.size >= 2, 'post-plant defenders hold different crossfire angles');
  }

  // 3) CT defuse starts: Ts leave cover and fire on the same tick; nearest CT is
  //    the defuser, and the next nearest takes over if the defuser dies.
  {
    const stepRound = (
      map: ReturnType<typeof radarMapById>,
      ours: RadarDuelist[],
      theirs: RadarDuelist[],
      seed: number,
      onState: (before: RadarState, after: RadarState, now: number) => void,
    ): RadarState => {
      const rng = radarRngFor(seed, 1);
      let state = createRadarRound(map, ours, theirs, false, 1, { coachTactical: 80 });
      let now = 1_900_000_000_000;
      for (let step = 0; step < 2500 && state.respawnAt === null; step += 1) {
        const before = state;
        state = advanceRadar(state, map, ours, theirs, eco, 'Balanced', false, 250, rng, undefined, now);
        onState(before, state, now);
        now += 250;
      }
      return state;
    };

    let defuseState: RadarState | null = null;
    let defuseNow = 0;
    let defuseTick = -1;
    let tFiredSoon = false;
    stepRound(radarMapById('Mirage'), roster('Us'), roster('Them'), 3, (before, after, tickNow) => {
      if (!defuseState && after.defuse && !before.defuse) {
        defuseState = after;
        defuseNow = tickNow;
        defuseTick = after.tick;
      }
      if (defuseState && after.tick >= defuseTick && after.tick <= defuseTick + 4) {
        if (after.tracers.some((tracer) => tracer.side === 't' && tracer.at === tickNow)
          || after.kills.some((kill) => kill.at === tickNow && kill.killerSide === 't')) {
          tFiredSoon = true;
        }
      }
    });
    assert.ok(defuseState && defuseState.defuse, 'Mirage/1 reaches a defuse');
    const bomb = defuseState!.c4!;
    const defuserId = defuseState!.defuse!.agentId;
    const nearestCt = defuseState!.agents
      .filter((agent) => agent.side === 'ct' && agent.alive)
      .sort((first, second) => Math.hypot(first.x - bomb.x, first.y - bomb.y) - Math.hypot(second.x - bomb.x, second.y - bomb.y) || first.id.localeCompare(second.id))[0];
    const defuser = defuseState!.agents.find((agent) => agent.id === defuserId)!;
    if (defuser.alive) {
      assert.equal(defuserId, nearestCt?.id, 'the nearest CT starts the defuse');
    } else {
      assert.ok(defuseState!.kills.some((kill) => kill.at === defuseNow && kill.victim === defuser.name), 'a T kills the defuser on the defuse tick');
    }
    const aliveTs = defuseState!.agents.filter((agent) => agent.side === 't' && agent.alive);
    assert.ok(aliveTs.length > 0, 'at least one T is alive when the defuse starts');
    assert.ok(aliveTs.every((agent) => agent.postPlantRole === 'POST_PLANT_DEFEND'), 'post-plant T stays in POST_PLANT_DEFEND during the defuse');
    assert.ok(aliveTs.every((agent) => agent.postPlantReacting && !agent.holding), 'Ts leave cover as soon as the defuse starts');
    assert.ok(aliveTs.every((agent) => angleDiff(agent.angle, angleBetween(agent, defuser)) <= 1.5), 'Ts face the defuser immediately');
    assert.ok(
      tFiredSoon
        || defuseState!.tracers.some((tracer) => tracer.side === 't' && tracer.at === defuseNow)
        || defuseState!.kills.some((kill) => kill.at === defuseNow && kill.killerSide === 't'),
      'Ts fire at the defuser immediately (within 1s of the defuse starting)',
    );

    const defusers: string[] = [];
    let finalState: RadarState | null = null;
    finalState = stepRound(radarMapById('Mirage'), roster('Us'), roster('Them'), 207, (before, after, tickNow) => {
      if (!after.defuse) return;
      if (before.defuse && before.defuse.agentId === after.defuse.agentId && before.defuse.startedAt === after.defuse.startedAt) return;
      const activeBomb = after.c4!;
      const activeDefuser = after.agents.find((agent) => agent.id === after.defuse!.agentId)!;
      if (activeDefuser.alive) {
        const nearest = after.agents
          .filter((agent) => agent.side === 'ct' && agent.alive)
          .sort((first, second) => Math.hypot(first.x - activeBomb.x, first.y - activeBomb.y) - Math.hypot(second.x - activeBomb.x, second.y - activeBomb.y) || first.id.localeCompare(second.id))[0];
        assert.equal(activeDefuser.id, nearest?.id, 'each defuse is started by the nearest alive CT');
      } else {
        assert.ok(after.kills.some((kill) => kill.at === tickNow && kill.victim === activeDefuser.name), 'a dead defuser is killed on the tick he started');
      }
      if (!defusers.includes(activeDefuser.id)) defusers.push(activeDefuser.id);
    });
    assert.ok(finalState && finalState.respawnAt !== null, 'defuser replacement round settles');
    assert.ok(defusers.length >= 2, 'after the nearest defuser dies the next nearest CT takes over');
    assert.equal(finalState!.winner, 'ct', 'the replacement defuser can complete the retake');
    assert.ok(finalState!.event.includes('DEFUSED'), 'replacement defuse ends with C4 DEFUSED');
  }

  // 4) The new post-plant logic stays fully deterministic for headless replay.
  {
    const options = {
      map: radarMapById('Mirage'),
      ours: roster('Us'),
      theirs: roster('Them'),
      economy: eco,
      tactic: 'Balanced' as const,
      seed: 11,
      round: 1,
      coachTactical: 80,
      startNow: 1_234_567,
    };
    const first = runRadarHeadless(options);
    const second = runRadarHeadless(options);
    assert.notEqual(first.respawnAt, null, 'deterministic headless radar round settles');
    assert.deepEqual(second, first, 'headless radar replay is deterministic after the post-plant changes');
  }
}


// Radar step 3: server-authoritative stored replay (human fixtures).
{
  const input = { season: 1, dayKey: '2026-12-17', division: 3, round: 5, homeId: 'online-user-a', awayId: 'online-user-b' };

  // Stable seed from fixture + season + round + matchId; refresh restores the same replay.
  const replayA = runLeagueReplay(input);
  const replayB = runLeagueReplay(input);
  assert.equal(leagueReplaySeed(input), replayA.seed, 'seed derives from canonical fixture + season + round + matchId');
  assert.equal(replayA.seed, replayB.seed, 'seed is stable');
  assert.deepEqual(replayB, replayA, 'refresh recomputes the exact same replay');
  assert.notEqual(leagueReplaySeed({ ...input, round: 6 }), replayA.seed, 'round changes the seed');
  assert.notEqual(leagueReplaySeed({ ...input, awayId: 'online-user-c' }), replayA.seed, 'fixture changes the seed');
  assert.ok(replayA.rounds.length >= 13, 'MR12 replay has a full match');
  assert.equal(replayA.homeScore + replayA.awayScore, replayA.rounds.length);
  assert.equal(replayA.winnerId, replayA.homeScore > replayA.awayScore ? input.homeId : input.awayId);
  assert.equal(replayA.kda.home.reduce((sum, line) => sum + line.deaths, 0), replayA.kda.away.reduce((sum, line) => sum + line.kills, 0), 'K/D totals match across sides');
  assert.equal(replayA.kda.home.reduce((sum, line) => sum + line.kills, 0), replayA.kda.away.reduce((sum, line) => sum + line.deaths, 0));

  // Two different clients (home and away) get the same stored score and K/D/A.
  const homeClient = localizeReplayRounds(replayA, { weAreHome: true, oursNames: ['HA', 'HB', 'HC', 'HD', 'HE'], theirsNames: ['AA', 'AB', 'AC', 'AD', 'AE'] });
  const awayClient = localizeReplayRounds(replayA, { weAreHome: false, oursNames: ['AA', 'AB', 'AC', 'AD', 'AE'], theirsNames: ['HA', 'HB', 'HC', 'HD', 'HE'] });
  assert.equal(homeClient.length, awayClient.length, 'both clients replay the same rounds');
  const homeScore = localReplayScore(replayA, true);
  const awayScore = localReplayScore(replayA, false);
  assert.deepEqual(homeScore, { us: replayA.homeScore, them: replayA.awayScore });
  assert.deepEqual(awayScore, { us: replayA.awayScore, them: replayA.homeScore });
  assert.equal(homeScore.us, awayScore.them, 'home client us == away client them');
  assert.equal(homeScore.them, awayScore.us, 'home client them == away client us');
  const kdaFromEvents = (rounds: typeof homeClient, usNames: string[]) => {
    const lines = new Map(usNames.map((name) => [name, { kills: 0, deaths: 0, assists: 0 }]));
    rounds.forEach((round) => round.kills.forEach((kill) => {
      const localUs = kill.killerSide === round.ourSide ? 'us' : 'them';
      const localVictimUs = kill.victimSide === round.ourSide ? 'us' : 'them';
      if (localUs === 'us' && lines.has(kill.killer)) lines.get(kill.killer)!.kills += 1;
      if (localVictimUs === 'us' && lines.has(kill.victim)) lines.get(kill.victim)!.deaths += 1;
      if (kill.assist && kill.assist.side === round.ourSide && lines.has(kill.assist.name)) lines.get(kill.assist.name)!.assists += 1;
    }));
    return [...lines.values()];
  };
  const homeKda = kdaFromEvents(homeClient, ['HA', 'HB', 'HC', 'HD', 'HE']);
  homeKda.forEach((line, index) => {
    assert.equal(line.kills, replayA.kda.home[index].kills, `home client slot ${index} kills from stored events`);
    assert.equal(line.deaths, replayA.kda.home[index].deaths, `home client slot ${index} deaths from stored events`);
    assert.equal(line.assists, replayA.kda.home[index].assists, `home client slot ${index} assists from stored events`);
  });
  const awayKda = kdaFromEvents(awayClient, ['AA', 'AB', 'AC', 'AD', 'AE']);
  awayKda.forEach((line, index) => {
    assert.equal(line.kills, replayA.kda.away[index].kills, `away client slot ${index} kills from stored events`);
    assert.equal(line.deaths, replayA.kda.away[index].deaths, `away client slot ${index} deaths from stored events`);
  });

  // Skip == live stored result: cumulative stored log matches the stored final score.
  const storedLog = localRoundLogFromReplay(replayA, true);
  assert.deepEqual(localPlanFromReplay(replayA, true), storedLog.map((entry) => entry.usWon));
  assert.deepEqual({ us: storedLog.at(-1)!.us, them: storedLog.at(-1)!.them }, homeScore, 'skip final equals live stored final');
  assert.deepEqual(localRoundLogFromReplay(replayA, false).at(-1), { round: replayA.rounds.length, usWon: !storedLog.at(-1)!.usWon, us: awayScore.us, them: awayScore.them });

  // Edge handler: two clients of the same fixture get one stored row; concurrent calls have one writer.
  const standings: Record<string, ReplayStanding> = {
    'online-user-a': { season: 1, day_key: input.dayKey, division: input.division, club_id: 'online-user-a', user_id: 'user-a', kind: 'player' },
    'online-user-b': { season: 1, day_key: input.dayKey, division: input.division, club_id: 'online-user-b', user_id: 'user-b', kind: 'human' },
    'online-user-c': { season: 1, day_key: input.dayKey, division: input.division, club_id: 'online-user-c', user_id: 'user-c', kind: 'player' },
    'eco-bot-a': { season: 1, day_key: input.dayKey, division: input.division, club_id: 'eco-bot-a', user_id: null, kind: 'bot' },
    'eco-bot-b': { season: 1, day_key: input.dayKey, division: input.division, club_id: 'eco-bot-b', user_id: null, kind: 'bot' },
  };
  const fixtureKey = `${input.season}|${input.dayKey}|${input.division}|${input.round}|${input.homeId}|${input.awayId}`;
  const stored = new Map<string, StoredReplayRow>();
  let saveCalls = 0;
  let insertCount = 0;
  let queue = Promise.resolve();
  const rowFromReplay = (replay: typeof replayA, lockedBy: string): StoredReplayRow => ({
    season: replay.season,
    day_key: replay.dayKey,
    division: replay.division,
    round: replay.round,
    home_id: replay.homeId,
    away_id: replay.awayId,
    match_id: replay.matchId,
    seed: replay.seed,
    home_score: replay.homeScore,
    away_score: replay.awayScore,
    winner_id: replay.winnerId,
    replay_data: replay,
    kda: replay.kda,
    engine: replay.engine,
    locked_by: lockedBy,
  });
  const deps = {
    async getStanding(_input: typeof input, clubId: string) { return standings[clubId] ?? null; },
    async getStoredReplay(_input: typeof input) { await Promise.resolve(); return stored.get(fixtureKey) ?? null; },
    async saveReplayAtomic(_input: typeof input, replay: typeof replayA, userId: string) {
      saveCalls += 1;
      let result: { ok: true; created: boolean; row: StoredReplayRow | null } = { ok: true, created: false, row: null };
      const task = queue.then(() => {
        const existing = stored.get(fixtureKey);
        if (existing) {
          result = { ok: true, created: false, row: existing };
          return;
        }
        const row = rowFromReplay(replay, userId);
        stored.set(fixtureKey, row);
        insertCount += 1;
        result = { ok: true, created: true, row };
      });
      queue = task.catch(() => undefined);
      await task;
      return result;
    },
  };
  const [homeResponse, awayResponse] = await Promise.all([
    handleLeagueRoundReplay(input, 'user-a', deps),
    handleLeagueRoundReplay(input, 'user-b', deps),
  ]);
  assert.equal(homeResponse.status, 200, 'home client replay ok');
  assert.equal(awayResponse.status, 200, 'away client replay ok');
  assert.equal(stored.size, 1, 'concurrent calls store exactly one row');
  assert.equal(insertCount, 1, 'concurrent calls have one writer');
  assert.equal(saveCalls, 2, 'both calls reached the single-writer RPC');
  assert.deepEqual(
    [homeResponse.body.created, awayResponse.body.created].sort(),
    [false, true],
    'first insert wins, second reads the stored row',
  );
  assert.equal(homeResponse.body.homeScore, awayResponse.body.homeScore);
  assert.equal(homeResponse.body.awayScore, awayResponse.body.awayScore);
  assert.equal(homeResponse.body.seed, awayResponse.body.seed);
  assert.deepEqual(homeResponse.body.kda, awayResponse.body.kda);
  assert.deepEqual(homeResponse.body.rounds, awayResponse.body.rounds);

  // Refresh reads the stored row without writing again or re-running the engine.
  let savesAfterRefresh = 0;
  const refresh = await handleLeagueRoundReplay(input, 'user-a', {
    ...deps,
    async getStoredReplay() { return stored.get(fixtureKey) ?? null; },
    async saveReplayAtomic() { savesAfterRefresh += 1; return { ok: false, reason: 'should-not-write' }; },
  });
  assert.equal(refresh.status, 200);
  assert.equal(refresh.body.created, false);
  assert.equal(savesAfterRefresh, 0, 'stored replay refresh does not write');
  assert.equal(refresh.body.homeScore, homeResponse.body.homeScore);
  assert.deepEqual(refresh.body.kda, homeResponse.body.kda);

  // A stored row is authoritative even if its score differs from a fresh run.
  const cachedKey = fixtureKey;
  const cached = { ...(stored.get(cachedKey) as StoredReplayRow), match_id: 'CACHED-REPLAY', home_score: 13, away_score: 2, winner_id: input.homeId };
  stored.set(cachedKey, cached);
  const cachedResponse = await handleLeagueRoundReplay(input, 'user-b', {
    ...deps,
    async getStoredReplay() { return stored.get(cachedKey) ?? null; },
    async saveReplayAtomic() { throw new Error('stored replay must not run the engine'); },
  });
  assert.equal(cachedResponse.status, 200);
  assert.equal(cachedResponse.body.matchId, 'CACHED-REPLAY');
  assert.equal(cachedResponse.body.homeScore, 13, 'stored final score is returned as stored');
  assert.equal(cachedResponse.body.awayScore, 2);

  // Another manager cannot read or create a replay for a fixture they do not play.
  stored.delete(fixtureKey);
  const forbidden = await handleLeagueRoundReplay(input, 'user-c', deps);
  assert.equal(forbidden.status, 403, 'non-participant is rejected server-side');
  assert.equal(stored.size, 0, 'unauthorised call writes nothing');

  // AI vs AI keeps the light auto-sim and never creates a stored replay.
  const aiInput = { ...input, homeId: 'eco-bot-a', awayId: 'eco-bot-b' };
  const aiResponse = await handleLeagueRoundReplay(aiInput, 'user-a', {
    ...deps,
    async getStoredReplay() { throw new Error('AI fixture must not read replay storage'); },
    async saveReplayAtomic() { throw new Error('AI fixture must not write replay storage'); },
  });
  assert.equal(aiResponse.status, 422, 'AI vs AI is refused by the replay function');
  assert.equal((aiResponse.body.error as { code?: string }).code, 'AI_FIXTURE');

  // SQL: idempotent table, RLS, single writer, human skip in the old auto-lock.
  const sql = readFileSync('supabase/league-round-replay.sql', 'utf8');
  assert.match(sql, /create table if not exists public\.league_round_replay/i);
  assert.match(sql, /enable row level security/i);
  assert.match(sql, /create policy "league round replay own fixture"[\s\S]*?league_standings/i);
  assert.match(sql, /revoke all on public\.league_round_replay from authenticated/i);
  assert.match(sql, /create or replace function public\.save_league_round_replay_atomic/i);
  assert.match(sql, /pg_advisory_xact_lock/i);
  assert.match(sql, /on conflict \(season, day_key, division, round, home_id, away_id\) do nothing/i);
  assert.match(sql, /league_standings ls[\s\S]*?ls\.user_id is not null/i);
  assert.match(sql, /server-replay-required/i);
}

// Radar step 4: auth/input validation, SQL/RPC static consistency, build:edge output.
{
  const baseInput = { season: 1, dayKey: '2026-12-17', division: 3, round: 5, homeId: 'online-user-a', awayId: 'online-user-b' };
  const noAuth = await handleLeagueRoundReplay(baseInput, '', {
    async getStanding() { throw new Error('missing auth must not read standings'); },
    async getStoredReplay() { throw new Error('missing auth must not read replay'); },
    async saveReplayAtomic() { throw new Error('missing auth must not write replay'); },
  });
  assert.equal(noAuth.status, 401, 'missing auth is rejected');
  assert.equal((noAuth.body.error as { code?: string }).code, 'UNAUTHORIZED');

  for (const bad of [
    { ...baseInput, season: 'abc' },
    { ...baseInput, division: Number.NaN },
    { ...baseInput, round: Number.NaN },
    { ...baseInput, dayKey: '2026-02-30' },
    { ...baseInput, dayKey: 'not-a-date' },
    { ...baseInput, homeId: baseInput.awayId },
    null,
  ]) {
    const response = await handleLeagueRoundReplay(bad, 'user-a', {
      async getStanding() { throw new Error('invalid input must not read standings'); },
      async getStoredReplay() { throw new Error('invalid input must not read replay'); },
      async saveReplayAtomic() { throw new Error('invalid input must not write replay'); },
    });
    assert.equal(response.status, 400, `invalid input rejected: ${JSON.stringify(bad)}`);
    assert.equal((response.body.error as { code?: string }).code, 'INVALID_REQUEST');
  }

  // SQL/RPC static consistency: every RPC parameter the Edge Function sends exists in SQL.
  const sql = readFileSync('supabase/league-round-replay.sql', 'utf8');
  const indexSource = readFileSync('supabase/functions/league-round-replay/index.ts', 'utf8');
  const rpcParams = ['p_season', 'p_day_key', 'p_division', 'p_round', 'p_home_id', 'p_away_id', 'p_match_id', 'p_seed', 'p_home_score', 'p_away_score', 'p_winner_id', 'p_replay_data', 'p_kda', 'p_engine', 'p_locked_by'];
  const saveSql = sql.match(/create or replace function public\.save_league_round_replay_atomic\(([\s\S]*?)\)\s*returns/i)?.[1] ?? '';
  for (const param of rpcParams) {
    assert.match(saveSql, new RegExp(`\\b${param}\\b`), `SQL save RPC has ${param}`);
    assert.match(indexSource, new RegExp(`\\b${param}\\s*:`), `Edge Function sends ${param}`);
  }
  assert.match(sql, /grant execute on function public\.save_league_round_replay_atomic\([\s\S]*?\) to service_role/i);
  assert.match(sql, /revoke all on function public\.save_league_round_replay_atomic\([\s\S]*?\) from authenticated/i);
  assert.match(sql, /grant select on public\.league_round_replay to authenticated/i);
  assert.match(sql, /grant all on public\.league_round_replay to service_role/i);
  assert.match(sql, /trim\(f\.home_id\) not like 'online-%'/i);
  assert.match(sql, /trim\(f\.away_id\) not like 'online-%'/i);
  assert.match(sql, /ls\.club_id like 'online-%'/i);
  assert.match(sql, /grant execute on function public\.lock_league_round_fixtures\(integer, text, integer, integer, jsonb\) to authenticated/i);
  assert.match(sql, /server-replay-required/i);

  // build:edge output matches the tracked Edge bundles.
  const tempDir = mkdtempSync(join(tmpdir(), 'edge-bundle-'));
  const esbuild = join(process.cwd(), 'node_modules', '.bin', 'esbuild');
  const bundles: Array<[string, string]> = [
    ['src/services/packEngine.ts', 'supabase/functions/_shared/packEngine.js'],
    ['src/utils/radarReplay.ts', 'supabase/functions/_shared/radarReplay.js'],
    ['src/utils/leagueAutoFixtures.ts', 'supabase/functions/_shared/leagueAutoFixtures.js'],
  ];
  for (const [entry, tracked] of bundles) {
    const outfile = join(tempDir, tracked.split('/').pop()!);
    execFileSync(esbuild, [entry, '--bundle', '--format=esm', '--platform=neutral', '--target=es2020', `--outfile=${outfile}`], { stdio: 'pipe' });
    assert.equal(readFileSync(outfile, 'utf8'), readFileSync(tracked, 'utf8'), `${tracked} matches build:edge output`);
  }
}


// League standings repair: recorded human fixtures always count, stale human
// rows are not persisted, and the SQL repair is idempotent and non-destructive.
{
  // A human seat with a late joinRound still counts every recorded fixture.
  const teams = makeTeams().map((team, index) => index === 0
    ? { ...team, id: 'online-human', userId: 'human-1', name: 'Human', kind: 'human' as const, joinRound: 8 }
    : team);
  const schedule = buildSchedule(teams.map((team) => team.id));
  const recorded: LeagueFixture[] = [];
  for (let round = 0; round < 16; round += 1) {
    const pairs = schedule[round % schedule.length];
    pairs.forEach(([homeId, awayId], index) => {
      recorded.push({
        round, homeId, awayId,
        homeScore: index % 2 === 0 ? 13 : 7,
        awayScore: index % 2 === 0 ? 7 : 13,
      });
    });
  }
  const table = simulateLeagueTable(teams, 16, dayKey, 0, season, undefined, recorded, 0);
  const human = table.find((team) => team.id === 'online-human');
  assert.ok(human, 'human seat is in the table');
  assert.equal(human!.played, 16, 'human counts all 16 recorded fixtures despite joinRound');
  assert.equal(human!.played, human!.wins + human!.losses + (human!.draws ?? 0));
  assert.equal(human!.points, human!.wins * 3 + (human!.draws ?? 0));
  for (const team of table) assert.equal(team.played, 16, `${team.id} counts all 16 recorded fixtures`);

  // A late club must not receive a retroactive fixture in an already recorded round.
  const lateTeams = makeTeams().map((team, index) => index === 0
    ? { ...team, id: 'online-late', userId: 'late-1', name: 'Late', kind: 'human' as const, joinRound: 8 }
    : team);
  const lateSchedule = buildSchedule(lateTeams.map((team) => team.id));
  const round0 = lateSchedule[0]
    .filter(([homeId, awayId]) => homeId !== 'online-late' && awayId !== 'online-late')
    .map(([homeId, awayId]) => ({ round: 0, homeId, awayId, homeScore: 13, awayScore: 7 }));
  const latePlan = planLeagueRoundFixtures({
    teams: lateTeams, round: 1, dayKey, division: 0, season,
    existing: round0, frozenRounds: [0],
  });
  assert.ok(
    !latePlan.missing.some((fixture) => fixture.homeId === 'online-late' || fixture.awayId === 'online-late'),
    'late club gets no retroactive round 0 fixture',
  );
  assert.ok(latePlan.fixtures.every((fixture) => fixture.round === 0), 'only recorded round 0 is present');

  // Client guard: a stale/partial human row does not match the recorded fixtures.
  const humanFixtures: LeagueFixture[] = Array.from({ length: 16 }, (_, round) => ({
    round, homeId: 'online-human', awayId: 'eco-club-02', homeScore: 13, awayScore: 7,
  }));
  const counts = recordedPlayedByClub(humanFixtures);
  assert.equal(counts.get('online-human'), 16);
  const baseRow: SharedStanding = {
    season, dayKey, division: 0, clubId: 'online-human', userId: 'human-1',
    clubName: 'Human', managerName: 'MANAGER', kind: 'human', ovr: 70,
    played: 16, wins: 16, draws: 0, losses: 0, roundDiff: 96, points: 48,
    form: [], updatedAt: 0,
  };
  assert.equal(humanStandingMatchesFixtures(baseRow, 16), true, 'complete human row is safe');
  assert.equal(
    humanStandingMatchesFixtures({ ...baseRow, played: 8, wins: 8, losses: 0, roundDiff: 48, points: 24 }, 16),
    false,
    'stale 8-played human row is rejected',
  );
  assert.equal(
    humanStandingMatchesFixtures({ ...baseRow, clubId: 'eco-bot', userId: null, kind: 'bot', played: 0, wins: 0, losses: 0, roundDiff: 0, points: 0 }, 0),
    true,
    'AI row is not blocked by the human guard',
  );

  // AI vs AI generated table stays unchanged.
  const aiTable = simulateLeagueTable(makeTeams(), 16, dayKey, 0, season);
  for (const team of aiTable) assert.equal(team.played, 16, 'AI vs AI still plays every elapsed round');

  // SQL: sync recomputes human rows from league_rounds and guards regression.
  const syncSql = readFileSync('supabase/league-standings-sync.sql', 'utf8');
  assert.match(syncSql, /human_matches as/i);
  assert.match(syncSql, /from public\.league_rounds lr/i);
  assert.match(syncSql, /existing_played > coalesce\(h_played, 0\)/i);
  assert.match(syncSql, /human_row/i);
  assert.match(syncSql, /on conflict \(season, day_key, division, club_id\) do update/i);

  // SQL: the one-time repair is idempotent and does not delete history/cards/coins.
  const fixSql = readFileSync('supabase/league-standings-human-fix.sql', 'utf8');
  assert.match(fixSql, /2026-12-17/);
  assert.match(fixSql, /from public\.league_rounds lr/i);
  assert.match(fixSql, /update public\.league_standings/i);
  assert.doesNotMatch(fixSql, /delete\s+from\s+public\.league_rounds/i);
  assert.doesNotMatch(fixSql, /delete\s+from\s+public\.league_round_replay/i);
  assert.doesNotMatch(fixSql, /delete\s+from\s+public\.(cards|owned|coins)/i);
}


// Supabase caps one response at 1,000 rows; fetchLockedFixtures must page.
{
  const allRows = Array.from({ length: 1895 }, (_, index) => ({ index }));
  const calls: Array<[number, number]> = [];
  const fetched = await fetchAllPages(async (from, to) => {
    calls.push([from, to]);
    return allRows.slice(from, to + 1);
  }, 1000);
  assert.equal(fetched.length, 1895, 'all 1,895 league_rounds rows are fetched');
  assert.deepEqual(calls, [[0, 999], [1000, 1999]], 'two 1,000-row pages are requested');
  assert.deepEqual(fetched, allRows, 'page order and contents are preserved');
}

// Automatic :40 human replay: planner parity, idempotent auto handler, SQL/cron.
{
  const autoTeams = makeTeams().map((team, index) => index === 0
    ? { ...team, id: 'online-human', userId: 'human-1', name: 'Human', kind: 'human' as const }
    : team);
  const autoRows: AutoStandingRow[] = autoTeams.map((team) => ({
    division: 0,
    clubId: team.id,
    userId: team.userId ?? null,
    kind: team.kind ?? 'bot',
    ovr: team.ovr,
  }));
  assert.equal(isHumanAutoClub(autoRows[0]), true, 'online/player row is human');
  assert.equal(isHumanAutoClub(autoRows[1]), false, 'bot row is not human');

  // League clock parity with the client across normal, live and boundary times.
  for (const iso of [
    '2026-12-17T00:00:00+08:00',
    '2026-12-17T00:29:59+08:00',
    '2026-12-17T00:30:00+08:00',
    '2026-12-17T00:39:59+08:00',
    '2026-12-17T00:40:00+08:00',
    '2026-12-17T19:39:59+08:00',
    '2026-12-17T23:59:59+08:00',
  ]) {
    const now = Date.parse(iso);
    assert.equal(autoLeagueDayKey(now), '2026-12-17', `auto day key ${iso}`);
    assert.equal(autoLeagueRoundsElapsed(now), leagueRoundsElapsed(now), `auto elapsed rounds ${iso}`);
  }

  // Rounds 0-14 pairs match the canonical round-robin schedule.
  const autoSchedule = buildSchedule(autoTeams.map((team) => team.id));
  for (let round = 0; round < 15; round += 1) {
    const expected = autoSchedule[round % autoSchedule.length]
      .map(([homeId, awayId]) => `${homeId}|${awayId}`).sort();
    const actual = planAutoRoundFixtures({
      teams: autoRows, fixtures: [], dayKey: '2026-12-16', division: 0, round,
    }).map((pair) => `${pair.homeId}|${pair.awayId}`).sort();
    assert.deepEqual(actual, expected, `auto round ${round} pairs match buildSchedule`);
  }

  // Rounds 15-23 two-stage pairs match the canonical client plan.
  const twoStageDay = '2026-12-17';
  const firstStagePlan = planLeagueRoundFixtures({
    teams: autoTeams, round: 15, dayKey: twoStageDay, division: 0, season,
  });
  const recordedFirstStage: LeagueFixture[] = firstStagePlan.fixtures;
  const recordedAuto: AutoFixtureRow[] = recordedFirstStage.map((fixture) => ({
    division: 0,
    round: fixture.round,
    homeId: fixture.homeId,
    awayId: fixture.awayId,
    homeScore: fixture.homeScore,
    awayScore: fixture.awayScore,
  }));
  const fullPlan = planLeagueRoundFixtures({
    teams: autoTeams, round: 24, dayKey: twoStageDay, division: 0, season,
    existing: recordedFirstStage,
    frozenRounds: Array.from({ length: 15 }, (_, slot) => slot),
  });
  for (let round = 15; round < 24; round += 1) {
    const expected = fullPlan.fixtures
      .filter((fixture) => fixture.round === round)
      .map((fixture) => `${fixture.homeId}|${fixture.awayId}`).sort();
    const actual = planAutoRoundFixtures({
      teams: autoRows, fixtures: recordedAuto, dayKey: twoStageDay, division: 0, round,
    }).map((pair) => `${pair.homeId}|${pair.awayId}`).sort();
    assert.deepEqual(actual, expected, `auto two-stage round ${round} pairs match client plan`);
    // The database records every round before the next one, so each later
    // round ranks from all recorded fixtures before it (rounds 0..slot-1).
    fullPlan.fixtures.filter((fixture) => fixture.round === round).forEach((fixture) => {
      recordedAuto.push({
        division: 0, round, homeId: fixture.homeId, awayId: fixture.awayId,
        homeScore: fixture.homeScore, awayScore: fixture.awayScore,
      });
    });
  }
  assert.equal(buildAutoSchedule(['a', 'b', 'c']).length, 3, 'odd schedule has bye handled');

  // Auto handler: fills missed human fixtures once, skips recorded/AI rows.
  const now = Date.parse('2026-12-16T10:40:00+08:00');
  const autoDay = '2026-12-16';
  const elapsed = leagueRoundsElapsed(now);
  assert.equal(elapsed, 11, '10:40 closes rounds 0-10');
  const scheduleForDay = buildSchedule(autoTeams.map((team) => team.id));
  const humanRoundPair = (round: number): [string, string] => {
    const pair = scheduleForDay[round % scheduleForDay.length]
      .find(([homeId, awayId]) => homeId === 'online-human' || awayId === 'online-human');
    assert.ok(pair, `human plays round ${round}`);
    return pair!;
  };
  const mockFixtures: AutoFixtureRow[] = [];
  for (let round = 0; round < elapsed; round += 1) {
    const humanPair = humanRoundPair(round);
    const humanKey = [humanPair[0], humanPair[1]].sort().join('|');
    scheduleForDay[round % scheduleForDay.length].forEach(([homeId, awayId]) => {
      const key = [homeId, awayId].sort().join('|');
      // Human played live in round 2; rounds 3, 5 and 10 are the missed ones.
      if (key === humanKey && [3, 5, 10].includes(round)) return;
      if (key === humanKey && round === 2) {
        mockFixtures.push({ division: 0, round, homeId, awayId, homeScore: 13, awayScore: 5 });
        return;
      }
      if (key === humanKey) {
        mockFixtures.push({ division: 0, round, homeId, awayId, homeScore: 13, awayScore: 8 });
        return;
      }
      mockFixtures.push({ division: 0, round, homeId, awayId, homeScore: 13, awayScore: 8 });
    });
  }
  const storedReplays = new Map<string, StoredReplayRow>();
  let autoSaves = 0;
  let syncCalls = 0;
  const autoDeps: AutoDeps = {
    async getSeason() { return 1; },
    async getStandings() { return autoRows; },
    async getFixtures() { return mockFixtures.slice(); },
    async getResets() { return []; },
    async getStoredReplay(input) {
      return storedReplays.get(`${input.division}|${input.round}|${[input.homeId, input.awayId].sort().join('|')}`) ?? null;
    },
    async saveReplayAtomic(input, replay, lockedBy) {
      autoSaves += 1;
      const key = `${input.division}|${input.round}|${[input.homeId, input.awayId].sort().join('|')}`;
      const existing = storedReplays.get(key);
      if (existing) return { ok: true as const, created: false, row: existing };
      const row: StoredReplayRow = {
        season: replay.season, day_key: replay.dayKey, division: replay.division, round: replay.round,
        home_id: replay.homeId, away_id: replay.awayId, match_id: replay.matchId, seed: replay.seed,
        home_score: replay.homeScore, away_score: replay.awayScore, winner_id: replay.winnerId,
        replay_data: replay, kda: replay.kda, engine: replay.engine, locked_by: lockedBy,
      };
      storedReplays.set(key, row);
      mockFixtures.push({
        division: input.division, round: input.round, homeId: input.homeId, awayId: input.awayId,
        homeScore: replay.homeScore, awayScore: replay.awayScore,
      });
      return { ok: true as const, created: true, row };
    },
    async syncStandings() { syncCalls += 1; return true; },
    now: () => now,
  };
  const firstAuto = await handleLeagueRoundAuto({ auto: true, dayKey: autoDay, season: 1 }, autoDeps);
  assert.equal(firstAuto.status, 200, 'auto handler succeeds');
  assert.equal(firstAuto.body.created, 3, 'three missed human fixtures are created');
  assert.equal(firstAuto.body.failed, 0, 'no fixture fails');
  assert.equal(autoSaves, 3, 'only missed human fixtures are replayed');
  assert.equal(storedReplays.size, 3, 'one stored replay per missed human fixture');
  assert.equal(syncCalls, 1, 'standings sync runs once after filling');
  const createdRounds = (firstAuto.body.fixtures as Array<{ round: number }>).map((row) => row.round).sort((a, b) => a - b);
  assert.deepEqual(createdRounds, [3, 5, 10], 'only rounds 3, 5 and 10 are backfilled');
  assert.equal(mockFixtures.some((row) => row.round === 2 && row.homeScore === 13 && row.awayScore === 5), true, 'live result round 2 stays untouched');
  const storedSample = storedReplays.get(`0|3|${[humanRoundPair(3)[0], humanRoundPair(3)[1]].sort().join('|')}`);
  const expectedHomeRow = autoRows.find((row) => row.clubId === humanRoundPair(3)[0])!;
  const expectedAwayRow = autoRows.find((row) => row.clubId === humanRoundPair(3)[1])!;
  const expectedMatchup = await resolveReplayMatchup(
    { clubId: expectedHomeRow.clubId, userId: expectedHomeRow.userId, kind: expectedHomeRow.kind, ovr: expectedHomeRow.ovr },
    { clubId: expectedAwayRow.clubId, userId: expectedAwayRow.userId, kind: expectedAwayRow.kind, ovr: expectedAwayRow.ovr },
  );
  const expectedReplay = runLeagueReplay({ season: 1, dayKey: autoDay, division: 0, round: 3, homeId: humanRoundPair(3)[0], awayId: humanRoundPair(3)[1] }, expectedMatchup);
  assert.equal(storedSample?.home_score, expectedReplay.homeScore, 'auto replay uses the resolved deterministic engine (home)');
  assert.equal(storedSample?.away_score, expectedReplay.awayScore, 'auto replay uses the resolved deterministic engine (away)');
  assert.deepEqual(storedSample?.kda, expectedReplay.kda, 'auto replay stores the resolved KDA');

  const secondAuto = await handleLeagueRoundAuto({ auto: true, dayKey: autoDay, season: 1 }, autoDeps);
  assert.equal(secondAuto.status, 200, 'second auto run succeeds');
  assert.equal(secondAuto.body.created, 0, 'second auto run is idempotent');
  assert.equal(autoSaves, 3, 'second auto run writes nothing');
  assert.equal(storedReplays.size, 3, 'no replay rows are duplicated');
  assert.equal(syncCalls, 2, 'standings sync still refreshes the day');

  // AI-only divisions are skipped and future days do nothing.
  const aiOnly = await handleLeagueRoundAuto({ auto: true, dayKey: autoDay, season: 1 }, {
    ...autoDeps,
    async getStandings() { return autoRows.map((row) => ({ ...row, userId: null, kind: 'bot', clubId: row.clubId.replace('online-', 'eco-') })); },
  });
  assert.equal(aiOnly.body.created, 0, 'AI vs AI fixtures are never auto-replayed');
  assert.equal(autoSaves, 3, 'AI-only run writes no replay');
  const future = await handleLeagueRoundAuto({ auto: true, dayKey: '2026-12-18', season: 1 }, autoDeps);
  assert.equal(future.body.created, 0, 'future day is a no-op');
  const badAuto = await handleLeagueRoundAuto({ auto: true, dayKey: '2026-02-30' }, autoDeps);
  assert.equal(badAuto.status, 400, 'invalid auto day key is rejected');

  // SQL/Edge static consistency for the scheduled auto replay.
  const autoSql = readFileSync('supabase/league-round-auto.sql', 'utf8');
  assert.match(autoSql, /create or replace function public\.sync_league_day_from_rounds/i);
  assert.match(autoSql, /from public\.league_rounds lr/i);
  assert.match(autoSql, /update public\.league_standings/i);
  assert.match(autoSql, /create or replace function public\.invoke_league_round_auto/i);
  assert.match(autoSql, /net\.http_post/i);
  assert.match(autoSql, /'40 \* \* \* \*'/i);
  assert.match(autoSql, /2026-12-17/);
  assert.doesNotMatch(autoSql, /delete\s+from\s+public\.league_rounds/i);
  assert.doesNotMatch(autoSql, /delete\s+from\s+public\.league_round_replay/i);
  const autoIndex = readFileSync('supabase/functions/league-round-replay/index.ts', 'utf8');
  assert.match(autoIndex, /bearer === serviceKey/i);
  assert.match(autoIndex, /handleLeagueRoundAuto/);
  assert.match(autoIndex, /sync_league_day_from_rounds/);
  const autoHandler = readFileSync('supabase/functions/league-round-replay/auto.ts', 'utf8');
  assert.match(autoHandler, /runLeagueReplay/);
  assert.match(autoHandler, /saveReplayAtomic/);
}

// League replay v2: real club lineups, coach/chemistry and live radar parity.
{
  const cardsFor = (ovr: number, prefix: string) => LEAGUE_ROLES.map((role, index) => {
    const line = roleSubStats(ovr, role, `${prefix}:${role}:${index}`);
    return {
      instanceId: `${prefix}-${index}`,
      name: `${prefix} ${role}`,
      team: `${prefix} Team`,
      country: index % 2 === 0 ? 'MN' : 'SE',
      role,
      ovr,
      aim: line.aim,
      rfl: line.rfl,
      sns: line.sns,
      clt: line.clt,
      level: 3,
    };
  });
  const squadFor = (prefix: string) => Object.fromEntries(LEAGUE_ROLES.map((role, index) => [role, `${prefix}-${index}`]));
  const monotoneProfile: LeagueProfileRow = {
    id: 'user-a',
    level: 30,
    perks: ['Tactical Genius'],
    active_squad: squadFor('mon'),
    owned_cards: [...cardsFor(92, 'mon'), { ...cardsFor(92, 'mon')[0], instanceId: 'bench-1', name: 'Bench', ovr: 40 }],
    save_data: {
      coachCard: 'coach-copy-1',
      coachId: 'coach-maaraa',
      ownedCoaches: [{ id: 'coach-maaraa', instanceId: 'coach-copy-1', ovr: 88, chemBonus: 4, tacticalBonus: 1 }],
      coachStars: { 'coach-copy-1': 3 },
    },
  };

  // Profile resolution: active five with level bonus, chemistry and coach stars.
  const resolvedProfile = profileReplaySide(monotoneProfile, 'H');
  assert.ok(resolvedProfile, 'profile with active five resolves');
  assert.equal(resolvedProfile!.source, 'profile');
  assert.equal(resolvedProfile!.players.length, 5);
  assert.equal(resolvedProfile!.players[0].ovr, 94, 'level 3 adds +2 OVR to a regular card');
  assert.equal(resolvedProfile!.players[0].slot, 'Entry', 'slot follows active_squad');
  assert.equal(resolvedProfile!.players[1].role, 'AWPer', 'natural role stays on the card');
  assert.equal(resolvedProfile!.coachTactical, 3, 'coach tactical 1 + 2 coach stars');
  assert.ok(resolvedProfile!.chemistry > 0 && resolvedProfile!.chemistry <= 100, 'chemistry is calculated');
  assert.ok(
    resolvedProfile!.chemistry >= 24 + 4 + 3 + 3,
    'chemistry includes role points, coach chem bonus, coach stars and Tactical Genius',
  );

  // Missing profile, incomplete active five and lookup failure fall back to neutral 70.
  const neutralFor = async (row: LeagueProfileRow | null, fail = false) => resolveReplaySide(
    { clubId: 'online-user-x', userId: 'user-x', kind: 'human', ovr: 80 },
    'H',
    async () => { if (fail) throw new Error('lookup failed'); return row; },
  );
  for (const [label, side] of [
    ['missing profile', await neutralFor(null)],
    ['lookup failure', await neutralFor(null, true)],
    ['missing active_squad', await neutralFor({ ...monotoneProfile, active_squad: undefined })],
    ['incomplete active_squad', await neutralFor({ ...monotoneProfile, active_squad: { Entry: 'mon-0', AWPer: 'mon-1', IGL: 'mon-2', Rifler: 'mon-3' } })],
  ] as const) {
    assert.equal(side.source, 'neutral', `${label} falls back to neutral`);
    assert.equal(side.chemistry, 0, `${label} has zero chemistry`);
    assert.equal(side.coachTactical, 0, `${label} has zero coach tactical`);
    assert.ok(side.players.every((player) => player.ovr === 70 && player.aim === 70 && player.rfl === 70 && player.sns === 70 && player.clt === 70), `${label} uses the 70 line`);
  }
  assert.equal(neutralReplaySide('H').players.length, 5);

  // Bot club: role-shaped five at its league_standings OVR, settled chemistry/coach.
  const bot = botReplaySide(85, 'A');
  assert.ok(bot);
  assert.equal(bot!.source, 'bot');
  assert.equal(bot!.players.length, 5);
  assert.ok(bot!.players.every((player) => player.ovr === 85), 'bot players carry the standings OVR');
  assert.equal(bot!.players[0].role, 'Entry');
  assert.equal(bot!.chemistry, 60);
  assert.equal(bot!.coachTactical, 4);
  assert.equal(botReplaySide(39, 'A'), null, 'a missing/placeholder OVR has no bot lineup');
  assert.equal((await resolveReplaySide({ clubId: 'eco-low', ovr: 39 }, 'A')).source, 'neutral', 'a missing/placeholder OVR falls back to neutral');

  // Real lineup replay is deterministic for the same seed and stable across both orientations.
  const replayInput = { season: 1, dayKey: '2026-12-18', division: 2, round: 4, homeId: 'online-user-a', awayId: 'online-user-b' };
  const matchup = await resolveReplayMatchup(
    { clubId: 'online-user-a', userId: 'user-a', kind: 'human', ovr: 80 },
    { clubId: 'online-user-b', userId: 'user-b', kind: 'human', ovr: 70 },
    async (id) => (id === 'user-a' ? monotoneProfile : {
      ...monotoneProfile,
      id: 'user-b',
      active_squad: squadFor('low'),
      owned_cards: cardsFor(62, 'low'),
      save_data: { ownedCoaches: [] },
      perks: [],
    }),
  );
  assert.equal(matchup.home.source, 'profile');
  assert.equal(matchup.away.source, 'profile');
  assert.notEqual(matchup.home.coachTactical, matchup.away.coachTactical);
  const replayV2 = runLeagueReplay(replayInput, matchup);
  assert.equal(replayV2.engine, REPLAY_ENGINE);
  assert.equal(REPLAY_ENGINE, 'radar-replay-v2');
  assert.deepEqual(replayV2.matchups, matchup, 'lineup snapshot is stored in the replay');
  assert.deepEqual(runLeagueReplay(replayInput, matchup), replayV2, 'real-lineup replay is deterministic');
  assert.notDeepEqual(replayV2.rounds, runLeagueReplay(replayInput).rounds, 'real lineups change the stored rounds vs neutral 70');

  // High OVR/stats beats low OVR/stats far more often over many seeds, both sides.
  const sideAt = (ovr: number, prefix: string, chemistry = 40, coachTactical = 2): ReplayMatchup['home'] => ({
    source: 'profile',
    players: LEAGUE_ROLES.map((role, index) => {
      const line = roleSubStats(ovr, role, `${prefix}:fight:${role}`);
      return { name: `${prefix}${index + 1}`, role, slot: role, ovr, aim: line.aim, rfl: line.rfl, sns: line.sns, clt: line.clt };
    }),
    chemistry,
    coachTactical,
  });
  const high = sideAt(90, 'HI', 80, 4);
  const low = sideAt(62, 'LO', 30, 0);
  let highWins = 0;
  let lowWins = 0;
  const seeds = 12;
  for (let index = 0; index < seeds; index += 1) {
    for (const flip of [false, true]) {
      const input = { season: 1, dayKey: `2026-12-${String(18 + (index % 10)).padStart(2, '0')}`, division: 1, round: index, homeId: 'high-club', awayId: 'low-club' };
      const result = runLeagueReplay(input, flip ? { home: low, away: high } : { home: high, away: low });
      const highHome = !flip;
      const highWon = highHome ? result.homeScore > result.awayScore : result.awayScore > result.homeScore;
      if (highWon) highWins += 1; else lowWins += 1;
    }
  }
  assert.equal(highWins + lowWins, seeds * 2);
  assert.ok(highWins >= seeds * 2 * 0.75, `high OVR wins most games (${highWins}/${seeds * 2})`);
  assert.ok(highWins > lowWins * 3, 'high OVR dominates low OVR');

  // Coach TACTICAL and chemistry change outcomes by themselves.
  const baseEleven = sideAt(78, 'EQ', 0, 0);
  const boosted = sideAt(78, 'EQ', 100, 6);
  let boostedWins = 0;
  let baseWins = 0;
  for (let index = 0; index < 8; index += 1) {
    for (const flip of [false, true]) {
      const input = { season: 1, dayKey: '2026-12-28', division: 4, round: index, homeId: 'boosted', awayId: 'base' };
      const result = runLeagueReplay(input, flip ? { home: baseEleven, away: boosted } : { home: boosted, away: baseEleven });
      const boostedHome = !flip;
      if (boostedHome ? result.homeScore > result.awayScore : result.awayScore > result.homeScore) boostedWins += 1;
      else baseWins += 1;
    }
  }
  assert.equal(boostedWins + baseWins, 16);
  assert.ok(boostedWins > baseWins, `coach and chemistry give a real edge (${boostedWins} vs ${baseWins})`);

  // Stored vs live animation: run the exact client radar loop (both perspectives)
  // on a Defensive seed and compare every round, kill and survivor count.
  let parityInput = replayInput;
  let parityMatchup = matchup;
  for (let round = 0; round < 60; round += 1) {
    const candidate = { season: 1, dayKey: '2026-12-29', division: 5, round, homeId: 'online-user-a', awayId: 'online-user-b' };
    if (replayTacticFor(leagueReplaySeed(candidate)) !== 'Defensive') continue;
    parityInput = candidate;
    parityMatchup = {
      home: sideAt(86, 'PH', 55, 4),
      away: sideAt(74, 'PA', 70, 1),
    };
    break;
  }
  assert.equal(replayTacticFor(leagueReplaySeed(parityInput)), 'Defensive', 'parity test uses the Defensive tactic');
  const parityReplay = runLeagueReplay(parityInput, parityMatchup);
  const parityMap = radarMapById(parityReplay.map);
  const homeRoster = parityMatchup.home.players.map((player, index) => ({ ...player, name: `H${index + 1}` }));
  const awayRoster = parityMatchup.away.players.map((player, index) => ({ ...player, name: `A${index + 1}` }));
  const simulateLive = (weAreHome: boolean): void => {
    const localSide = weAreHome ? parityMatchup.home : parityMatchup.away;
    const otherSide = weAreHome ? parityMatchup.away : parityMatchup.home;
    const ours = weAreHome ? homeRoster : awayRoster;
    const theirs = weAreHome ? awayRoster : homeRoster;
    let memory: RadarState['memory'] | undefined;
    let ctAdaptation: RadarState['ctAdaptation'] | undefined;
    for (const stored of parityReplay.rounds) {
      const round = stored.round;
      const ourSide: 'ct' | 't' = weAreHome ? stored.homeSide : (stored.homeSide === 'ct' ? 't' : 'ct');
      const swapSides = ourSide === 't';
      const economy = replayEconomyForRound(round);
      const localEconomy = weAreHome ? economy : { ours: economy.theirs, theirs: economy.ours };
      const powerContext = {
        opponentTactic: parityReplay.tactic,
        ourSide,
        ourCounter: false,
        theirCounter: false,
        chemistry: localSide.chemistry,
        coachTactical: localSide.coachTactical,
        opponentChemistry: otherSide.chemistry,
        opponentCoachTactical: otherSide.coachTactical,
      };
      const tCoach = swapSides ? localSide.coachTactical : otherSide.coachTactical;
      const rng = radarRngFor(parityReplay.seed, round);
      let state = createRadarRound(parityMap, ours, theirs, swapSides, round, { memory, ctAdaptation, coachTactical: tCoach });
      let now = 0;
      for (let step = 0; step < 6000 && state.respawnAt === null; step += 1) {
        state = advanceRadar(state, parityMap, ours, theirs, localEconomy, parityReplay.tactic, swapSides, 250, rng, powerContext, now);
        now += 250;
      }
      assert.notEqual(state.respawnAt, null, `live round ${round} settles`);
      memory = state.memory;
      ctAdaptation = state.ctAdaptation;
      const winnerSide = state.winner ?? (state.agents.some((agent) => agent.side === 'ct' && agent.alive) ? 'ct' : 't');
      const localWon = winnerSide === ourSide;
      assert.equal(localWon, weAreHome ? stored.homeWon : !stored.homeWon, `live winner matches stored (home=${weAreHome}, R${round})`);
      const localAlive = state.agents.filter((agent) => agent.side === ourSide && agent.alive).length;
      const otherAlive = state.agents.filter((agent) => agent.side !== ourSide && agent.alive).length;
      assert.equal(localAlive, weAreHome ? stored.homeAlive : stored.awayAlive, `live survivors match stored (home=${weAreHome}, R${round})`);
      assert.equal(otherAlive, weAreHome ? stored.awayAlive : stored.homeAlive, `live enemy survivors match stored (home=${weAreHome}, R${round})`);
      assert.equal(state.kills.length, stored.kills.length, `live kill count matches stored (home=${weAreHome}, R${round})`);
      const teamOf = (slot: string): 'home' | 'away' => {
        const us = slot.startsWith('us#');
        return us ? (weAreHome ? 'home' : 'away') : (weAreHome ? 'away' : 'home');
      };
      const indexOf = (slot: string): number => Number(slot.split('#')[1]);
      const liveKills = state.kills.map((kill) => `${teamOf(kill.killerSlot)}${indexOf(kill.killerSlot)}>${teamOf(kill.victimSlot)}${indexOf(kill.victimSlot)}|${kill.killerSide}|${kill.victimSide}|${kill.weapon}|${kill.at}|${kill.trade ? 1 : 0}`);
      const storedKills = stored.kills.map((kill) => `${kill.killerTeam}${kill.killerIndex}>${kill.victimTeam}${kill.victimIndex}|${kill.killerSide}|${kill.victimSide}|${kill.weapon}|${kill.at}|${kill.trade ? 1 : 0}`);
      assert.deepEqual(liveKills, storedKills, `live kill order matches stored (home=${weAreHome}, R${round})`);
    }
  };
  simulateLive(true);
  simulateLive(false);

  // Edge handler with real profiles: returns matchups in the stored row and
  // keeps an already stored (locked) row untouched.
  const profileInput = { season: 1, dayKey: '2026-12-19', division: 1, round: 6, homeId: 'online-user-a', awayId: 'online-user-b' };
  const profileStandings: Record<string, ReplayStanding> = {
    'online-user-a': { season: 1, day_key: profileInput.dayKey, division: 1, club_id: 'online-user-a', user_id: 'user-a', kind: 'human', ovr: 80 },
    'online-user-b': { season: 1, day_key: profileInput.dayKey, division: 1, club_id: 'online-user-b', user_id: 'user-b', kind: 'human', ovr: 70 },
  };
  const profileStored = new Map<string, StoredReplayRow>();
  const profileDeps = {
    async getStanding(_input: typeof profileInput, clubId: string) { return profileStandings[clubId] ?? null; },
    async getClubProfile(userId: string) {
      if (userId === 'user-a') return monotoneProfile;
      return { ...monotoneProfile, id: 'user-b', active_squad: squadFor('low'), owned_cards: cardsFor(62, 'low'), save_data: { ownedCoaches: [] }, perks: [] };
    },
    async getStoredReplay(_input: typeof profileInput) { return profileStored.get('row') ?? null; },
    async saveReplayAtomic(_input: typeof profileInput, replay: typeof replayV2) {
      if (profileStored.has('row')) return { ok: true as const, created: false, row: profileStored.get('row')! };
      const row: StoredReplayRow = {
        season: replay.season, day_key: replay.dayKey, division: replay.division, round: replay.round,
        home_id: replay.homeId, away_id: replay.awayId, match_id: replay.matchId, seed: replay.seed,
        home_score: replay.homeScore, away_score: replay.awayScore, winner_id: replay.winnerId,
        replay_data: replay, kda: replay.kda, engine: replay.engine, locked_by: 'user-a',
      };
      profileStored.set('row', row);
      return { ok: true as const, created: true, row };
    },
  };
  const firstProfileResponse = await handleLeagueRoundReplay(profileInput, 'user-a', profileDeps);
  assert.equal(firstProfileResponse.status, 200);
  assert.equal(firstProfileResponse.body.engine, 'radar-replay-v2');
  assert.equal(firstProfileResponse.body.created, true);
  assert.equal((firstProfileResponse.body.matchups as ReplayMatchup).home.source, 'profile');
  assert.equal((firstProfileResponse.body.matchups as ReplayMatchup).home.chemistry, resolvedProfile!.chemistry, 'stored snapshot keeps the profile chemistry');
  const lockedRow = profileStored.get('row')!;
  const secondProfileResponse = await handleLeagueRoundReplay(profileInput, 'user-b', profileDeps);
  assert.equal(secondProfileResponse.status, 200);
  assert.equal(secondProfileResponse.body.created, false);
  assert.equal(secondProfileResponse.body.homeScore, lockedRow.home_score, 'locked stored score is returned unchanged');
  assert.equal((secondProfileResponse.body.matchups as ReplayMatchup).away.source, 'profile', 'stored snapshot is returned on refresh');
  // Profile lookup failure never fails the fixture.
  const failInput = { ...profileInput, round: 7 };
  const failResponse = await handleLeagueRoundReplay(failInput, 'user-a', {
    ...profileDeps,
    async getStoredReplay() { return null; },
    async saveReplayAtomic(_input: typeof profileInput, replay: typeof replayV2) {
      return { ok: true as const, created: true, row: {
        season: replay.season, day_key: replay.dayKey, division: replay.division, round: replay.round,
        home_id: replay.homeId, away_id: replay.awayId, match_id: replay.matchId, seed: replay.seed,
        home_score: replay.homeScore, away_score: replay.awayScore, winner_id: replay.winnerId,
        replay_data: replay, kda: replay.kda, engine: replay.engine,
      } };
    },
    async getClubProfile() { throw new Error('profile store down'); },
  });
  assert.equal(failResponse.status, 200, 'profile lookup failure still resolves the fixture');
  assert.equal((failResponse.body.matchups as ReplayMatchup).home.source, 'neutral');
}

// Two-stage ranking refreshes at the start of every round from the current table.
{
  const twoStageDay = '2026-12-17';
  const division = 2;
  const teams = makeTeams();
  const schedule = buildSchedule(teams.map((team) => team.id));
  // Rounds 1-15 stay the unchanged round-robin, recorded as 12:12 draws so the
  // table starts fully level and OVR/id decide the first ranking.
  const recordedFirst: LeagueFixture[] = [];
  for (let slot = 0; slot < 15; slot += 1) {
    schedule[slot].forEach(([homeId, awayId]) => {
      recordedFirst.push({ round: slot, homeId, awayId, homeScore: 12, awayScore: 12 });
    });
  }
  const pattern: ReadonlyArray<ReadonlyArray<readonly [number, number]>> = [
    [[1, 10], [8, 12], [6, 14], [4, 16], [2, 15], [3, 13], [5, 11], [7, 9]],
    [[1, 9], [11, 7], [13, 5], [15, 3], [16, 2], [14, 4], [12, 6], [10, 8]],
    [[1, 8], [6, 10], [4, 12], [2, 14], [3, 16], [5, 15], [7, 13], [9, 11]],
    [[1, 7], [9, 5], [11, 3], [13, 2], [15, 4], [16, 6], [14, 8], [12, 10]],
    [[1, 6], [4, 8], [2, 10], [3, 12], [5, 14], [7, 16], [9, 15], [11, 13]],
    [[1, 5], [7, 3], [9, 2], [11, 4], [13, 6], [15, 8], [16, 10], [14, 12]],
    [[1, 4], [2, 6], [3, 8], [5, 10], [7, 12], [9, 14], [11, 16], [13, 15]],
    [[1, 3], [5, 2], [7, 4], [9, 6], [11, 8], [13, 10], [15, 12], [16, 14]],
    [[1, 2], [3, 4], [5, 6], [7, 8], [9, 10], [11, 12], [13, 14], [15, 16]],
  ];
  const expectedPairs = (ranked: string[], slot: number): [string, string][] =>
    pattern[slot - 15].map(([homeRank, awayRank]) => [ranked[homeRank - 1], ranked[awayRank - 1]] as [string, string]);
  const roundPairs = (fixtures: LeagueFixture[], slot: number): [string, string][] =>
    fixtures.filter((fixture) => fixture.round === slot).map((fixture) => [fixture.homeId, fixture.awayId] as [string, string]);

  // Round 16 pairs use the rank of every round before it (rounds 1-15).
  const rankedBefore15 = rankLeagueTeams(simulateLeagueTable(teams, 15, twoStageDay, division, season, undefined, recordedFirst));
  const round16 = leagueRoundFixtures(teams, 15, twoStageDay, division, season, recordedFirst).map((fixture) => [fixture.homeId, fixture.awayId] as [string, string]);
  assert.deepEqual(round16, expectedPairs(rankedBefore15, 15), 'round 16 pairs use the rank from rounds 1-15');

  // Round 16 results change the table: the old #1 loses, the old #2 wins.
  const recordedRound16: LeagueFixture[] = round16.map(([homeId, awayId]) => {
    if (homeId === rankedBefore15[0]) return { round: 15, homeId, awayId, homeScore: 0, awayScore: 13 };
    if (homeId === rankedBefore15[1]) return { round: 15, homeId, awayId, homeScore: 13, awayScore: 0 };
    return { round: 15, homeId, awayId, homeScore: 12, awayScore: 12 };
  });
  const recordedThrough15: LeagueFixture[] = [...recordedFirst, ...recordedRound16];
  const rankedBefore16 = rankLeagueTeams(simulateLeagueTable(teams, 16, twoStageDay, division, season, undefined, recordedThrough15));
  assert.notDeepEqual(rankedBefore16, rankedBefore15, 'the table order changes after round 16');
  assert.equal(rankedBefore16[0], rankedBefore15[1], 'round 17 starts with the new #1');

  // Round 17 pairs and # numbers use the refreshed rank (rounds 1-16).
  const round17 = leagueRoundFixtures(teams, 16, twoStageDay, division, season, recordedThrough15).map((fixture) => [fixture.homeId, fixture.awayId] as [string, string]);
  assert.deepEqual(round17, expectedPairs(rankedBefore16, 16), 'round 17 pairs and ranks refresh from the current table');
  assert.notDeepEqual(round17, expectedPairs(rankedBefore15, 16), 'round 17 does not reuse the old round 16 rank');

  // Recorded rounds stay exactly as recorded; later rounds use the new rank.
  const fullPlan = planLeagueRoundFixtures({
    teams, round: 24, dayKey: twoStageDay, division, season,
    existing: recordedThrough15,
    frozenRounds: Array.from({ length: 16 }, (_, slot) => slot),
  });
  assert.deepEqual(
    fullPlan.fixtures.filter((fixture) => fixture.round < 16),
    recordedThrough15,
    'recorded rounds 1-16 are not rewritten',
  );
  assert.deepEqual(roundPairs(fullPlan.fixtures, 16), round17, 'the full plan pairs round 17 by the refreshed rank');

  // Every second-stage round uses all 16 clubs once with no duplicate pair.
  for (let slot = 15; slot < 24; slot += 1) {
    const fixtures = fullPlan.fixtures.filter((fixture) => fixture.round === slot);
    assert.equal(fixtures.length, 8, `round ${slot + 1} has 8 fixtures`);
    const clubs = new Set(fixtures.flatMap((fixture) => [fixture.homeId, fixture.awayId]));
    assert.equal(clubs.size, 16, `round ${slot + 1} uses all 16 clubs exactly once`);
    assert.ok(fixtures.every((fixture) => fixture.homeId !== fixture.awayId), `round ${slot + 1} has no self fixture`);
    const pairKeys = fixtures.map((fixture) => [fixture.homeId, fixture.awayId].sort().join('|'));
    assert.equal(new Set(pairKeys).size, 8, `round ${slot + 1} has no duplicate pair`);
  }

  // Auto planner (source and bundled shared JS) gives the same pairs.
  const autoRows: AutoStandingRow[] = teams.map((team) => ({
    division, clubId: team.id, userId: null, kind: 'bot', ovr: team.ovr,
  }));
  const toAutoRows = (fixtures: LeagueFixture[]): AutoFixtureRow[] => fixtures.map((fixture) => ({
    division, round: fixture.round, homeId: fixture.homeId, awayId: fixture.awayId,
    homeScore: fixture.homeScore, awayScore: fixture.awayScore,
  }));
  const sharedAuto = await import(pathToFileURL(join(process.cwd(), 'supabase/functions/_shared/leagueAutoFixtures.js')).href);
  const autoRound16 = planAutoRoundFixtures({
    teams: autoRows, fixtures: toAutoRows(recordedFirst), dayKey: twoStageDay, division, round: 15,
  }).map((pair) => [pair.homeId, pair.awayId] as [string, string]);
  assert.deepEqual(autoRound16, round16, 'auto round 16 pairs match the client plan');
  const recordedAuto: AutoFixtureRow[] = toAutoRows(recordedThrough15);
  for (let slot = 16; slot < 24; slot += 1) {
    const clientPairs = roundPairs(fullPlan.fixtures, slot);
    const autoPairs = planAutoRoundFixtures({
      teams: autoRows, fixtures: recordedAuto, dayKey: twoStageDay, division, round: slot,
    }).map((pair) => [pair.homeId, pair.awayId] as [string, string]);
    const sharedPairs = sharedAuto.planAutoRoundFixtures({
      teams: autoRows, fixtures: recordedAuto, dayKey: twoStageDay, division, round: slot,
    }).map((pair: { homeId: string; awayId: string }) => [pair.homeId, pair.awayId] as [string, string]);
    assert.deepEqual(autoPairs, clientPairs, `auto round ${slot + 1} pairs match the client plan`);
    assert.deepEqual(sharedPairs, clientPairs, `shared JS round ${slot + 1} pairs match the client plan`);
    recordedAuto.push(...toAutoRows(fullPlan.fixtures.filter((fixture) => fixture.round === slot)));
  }
}

console.log('league reset tests passed');
