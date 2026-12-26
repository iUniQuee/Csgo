// src/utils/tacticalPower.ts
var STAT_WEIGHTS = { aim: 0.38, rfl: 0.22, sns: 0.18, clt: 0.12, ovr: 0.1 };
var LAST_MAN_CLT_WEIGHT = 0.12;
var CHEM_POWER_PER_25 = 1;
var COACH_POWER_PER_POINT = 0.8;
var DUEL_POWER_SCALE = 22;
var LEAGUE_POWER_SCALE = 14.5;
var clamp = (value, min, max) => Math.min(max, Math.max(min, value));
var POWER_ROLES = ["Entry", "AWPer", "IGL", "Rifler", "Lurker"];
var ROLE_EDGE = { Entry: 0, AWPer: 0, IGL: 0, Rifler: 0, Lurker: 0 };
var slotForRole = (role) => {
  if (role === "AWPer" || role === "Entry" || role === "IGL" || role === "Rifler" || role === "Lurker") return role;
  if (role === "Support") return "Lurker";
  return "Rifler";
};
var ROLE_FIT = {
  Entry: { Entry: 1, AWPer: 0.88, IGL: 0.86, Rifler: 0.92, Lurker: 0.88 },
  AWPer: { Entry: 0.86, AWPer: 1, IGL: 0.82, Rifler: 0.9, Lurker: 0.84 },
  IGL: { Entry: 0.88, AWPer: 0.84, IGL: 1, Rifler: 0.9, Lurker: 0.9 },
  Rifler: { Entry: 0.94, AWPer: 0.88, IGL: 0.88, Rifler: 1, Lurker: 0.92 },
  Lurker: { Entry: 0.86, AWPer: 0.84, IGL: 0.86, Rifler: 0.92, Lurker: 1 }
};
var roleFit = (role, slot) => ROLE_FIT[slotForRole(role)][slotForRole(slot)] ?? 1;
var slotPower = (player, slot, lastMan = false) => {
  const position = slotForRole(slot);
  const fit = roleFit(player.role, position);
  const base = player.aim * STAT_WEIGHTS.aim + player.rfl * STAT_WEIGHTS.rfl + player.sns * STAT_WEIGHTS.sns + player.clt * STAT_WEIGHTS.clt + player.ovr * STAT_WEIGHTS.ovr;
  const roleEdge = fit === 1 ? ROLE_EDGE[slotForRole(player.role)] : 0;
  return base * fit + roleEdge + (lastMan ? clamp(player.clt, 0, 99) * LAST_MAN_CLT_WEIGHT : 0);
};
var chemistryPower = (chemistry) => clamp(Number.isFinite(chemistry) ? chemistry : 0, 0, 100) / 25 * CHEM_POWER_PER_25;
var coachPower = (coachTactical) => clamp(Number.isFinite(coachTactical) ? coachTactical : 0, 0, 20) * COACH_POWER_PER_POINT;
var orderIntoSlots = (players) => {
  const pool = players.filter(Boolean);
  const taken = /* @__PURE__ */ new Set();
  return POWER_ROLES.map((slot) => {
    let at = pool.findIndex((player, index) => !taken.has(index) && Boolean(player.slot) && slotForRole(player.slot) === slot);
    if (at < 0) at = pool.findIndex((player, index) => !taken.has(index) && slotForRole(player.role) === slot);
    if (at < 0) at = pool.findIndex((_, index) => !taken.has(index));
    if (at < 0) return void 0;
    taken.add(at);
    return pool[at];
  });
};
var lineupPower = (input) => {
  const slots = orderIntoSlots(input.lineup ?? []);
  const covered = slots.filter((player) => Boolean(player));
  const averageOvr = covered.length ? covered.reduce((sum, player) => sum + clamp(Number(player.ovr) || 0, 1, 99), 0) / covered.length : clamp(Number(input.fallbackOvr) || 60, 1, 99);
  const chemistry = chemistryPower(input.chemistry ?? 0);
  const coach = coachPower(input.coachTactical ?? 0);
  const powers = POWER_ROLES.map((slot, index) => {
    const player = slots[index] ?? {
      aim: averageOvr,
      rfl: averageOvr,
      sns: averageOvr,
      clt: averageOvr,
      ovr: averageOvr,
      role: slot
    };
    return slotPower(player, slot) + chemistry + coach;
  });
  const total = powers.reduce((sum, power) => sum + power, 0);
  return { slots: powers, total, average: total / POWER_ROLES.length, chemistry, coach };
};
var teamPower = (strength) => {
  const value = clamp(Number(strength) || 50, 1, 99);
  return lineupPower({
    lineup: POWER_ROLES.map((role) => ({ aim: value, rfl: value, sns: value, clt: value, ovr: value, role })),
    fallbackOvr: value
  }).average;
};
var chanceFromPower = (attacker, defender, scale = DUEL_POWER_SCALE) => 1 / (1 + Math.pow(10, -((attacker || 50) - (defender || 50)) / Math.max(1, scale)));
var SUPPORT_ROLES = ["IGL", "Lurker"];
var stanceWinEdge = (stance, role, clutch = false, counter = false) => {
  let edge = counter ? 0.03 : 0;
  if (stance === "Aggressive") edge += clutch ? -0.02 : 0.04;
  else if (stance === "Defensive") {
    edge += (clutch ? 0.04 : 0) + (SUPPORT_ROLES.includes(slotForRole(role)) ? 0.04 : 0);
  }
  return edge;
};

// src/matchEngine.ts
var clamp2 = (value, min, max) => Math.min(max, Math.max(min, value));
var pick = (items, rng) => items[Math.floor(rng() * items.length)];
var mulberry32 = (seed) => {
  let state = seed >>> 0;
  return () => {
    state = state + 1831565813 >>> 0;
    let t = state;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
};
var MR12_REGULATION_ROUNDS = 24;
var duelRating = (player, bonus = 0) => clamp2(slotPower(player, player.slot ?? player.role) + bonus, 0, 140);
var duelWinChance = (attacker, defender, attackerBonus = 0, defenderBonus = 0) => clamp2(chanceFromPower(duelRating(attacker, attackerBonus), duelRating(defender, defenderBonus), DUEL_POWER_SCALE), 0.05, 0.95);
var clutchBonus = (player) => clamp2(3 + (player.clt - 80) * 0.4, 2, 9);
function duelRound(squad, opponent, opts = {}, rng = Math.random) {
  const round = opts.round ?? 1;
  const prefix = opts.label ?? `R${round}`;
  const feed = typeof opts.label === "string";
  const squadTactic = opts.tactic ?? "Balanced";
  const opponentTactic = opts.opponentTactic ?? "Balanced";
  const us = squad.filter(Boolean).map((unit) => ({ unit, bonus: opts.squadBonus ?? 0 }));
  const them = opponent.filter(Boolean).map((unit) => ({ unit, bonus: opts.opponentBonus ?? 0 }));
  const ourNames = new Set(us.map((entry) => entry.unit.name));
  const lines = [];
  const kills = /* @__PURE__ */ new Map();
  const bump = (player) => {
    const next = (kills.get(player.unit.name) ?? 0) + 1;
    kills.set(player.unit.name, next);
    if (feed && next === 5) lines.push({ tag: "ACE", text: `${prefix} [${player.unit.name}] ACES the round \u2014 five kills, no answer.` });
    return next;
  };
  const trade = (winner, loser, note) => {
    if (!feed) return;
    lines.push({ text: `${prefix} [${winner.unit.name}] ${note ?? "wins the duel"} over ${loser.unit.name} (${us.length}v${them.length}).` });
  };
  const opening = (actor, foe, stance, actorIsUs) => {
    if (!actor.length || !foe.length) return;
    const awp = actor.find((entry2) => entry2.unit.role === "AWPer");
    const entry = actor.find((entry2) => entry2.unit.role === "Entry");
    const foeEntry = foe.find((candidate) => candidate.unit.role === "Entry") ?? foe[0];
    const awpChance = clamp2(
      0.22 + ((awp?.unit.sns ?? 70) - 70) / 110 + (awp ? awp.bonus / 45 : 0) + (awp ? stanceWinEdge(stance, "AWPer", false) : 0),
      0.12,
      0.62
    );
    if (awp && rng() < awpChance) {
      const victim = pick(foe, rng);
      bump(awp);
      foe.splice(foe.indexOf(victim), 1);
      if (feed) lines.push({ tag: "AWP", text: `${prefix} [${awp.unit.name}] AWP opening pick on ${victim.unit.name} \u2014 long angle held, ${foe.length} left.` });
      return;
    }
    if (!entry) return;
    const entryChance = clamp2(duelWinChance(entry.unit, foeEntry.unit, entry.bonus, foeEntry.bonus) + stanceWinEdge(stance, entry.unit.role, false), 0.05, 0.95);
    if (rng() < entryChance) {
      bump(entry);
      foe.splice(foe.indexOf(foeEntry), 1);
      if (feed) lines.push({ text: `${prefix} [${entry.unit.name}] entry frags ${foeEntry.unit.name} to open the site (${us.length}v${them.length}).` });
    } else {
      bump(foeEntry);
      actor.splice(actor.indexOf(entry), 1);
      if (feed) lines.push({ text: `${prefix} [${foeEntry.unit.name}] stops ${actorIsUs ? "our" : "their"} entry push \u2014 ${us.length}v${them.length}.` });
    }
  };
  if (rng() < 0.5) {
    opening(us, them, squadTactic, true);
    opening(them, us, opponentTactic, false);
  } else {
    opening(them, us, opponentTactic, false);
    opening(us, them, squadTactic, true);
  }
  let clutchHero = null;
  let clutchEnemies = 0;
  let clutchKills = 0;
  while (us.length && them.length) {
    if (us.length === 1) {
      clutchHero = clutchHero ?? us[0];
      if (!clutchEnemies) clutchEnemies = them.length;
    }
    const attacker = pick(us, rng);
    const defender = pick(them, rng);
    const clutchEdge = us.length === 1 ? clutchBonus(attacker.unit) : 0;
    const enemyEdge = them.length === 1 ? clutchBonus(defender.unit) : 0;
    const tacticEdge = stanceWinEdge(squadTactic, attacker.unit.role, us.length === 1) - stanceWinEdge(opponentTactic, defender.unit.role, them.length === 1);
    const usWins = rng() < clamp2(duelWinChance(attacker.unit, defender.unit, attacker.bonus + clutchEdge, defender.bonus + enemyEdge) + tacticEdge, 0.05, 0.95);
    if (usWins) {
      bump(attacker);
      them.splice(them.indexOf(defender), 1);
      if (us.length === 1 && clutchHero) clutchKills += 1;
      trade(attacker, defender);
    } else {
      bump(defender);
      us.splice(us.indexOf(attacker), 1);
      trade(defender, attacker);
    }
  }
  const squadWon = them.length === 0;
  if (squadWon && clutchHero && clutchKills >= 2 && feed) {
    lines.push({ tag: "CLUTCH", text: `${prefix} [${clutchHero.unit.name}] closes it out with a 1v${clutchEnemies} clutch \u2014 ${clutchKills} straight duels under pressure.` });
  }
  const winningNames = squadWon ? ourNames : new Set(them.map((entry) => entry.unit.name));
  const mvp = [...kills.entries()].filter(([name]) => winningNames.has(name)).sort((a, b) => b[1] - a[1])[0]?.[0] ?? [...winningNames][0] ?? "910";
  return { squadWon, squadAlive: us.length, opponentAlive: them.length, mvp, lines };
}

// src/utils/radarSeries.ts
var clamp3 = (value, min, max) => Math.min(max, Math.max(min, value));
var HALFTIME_ROUND = 12;
var ROUND_COMPRESSION = 0.38;
var DEFUSED_RETALE_SHARE = 0.35;
var toDuelist = (player, index, fallbackOvr) => {
  const role = slotForRole(player.role);
  const stat = (value) => clamp3(Number(value) || fallbackOvr, 1, 99);
  return {
    name: player.name ?? `${role} ${index + 1}`,
    role,
    slot: slotForRole(player.slot ?? player.role),
    ovr: stat(player.ovr),
    aim: stat(player.aim),
    rfl: stat(player.rfl),
    sns: stat(player.sns),
    clt: stat(player.clt)
  };
};
var resolveDuelRound = (home, away, homeBonus, awayBonus, homeIsCt, round, rng) => {
  const attackers = homeIsCt ? away : home;
  const defenders = homeIsCt ? home : away;
  const result = duelRound(attackers, defenders, {
    round,
    squadBonus: homeIsCt ? awayBonus : homeBonus,
    opponentBonus: homeIsCt ? homeBonus : awayBonus
  }, rng);
  const planted = result.squadWon;
  const defused = !planted && rng() < DEFUSED_RETALE_SHARE;
  return {
    homeWon: homeIsCt ? !result.squadWon : result.squadWon,
    viaBomb: planted || defused,
    homeAlive: homeIsCt ? result.opponentAlive : result.squadAlive,
    awayAlive: homeIsCt ? result.squadAlive : result.opponentAlive
  };
};
var resolvePowerRound = (homePower, awayPower, homeEdge, round, rng) => {
  const homeIsCt = round <= HALFTIME_ROUND;
  const attackPower = homeIsCt ? awayPower : homePower;
  const defendPower = homeIsCt ? homePower : awayPower;
  const mapChance = chanceFromPower(attackPower || 60, defendPower || 60, LEAGUE_POWER_SCALE);
  const roundChance = clamp3(
    0.5 + (mapChance - 0.5 + (homeIsCt ? -homeEdge : homeEdge)) * ROUND_COMPRESSION,
    0.15,
    0.85
  );
  const phase = Math.sqrt(roundChance);
  const survivors = (chance) => Math.max(1, Math.min(5, Math.round(5 * chance)));
  const planted = rng() < phase;
  const detonated = planted && rng() < phase;
  const tAlive = detonated ? survivors(phase) : 0;
  const ctAlive = detonated ? 0 : survivors(1 - phase);
  return {
    homeWon: homeIsCt ? !detonated : detonated,
    viaBomb: planted,
    homeAlive: homeIsCt ? ctAlive : tAlive,
    awayAlive: homeIsCt ? tAlive : ctAlive
  };
};
function radarRoundPlan(opts) {
  const rng = mulberry32(opts.seed >>> 0);
  const duelMode = Boolean(opts.homeLineup?.length && opts.awayLineup?.length);
  const homeDuelists = duelMode ? (opts.homeLineup ?? []).map((player, index) => toDuelist(player, index, 60)) : [];
  const awayDuelists = duelMode ? (opts.awayLineup ?? []).map((player, index) => toDuelist(player, index, 60)) : [];
  const homeBonus = chemistryPower(opts.homeChemistry ?? 0) + coachPower(opts.homeCoachTactical ?? 0);
  const awayBonus = chemistryPower(opts.awayChemistry ?? 0) + coachPower(opts.awayCoachTactical ?? 0);
  const plan = [];
  let home = 0;
  let away = 0;
  let round = 1;
  const playRound = () => {
    const result = duelMode ? resolveDuelRound(homeDuelists, awayDuelists, homeBonus, awayBonus, round <= HALFTIME_ROUND, round, rng) : resolvePowerRound(opts.homePower ?? 60, opts.awayPower ?? 60, opts.homeEdge ?? 0, round, rng);
    plan.push(result);
    round += 1;
    if (result.homeWon) home += 1;
    else away += 1;
  };
  while (home < 13 && away < 13 && plan.length < MR12_REGULATION_ROUNDS) playRound();
  while (home === away) {
    let otHome = 0;
    let otAway = 0;
    for (let i = 0; i < 6 && otHome < 4 && otAway < 4; i += 1) {
      const before = home;
      playRound();
      if (home > before) otHome += 1;
      else otAway += 1;
    }
  }
  return plan;
}
function radarSeriesScore(plan) {
  const homeScore = plan.reduce((total, round) => total + (round.homeWon ? 1 : 0), 0);
  return { homeScore, awayScore: plan.length - homeScore };
}

// src/utils/leagueTable.ts
var SLOTS_PER_DAY = 24;
var MIN_TEAM_STRENGTH = 30;
var MAX_TEAM_STRENGTH = 99;
var SEASON_ONE_START_MS = Date.parse("2026-12-01T00:00:00+08:00");
var INITIAL_SEASON = 1;
var LEAGUE_UTC_OFFSET_MS = 8 * 60 * 60 * 1e3;
var clampInt = (value, min, max) => Math.max(min, Math.min(max, Math.floor(Number(value) || 0)));
var hashSeed = (value) => {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
};
var fixtureSeed = (season, dayKey, division, round, homeId, awayId) => `s${clampInt(season, 1, 99)}|${dayKey}|d${clampInt(division, 0, 14) + 1}|r${clampInt(round, 0, SLOTS_PER_DAY)}|${homeId}|${awayId}`;
var clampStrength = (value) => Math.max(MIN_TEAM_STRENGTH, Math.min(MAX_TEAM_STRENGTH, Math.round(Number(value) || 50)));
function leagueFixtureScores(opts) {
  const home = clampStrength(opts.homeStrength);
  const away = clampStrength(opts.awayStrength);
  const plan = radarRoundPlan({
    homeLineup: opts.homeLineup,
    awayLineup: opts.awayLineup,
    homeChemistry: opts.homeChemistry,
    awayChemistry: opts.awayChemistry,
    homeCoachTactical: opts.homeCoachTactical,
    awayCoachTactical: opts.awayCoachTactical,
    homePower: opts.homePower ?? teamPower(home),
    awayPower: opts.awayPower ?? teamPower(away),
    seed: hashSeed(fixtureSeed(opts.season ?? INITIAL_SEASON, opts.dayKey, opts.division, opts.round, opts.homeId, opts.awayId))
  });
  return radarSeriesScore(plan);
}
var storedFixtureScore = ({ homeScore, awayScore }) => {
  const margin = Math.abs(homeScore - awayScore);
  return Math.max(homeScore, awayScore) > 13 ? homeScore > awayScore ? { homeScore: 13, awayScore: Math.max(0, 13 - margin) } : { homeScore: Math.max(0, 13 - margin), awayScore: 13 } : { homeScore, awayScore };
};

// src/utils/leagueAutoFixtures.ts
var AUTO_SLOTS_PER_DAY = 24;
var AUTO_TWO_STAGE_START_DAY_KEY = "2026-12-17";
var AUTO_TWO_STAGE_START_SLOT = 15;
var LEAGUE_UTC_OFFSET_MS2 = 8 * 60 * 60 * 1e3;
var DAY_MS = 864e5;
var clampInt2 = (value, min, max) => Math.max(min, Math.min(max, Math.floor(Number(value) || 0)));
var isHumanAutoClub = (row) => Boolean(row.userId) || row.kind === "human" || row.kind === "player" || row.clubId.startsWith("online-");
var autoLeagueDayKey = (now = Date.now()) => {
  const date = new Date(now + LEAGUE_UTC_OFFSET_MS2);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
};
var autoLeagueRoundsElapsed = (now = Date.now()) => {
  const shifted = now + LEAGUE_UTC_OFFSET_MS2;
  const dayStart = shifted - shifted % DAY_MS - LEAGUE_UTC_OFFSET_MS2;
  const minutes = (now - dayStart) / 6e4;
  const completed = clampInt2((minutes - 30) / 60 + 1, 0, AUTO_SLOTS_PER_DAY);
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
var rankedBeforeSlot = (teams, fixtures, beforeSlot) => {
  const table = new Map(teams.map((team) => [team.clubId, {
    id: team.clubId,
    ovr: Math.max(1, Math.min(99, Math.round(Number(team.ovr) || 50))),
    points: 0,
    roundDiff: 0,
    wins: 0
  }]));
  fixtures.filter((fixture) => fixture.round >= 0 && fixture.round < beforeSlot).slice().sort((a, b) => a.round - b.round).forEach((fixture) => {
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
function autoFixtureScore(opts) {
  return storedFixtureScore(leagueFixtureScores({
    season: opts.season,
    dayKey: opts.dayKey,
    division: opts.division,
    round: opts.round,
    homeId: opts.homeId,
    awayId: opts.awayId,
    homeStrength: opts.homeOvr,
    awayStrength: opts.awayOvr
  }));
}
function planAutoRoundFixtures(opts) {
  const division = Math.max(0, Math.min(14, Math.floor(Number(opts.division) || 0)));
  const slot = clampInt2(opts.round, 0, AUTO_SLOTS_PER_DAY - 1);
  const byId = new Map(opts.teams.map((team) => [team.clubId, team]));
  let pairs;
  let fallbackOrder;
  if (isTwoStageAutoSlot(opts.dayKey, slot)) {
    const ranked = rankedBeforeSlot(opts.teams, opts.fixtures, slot);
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
  for (let index = 0; index + 1 < remaining.length; index += 2) {
    addPair(remaining[index], remaining[index + 1]);
  }
  return planned;
}
export {
  AUTO_SLOTS_PER_DAY,
  AUTO_TWO_STAGE_START_DAY_KEY,
  AUTO_TWO_STAGE_START_SLOT,
  autoFixtureScore,
  autoLeagueDayKey,
  autoLeagueRoundsElapsed,
  buildAutoSchedule,
  isHumanAutoClub,
  isTwoStageAutoSlot,
  planAutoRoundFixtures
};
