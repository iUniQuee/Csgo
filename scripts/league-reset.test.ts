import assert from 'node:assert/strict';
import {
  planLeagueRoundFixtures,
  simulateLeagueTable,
  buildSchedule,
  type LeagueFixture,
} from '../src/utils/leagueTable';
import { dayClubDivisions, divisionSeats, type SharedStanding } from '../src/services/standingsService';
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
import type { LeagueTeam } from '../src/utils/matchmakingEngine';
import {
  advanceRadar,
  createRadarRound,
  radarMapById,
  radarRngFor,
  runRadarHeadless,
  type RadarDuelist,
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

console.log('league reset tests passed');
