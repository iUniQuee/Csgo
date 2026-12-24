// src/utils/leagueAutoFixtures.ts
var AUTO_SLOTS_PER_DAY = 24;
var AUTO_TWO_STAGE_START_DAY_KEY = "2026-12-17";
var AUTO_TWO_STAGE_START_SLOT = 15;
var LEAGUE_UTC_OFFSET_MS = 8 * 60 * 60 * 1e3;
var DAY_MS = 864e5;
var clampInt = (value, min, max) => Math.max(min, Math.min(max, Math.floor(Number(value) || 0)));
var isHumanAutoClub = (row) => Boolean(row.userId) || row.kind === "human" || row.kind === "player" || row.clubId.startsWith("online-");
var autoLeagueDayKey = (now = Date.now()) => {
  const date = new Date(now + LEAGUE_UTC_OFFSET_MS);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
};
var autoLeagueRoundsElapsed = (now = Date.now()) => {
  const shifted = now + LEAGUE_UTC_OFFSET_MS;
  const dayStart = shifted - shifted % DAY_MS - LEAGUE_UTC_OFFSET_MS;
  const minutes = (now - dayStart) / 6e4;
  const completed = clampInt((minutes - 30) / 60 + 1, 0, AUTO_SLOTS_PER_DAY);
  const hour = Math.floor(minutes / 60);
  const offset = minutes - hour * 60;
  const live = hour >= 0 && hour < AUTO_SLOTS_PER_DAY && offset >= 30 && offset < 40;
  return live ? Math.max(0, completed - 1) : completed;
};
var isTwoStageAutoSlot = (dayKey, slot) => {
  const value = Math.floor(Number(slot));
  return Boolean(dayKey) && dayKey >= AUTO_TWO_STAGE_START_DAY_KEY && value >= AUTO_TWO_STAGE_START_SLOT && value < AUTO_SLOTS_PER_DAY;
};
function buildAutoSchedule(teamIds) {
  const pool = [...teamIds].sort();
  const odd = pool.length % 2 === 1;
  if (odd) pool.push("bye");
  const rounds = [];
  for (let round = 0; round < pool.length - 1; round += 1) {
    const pairs = [];
    for (let index = 0; index < pool.length / 2; index += 1) pairs.push([pool[index], pool[pool.length - 1 - index]]);
    if (odd) {
      const byeIndex = pairs.findIndex((pair) => pair.includes("bye"));
      const userBye = byeIndex >= 0 && pairs[byeIndex].includes("user");
      if (userBye && pairs.length > 1) {
        const otherIndex = pairs.findIndex((_, index) => index !== byeIndex);
        const opponent = pairs[otherIndex][0];
        pairs[byeIndex] = ["user", opponent];
        pairs.splice(otherIndex, 1);
      } else if (byeIndex >= 0) pairs.splice(byeIndex, 1);
    }
    rounds.push(pairs);
    pool.splice(1, 0, pool.pop());
  }
  return rounds;
}
var TWO_STAGE_RANK_PAIRS = [
  [[1, 10], [8, 12], [6, 14], [4, 16], [2, 15], [3, 13], [5, 11], [7, 9]],
  [[1, 9], [11, 7], [13, 5], [15, 3], [16, 2], [14, 4], [12, 6], [10, 8]],
  [[1, 8], [6, 10], [4, 12], [2, 14], [3, 16], [5, 15], [7, 13], [9, 11]],
  [[1, 7], [9, 5], [11, 3], [13, 2], [15, 4], [16, 6], [14, 8], [12, 10]],
  [[1, 6], [4, 8], [2, 10], [3, 12], [5, 14], [7, 16], [9, 15], [11, 13]],
  [[1, 5], [7, 3], [9, 2], [11, 4], [13, 6], [15, 8], [16, 10], [14, 12]],
  [[1, 4], [2, 6], [3, 8], [5, 10], [7, 12], [9, 14], [11, 16], [13, 15]],
  [[1, 3], [5, 2], [7, 4], [9, 6], [11, 8], [13, 10], [15, 12], [16, 14]],
  [[1, 2], [3, 4], [5, 6], [7, 8], [9, 10], [11, 12], [13, 14], [15, 16]]
];
var rankedBeforeSlot = (teams, fixtures, division, beforeSlot) => {
  const table = new Map(teams.map((team) => [team.clubId, {
    id: team.clubId,
    ovr: Math.max(1, Math.min(99, Math.round(Number(team.ovr) || 50))),
    points: 0,
    roundDiff: 0,
    wins: 0
  }]));
  fixtures.filter((fixture) => fixture.division === division && fixture.round >= 0 && fixture.round < beforeSlot).slice().sort((a, b) => a.round - b.round).forEach((fixture) => {
    if (fixture.homeId === "bye" || fixture.awayId === "bye") return;
    const home = table.get(fixture.homeId);
    const away = table.get(fixture.awayId);
    if (!home || !away || home === away) return;
    const homeScore = Math.max(0, Math.floor(Number(fixture.homeScore) || 0));
    const awayScore = Math.max(0, Math.floor(Number(fixture.awayScore) || 0));
    home.roundDiff += homeScore - awayScore;
    away.roundDiff += awayScore - homeScore;
    if (homeScore > awayScore) {
      home.wins += 1;
      home.points += 3;
    } else if (awayScore > homeScore) {
      away.wins += 1;
      away.points += 3;
    } else {
      home.points += 1;
      away.points += 1;
    }
  });
  return [...table.values()].sort((a, b) => b.points - a.points || b.roundDiff - a.roundDiff || b.wins - a.wins || b.ovr - a.ovr || a.id.localeCompare(b.id)).map((team) => team.id);
};
function planAutoRoundFixtures(opts) {
  const division = Math.max(0, Math.min(14, Math.floor(Number(opts.division) || 0)));
  const slot = clampInt(opts.round, 0, AUTO_SLOTS_PER_DAY - 1);
  const byId = new Map(opts.teams.map((team) => [team.clubId, team]));
  let pairs;
  let fallbackOrder;
  if (isTwoStageAutoSlot(opts.dayKey, slot)) {
    // The second-stage bracket uses the true first-stage ranking (rounds 0–14),
    // not the partial rows of the current round or later second-stage rounds.
    const ranked = rankedBeforeSlot(opts.teams, opts.fixtures, division, AUTO_TWO_STAGE_START_SLOT);
    const pattern = TWO_STAGE_RANK_PAIRS[slot - AUTO_TWO_STAGE_START_SLOT] ?? [];
    pairs = pattern.flatMap(([homeRank, awayRank]) => {
      const homeId = ranked[homeRank - 1];
      const awayId = ranked[awayRank - 1];
      return homeId && awayId ? [[homeId, awayId]] : [];
    });
    fallbackOrder = ranked;
  } else {
    const schedule = buildAutoSchedule(opts.teams.map((team) => team.clubId));
    pairs = schedule[slot % Math.max(1, schedule.length)] ?? [];
    fallbackOrder = [...byId.keys()].sort();
  }
  // A club that already has a row in this round keeps it and is never paired
  // again. Only the clubs still missing a fixture are paired.
  const used = /* @__PURE__ */ new Set();
  opts.fixtures.forEach((fixture) => {
    if (fixture.division !== division || fixture.round !== slot) return;
    if (fixture.homeId) used.add(fixture.homeId);
    if (fixture.awayId) used.add(fixture.awayId);
  });
  const planned = [];
  const paired = /* @__PURE__ */ new Set();
  const addPair = (homeId, awayId) => {
    if (!homeId || !awayId || homeId === awayId) return;
    if (homeId === "bye" || awayId === "bye") return;
    if (!byId.has(homeId) || !byId.has(awayId)) return;
    if (used.has(homeId) || used.has(awayId)) return;
    if (paired.has(homeId) || paired.has(awayId)) return;
    paired.add(homeId);
    paired.add(awayId);
    planned.push({ division, round: slot, homeId, awayId });
  };
  pairs.forEach(([homeId, awayId]) => addPair(homeId, awayId));
  const remaining = fallbackOrder.filter((id) => !used.has(id) && !paired.has(id) && byId.has(id));
  for (let index = 0; index + 1 < remaining.length; index += 2) addPair(remaining[index], remaining[index + 1]);
  return planned;
}
export {
  AUTO_SLOTS_PER_DAY,
  AUTO_TWO_STAGE_START_DAY_KEY,
  AUTO_TWO_STAGE_START_SLOT,
  autoLeagueDayKey,
  autoLeagueRoundsElapsed,
  buildAutoSchedule,
  isHumanAutoClub,
  isTwoStageAutoSlot,
  planAutoRoundFixtures
};
