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
import type { LiveDrop } from '../src/services/liveSocialService';
import type { LeagueTeam } from '../src/utils/matchmakingEngine';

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

console.log('league reset tests passed');
