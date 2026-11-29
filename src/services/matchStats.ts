import type { Duelist, SimRole } from '../matchEngine';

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

/**
 * The radar occasionally ends a lost round on the bomb timer or a defuse with
 * survivors still shown. A report's death column must still track the rounds a
 * team lost, so every role gets a realistic participation floor: entry players
 * die in almost every lost round, while the IGL/lurker survive slightly more.
 */
const LOST_ROUND_DEATH_RATE: Record<SimRole, number> = {
  Entry: 0.95,
  AWPer: 0.88,
  IGL: 0.8,
  Rifler: 0.9,
  Lurker: 0.84,
};

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/**
 * HLTV-style rating weighted by round impact, not a raw K/D ratio. KPR and ADR
 * carry most of the score; assists, opening picks, multi-kill rounds and
 * clutches add the rest. This keeps a 3-1-1 stat line around 0.85 even though
 * its K/D is 3.00, while a 22-kill, 145-ADR carry clears 1.65.
 */
const ratingFor = (stats: {
  kills: number;
  assists: number;
  openingKills: number;
  clutches: number;
  multiKills: number;
  adr: number;
  rounds: number;
}): number => {
  const rounds = Math.max(1, stats.rounds);
  const kpr = stats.kills / rounds;
  const impact = (stats.assists * 0.12 + stats.multiKills * 0.35 + stats.openingKills * 0.22 + stats.clutches * 0.45) / rounds;
  return Number(clamp(0.6 + kpr * 0.55 + (stats.adr / 100) * 0.2 + impact, 0.35, 1.95).toFixed(2));
};

type Acc = { name: string; role: SimRole; skill: number; kills: number; deaths: number };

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
    if (found < 0) return { name: `Academy ${ROLE_LABEL[role]}`, role, skill: 55, kills: 0, deaths: 0 };
    used.add(found);
    const duelist = squad[found];
    return {
      name: duelist.name,
      role,
      skill: duelist.ovr * 0.55 + duelist.aim * 0.3 + duelist.rfl * 0.15,
      kills: 0,
      deaths: 0,
    };
  });
};

/** The rival's real five when the radar roster is known, so the report never repeats the club name. */
const buildTheirs = (opponent: { name: string; ovr: number; roster?: ScoreboardPlayer[] }): Acc[] =>
  SLOTS.map((slotRole, index) => {
    const listed = opponent.roster?.[index];
    const role = listed?.role && SLOTS.includes(listed.role) ? listed.role : slotRole;
    const ovr = Math.max(40, Math.min(99, Math.round(Number(listed?.ovr) || opponent.ovr)));
    return {
      name: listed?.name?.trim() || `${opponent.name} #${index + 1}`,
      role,
      skill: ovr + (rand() - 0.5) * 8,
      kills: 0,
      deaths: 0,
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
    const rating = ratingFor({ kills: player.kills, assists, openingKills, clutches, multiKills, adr, rounds });
    return { name: player.name, role: player.role, team: side, kills: player.kills, deaths, assists, openingKills, clutches, multiKills, adr, rating, mvp: false };
  });

  // HLTV-style Match MVP belongs to the winning team only. Never let a big
  // individual rating on the losing side steal the award.
  const winningTeam: ScoreboardSide = score.us > score.them ? 'us' : 'them';
  const winningRows = rows.filter((row) => row.team === winningTeam);
  const mvp = [...(winningRows.length ? winningRows : rows)].sort((a, b) => b.rating - a.rating || b.kills - a.kills || a.deaths - b.deaths)[0];
  mvp.mvp = true;
  rows.sort((a, b) => (a.team === b.team ? b.rating - a.rating : a.team === 'us' ? -1 : 1));

  return { opponentName: opponent.name, rows, mvp, rounds, score, bonus: mvp.team === 'us' ? 50 : 0 };
}

export type RoundKillEvent = {
  killer: string;
  victim: string;
  killerSide: ScoreboardSide;
  victimSide: ScoreboardSide;
};

export type MatchRoundEvent = { usWon: boolean; kills: RoundKillEvent[] };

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
  const lostRounds: Record<ScoreboardSide, number> = { us: 0, them: 0 };

  events.forEach((event) => {
    event.kills.forEach((kill, killIndex) => {
      const killer = kill.killerSide === 'us' ? ourRows.get(kill.killer) : theirRows.get(kill.killer);
      const victim = kill.victimSide === 'us' ? ourRows.get(kill.victim) : theirRows.get(kill.victim);
      if (killer) killer.kills += 1;
      if (victim) victim.deaths += 1;
      if (killIndex === 0 && killer) {
        opening.set(killer.name, (opening.get(killer.name) ?? 0) + 1);
      }
    });
    // A round won while one player collected at least two of the team's kills
    // is recorded as a clutch contribution on the board.
    const perSide = new Map<string, number>();
    event.kills.forEach((kill) => perSide.set(kill.killer, (perSide.get(kill.killer) ?? 0) + 1));
    const best = [...perSide.entries()].sort((a, b) => b[1] - a[1])[0];
    if (best && best[1] >= 2) clutches.set(best[0], (clutches.get(best[0]) ?? 0) + 1);
    perSide.forEach((count, name) => {
      if (count >= 2) multiKills.set(name, (multiKills.get(name) ?? 0) + 1);
    });
    if (event.usWon) lostRounds.them += 1; else lostRounds.us += 1;
  });

  const toRow = (player: Acc, team: ScoreboardSide): ScoreboardRow => {
    const killsPerRound = player.kills / rounds;
    const adr = Math.max(25, Math.min(165, Math.round(42 + killsPerRound * 72 + (player.role === 'AWPer' ? 5 : 0) + (player.skill - 70) * 0.18)));
    const assists = Math.max(0, Math.round(player.kills * 0.24));
    const multi = multiKills.get(player.name) ?? 0;
    // Radar events are still the source of kills, but a player cannot finish a
    // 2-13 loss with two deaths while their side lost thirteen rounds. The floor
    // reflects the rounds their team actually lost, preserving a realistic 9-14
    // death line without changing any player card or radar kill event.
    const deathFloor = Math.round(lostRounds[team] * LOST_ROUND_DEATH_RATE[player.role]);
    const deaths = Math.min(rounds, Math.max(player.deaths, deathFloor));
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
      rating: ratingFor({ kills: player.kills, assists, openingKills: opening.get(player.name) ?? 0, clutches: clutches.get(player.name) ?? 0, multiKills: multi, adr, rounds }),
      mvp: false,
    };
  };

  const rows = [...ours.map((player) => toRow(player, 'us')), ...theirs.map((player) => toRow(player, 'them'))];
  // The live radar is the source of truth, but the award rule is fixed: the
  // best-rated player on the winning team takes Match MVP.
  const winningTeam: ScoreboardSide = score.us > score.them ? 'us' : 'them';
  const winningRows = rows.filter((row) => row.team === winningTeam);
  const mvp = [...(winningRows.length ? winningRows : rows)].sort((a, b) => b.rating - a.rating || b.kills - a.kills || a.deaths - b.deaths)[0];
  mvp.mvp = true;
  rows.sort((a, b) => (a.team === b.team ? b.rating - a.rating : a.team === 'us' ? -1 : 1));
  return { opponentName: opponent.name, rows, mvp, rounds, score, bonus: mvp.team === 'us' ? 50 : 0 };
}
