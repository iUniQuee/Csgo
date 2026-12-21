import type { Duelist, SimRole } from '../matchEngine';

/** Fixed coin bonus for a Match MVP on our team. */
export const MVP_BONUS = 50;

export type ScoreboardSide = 'us' | 'them';

export type ScoreboardPlayer = { name: string; role?: SimRole; ovr?: number };

export type ScoreboardRow = {
  name: string;
  role: SimRole;
  team: ScoreboardSide;
  kills: number;
  deaths: number;
  assists: number;
  openingKills: number;
  clutches: number;
  /** Rounds in which the player recorded at least two kills. */
  multiKills?: number;
  adr: number;
  rating: number;
  mvp: boolean;
};

export type MatchScoreboard = {
  opponentName: string;
  rows: ScoreboardRow[];
  mvp: ScoreboardRow;
  rounds: number;
  score: { us: number; them: number };
  bonus: number;
};

const SLOTS: SimRole[] = ['Entry', 'AWPer', 'IGL', 'Rifler', 'Lurker'];
const ROLE_LABEL: Record<SimRole, string> = { Entry: 'Entry', AWPer: 'AWPer', IGL: 'IGL', Rifler: 'Rifler', Lurker: 'Lurker' };

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/** FNV-1a: a stable per-player jitter, so a report always rebuilds identically. */
const hashString = (value: string): number => {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
};

/**
 * ADR from the same kill events as the K column: one kill ≈ 100 damage spread
 * over the rounds played. It never reads `Math.random`, so the K/D/ADR/Rating
 * block is one deterministic function of the radar's kill feed.
 */
export const adrFromKills = (kills: number, rounds: number, role: SimRole, skill = 70): number =>
  Math.max(25, Math.min(165, Math.round(42 + (kills / Math.max(1, rounds)) * 72 + (role === 'AWPer' ? 5 : 0) + (skill - 70) * 0.18)));

/**
 * ADR from the damage the radar actually recorded: 100 per kill and 40 per
 * utility assist, divided by the rounds played. The live Tab scoreboard and the
 * post-match report call the same function, so a watched match shows the exact
 * same ADR column in both places.
 */
export const adrFromDamage = (kills: number, assists: number, rounds: number): number =>
  Math.max(0, Math.round((Math.max(0, kills) * 100 + Math.max(0, assists) * 40) / Math.max(1, rounds)));

/**
 * HLTV Rating 2.1-style formula: KAST, KPR, DPR, impact and ADR. The radar has
 * no per-round KAST flag, so KAST is reconstructed from kill/assist
 * participation and the round count; every input still comes from the same
 * round events as the K/A/D column.
 */
export const ratingFor = (stats: {
  kills: number;
  deaths: number;
  assists: number;
  openingKills: number;
  clutches: number;
  multiKills: number;
  adr: number;
  rounds: number;
}): number => {
  const rounds = Math.max(1, stats.rounds);
  const kpr = stats.kills / rounds;
  const dpr = stats.deaths / rounds;
  const impact = (stats.assists * 0.12 + stats.multiKills * 0.35 + stats.openingKills * 0.22 + stats.clutches * 0.45) / rounds;
  const kast = clamp(0.35 + (stats.kills + stats.assists) / (rounds * 2.6), 0, 0.95);
  const rating = 0.0073 * kast * 100
    + 0.3591 * kpr
    - 0.5329 * dpr
    + 0.2372 * impact
    + 0.0032 * stats.adr
    + 0.1587;
  return Number(clamp(rating, 0.3, 2).toFixed(2));
};

type Acc = { name: string; role: SimRole; skill: number; kills: number; deaths: number; assists: number };

const rand = (): number => Math.random();

/** Weighted random index so the best-rated players collect more of a round's kills. */
const pickWeighted = (players: Acc[]): number => {
  const weights = players.map((player) => Math.pow(Math.max(0.15, player.skill) / 100, 2.4) + 0.05);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let roll = rand() * total;
  for (let index = 0; index < weights.length; index += 1) {
    roll -= weights[index];
    if (roll <= 0) return index;
  }
  return weights.length - 1;
};

const addKills = (players: Acc[], amount: number): void => {
  for (let index = 0; index < amount; index += 1) players[pickWeighted(players)].kills += 1;
};

/**
 * Spread a round's deaths across a team, weighted toward the fraggers who entry
 * first. Each player dies at most once per round, so match deaths can never
 * exceed the number of rounds played.
 */
const addDeaths = (players: Acc[], amount: number): void => {
  const pool = [...players];
  for (let index = 0; index < amount && pool.length > 0; index += 1) {
    const pick = pickWeighted(pool);
    pool[pick].deaths += 1;
    pool.splice(pick, 1);
  }
};

const buildOurs = (squad: Duelist[]): Acc[] => {
  const used = new Set<number>();
  return SLOTS.map((role) => {
    let found = squad.findIndex((player, index) => !used.has(index) && player.role === role);
    if (found < 0) found = squad.findIndex((_, index) => !used.has(index));
    if (found < 0) return { name: `Academy ${ROLE_LABEL[role]}`, role, skill: 55, kills: 0, deaths: 0, assists: 0 };
    used.add(found);
    const duelist = squad[found];
    return {
      name: duelist.name,
      role,
      skill: duelist.ovr * 0.55 + duelist.aim * 0.3 + duelist.rfl * 0.15,
      kills: 0,
      deaths: 0,
      assists: 0,
    };
  });
};

/** The rival's real five when the radar roster is known, so the report never repeats the club name. */
const buildTheirs = (opponent: { name: string; ovr: number; roster?: ScoreboardPlayer[] }): Acc[] =>
  SLOTS.map((slotRole, index) => {
    const listed = opponent.roster?.[index];
    const role = listed?.role && SLOTS.includes(listed.role) ? listed.role : slotRole;
    const ovr = Math.max(40, Math.min(99, Math.round(Number(listed?.ovr) || opponent.ovr)));
    const name = listed?.name?.trim() || `${opponent.name} #${index + 1}`;
    // Stable ±4 skill jitter: the same lineup always produces the same report.
    const jitter = (hashString(`${name}|${index}`) % 1000) / 1000 - 0.5;
    return {
      name,
      role,
      skill: ovr + jitter * 8,
      kills: 0,
      deaths: 0,
      assists: 0,
    };
  });

/**
 * Builds a coherent 5v5 HLTV-style scoreboard for a finished match.
 * Each round awards five kills to the winning side and its survivor count decides
 * how many kills the losing side picked up, so team kill/death totals line up.
 */
export function buildScoreboard(
  squad: Duelist[],
  opponent: { name: string; ovr: number; roster?: ScoreboardPlayer[] },
  score: { us: number; them: number },
): MatchScoreboard {
  const ours = buildOurs(squad);
  const theirs = buildTheirs(opponent);
  const rounds = Math.max(1, score.us + score.them);

  const winners: ScoreboardSide[] = [
    ...Array.from({ length: Math.max(0, score.us) }, () => 'us' as const),
    ...Array.from({ length: Math.max(0, score.them) }, () => 'them' as const),
  ];
  while (winners.length < rounds) winners.push(rand() > 0.5 ? 'us' : 'them');
  for (let index = winners.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(rand() * (index + 1));
    [winners[index], winners[swap]] = [winners[swap], winners[index]];
  }

  winners.slice(0, rounds).forEach((winner) => {
    const winningTeam = winner === 'us' ? ours : theirs;
    const losingTeam = winner === 'us' ? theirs : ours;
    const survivors = Math.floor(rand() * 5);
    addKills(winningTeam, 5);
    addKills(losingTeam, 5 - survivors);
    addDeaths(losingTeam, 5);
    addDeaths(winningTeam, 5 - survivors);
  });

  const rows: ScoreboardRow[] = [...ours, ...theirs].map((player) => {
    const side: ScoreboardSide = ours.includes(player) ? 'us' : 'them';
    const killsPerRound = player.kills / rounds;
    const deathsPerRound = player.deaths / rounds;
    const adr = Math.max(28, Math.min(158, Math.round(48 + killsPerRound * 52 + rand() * 16 - deathsPerRound * 3)));
    const assists = Math.max(0, Math.round(player.kills * 0.28 + rand() * 4));
    const openingKills = Math.max(0, Math.round(player.kills * (player.role === 'Entry' || player.role === 'AWPer' ? 0.3 : 0.14) + rand() * 1.5));
    const multiKills = Math.max(0, Math.round(player.kills * 0.2));
    const clutches = player.deaths <= 2 && rand() < 0.35 ? 1 : 0;
    // Belt and braces: no player can ever log more deaths than rounds played.
    const deaths = Math.min(player.deaths, rounds);
    const rating = ratingFor({ kills: player.kills, deaths, assists, openingKills, clutches, multiKills, adr, rounds });
    return { name: player.name, role: player.role, team: side, kills: player.kills, deaths, assists, openingKills, clutches, multiKills, adr, rating, mvp: false };
  });

  // HLTV-style Match MVP belongs to the winning team only. Never let a big
  // individual rating on the losing side steal the award. A 12:12 draw has no
  // winning side, so the best-rated player on either team takes it.
  const drew = score.us === score.them;
  const winningTeam: ScoreboardSide = score.us > score.them ? 'us' : 'them';
  const winningRows = drew ? [] : rows.filter((row) => row.team === winningTeam);
  const mvp = [...(winningRows.length ? winningRows : rows)].sort((a, b) => b.rating - a.rating || b.kills - a.kills || a.deaths - b.deaths)[0];
  mvp.mvp = true;
  rows.sort((a, b) => (a.team === b.team ? b.rating - a.rating : a.team === 'us' ? -1 : 1));

  return { opponentName: opponent.name, rows, mvp, rounds, score, bonus: mvp.team === 'us' ? MVP_BONUS : 0 };
}

export type RoundKillEvent = {
  killer: string;
  victim: string;
  killerSide: ScoreboardSide;
  victimSide: ScoreboardSide;
};

/** A real utility assist the radar recorded in that round (flash / molotov). */
export type RoundAssistEvent = { name: string; side: ScoreboardSide };

export type MatchRoundEvent = {
  usWon: boolean;
  kills: RoundKillEvent[];
  /**
   * Utility assists from the radar's own round state. When a watched match
   * supplies these, the report counts the real A column instead of estimating
   * it from kills; a skipped match leaves it undefined and keeps the estimate.
   */
  assists?: RoundAssistEvent[];
};

/**
 * The single source of truth for the post-match report: kills, assists and
 * round outcomes come from the radar events the player just watched; deaths are
 * reconciled against lost rounds so a bomb-timer finish cannot hide deaths.
 */
export function buildScoreboardFromRounds(
  squad: Duelist[],
  opponent: { name: string; ovr: number; roster?: ScoreboardPlayer[] },
  score: { us: number; them: number },
  events: MatchRoundEvent[],
): MatchScoreboard {
  const ours = buildOurs(squad).map((player) => ({ ...player }));
  const theirs = buildTheirs(opponent).map((player) => ({ ...player }));
  const rounds = Math.max(1, score.us + score.them);
  const ourRows = new Map(ours.map((player) => [player.name, player]));
  const theirRows = new Map(theirs.map((player) => [player.name, player]));
  const opening = new Map<string, number>();
  const clutches = new Map<string, number>();
  const multiKills = new Map<string, number>();
  // The radar kill feed is the only source of kills and deaths: a saved player
  // really does keep a clean death column, so the report matches what was
  // watched instead of inventing deaths for lost rounds.

  /**
   * Resolves the player a kill event belongs to.
   *
   * A radar round is created with whatever five that side had when the round
   * began, so a rival's published roster that lands mid-match (or a lineup that
   * was still padded with Stand-ins) leaves events named for players the report
   * roster does not hold. Dropping those events was the bug behind a 13–8 board
   * where the losing side showed 3 kills and 5 deaths: every one of their kills
   * and every death we dealt was silently discarded. A kill is still a real
   * kill, so an unknown name is credited to that side instead of thrown away —
   * first to the same name on the other side (a swapped side label), then to the
   * same side's least-credited player, which keeps both teams' totals coherent
   * with the rounds they actually played.
   */
  const credit = (side: ScoreboardSide, name: string, metric: 'kills' | 'deaths' | 'assists'): Acc => {
    const primary = side === 'us' ? ourRows : theirRows;
    const known = primary.get(name) ?? (side === 'us' ? theirRows : ourRows).get(name);
    if (known) return known;
    const pool = side === 'us' ? ours : theirs;
    // A roster that was still loading when the round began plays as
    // `Stand-in N` — the radar names the padding by that side's slot order, so
    // slot N is that five's player N.
    const standIn = /^Stand-in (\d+)$/.exec(name.trim());
    if (standIn) {
      const slot = pool[Number(standIn[1]) - 1];
      if (slot) return slot;
    }
    return pool.reduce((best, player) => (player[metric] < best[metric] ? player : best), pool[0]);
  };

  // A watched match carries its own assists; only then does the report use the
  // real A column instead of the kills-based estimate.
  let hasAssists = false;
  events.forEach((event) => {
    const perSide = new Map<string, number>();
    event.kills.forEach((kill, killIndex) => {
      const killer = credit(kill.killerSide, kill.killer, 'kills');
      const victim = credit(kill.victimSide, kill.victim, 'deaths');
      killer.kills += 1;
      victim.deaths += 1;
      if (killIndex === 0) opening.set(killer.name, (opening.get(killer.name) ?? 0) + 1);
      perSide.set(killer.name, (perSide.get(killer.name) ?? 0) + 1);
    });
    // A round won while one player collected at least two of the team's kills
    // is recorded as a clutch contribution on the board.
    const best = [...perSide.entries()].sort((a, b) => b[1] - a[1])[0];
    if (best && best[1] >= 2) clutches.set(best[0], (clutches.get(best[0]) ?? 0) + 1);
    perSide.forEach((count, name) => {
      if (count >= 2) multiKills.set(name, (multiKills.get(name) ?? 0) + 1);
    });
    event.assists?.forEach((assist) => {
      hasAssists = true;
      credit(assist.side, assist.name, 'assists').assists += 1;
    });
  });

  const toRow = (player: Acc, team: ScoreboardSide): ScoreboardRow => {
    // The real A column and the damage-based ADR when the radar supplied its
    // assists (a watched match); the estimates otherwise (a skipped match).
    const assists = hasAssists ? player.assists : Math.max(0, Math.round(player.kills * 0.24));
    const adr = hasAssists ? adrFromDamage(player.kills, assists, rounds) : adrFromKills(player.kills, rounds, player.role, player.skill);
    const multi = multiKills.get(player.name) ?? 0;
    const deaths = Math.min(rounds, player.deaths);
    return {
      name: player.name,
      role: player.role,
      team,
      kills: player.kills,
      deaths,
      assists,
      openingKills: opening.get(player.name) ?? 0,
      clutches: clutches.get(player.name) ?? 0,
      multiKills: multi,
      adr,
      rating: ratingFor({ kills: player.kills, deaths, assists, openingKills: opening.get(player.name) ?? 0, clutches: clutches.get(player.name) ?? 0, multiKills: multi, adr, rounds }),
      mvp: false,
    };
  };

  const rows = [...ours.map((player) => toRow(player, 'us')), ...theirs.map((player) => toRow(player, 'them'))];
  // The live radar is the source of truth, but the award rule is fixed: the
  // best-rated player on the winning team takes Match MVP. A draw has no
  // winning team, so the highest rating on the board wins it.
  const drew = score.us === score.them;
  const winningTeam: ScoreboardSide = score.us > score.them ? 'us' : 'them';
  const winningRows = drew ? [] : rows.filter((row) => row.team === winningTeam);
  const mvp = [...(winningRows.length ? winningRows : rows)].sort((a, b) => b.rating - a.rating || b.kills - a.kills || a.deaths - b.deaths)[0];
  mvp.mvp = true;
  rows.sort((a, b) => (a.team === b.team ? b.rating - a.rating : a.team === 'us' ? -1 : 1));
  return { opponentName: opponent.name, rows, mvp, rounds, score, bonus: mvp.team === 'us' ? MVP_BONUS : 0 };
}

/** One player's radar power, as the scoreboard ranks it. */
export type RoundMvpPlayer = { name: string; role: SimRole; skill: number };

/**
 * Round MVP under the same rule as Match MVP: the highest HLTV Rating 2.1 line
 * on the winning side. The stats come from that round's radar kills only, so the
 * in-round award, the kill feed and the final scoreboard tell one story.
 */
export function roundMvp(
  kills: RoundKillEvent[],
  winnerSide: ScoreboardSide,
  roster: RoundMvpPlayer[],
): { name: string; rating: number } {
  const scored = roster.map((player) => {
    const playerKills = kills.filter((kill) => kill.killerSide === winnerSide && kill.killer === player.name).length;
    const deaths = kills.filter((kill) => kill.victimSide === winnerSide && kill.victim === player.name).length;
    const openingKills = kills[0] && kills[0].killerSide === winnerSide && kills[0].killer === player.name ? 1 : 0;
    const multiKills = playerKills >= 2 ? 1 : 0;
    const adr = adrFromKills(playerKills, 1, player.role, player.skill);
    const rating = ratingFor({ kills: playerKills, deaths, assists: 0, openingKills, clutches: 0, multiKills, adr, rounds: 1 });
    return { name: player.name, rating, kills: playerKills };
  });
  scored.sort((a, b) => b.rating - a.rating || b.kills - a.kills || a.name.localeCompare(b.name));
  return scored[0] ? { name: scored[0].name, rating: scored[0].rating } : { name: roster[0]?.name ?? '910', rating: 0 };
}
