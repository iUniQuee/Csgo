// src/data/packOdds.ts
var PACK_ODDS = {
  // 97.0% Common 40–54 · 3.0% Uncommon 55–59 · 60+ never.
  daily: {
    minOvr: 40,
    maxOvr: 59,
    bands: [
      { min: 40, max: 54, chance: 0.97 },
      { min: 55, max: 59, chance: 0.03 }
    ]
  },
  // 91.5% Common 40–54 · 8.0% Uncommon 55–64 · 0.5% Uncommon 65–69 · 70+ never.
  starter: {
    minOvr: 40,
    maxOvr: 69,
    bands: [
      { min: 40, max: 54, chance: 0.915 },
      { min: 55, max: 64, chance: 0.08 },
      { min: 65, max: 69, chance: 5e-3 }
    ]
  },
  // 55.0% Common 50–54 · 36.0% Uncommon 55–69 · 8.0% Rare 70–75 · 1.0% Rare 76–79 · 80+ never.
  prime: {
    minOvr: 50,
    maxOvr: 79,
    bands: [
      { min: 50, max: 54, chance: 0.55 },
      { min: 55, max: 69, chance: 0.36 },
      { min: 70, max: 75, chance: 0.08 },
      { min: 76, max: 79, chance: 0.01 }
    ]
  },
  // 65.0% Uncommon 60–69 · 28.0% Rare 70–79 · 6.0% Epic 80–84 ·
  // 0.7% Legendary 85–89 · 0.3% Mythic 90–92 · Wonderkid 93+, OTW, 1 OF 1 never.
  wonderkid: {
    minOvr: 60,
    maxOvr: 92,
    bands: [
      { min: 60, max: 69, chance: 0.65 },
      { min: 70, max: 79, chance: 0.28 },
      { min: 80, max: 84, chance: 0.06 },
      { min: 85, max: 89, chance: 7e-3 },
      { min: 90, max: 92, chance: 3e-3 }
    ]
  },
  // 51.8% Epic 80–84 · 45.0% Legendary 85–89 · 2.1% Mythic 90–92 ·
  // 0.5% Wonderkid 93–94 · 0.3% OTW 95–96 · 0.2% Major MVP 98 ·
  // 0.1% 1 of 1 99 · below 80 never.
  legend: {
    minOvr: 80,
    maxOvr: 99,
    bands: [
      { min: 80, max: 84, chance: 0.518 },
      { min: 85, max: 89, chance: 0.45 },
      { min: 90, max: 92, chance: 0.021 },
      { min: 93, max: 94, chance: 5e-3 },
      { min: 95, max: 96, chance: 3e-3 },
      { min: 98, max: 98, chance: 2e-3 },
      { min: 99, max: 99, chance: 1e-3 }
    ]
  }
};
var rollPackBand = (id, roll = Math.random()) => {
  const bands = PACK_ODDS[id].bands;
  let cursor = 0;
  for (const band of bands) {
    cursor += band.chance;
    if (roll < cursor) return band;
  }
  return bands[bands.length - 1];
};

// src/data/cardTags.ts
var tag = (name, color, min, max, gem, serialTotal, accent, slug) => ({
  name,
  color,
  ...accent ? { accent } : {},
  soft: `${color}26`,
  // The slug is the CSS look of the OVR band, not the display name. The
  // 80–84 gold look stays `legendary` and the 85–89 ruby look stays `epic`
  // after the two names swapped, so every existing frame rule keeps its band.
  slug: slug ?? name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
  min,
  max,
  gem,
  ...serialTotal ? { serialTotal } : {}
});
var CARD_TAGS = [
  tag("Common", "#b5703a", 40, 54, "Bronze"),
  tag("Uncommon", "#c3cbd9", 55, 69, "Silver"),
  tag("Rare", "#4ade80", 70, 79, "Emerald"),
  tag("Epic", "#f5c451", 80, 84, "Gold", void 0, void 0, "legendary"),
  tag("Legendary", "#b91c1c", 85, 89, "Ruby", 149, void 0, "epic"),
  tag("Mythic", "#a855f7", 90, 92, "Amethyst", 99),
  tag("Wonderkid", "#3b82f6", 93, 94, "Diamond", 75),
  tag("OTW", "#ef4444", 95, 96, "Pink Diamond", 25),
  tag("1 of 1", "#f8fafc", 99, 99, "Dark Matter", void 0, "#fbbf24")
];
var TAG_BY_NAME = new Map(CARD_TAGS.map((entry) => [entry.name, entry]));
var tagNamed = (name) => TAG_BY_NAME.get(name) ?? CARD_TAGS[0];
var cardTagFor = (ovr) => {
  const rating = Number.isFinite(ovr) ? Math.round(ovr) : CARD_TAGS[0].min;
  if (rating >= 99) return tagNamed("1 of 1");
  if (rating >= 97) return tagNamed("OTW");
  if (rating >= 95) return tagNamed("OTW");
  if (rating >= 93) return tagNamed("Wonderkid");
  if (rating >= 90) return tagNamed("Mythic");
  if (rating >= 85) return tagNamed("Legendary");
  if (rating >= 80) return tagNamed("Epic");
  if (rating >= 70) return tagNamed("Rare");
  if (rating >= 55) return tagNamed("Uncommon");
  return tagNamed("Common");
};
var isOneOfOneCard = (card2) => Boolean(card2.oneOfOne) || card2.rarity === "1 of 1" || String(card2.serial ?? "").toUpperCase() === "1 OF 1";
var cardTagForCard = (card2) => {
  const rating = Number.isFinite(card2.ovr) ? Math.round(card2.ovr) : 40;
  if (card2.myPro) return cardTagFor(Math.min(96, rating));
  if (isOneOfOneCard(card2)) return tagNamed("1 of 1");
  if (rating >= 97) return tagNamed("OTW");
  return cardTagFor(rating);
};
var serialTotalForOvr = (ovr) => {
  const rating = Number.isFinite(ovr) ? Math.round(ovr) : 0;
  if (rating >= 85 && rating <= 89) return 149;
  if (rating >= 90 && rating <= 92) return 99;
  if (rating >= 93 && rating <= 94) return 75;
  if (rating >= 95 && rating <= 96) return 25;
  return void 0;
};
var formatSerial = (value, total) => {
  const safeTotal = Math.max(1, Math.floor(total));
  const safeValue = Math.max(1, Math.min(safeTotal, Math.floor(value) || 1));
  return `${String(safeValue).padStart(2, "0")}/${String(safeTotal).padStart(2, "0")}`;
};
var SERIAL_CHANCE = {
  Legendary: 0.25,
  Mythic: 0.2,
  Wonderkid: 0.15,
  OTW: 0.1
};
var serialChanceForOvr = (ovr) => {
  const rating = Number.isFinite(ovr) ? Math.round(ovr) : 0;
  if (rating >= 99) return 1;
  return SERIAL_CHANCE[cardTagFor(rating).name] ?? 0;
};
var rollSerialForOvr = (ovr, roll = Math.random(), pick = Math.random()) => {
  const rating = Number.isFinite(ovr) ? Math.round(ovr) : 0;
  if (rating >= 99) return "1 OF 1";
  const total = serialTotalForOvr(rating);
  if (!total) return void 0;
  const chance = serialChanceForOvr(rating);
  if (!chance || roll >= chance) return void 0;
  const value = Math.min(total, Math.max(1, Math.floor(pick * total) + 1));
  return formatSerial(value, total);
};
var CARD_TAG_FILTER_ORDER = [...CARD_TAGS].reverse();

// src/ecosystem.ts
var ECO_DIVISIONS = 15;
var ECO_TEAMS_PER_DIVISION = 16;
var WORLD_DB = {
  FURIA: [["KSCERATO", "Support", 92, "BR"], ["molodoy", "AWPer", 93, "KZ"], ["FalleN", "IGL", 86, "BR"], ["yuurih", "Rifler", 87, "BR"], ["YEKINDAR", "Entry", 91, "LV"]],
  MOUZ: [["torzsi", "AWPer", 90, "HU"], ["xertioN", "Support", 91, "IL"], ["Spinx", "Rifler", 92, "IL"], ["xelex", "Entry", 88, "KZ"], ["PR", "IGL", 86, "PL"]],
  "Team Vitality": [["ZywOo", "AWPer", 96, "FR"], ["ropz", "Rifler", 94, "EE"], ["flameZ", "Entry", 93, "IL"], ["mezii", "Support", 92, "GB"], ["jL", "Support", 87, "LT"]],
  "Team Spirit": [["donk", "Entry", 95, "RU"], ["sh1ro", "AWPer", 94, "RU"], ["zont1x", "Rifler", 87, "UA"], ["magixx", "Support", 87, "RU"], ["tN1R", "IGL", 86, "BY"]],
  "Team Falcons": [["m0NESY", "AWPer", 94, "RU"], ["NiKo", "Rifler", 90, "BA"], ["kyousuke", "Entry", 87, "RU"], ["TeSeS", "Support", 86, "DK"], ["karrigan", "IGL", 85, "DK"]],
  Aurora: [["XANTARES", "Entry", 91, "TR"], ["woxic", "AWPer", 87, "TR"], ["Wicadia", "Rifler", 86, "TR"], ["Jimpphat", "Support", 86, "FI"], ["kyxsan", "IGL", 85, "MK"]],
  "G2 Esports": [["huNter-", "IGL", 85, "BA"], ["HeavyGod", "Support", 86, "IL"], ["MATYS", "Entry", 87, "PL"], ["NertZ", "Rifler", 86, "IL"], ["r1nkle", "AWPer", 87, "PL"]],
  NAVI: [["w0nderful", "AWPer", 87, "UA"], ["b1t", "Rifler", 90, "UA"], ["iM", "Entry", 90, "RO"], ["makazze", "Support", 86, "XK"], ["Aleksib", "IGL", 85, "FI"]],
  "The MongolZ": [["Techno4K", "Entry", 87, "MN"], ["910", "IGL", 85, "MN"], ["bLitz", "Rifler", 86, "MN"], ["cobrazera", "AWPer", 87, "MN"], ["nin9", "Support", 86, "MN"]],
  "BetBoom Team": [["Magnojez", "Entry", 87, "RU"], ["zorte", "AWPer", 87, "RU"], ["S1ren", "Rifler", 86, "RU"], ["d1Ledez", "Support", 86, "RU"], ["Boombl4", "IGL", 85, "RU"]],
  "FUT Esports": [["dem0n", "Entry", 87, "TR"], ["xfl0ud", "IGL", 85, "TR"], ["Krabeni", "Rifler", 86, "XK"], ["dziugss", "Support", 86, "LT"], ["cmtry", "AWPer", 87, "UA"]],
  "Team Liquid": [["NAF", "Rifler", 85, "CA"], ["EliGE", "Entry", 86, "US"], ["malbsMd", "Support", 85, "GT"], ["Jorko", "AWPer", 86, "SE"], ["JT", "IGL", 84, "ZA"]],
  Nemiga: [["KaiR0N-", "AWPer", 86, "RU"], ["Xant3r", "Rifler", 85, "RU"], ["syph0", "Entry", 86, "RU"], ["khaN", "IGL", 84, "BY"], ["robo", "Support", 85, "BY"]],
  PARIVISION: [["Jame", "AWPer", 86, "RU"], ["FL1T", "Rifler", 85, "RU"], ["HObbit", "Entry", 86, "KZ"], ["xiELO", "Support", 85, "RU"], ["zweih", "IGL", 84, "RU"]],
  "1WIN": [["Ax1Le", "Rifler", 85, "RU"], ["nafany", "IGL", 84, "RU"], ["BELCHONOKK", "Entry", 86, "RU"], ["fame", "AWPer", 86, "RU"], ["ArtFr0st", "Support", 85, "RU"]],
  Legacy: [["latto", "AWPer", 86, "BR"], ["dumau", "Entry", 86, "BR"], ["n1ssim", "Support", 85, "BR"], ["arT", "IGL", 84, "BR"], ["try", "Rifler", 85, "BR"]],
  HEROIC: [["Brollan", "Rifler", 85, "SE"], ["susp", "AWPer", 86, "SE"], ["Chr1zN", "IGL", 84, "DK"], ["nilo", "Entry", 86, "SE"], ["MartinezSa", "Support", 85, "ES"]],
  "FaZe Clan": [["frozen", "Rifler", 93, "SK"], ["Twistzz", "Entry", 92, "CA"], ["jcobbb", "AWPer", 86, "LV"], ["Neityu", "Support", 85, "FR"], ["JBOEN", "IGL", 84, "DK"]],
  MIBR: [["insani", "Entry", 85, "BR"], ["nqz", "AWPer", 85, "BR"], ["LNZ", "IGL", 83, "BR"], ["tomaszin", "Rifler", 84, "BR"], ["venomzera", "Support", 84, "BR"]],
  Astralis: [["phzy", "AWPer", 85, "SE"], ["siuhy", "IGL", 83, "PL"], ["ryu", "Rifler", 84, "LT"], ["Staehr", "Support", 84, "DK"], ["jabbi", "Entry", 85, "DK"]],
  GamerLegion: [["REZ", "Rifler", 84, "SE"], ["Tauson", "AWPer", 85, "DK"], ["FL4MUS", "Entry", 85, "RU"], ["hypex", "Support", 84, "SK"], ["shalfey", "IGL", 83, "RU"]],
  BIG: [["tabseN", "IGL", 83, "DE"], ["blameF", "Rifler", 84, "DK"], ["faveN", "Entry", 85, "DE"], ["JDC", "AWPer", 85, "DE"], ["gr1ks", "Support", 84, "RS"]],
  B8: [["alex666", "IGL", 83, "UA"], ["npl", "AWPer", 85, "UA"], ["kensizor", "Entry", 85, "UA"], ["s1zzi", "Rifler", 84, "UA"], ["esenthial", "Support", 84, "UA"]],
  TYLOO: [["JamYoung", "Rifler", 84, "CN"], ["Mercury", "AWPer", 85, "CN"], ["zhokiNg", "IGL", 83, "CN"], ["Moseyuh", "Entry", 85, "CN"], ["Zero", "Support", 84, "CN"]],
  "Eternal Fire": [["jottAAA", "Entry", 85, "TR"], ["MisteM", "AWPer", 85, "ZA"], ["regali", "Rifler", 84, "RO"], ["Soulfly", "IGL", 83, "TR"], ["Kvem", "Support", 84, "UA"]],
  paiN: [["biguzera", "IGL", 83, "BR"], ["snow", "AWPer", 85, "BR"], ["saffee", "Rifler", 84, "BR"], ["Rkzinho", "Entry", 85, "BR"], ["Tatu", "Support", 84, "BR"]],
  SAW: [["story", "AWPer", 84, "PT"], ["MUTiRiS", "IGL", 82, "PT"], ["ewjerkz", "Rifler", 83, "PT"], ["NOPEEj", "Entry", 84, "PT"], ["krazy", "Support", 83, "PT"]],
  fnatic: [["jambo", "Rifler", 83, "GB"], ["fEAR", "IGL", 82, "SE"], ["mazay", "AWPer", 84, "PL"], ["jackasmo", "Entry", 84, "PL"], ["cairne", "Support", 83, "GB"]],
  NiP: [["stavn", "Rifler", 83, "DK"], ["sjuush", "Support", 83, "DK"], ["Krimbo", "Entry", 84, "DE"], ["adamb", "IGL", 82, "SE"], ["xKacpersky", "AWPer", 84, "PL"]],
  Imperial: [["chelo", "Rifler", 83, "BR"], ["VINI", "IGL", 82, "BR"], ["noway", "AWPer", 84, "BR"], ["decenty", "Entry", 84, "BR"], ["saadzin", "Support", 83, "BR"]],
  M80: [["JBa", "IGL", 82, "US"], ["Lake", "AWPer", 84, "US"], ["s1n", "Rifler", 83, "US"], ["slaxz-", "Support", 83, "DE"], ["Swisher", "Entry", 84, "US"]],
  NRG: [["Grim", "Rifler", 83, "US"], ["hallzerk", "AWPer", 84, "NO"], ["nitr0", "IGL", 82, "US"], ["Jeorge", "Entry", 84, "US"], ["Sonic", "Support", 83, "US"]],
  "3DMAX": [["Maka", "IGL", 82, "FR"], ["Lucky", "AWPer", 84, "FR"], ["Graviti", "Rifler", 83, "FR"], ["misutaaa", "Entry", 84, "FR"], ["Kursy", "Support", 83, "FR"]],
  ATOX: [["MiQ", "AWPer", 83, "MN"], ["kabal", "IGL", 81, "MN"], ["dobu", "Rifler", 82, "MN"], ["Zesta", "Entry", 83, "MN"], ["AccuracyTG", "Support", 82, "MN"]],
  "Chinggis Warriors": [["sk0R", "Rifler", 82, "MN"], ["cool4st", "AWPer", 83, "MN"], ["ROUX", "Entry", 83, "MN"], ["tikuak", "IGL", 81, "MN"], ["fury5k", "Support", 82, "MN"]],
  "BC.Game": [["s1mple", "AWPer", 83, "UA"], ["Magisk", "IGL", 81, "DK"], ["Senzu", "Rifler", 91, "MN"], ["mzinho", "Entry", 83, "MN"], ["asap", "Support", 82, "SE"]],
  FlyQuest: [["jks", "IGL", 81, "AU"], ["INS", "Rifler", 82, "AU"], ["aliStair", "AWPer", 83, "AU"], ["Vexite", "Entry", 83, "AU"], ["nettik", "Support", 82, "AU"]],
  BESTIA: [["Noktse", "AWPer", 83, "AR"], ["zock", "Rifler", 82, "BR"], ["buda", "Support", 82, "AR"], ["cass1n", "Entry", 83, "AR"], ["timo", "IGL", 81, "BR"]],
  Metizport: [["Plopski", "Rifler", 82, "SE"], ["stanislaw", "IGL", 81, "CA"], ["MaiL09", "AWPer", 83, "SE"], ["forsyy", "Entry", 83, "SE"], ["F1KU", "Support", 82, "PL"]],
  FOKUS: [["podi", "AWPer", 83, "SE"], ["ztr", "IGL", 81, "SE"], ["Matheos", "Rifler", 82, "GR"], ["Banjo", "Entry", 83, "SE"], ["jocab", "Support", 82, "SE"]],
  Betclic: [["ultimate", "AWPer", 82, "PT"], ["Prism", "Rifler", 81, "PT"], ["Qlocuu", "Entry", 82, "PL"], ["Demho", "IGL", 80, "PL"], ["ex1st", "Support", 81, "PL"]],
  PRIVATE: [["1eeR", "AWPer", 82, "BY"], ["H4SAN4TOR", "Rifler", 81, "RU"], ["sh1nejezzz", "Entry", 82, "RU"], ["sowalio", "IGL", 80, "RU"], ["z1k4", "Support", 81, "BY"]],
  "Iberian Soul": [["alex", "AWPer", 82, "ES"], ["dav1g", "Rifler", 81, "ES"], ["mopoz", "IGL", 80, "ES"], ["sausol", "Entry", 82, "ES"], ["Ag1l", "Support", 81, "PT"]],
  "Fluxo W7M": [["nak", "AWPer", 82, "BR"], ["exit", "Rifler", 81, "BR"], ["kye", "Entry", 82, "BR"], ["Ltz", "IGL", 80, "BR"], ["zevy", "Support", 81, "BR"]],
  Sangal: [["R4DYX", "Rifler", 81, "TR"], ["Joey", "AWPer", 82, "TR"], ["adamS", "IGL", 80, "TR"], ["bnox", "Entry", 82, "TR"], ["puuha", "Support", 81, "TR"]],
  UNiTY: [["2high", "AWPer", 82, "CZ"], ["Dytor", "Rifler", 81, "CZ"], ["KWERTZZ", "Entry", 82, "CZ"], ["M1key", "IGL", 80, "CZ"], ["Sn0w", "Support", 81, "CZ"]],
  Nexus: [["s0und", "AWPer", 82, "RO"], ["HOLY", "Rifler", 81, "RO"], ["shield", "Entry", 82, "RO"], ["fNk", "IGL", 80, "RO"], ["Nexius", "Support", 81, "RO"]],
  "5star": [["rate", "AWPer", 81, "MN"], ["NEUZ", "Rifler", 80, "MN"], ["ariucle", "Entry", 81, "MN"], ["clouden", "IGL", 79, "MN"], ["hoolig4n", "Support", 80, "MN"]],
  "Spirit Academy": [["k0gaSs", "AWPer", 81, "RU"], ["Kiryasoo", "Rifler", 80, "RU"], ["Netrix", "Entry", 81, "RU"], ["s1nside", "IGL", 79, "RU"], ["VILBy", "Support", 80, "RU"]],
  "NAVI Junior": [["FAZERY", "AWPer", 81, "UA"], ["kodak", "Rifler", 80, "UA"], ["MahaR", "Entry", 81, "UA"], ["skizzyee", "IGL", 79, "UA"], ["yoki", "Support", 80, "UA"]],
  "MOUZ NXT": [["ay0k", "AWPer", 81, "LV"], ["Nikodeon", "IGL", 79, "DK"], ["deeN", "Support", 80, "LV"], ["eSx", "Entry", 81, "FR"], ["mixer", "Rifler", 80, "CN"]],
  "BIG Academy": [["Maden", "IGL", 79, "ME"], ["prosus", "Entry", 81, "DE"], ["D0nii", "Rifler", 80, "UA"], ["Hrdina", "Support", 80, "SK"], ["aZe", "AWPer", 81, "TM"]],
  "The Huns": [["controlez", "IGL", 79, "MN"], ["Bart4k", "Rifler", 80, "MN"], ["Cozen", "Entry", 81, "MN"], ["bexyz", "Support", 80, "MN"], ["DarkMeister", "AWPer", 81, "MN"]],
  Eruption: [["COLDavaa", "IGL", 79, "MN"], ["MagnumZ", "AWPer", 81, "MN"], ["Wonderzce", "Rifler", 80, "MN"], ["xenization", "Entry", 81, "MN"], ["sideffect", "Support", 80, "MN"]],
  "IHC Esports": [["Skywalker", "IGL", 78, "MN"], ["rhittacrit", "AWPer", 80, "MN"], ["Aapestt", "Rifler", 79, "MN"], ["efire", "Entry", 80, "MN"], ["QQLIGHTNING", "Support", 79, "MN"]],
  "Lynn Vision": [["Westmelon", "IGL", 78, "CN"], ["z4kr", "AWPer", 80, "CN"], ["Starry", "Rifler", 79, "CN"], ["EmiliaQAQ", "Entry", 80, "CN"], ["C4LLM3SU3", "Support", 79, "CN"]],
  "Rare Atom": [["3gl", "IGL", 78, "CN"], ["Summer", "AWPer", 80, "CN"], ["ChildKing", "Rifler", 79, "CN"], ["L1haNg", "Entry", 80, "CN"], ["chengking", "Support", 79, "CN"]],
  Monte: [["sdy", "IGL", 78, "UA"], ["mantuu", "AWPer", 80, "PL"], ["CYPHER", "Rifler", 79, "GB"], ["br0", "Entry", 80, "DK"], ["st0m4k", "Support", 79, "UA"]],
  SINNERS: [["beastik", "IGL", 78, "CZ"], ["MoDo", "AWPer", 80, "RO"], ["SHOCK", "Rifler", 79, "CZ"], ["stressarN", "Entry", 80, "MK"], ["kisserek", "Support", 79, "PL"]],
  "9z": [["max", "IGL", 78, "UY"], ["history", "AWPer", 80, "BR"], ["dgt", "Rifler", 79, "UY"], ["HUASOPEEK", "Entry", 80, "CL"], ["luchov", "Support", 79, "AR"]],
  "RED Canids": [["reNTU", "IGL", 78, "BR"], ["drop", "AWPer", 80, "BR"], ["dav1deuS", "Rifler", 79, "CL"], ["chayJESUS", "Entry", 80, "BR"], ["kauez", "Support", 79, "BR"]],
  OG: [["bodyy", "IGL", 78, "FR"], ["spooke", "AWPer", 80, "SE"], ["Chucky", "Rifler", 79, "BE"], ["Ex3rcice", "Entry", 80, "FR"], ["nut nut", "Support", 79, "DK"]],
  "Virtus.pro": [["mir", "IGL", 77, "RU"], ["b1st", "AWPer", 79, "RU"], ["Patsi", "Rifler", 78, "RU"], ["AquaRS", "Entry", 79, "RU"], ["tO0RO", "Support", 78, "RU"]],
  Wildcard: [["nEMANHA", "IGL", 77, "RS"], ["fr3nd", "AWPer", 79, "PL"], ["cxzi", "Rifler", 78, "US"], ["HexT", "Entry", 79, "CA"], ["reck", "Support", 78, "US"]],
  "9INE": [["raalz", "IGL", 77, "DK"], ["flayy", "AWPer", 79, "PL"], ["kraghen", "Rifler", 78, "DK"], ["rim3", "Entry", 79, "TR"], ["b1elany", "Support", 78, "PL"]],
  HOTU: [["kade0", "IGL", 77, "KZ"], ["frontales", "AWPer", 79, "RU"], ["n0rb3r7", "Rifler", 78, "RU"], ["mizu", "Entry", 79, "RU"], ["dwushka", "Support", 78, "RU"]],
  Luminosity: [["yxngstxr", "IGL", 77, "SE"], ["afro", "AWPer", 79, "FR"], ["Rainwaker", "Rifler", 78, "BG"], ["AZUWU", "Entry", 79, "GB"], ["lux", "Support", 78, "BR"]],
  Galorys: [["PKL", "IGL", 77, "BR"], ["detr0ittJ", "AWPer", 79, "BR"], ["gbb", "Rifler", 78, "BR"], ["tomate", "Entry", 79, "BR"], ["destiny", "Support", 78, "BR"]],
  "DENDELE CS": [["gafolo", "IGL", 77, "BR"], ["maxxkor", "AWPer", 79, "AR"], ["koala", "Rifler", 78, "BR"], ["rdnzao", "Entry", 79, "BR"], ["doc", "Support", 78, "BR"]],
  "Phantom Esports": [["TMB", "IGL", 76, "DK"], ["nicoodoz", "AWPer", 78, "DK"], ["Kylar", "Rifler", 77, "PL"], ["KEi", "Entry", 78, "PL"], ["Kunai", "Support", 77, "PL"]],
  "WhiteBIT Team": [["Psycho", "IGL", 76, "UA"], ["s4ltovsk1yy", "AWPer", 78, "UA"], ["DemQQ", "Entry", 78, "UA"], ["Smash", "Rifler", 77, "UA"], ["tyr1k", "Support", 77, "UA"]],
  Alliance: [["twist", "IGL", 76, "SE"], ["eraa", "AWPer", 78, "SE"], ["bobeksde", "Rifler", 77, "SE"], ["avid", "Entry", 78, "SE"], ["upE", "Support", 77, "SE"]],
  "Inner Circle": [["onic", "IGL", 76, "UA"], ["headtr1ck", "AWPer", 78, "UA"], ["cptkurtka023", "Rifler", 77, "UA"], ["zeRRoFIX", "Entry", 78, "UA"], ["Dawy", "Support", 77, "UA"]],
  "Misa Esports": [["emstar", "IGL", 76, "TR"], ["souv", "AWPer", 78, "TR"], ["cyber", "Rifler", 77, "TR"], ["Zuedsta", "Entry", 78, "TR"], ["h0kz", "Support", 77, "TR"]],
  aimclub: [["zewts", "IGL", 76, "RO"], ["XELLOW", "AWPer", 78, "RO"], ["ragga", "Rifler", 77, "RO"], ["mhN1", "Entry", 78, "RO"], ["waZz", "Support", 77, "RO"]],
  "WRAITH PCIFIC": [["eNs", "IGL", 76, "TR"], ["lugseN", "AWPer", 78, "TR"], ["scolleN", "Rifler", 77, "TR"], ["jresy", "Entry", 78, "TR"], ["oyesil", "Support", 77, "TR"]],
  BOJONG: [["Villeboe", "IGL", 75, "FI"], ["ArtwOo", "AWPer", 77, "FI"], ["BlNGB0NG", "Rifler", 76, "FI"], ["stunt", "Entry", 77, "FI"], ["jkzin", "Support", 76, "FI"]],
  "paiN Academy": [["tsug", "IGL", 75, "BR"], ["futoi", "AWPer", 77, "BR"], ["Markz", "Rifler", 76, "BR"], ["shazn", "Entry", 77, "BR"], ["Misfit", "Support", 76, "BR"]],
  "G2 Ares": [["SHiNE", "IGL", 75, "SE"], ["Junyme", "AWPer", 77, "DK"], ["hitori", "Rifler", 76, "UZ"], ["yksjupe", "Entry", 77, "FI"], ["TMKj", "Support", 76, "PT"]],
  "RED Canids Academy": [["rafa", "IGL", 75, "BR"], ["n1cks", "AWPer", 77, "BR"], ["gtw", "Rifler", 76, "BR"], ["sanc", "Entry", 77, "BR"], ["FasteR", "Support", 76, "BR"]]
};
var SILVER_DB = {
  Apeks: [["jkaem", "IGL", 72, "NO"], ["nawwk", "AWPer", 74, "SE"], ["STYKO", "Rifler", 73, "SK"], ["kyuubii", "Entry", 74, "CZ"], ["sense", "Support", 73, "NO"]],
  "Amkal Esports": [["TRAVIS", "IGL", 72, "RU"], ["KENSI", "AWPer", 74, "RU"], ["sstiNiX", "Rifler", 73, "RU"], ["mo0N", "Entry", 74, "KZ"], ["kAlash", "Support", 73, "KZ"]],
  "9 Pandas": [["glowiing", "IGL", 72, "RU"], ["iDISBALANCE", "AWPer", 74, "RU"], ["seized", "Rifler", 73, "RU"], ["r3salt", "Entry", 74, "RU"], ["Alv", "Support", 73, "RU"]],
  EYEBALLERS: [["JW", "IGL", 72, "SE"], ["KRIMZ", "AWPer", 74, "SE"], ["dex", "Rifler", 73, "SE"], ["maxster", "Entry", 74, "SE"], ["Ro1f", "Support", 73, "SE"]],
  ECSTATIC: [["Skejs", "IGL", 72, "DK"], ["Z1noz", "AWPer", 74, "DK"], ["Inspire", "Rifler", 73, "DK"], ["Thom", "Entry", 74, "DK"], ["Mol011", "Support", 73, "DK"]],
  "Passion UA": [["pr1metapz", "IGL", 72, "UA"], ["Topa", "AWPer", 74, "UA"], ["s-chilla", "Rifler", 73, "UA"], ["marat2k", "Entry", 74, "UA"], ["Woro2k", "Support", 73, "UA"]],
  Betera: [["lollipop21k", "AWPer", 73, "BY"], ["MaSvAl", "IGL", 71, "BY"], ["synyx", "Rifler", 72, "UA"], ["tENZY", "Entry", 73, "RU"], ["Vert", "Support", 72, "RU"]],
  Tricked: [["Leakz", "IGL", 71, "DK"], ["salazar", "AWPer", 73, "DK"], ["NickyB", "Rifler", 72, "DK"], ["IceBerg", "Entry", 73, "DK"], ["Boye", "Support", 72, "DK"]],
  Viperio: [["Skrimo", "IGL", 71, "BG"], ["Silence", "AWPer", 73, "SE"], ["dezt", "Rifler", 72, "SE"], ["titulus", "Entry", 73, "SE"], ["zodi", "Support", 72, "DK"]],
  Endpoint: [["Surreal", "IGL", 71, "GB"], ["CRUC1AL", "AWPer", 73, "NL"], ["MiGHTYMAX", "Rifler", 72, "GB"], ["cej0t", "Entry", 73, "PL"], ["swicher", "Support", 72, "EE"]],
  "Into the Breach": [["smooya", "IGL", 71, "GB"], ["reiko", "AWPer", 73, "PL"], ["REDSTAR", "Rifler", 72, "BG"], ["hAdji", "Entry", 73, "FR"], ["Adam9130", "Support", 72, "GB"]],
  "Zero Tenacity": [["brutmonster", "IGL", 71, "BA"], ["Cjoffo", "AWPer", 73, "ME"], ["Dragon", "Rifler", 72, "RS"], ["Kind0", "Entry", 73, "RS"], ["VLDN", "Support", 72, "RS"]],
  ECLOT: [["nbqq", "IGL", 71, "CZ"], ["spardaus", "AWPer", 73, "LT"], ["Blytz", "Rifler", 72, "CZ"], ["kreaz", "Entry", 73, "SE"], ["The eLiVe", "Support", 72, "SK"]],
  Sampi: [["sAv1or", "IGL", 71, "CZ"], ["Maki", "AWPer", 73, "CZ"], ["Poutn\xEDk", "Rifler", 72, "CZ"], ["ZEDKO", "Entry", 73, "CZ"], ["MAXX", "Support", 72, "CZ"]],
  Enterprise: [["bajmi", "AWPer", 73, "PL"], ["MoriiSko", "IGL", 71, "CZ"], ["Pechyn", "Rifler", 72, "CZ"], ["zur1s", "Entry", 73, "CZ"], ["system", "Support", 72, "SK"]],
  "ALTERNATE aTTaX": [["kzy", "IGL", 71, "DE"], ["PerX", "AWPer", 73, "DE"], ["awzek", "Rifler", 72, "DE"], ["FreeZe", "Entry", 73, "DE"], ["PANIX", "Support", 72, "DE"]],
  MASONIC: [["b0RUP", "IGL", 71, "DK"], ["Botman", "AWPer", 73, "DK"], ["Bukhavez", "Rifler", 72, "DK"], ["kralle", "Entry", 73, "DK"], ["Slexa", "Support", 72, "DK"]],
  "GenOne": [["bL4SEZ", "IGL", 70, "FR"], ["Brooxsy", "AWPer", 72, "FR"], ["Djoko", "Rifler", 71, "FR"], ["Keoz", "Entry", 72, "BE"], ["SIXER", "Support", 71, "FR"]],
  "Case Esports": [["yepz", "IGL", 70, "BR"], ["urban0", "AWPer", 72, "BR"], ["honda", "Rifler", 71, "BR"], ["f4stzin", "Entry", 72, "BR"], ["souz4h", "Support", 71, "BR"]],
  "Rebels Gaming": [["stadodo", "IGL", 70, "PT"], ["Icarus", "AWPer", 72, "PT"], ["Shr", "Rifler", 71, "PT"], ["arrozdoce", "Entry", 72, "PT"], ["aragornN", "Support", 71, "PT"]],
  Bravos: [["Renato", "IGL", 70, "PT"], ["snapy", "AWPer", 72, "PT"], ["PIZITUH", "Rifler", 71, "PT"], ["MT", "Entry", 72, "PT"], ["Titin", "Support", 71, "PT"]],
  "Rhyno Esports": [["P3R3IIRA", "IGL", 70, "PT"], ["seabraez", "AWPer", 72, "PT"], ["DDias", "Rifler", 71, "PT"], ["Jayy2s", "Entry", 72, "PT"], ["renatoohaxx", "Support", 71, "PT"]],
  "GTZ Esports": [["rafaxF", "IGL", 70, "PT"], ["Linko", "AWPer", 72, "PT"], ["M1KA", "Rifler", 71, "PT"], ["nesto", "Entry", 72, "PT"], ["c0mplex", "Support", 71, "PT"]],
  "EC Brugge": [["n0tice", "IGL", 70, "PL"], ["rilax", "AWPer", 72, "NL"], ["ritchiEE", "Rifler", 71, "BE"], ["Stev0se", "Entry", 72, "BE"], ["ottob", "Support", 71, "FI"]],
  "Team Secret": [["BORKUM", "IGL", 70, "PH"], ["DubsteP", "AWPer", 72, "PH"], ["Jremy", "Rifler", 71, "PH"], ["len", "Entry", 72, "PH"], ["Tel0r", "Support", 71, "PH"]],
  Sashi: [["acoR", "IGL", 70, "DK"], ["Beccie", "AWPer", 72, "DK"], ["Cabbi", "Rifler", 71, "DK"], ["Fessor", "Entry", 72, "DK"], ["TjP", "Support", 71, "AU"]],
  "Johnny Speeds": [["bsover", "IGL", 70, "SE"], ["draken", "AWPer", 72, "SE"], ["hampus", "Rifler", 71, "SE"], ["Rack", "Entry", 72, "SE"], ["Svedjehed", "Support", 71, "SE"]],
  Lilmix: [["chucker", "IGL", 70, "SE"], ["p1ke", "AWPer", 72, "SE"], ["macke", "Rifler", 71, "SE"], ["Tqezo", "Entry", 72, "SE"], ["Wonder", "Support", 71, "SE"]],
  Insilio: [["faydett", "IGL", 70, "RU"], ["mag1k3Y", "AWPer", 72, "KZ"], ["sugaR", "Rifler", 71, "AZ"], ["kelieN", "Entry", 72, "RU"], ["h1kaN", "Support", 71, "RU"]],
  CYBERSHOKE: [["Mokuj1n", "IGL", 69, "RU"], ["nota", "AWPer", 71, "RU"], ["Alkaren", "Rifler", 70, "KZ"], ["yiksrezo", "Entry", 71, "RU"], ["bl1x1", "Support", 70, "RU"]],
  RUBY: [["Kaide", "IGL", 69, "RU"], ["Sange", "AWPer", 71, "RU"], ["r0nd", "Rifler", 70, "RU"], ["Nitro", "Entry", 71, "RU"], ["fenvicious", "Support", 70, "RU"]],
  ARCRED: [["DSSj", "IGL", 69, "UZ"], ["icyvl0ne", "AWPer", 71, "UZ"], ["ManticorE", "Rifler", 70, "UZ"], ["kumao", "Entry", 71, "KZ"], ["ARSPOWER", "Support", 70, "KZ"]],
  500: [["Calyx", "IGL", 69, "TR"], ["imoRR", "AWPer", 71, "TR"], ["Mertowsky", "Rifler", 70, "TR"], ["B1N", "Entry", 71, "TR"], ["Grus", "Support", 70, "TR"]],
  "S2G Esports": [["D3m4", "IGL", 69, "TR"], ["M1sta", "AWPer", 71, "TR"], ["beyaz", "Rifler", 70, "TR"], ["T.c", "Entry", 71, "TR"], ["Kaan", "Support", 70, "TR"]],
  "EZ Esports": [["zok", "IGL", 69, "TR"], ["Aykut", "AWPer", 71, "TR"], ["Mert", "Rifler", 70, "TR"], ["Ege", "Entry", 71, "TR"], ["Bora", "Support", 70, "TR"]],
  "Istanbul Wildcats": [["Ruin", "IGL", 69, "TR"], ["Ataraxia", "AWPer", 71, "TR"], ["Cyrix", "Rifler", 70, "TR"], ["B4rbaros", "Entry", 71, "TR"], ["Zeyd", "Support", 70, "TR"]],
  "HAVU Gaming": [["uli", "IGL", 69, "FI"], ["p3kko", "AWPer", 71, "FI"], ["Alxc", "Rifler", 70, "FI"], ["8Juho8", "Entry", 71, "FI"], ["airax", "Support", 70, "FI"]],
  "JANO Esports": [["S4MI", "IGL", 69, "FI"], ["Moroara", "AWPer", 71, "FI"], ["Tumpsukka", "Rifler", 70, "FI"], ["daNbee", "Entry", 71, "FI"], ["Kossu", "Support", 70, "FI"]],
  Wolsung: [["KrizzeN", "IGL", 69, "PL"], ["Furlan", "AWPer", 71, "PL"], ["Szpero", "Rifler", 70, "PL"], ["mhL", "Entry", 71, "PL"], ["Stark", "Support", 70, "PL"]],
  "los kogutos": [["tomiko", "IGL", 69, "PL"], ["maaryy", "AWPer", 71, "PL"], ["Showk", "Rifler", 70, "PL"], ["yvro", "Entry", 71, "PL"], ["ezox", "Support", 70, "PL"]],
  Illuminar: [["AxEcHo", "IGL", 68, "PL"], ["Pelle", "AWPer", 70, "PL"], ["SpavaQu", "Rifler", 69, "PL"], ["discoStar", "Entry", 70, "PL"], ["phr", "Support", 69, "PL"]],
  Permitta: [["dycha", "IGL", 68, "PL"], ["Goofy", "AWPer", 70, "PL"], ["Sobol", "Rifler", 69, "PL"], ["snatchie", "Entry", 70, "PL"], ["jedqr", "Support", 69, "PL"]],
  forZe: [["Lack1", "IGL", 68, "KZ"], ["interz", "AWPer", 70, "RU"], ["YumsaN", "Rifler", 69, "RU"], ["KusMe", "Entry", 70, "RU"], ["HeCkBNk", "Support", 69, "RU"]],
  K23: [["X1LE", "IGL", 68, "KZ"], ["Hockey", "AWPer", 70, "KZ"], ["dvr", "Rifler", 69, "KZ"], ["Winsley", "Entry", 70, "KZ"], ["keemz", "Support", 69, "KZ"]],
  Bebop: [["Pipw", "IGL", 68, "RU"], ["fostar", "AWPer", 70, "UA"], ["redzed", "Rifler", 69, "RU"], ["lov1kus", "Entry", 70, "RU"], ["danistzz", "Support", 69, "RU"]],
  M1X: [["Vad1k", "IGL", 68, "RU"], ["Krad", "AWPer", 70, "RU"], ["Ryujin", "Rifler", 69, "RU"], ["S0tF1k", "Entry", 70, "RU"], ["Lamp", "Support", 69, "RU"]],
  KOVA: [["zehm", "IGL", 68, "FI"], ["Twix", "AWPer", 70, "FI"], ["Osku", "Rifler", 69, "FI"], ["Jere", "Entry", 70, "FI"], ["Aleksi", "Support", 69, "FI"]],
  "Hype Gaming": [["Neo", "IGL", 68, "LT"], ["Nyk", "AWPer", 70, "LT"], ["Klaud", "Rifler", 69, "LT"], ["Marius", "Entry", 70, "LT"], ["Tomas", "Support", 69, "LT"]],
  "Wicked Gaming": [["Crazy_Gamer", "IGL", 68, "IN"], ["CycloneF", "AWPer", 70, "IN"], ["DEFAULTER", "Rifler", 69, "IN"], ["f1redup", "Entry", 70, "IN"], ["Ph1NNN", "Support", 69, "IN"]],
  "Reason Gaming": [["fanatyk", "IGL", 68, "PL"], ["Frontsiderr", "AWPer", 70, "PL"], ["suonko", "Rifler", 69, "PL"], ["AntyVirus", "Entry", 70, "PL"], ["SpavaQ", "Support", 69, "PL"]],
  Noble: [["Char", "IGL", 68, "US"], ["flashstep", "AWPer", 70, "US"], ["joshbM", "Rifler", 69, "US"], ["virtus", "Entry", 70, "US"], ["subroza", "Support", 69, "CA"]],
  Dignitas: [["f0rest", "IGL", 67, "SE"], ["friberg", "AWPer", 69, "SE"], ["HEAP", "Rifler", 68, "SE"], ["Saggertron", "Entry", 69, "SE"], ["K1NG", "Support", 68, "SE"]],
  Rogue: [["SicK", "IGL", 67, "US"], ["vice", "AWPer", 69, "US"], ["Hiko", "Rifler", 68, "US"], ["MSL", "Entry", 69, "DK"], ["steel", "Support", 68, "US"]],
  Sprout: [["Spiidi", "IGL", 67, "DE"], ["syrsoN", "AWPer", 69, "DE"], ["kressy", "Rifler", 68, "DE"], ["sL1m3", "Entry", 69, "DE"], ["denis", "Support", 68, "DE"]],
  PACT: [["Snax", "IGL", 67, "PL"], ["morelz", "AWPer", 69, "PL"], ["lunAtic", "Rifler", 68, "PL"], ["Bielany", "Entry", 69, "PL"], ["azizz", "Support", 68, "PL"]],
  eSuba: [["Crazyy", "IGL", 67, "CZ"], ["Rentlax", "AWPer", 69, "CZ"], ["Shark", "Rifler", 68, "CZ"], ["vANO", "Entry", 69, "CZ"], ["Ananasino", "Support", 68, "CZ"]],
  Partizan: [["zecco", "IGL", 67, "RS"], ["Dyrod", "AWPer", 69, "HR"], ["DotlA", "Rifler", 68, "RS"], ["rajkeza", "Entry", 69, "BA"], ["m1traa", "Support", 68, "BA"]],
  "Dynamo Eclot": [["luke", "IGL", 67, "CZ"], ["Hok", "AWPer", 69, "CZ"], ["Pr1sty", "Rifler", 68, "SK"], ["rainy", "Entry", 69, "SK"], ["seva", "Support", 68, "SK"]],
  Fraternitas: [["pashaBiceps", "IGL", 67, "PL"], ["Loord", "AWPer", 69, "PL"], ["kuben", "Rifler", 68, "PL"], ["innocent", "Entry", 69, "PL"], ["TaZ", "Support", 68, "PL"]],
  "Budapest Five": [["koloRR", "IGL", 67, "HU"], ["flasi", "AWPer", 69, "HU"], ["tibor", "Rifler", 68, "HU"], ["gabor", "Entry", 69, "HU"], ["zsolt", "Support", 68, "HU"]],
  BLVKHVND: [["Frazehh", "IGL", 67, "GB"], ["JAUSTERE", "AWPer", 69, "GB"], ["Zulu", "Rifler", 68, "GB"], ["Extinct", "Entry", 68, "IE"], ["Tadpole", "Support", 67, "GB"]],
  "Honv\xE9d": [["esor", "IGL", 67, "HU"], ["excien", "AWPer", 69, "HU"], ["marTineZ", "Rifler", 68, "HU"], ["noleN", "Entry", 69, "HU"], ["zs0lt1", "Support", 68, "HU"]],
  Nordavind: [["mirbit", "IGL", 67, "DE"], ["supra", "AWPer", 69, "EE"], ["tenzki", "Rifler", 68, "DK"], ["mertz", "Entry", 69, "DK"], ["HS", "Support", 68, "EE"]],
  Heimo: [["arvid", "IGL", 66, "FI"], ["oopee", "AWPer", 68, "FI"], ["Welho", "Rifler", 67, "FI"], ["japE", "Entry", 68, "FI"], ["ykis", "Support", 67, "FI"]],
  GODSENT: [["PALM1", "IGL", 66, "SE"], ["mogv", "AWPer", 68, "SE"], ["Brillo", "Rifler", 67, "SE"], ["Twinkey", "Entry", 68, "SE"], ["Rezst", "Support", 67, "NL"]],
  ENCE: [["teme", "IGL", 66, "FI"], ["millert", "AWPer", 68, "FI"], ["Schwarz", "Rifler", 67, "GE"], ["joeski", "Entry", 68, "FI"], ["HENU", "Support", 67, "FI"]],
  Cloud9: [["Stewie2K", "IGL", 66, "US"], ["autimatic", "AWPer", 68, "US"], ["RUSH", "Rifler", 67, "US"], ["Skadoodle", "Entry", 68, "US"], ["Xeppaa", "Support", 67, "US"]],
  Complexity: [["floppy", "IGL", 66, "US"], ["oBo", "AWPer", 68, "US"], ["poizon", "Rifler", 67, "BG"], ["k0nfig", "Entry", 68, "DK"], ["coldzera", "Support", 67, "BR"]],
  "100 Thieves": [["Liazz", "IGL", 66, "AU"], ["azr", "AWPer", 68, "AU"], ["USTILO", "Rifler", 67, "AU"], ["Gratisfaction", "Entry", 68, "NZ"], ["Rickeh", "Support", 67, "AU"]],
  TeamOne: [["Maluk3", "IGL", 66, "BR"], ["trk", "AWPer", 68, "BR"], ["iDk", "Rifler", 67, "BR"], ["pesadelo", "Entry", 68, "BR"], ["Leomonster", "Support", 67, "BR"]],
  Isurus: [["deco", "IGL", 66, "AR"], ["dott1", "AWPer", 68, "AR"], ["Rivo", "Rifler", 67, "AR"], ["1962", "Entry", 68, "AR"], ["Reversive", "Support", 67, "AR"]],
  ODDIK: [["Ceruttera", "IGL", 66, "BR"], ["PremiuM", "AWPer", 68, "BR"], ["righi", "Rifler", 67, "AR"], ["diozera", "Entry", 68, "BR"], ["nardes", "Support", 67, "BR"]],
  "W7M Esports": [["felps", "IGL", 66, "BR"], ["HEN1", "AWPer", 68, "BR"], ["LUCAS1", "Rifler", 67, "BR"], ["kNgV-", "Entry", 68, "BR"], ["bit", "Support", 67, "BR"]],
  "B4 Esports": [["realz1n", "IGL", 66, "BR"], ["supLexN1", "AWPer", 68, "BR"], ["t9rnay", "Rifler", 67, "BR"], ["matios", "Entry", 68, "BR"], ["w1", "Support", 67, "BR"]],
  "MEIA NOITE": [["abr", "IGL", 65, "BR"], ["bsd", "AWPer", 67, "BR"], ["JOTA", "Rifler", 66, "BR"], ["Jerr1", "Entry", 67, "BR"], ["fREQ", "Support", 66, "BR"]],
  Voca: [["nosraC", "IGL", 65, "US"], ["junior", "AWPer", 67, "US"], ["MarKE", "Rifler", 66, "MX"], ["dare", "Entry", 67, "US"], ["snav", "Support", 66, "US"]],
  SportsBetExpert: [["consti", "IGL", 65, "US"], ["Infinite", "AWPer", 67, "US"], ["motm", "Rifler", 66, "US"], ["shane", "Entry", 67, "US"], ["Peeping", "Support", 66, "US"]],
  regain: [["sasha", "IGL", 65, "US"], ["grape", "AWPer", 67, "US"], ["Zucar", "Rifler", 66, "US"], ["z0mb1e", "Entry", 67, "US"], ["fuzenko", "Support", 66, "UA"]],
  "Wanted Goons": [["LUKE4k", "IGL", 65, "US"], ["febreeze", "AWPer", 67, "US"], ["killerPandas", "Rifler", 66, "US"], ["hibui", "Entry", 67, "US"], ["chante", "Support", 66, "US"]],
  JiJieHao: [["sinnopsyy", "IGL", 65, "XK"], ["m1N1", "AWPer", 67, "LB"], ["Bibu", "Rifler", 66, "IQ"], ["0SAMAS", "Entry", 67, "PS"], ["CacaNito", "Support", 66, "MK"]]
};
var BRONZE_DB = {
  "The MongolZ Academy": [["HAKAIII8", "AWPer", 68, "MN"], ["iruX", "IGL", 66, "MN"], ["Kame", "Rifler", 67, "MN"], ["M4k", "Entry", 68, "MN"], ["nuka", "Support", 67, "MN"]],
  "FURIA Academy": [["Lucca", "IGL", 66, "BR"], ["Nykz", "AWPer", 68, "BR"], ["zmb", "Rifler", 67, "BR"], ["ksloks", "Entry", 68, "BR"], ["brnz4n", "Support", 67, "BR"]],
  "MIBR Academy": [["card", "IGL", 66, "BR"], ["fozil", "AWPer", 68, "BR"], ["Trash", "Rifler", 67, "BR"], ["vina", "Entry", 68, "BR"], ["dnz", "Support", 67, "BR"]],
  "Imperial Academy": [["f4st", "IGL", 66, "BR"], ["nekiz", "AWPer", 68, "BR"], ["tata", "Rifler", 67, "BR"], ["bruninho", "Entry", 68, "BR"], ["kzn", "Support", 67, "BR"]],
  "Sharks Academy": [["vulp", "IGL", 65, "BR"], ["zockz", "AWPer", 67, "BR"], ["tatin", "Rifler", 66, "BR"], ["snowz", "Entry", 67, "BR"], ["ph1", "Support", 66, "BR"]],
  "Astralis Talent": [["kiR", "IGL", 65, "DK"], ["kroK", "AWPer", 67, "DK"], ["ANSG1", "Rifler", 66, "DK"], ["suma", "Entry", 67, "DK"], ["Zanto", "Support", 66, "DK"]],
  "fnatic Rising": [["Peppzor", "IGL", 65, "SE"], ["fnx", "AWPer", 67, "BR"], ["TACO", "Rifler", 66, "BR"], ["boltz", "Entry", 67, "BR"], ["zews", "Support", 66, "BR"]],
  "Young Ninjas": [["BluePho3nix", "IGL", 65, "SE"], ["znajder", "AWPer", 67, "SE"], ["tein", "Rifler", 66, "SE"], ["n0te", "Entry", 67, "SE"], ["Mann3n", "Support", 66, "SE"]],
  "Vitality Academy": [["Reqqen", "IGL", 65, "FR"], ["Yoghi", "AWPer", 67, "FR"], ["Katkame", "Rifler", 66, "FR"], ["lucaZ", "Entry", 67, "FR"], ["patrenzo", "Support", 66, "FR"]],
  "ENCE Academy": [["Juhob", "IGL", 65, "FI"], ["Twista", "AWPer", 67, "FI"], ["SlaavaR", "Rifler", 66, "FI"], ["sergej", "Entry", 67, "FI"], ["p4nu", "Support", 66, "FI"]],
  "IC Academy": [["3ippoch", "IGL", 65, "UA"], ["NaYz", "AWPer", 67, "UA"], ["L1seYoung", "Rifler", 66, "UA"], ["n0rths", "Entry", 67, "UA"], ["tamefear", "Support", 66, "UA"]],
  "Complexity Academy": [["tarik", "IGL", 64, "US"], ["ShahZaM", "AWPer", 66, "US"], ["daps", "Rifler", 65, "US"], ["NaToSaphiX", "Entry", 66, "DK"], ["JUGi", "Support", 65, "DK"]],
  "TYLOO Academy": [["virgo", "IGL", 64, "CN"], ["Rita", "AWPer", 66, "CN"], ["prom1se", "Rifler", 65, "CN"], ["xiaoe", "Entry", 66, "CN"], ["zy", "Support", 65, "CN"]],
  "Eternal Fire Academy": [["Hydro2K", "IGL", 64, "TR"], ["GAYEW", "AWPer", 66, "TR"], ["Swexsy", "Rifler", 65, "TR"], ["Y4G1Z", "Entry", 66, "TR"], ["Aura", "Support", 65, "TR"]],
  "Aurora Academy": [["sh1geo", "IGL", 64, "RU"], ["Easy", "AWPer", 66, "RU"], ["malinov", "Rifler", 65, "RU"], ["Hayato", "Entry", 66, "RU"], ["Sa1nTy", "Support", 65, "RU"]],
  "6yuBoJlbl": [["ICY", "IGL", 64, "RU"], ["neaLaN", "AWPer", 66, "KZ"], ["Pump", "Rifler", 65, "RU"], ["stratefly", "Entry", 66, "RU"], ["tasman", "Support", 65, "RU"]],
  "9z Academy": [["Perpetuo", "IGL", 64, "AR"], ["daker", "AWPer", 66, "BR"], ["Nhr666", "Rifler", 65, "BR"], ["zzzokkz", "Entry", 66, "BR"], ["BigCriss", "Support", 65, "BR"]],
  "Fluxo Academy": [["Lucaozy", "IGL", 64, "BR"], ["mlhzin", "AWPer", 66, "BR"], ["jnt", "Rifler", 65, "BR"], ["toky", "Entry", 66, "BR"], ["lukz", "Support", 65, "BR"]],
  "brazylijski luz": [["aimy", "IGL", 63, "PL"], ["chudy", "AWPer", 65, "PL"], ["elem", "Rifler", 64, "PL"], ["Nami", "Entry", 65, "PL"], ["next1me", "Support", 64, "PL"]],
  "SINNERS Academy": [["BORO", "IGL", 63, "SK"], ["OUTEX", "AWPer", 65, "SK"], ["dreez", "Rifler", 64, "CZ"], ["DALIEN", "Entry", 65, "SK"], ["Pepo", "Support", 64, "SK"]],
  "9INE Academy": [["Myzunic", "IGL", 63, "FR"], ["z_nan", "AWPer", 65, "DK"], ["zub1", "Rifler", 64, "RO"], ["Caelus", "Entry", 65, "TR"], ["straz", "Support", 64, "EE"]],
  "GamerLegion Academy": [["leaf", "IGL", 63, "GB"], ["Tree", "AWPer", 65, "GB"], ["Goody", "Rifler", 64, "RU"], ["Darber", "Entry", 65, "CZ"], ["rud", "Support", 64, "LV"]],
  "Cloud9 Academy": [["sstr1ct", "IGL", 63, "RU"], ["H1te", "AWPer", 65, "RU"], ["alpha", "Rifler", 64, "RU"], ["dekz", "Entry", 65, "RU"], ["sm3t", "Support", 64, "RU"]],
  "Nigma Galaxy": [["vilga", "IGL", 63, "RU"], ["ANa", "AWPer", 65, "RO"], ["twenty3", "Rifler", 64, "RU"], ["tory", "Entry", 65, "RU"], ["Kat", "Support", 64, "SK"]],
  "VP.Prodigy": [["rokilan", "IGL", 63, "RU"], ["lasfas", "AWPer", 65, "RU"], ["TriBorgg1", "Rifler", 64, "RU"], ["MRcreed", "Entry", 65, "RU"], ["Sm1th", "Support", 64, "RU"]],
  "Aurora Young Blud": [["meetyoxanaji", "IGL", 63, "RU"], ["Re1GN", "AWPer", 65, "RU"], ["flawix", "Rifler", 64, "RU"], ["starmie", "Entry", 65, "RU"], ["kurosse", "Support", 64, "RU"]],
  "Just Swing": [["gas", "IGL", 62, "CN"], ["qqGOD", "AWPer", 64, "RU"], ["Purely", "Rifler", 63, "CN"], ["Sat0r1", "Entry", 64, "CN"], ["skrr", "Support", 63, "CN"]],
  "BORING PLAYERS": [["D1zzyg", "IGL", 62, "CN"], ["Jun7", "AWPer", 64, "CN"], ["zdr", "Rifler", 63, "CN"], ["0z", "Entry", 64, "CN"], ["4ever", "Support", 63, "CN"]],
  XDM: [["rubeN", "IGL", 62, "CN"], ["r1verLaKe", "AWPer", 64, "CN"], ["Shad0w", "Rifler", 63, "CN"], ["Kungao", "Entry", 64, "CN"], ["darkk", "Support", 63, "CN"]],
  ScarX: [["X1RON", "IGL", 62, "IR"], ["Dant1k", "AWPer", 64, "IR"], ["kRYPt0N", "Rifler", 63, "IR"], ["mRmN", "Entry", 64, "IR"], ["Dili", "Support", 63, "IR"]],
  "Alter Ego": [["PokemoN", "IGL", 62, "PK"], ["adeX", "AWPer", 64, "RO"], ["shadiy", "Rifler", 63, "LV"], ["Bloody", "Entry", 64, "PK"], ["laxiee", "Support", 63, "MN"]],
  Rooster: [["rekonz", "IGL", 62, "AU"], ["chelleos", "AWPer", 64, "NZ"], ["SkulL", "Rifler", 63, "AU"], ["ADK", "Entry", 64, "AU"], ["foggers", "Support", 63, "AU"]],
  KZG: [["Kras", "IGL", 62, "AU"], ["Crunchy", "AWPer", 64, "AU"], ["Mechanical", "Rifler", 63, "AU"], ["N1ghtraid", "Entry", 64, "VN"], ["Mingovi", "Support", 63, "VN"]],
  SemperFi: [["SaVage", "IGL", 61, "AU"], ["7Kick", "AWPer", 63, "RO"], ["Noobster", "Rifler", 62, "AU"], ["miwo", "Entry", 63, "ME"], ["zune", "Support", 62, "AU"]],
  "Ground Zero": [["apocdud", "IGL", 61, "AU"], ["HaZR", "AWPer", 63, "AU"], ["sliimey", "Rifler", 62, "AU"], ["Omichella", "Entry", 63, "AU"], ["vision", "Support", 62, "AU"]],
  Abyssal: [["dangeR", "IGL", 61, "AU"], ["dpr", "AWPer", 63, "AU"], ["Forleks", "Rifler", 62, "AU"], ["vinhy", "Entry", 63, "AU"], ["blood", "Support", 62, "AU"]],
  Villainous: [["DYLAN", "IGL", 61, "CA"], ["Sunk", "AWPer", 63, "US"], ["bright", "Rifler", 62, "US"], ["Burglar", "Entry", 63, "CA"], ["Jolts", "Support", 62, "US"]],
  Marsborne: [["freshie", "IGL", 61, "CA"], ["nicx", "AWPer", 63, "US"], ["Grizz", "Rifler", 62, "US"], ["WUMBO", "Entry", 63, "US"], ["ogwizard", "Support", 62, "US"]],
  "Chicken Coop": [["Crisp", "IGL", 61, "US"], ["REKMEISTER", "AWPer", 63, "US"], ["jared", "Rifler", 62, "US"], ["Wolffe", "Entry", 63, "US"], ["Fruitcupx", "Support", 62, "US"]],
  "Beyond Limits": [["doltn", "IGL", 61, "US"], ["Beastman", "AWPer", 63, "US"], ["flixxy", "Rifler", 62, "US"], ["Pr0mise", "Entry", 63, "US"], ["denz", "Support", 62, "CA"]],
  "Iowa Stormboar": [["aelor", "IGL", 60, "US"], ["jsfeltner", "AWPer", 62, "US"], ["Scorchyy", "Rifler", 61, "US"], ["TyRa", "Entry", 62, "US"], ["Valter0k", "Support", 61, "US"]],
  "Party Astronauts": [["ben1337", "IGL", 60, "US"], ["sacrifice", "AWPer", 62, "US"], ["Austin", "Rifler", 61, "US"], ["kmrn", "Entry", 62, "US"], ["viz", "Support", 61, "US"]],
  "benched gods": [["facer", "IGL", 60, "US"], ["K014NZ", "AWPer", 62, "US"], ["norescue", "Rifler", 61, "US"], ["Wign", "Entry", 62, "US"], ["yoyoS2", "Support", 61, "US"]],
  "Take Flyte": [["Panic", "IGL", 60, "CA"], ["Louie", "AWPer", 62, "US"], ["huncho", "Rifler", 61, "US"], ["Grave", "Entry", 62, "US"], ["cbass", "Support", 61, "UY"]],
  MIGHT: [["BiNoX", "IGL", 60, "CA"], ["djay", "AWPer", 62, "CA"], ["Seb", "Rifler", 61, "US"], ["Snakes", "Entry", 62, "US"], ["Nifty", "Support", 61, "US"]],
  "Zomblers": [["CAJUN", "IGL", 60, "US"], ["CoolComs", "AWPer", 62, "US"], ["Pose1doNN", "Rifler", 61, "US"], ["sml", "Entry", 62, "US"], ["twigs", "Support", 61, "US"]],
  "FLUFFY AIMERS": [["jason", "IGL", 60, "US"], ["slump", "AWPer", 62, "US"], ["nooz", "Rifler", 61, "VE"], ["LEARSI", "Entry", 62, "BR"], ["PNDLM", "Support", 61, "CA"]],
  timbermen: [["aleph", "IGL", 59, "US"], ["dea", "AWPer", 61, "RU"], ["nero", "Rifler", 60, "US"], ["KEL", "Entry", 61, "US"], ["rayxts", "Support", 60, "CA"]],
  ATK: [["b0denmaster", "IGL", 59, "SE"], ["Fadey", "AWPer", 61, "ZA"], ["wilj", "Rifler", 60, "ZA"], ["bLazE", "Entry", 61, "ZA"], ["Doru", "Support", 60, "ZA"]],
  "Extra Salt": [["Gandalf", "IGL", 59, "ZA"], ["oSee", "AWPer", 61, "US"], ["dalson", "Rifler", 60, "US"], ["FaNg", "Entry", 61, "US"], ["gfShrew", "Support", 60, "US"]],
  "Bad News Bears": [["ptr", "IGL", 59, "US"], ["RZU", "AWPer", 61, "US"], ["bew", "Rifler", 60, "US"], ["Umar", "Entry", 61, "US"], ["SummY", "Support", 60, "US"]],
  "O PLANO": [["REGIANE", "Support", 72, "BR"], ["LyttleZ", "Rifler", 72, "BR"], ["bokor", "IGL", 71, "BR"], ["Sofiaxyz", "Entry", 71, "BR"], ["ujliana", "Rifler", 70, "BR"]],
  "Havan Liberty": [["remix", "IGL", 59, "BR"], ["drg", "AWPer", 61, "BR"], ["dok", "Rifler", 60, "BR"], ["ALLE", "Entry", 61, "BR"], ["caike", "Support", 60, "BR"]],
  SWS: [["lineko", "IGL", 59, "BR"], ["stainzin", "AWPer", 61, "BR"], ["RICIOLI", "Rifler", 60, "BR"], ["CSO", "Entry", 61, "BR"], ["mxa", "Support", 60, "BR"]],
  "00NATION": [["leo_drk", "IGL", 58, "BR"], ["v$m", "AWPer", 60, "BR"], ["FASHR", "Rifler", 59, "DK"], ["lub", "Entry", 60, "BR"], ["SHOOWTiME", "Support", 59, "BR"]],
  NomadS: [["Paranormal", "IGL", 58, "MN"], ["RandyYYY", "AWPer", 60, "MN"], ["CRYTICAL", "Rifler", 59, "MN"], ["KRST", "Entry", 60, "MN"], ["HenX", "Support", 59, "MN"]],
  NKT: [["SeveN89", "IGL", 58, "TH"], ["RoLEX", "AWPer", 60, "TH"], ["MAIROLLS", "Rifler", 59, "TH"], ["Geniuss", "Entry", 60, "TH"], ["Olivia", "Support", 59, "TH"]],
  Newhappy: [["jiejie", "IGL", 58, "CN"], ["TiGeR", "AWPer", 60, "CN"], ["tutu", "Rifler", 59, "CN"], ["2X2X", "Entry", 60, "CN"], ["17", "Support", 59, "CN"]],
  "Wings Up": [["Marek", "IGL", 58, "TW"], ["risk", "AWPer", 60, "CN"], ["blogg1s", "Rifler", 59, "CZ"], ["B1NGO", "Entry", 60, "CN"], ["DD", "Support", 59, "CN"]],
  Bromo: [["FIOURN", "IGL", 58, "CN"], ["SPine", "AWPer", 60, "CN"], ["rage", "Rifler", 59, "CN"], ["Miami", "Entry", 60, "CN"], ["Zy88", "Support", 59, "CN"]],
  CatEvil: [["BZA", "IGL", 58, "CN"], ["Cate", "AWPer", 60, "CN"], ["lan", "Rifler", 59, "CN"], ["Roninbaby", "Entry", 60, "CN"], ["twy", "Support", 59, "CN"]],
  OxinGame: [["16thslatty", "IGL", 58, "IR"], ["inSid10us", "AWPer", 60, "IR"], ["Berar", "Rifler", 59, "IR"], ["A1oNe", "Entry", 60, "IR"], ["Equalizer", "Support", 59, "IR"]],
  "Invictus Gaming": [["XyGJin", "IGL", 57, "CN"], ["0i", "AWPer", 59, "CN"], ["DeStRoYeR", "Rifler", 58, "CN"], ["flying", "Entry", 59, "CN"], ["Viva", "Support", 58, "CN"]],
  "Clutch Gaming": [["tsogoo", "IGL", 57, "MN"], ["hasteka", "AWPer", 59, "MN"], ["IZR", "Rifler", 58, "MN"], ["ORIGLONIKO", "Entry", 59, "MN"], ["veccil", "Support", 58, "MN"]],
  "Arcade Esports": [["Jynx", "IGL", 57, "AU"], ["void", "AWPer", 59, "AU"], ["Versa", "Rifler", 58, "AU"], ["TRIPLUS", "Entry", 59, "AU"], ["Winnieeeee", "Support", 58, "AU"]],
  "Housebets": [["Drox", "IGL", 57, "AU"], ["BRACE", "AWPer", 59, "AU"], ["damyo", "Rifler", 58, "AU"], ["pz", "Entry", 59, "AU"], ["yourwombat", "Support", 58, "AU"]],
  "Steel Helmet": [["captainMo", "IGL", 57, "CN"], ["AE", "AWPer", 59, "CN"], ["18yM", "Rifler", 58, "CN"], ["AiM", "Entry", 59, "CN"], ["xiaosaGe", "Support", 58, "CN"]],
  Bandits: [[".K9", "IGL", 57, "AU"], ["SWANKY", "AWPer", 59, "AU"], ["nibke", "Rifler", 58, "AU"], ["Falcon", "Entry", 59, "AU"], ["Froz", "Support", 58, "AU"]],
  "Mindfreak": [["phoebe", "IGL", 57, "AU"], ["74LOR", "AWPer", 59, "AU"], ["kairo", "Rifler", 58, "AU"], ["lawlkay", "Entry", 59, "AU"], ["Bay", "Support", 58, "AU"]],
  "VERTEX": [["Kingfisher", "IGL", 56, "AU"], ["Valiance", "AWPer", 58, "AU"], ["ADDICT", "Rifler", 57, "NZ"], ["tensai", "Entry", 58, "AU"], ["toM", "Support", 57, "AU"]],
  "DXA Esports": [["helix", "IGL", 56, "AU"], ["Kiyo", "AWPer", 58, "AU"], ["lucas222", "Rifler", 57, "AU"], ["prakM", "Entry", 58, "AU"], ["Roflko", "Support", 57, "AU"]],
  "Galo do Cerrado": [["nyezin", "IGL", 56, "BR"], ["togs", "AWPer", 58, "BR"], ["luq", "Rifler", 57, "BR"], ["iss", "Entry", 58, "BR"], ["dam", "Support", 57, "BR"]],
  "Dusty Roots": [["tom1jed", "IGL", 56, "AR"], ["meyern", "AWPer", 58, "AR"], ["guty", "Rifler", 57, "AR"], ["next", "Entry", 58, "AR"], ["rzk", "Support", 57, "AR"]],
  "Patins da Ferrari": [["CutzMeretz", "IGL", 56, "BR"], ["Jotag3", "AWPer", 58, "BR"], ["perez", "Rifler", 57, "BR"], ["proSHOW", "Entry", 58, "BR"], ["rainny", "Support", 57, "BR"]],
  "Meta Gaming": [["peqexino", "IGL", 56, "PY"], ["laser", "AWPer", 58, "PY"], ["LEEROY", "Rifler", 57, "PY"], ["fara", "Entry", 58, "PY"], ["jotti", "Support", 57, "PY"]],
  "Boca Juniors Gaming": [["lenci", "IGL", 56, "AR"], ["BK1", "AWPer", 58, "AR"], ["atarax1a", "Rifler", 57, "AR"], ["pavv", "Entry", 58, "AR"], ["relentless", "Support", 57, "AR"]],
  "Corinthians Esports": [["desh", "IGL", 55, "BR"], ["MITHPUTTINI", "AWPer", 57, "BR"], ["Lich", "Rifler", 56, "BR"], ["legy", "Entry", 57, "BR"], ["zock9", "Support", 56, "BR"]],
  "Mans\xE3o Maromba": [["extazzy", "IGL", 55, "BR"], ["fraga", "AWPer", 57, "BR"], ["guizo", "Rifler", 56, "BR"], ["neskk", "Entry", 57, "BR"], ["shrr", "Support", 56, "BR"]],
  "Flamengo Esports": [["delboNi", "IGL", 55, "BR"], ["Danoco", "AWPer", 57, "BR"], ["KAOS", "Rifler", 56, "BR"], ["zqkS", "Entry", 57, "BR"], ["vLa", "Support", 56, "BR"]],
  "INTZ": [["vsm", "IGL", 55, "BR"], ["ryot", "AWPer", 57, "BR"], ["pley", "Rifler", 56, "BR"], ["xand", "Entry", 57, "BR"], ["brn", "Support", 56, "BR"]]
};
var WORLD_TEAMS = Object.keys(WORLD_DB);
var SILVER_TEAMS = Object.keys(SILVER_DB);
var BRONZE_TEAMS = Object.keys(BRONZE_DB);
var ALL_TEAMS = [...WORLD_TEAMS, ...SILVER_TEAMS, ...BRONZE_TEAMS];
var REAL_DB = { ...SILVER_DB, ...BRONZE_DB, ...WORLD_DB };
var WORLD_PLAYERS = ALL_TEAMS.flatMap(
  (team) => (REAL_DB[team] ?? []).map(([name, role, ovr, country]) => ({ team, name, role, ovr, country }))
);
var worldAvgOvr = (name) => {
  const roster = REAL_DB[name];
  if (!roster || !roster.length) return 0;
  return Math.round(roster.reduce((total, entry) => total + entry[2], 0) / roster.length);
};
var byAverage = (teams) => [...teams].sort(
  (a, b) => worldAvgOvr(b) - worldAvgOvr(a) || a.localeCompare(b)
);
var ALL_BY_OVR = byAverage(ALL_TEAMS);
var DIVISION_BANDS = (() => {
  const bands = Array.from(
    { length: ECO_DIVISIONS },
    () => [55, 56]
  );
  for (let group = 0; group < ECO_DIVISIONS; group += 1) {
    const division = ECO_DIVISIONS - 1 - group;
    const averages = ALL_BY_OVR.slice(group * ECO_TEAMS_PER_DIVISION, (group + 1) * ECO_TEAMS_PER_DIVISION).map(worldAvgOvr);
    bands[division] = [Math.min(...averages), Math.max(...averages)];
  }
  return bands;
})();
var DIVISION_POOLS = (() => {
  const pools = Array.from({ length: ECO_DIVISIONS }, () => []);
  for (let group = 0; group < ECO_DIVISIONS; group += 1) {
    const division = ECO_DIVISIONS - 1 - group;
    pools[division] = ALL_BY_OVR.slice(group * ECO_TEAMS_PER_DIVISION, (group + 1) * ECO_TEAMS_PER_DIVISION);
  }
  return pools;
})();

// src/data/playerPhotos.ts
var forOvr = (ovr) => cardTagFor(ovr);
var photo = (url) => url;
var PRO_PORTRAITS = {
  ZywOo: photo("https://dropguidecs2.com/assets/optimized/zywoo-f41b6cd1-640.webp"),
  donk: photo("https://dropguidecs2.com/assets/optimized/donk-2069bed0-640.webp"),
  m0NESY: photo("https://dropguidecs2.com/assets/optimized/m0nesy-4b79ba1f-640.webp"),
  NiKo: photo("https://dropguidecs2.com/assets/optimized/niko-a5bb37e8-640.webp"),
  ropz: photo("https://dropguidecs2.com/assets/optimized/ropz-a139cf33-640.webp"),
  s1mple: photo("https://dropguidecs2.com/assets/optimized/s1mple-0269fcfa-640.webp"),
  sh1ro: photo("https://dropguidecs2.com/assets/optimized/sh1ro-portrait-v2-1c6e5560-640.webp"),
  b1t: photo("https://dropguidecs2.com/assets/optimized/b1t-portrait-v2-6f73be0e-640.webp"),
  KSCERATO: photo("https://dropguidecs2.com/assets/optimized/kscerato-portrait-v2-ff0ffa61-640.webp"),
  FalleN: photo("https://dropguidecs2.com/assets/optimized/fallen-557fb51d-640.webp"),
  YEKINDAR: photo("https://dropguidecs2.com/assets/optimized/yekindar-portrait-v2-2c8f3763-640.webp"),
  molodoy: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/molodoy-768.webp"),
  Spinx: photo("https://dropguidecs2.com/assets/optimized/spinx-portrait-v2-1aea49b5-640.webp"),
  xertioN: photo("https://dropguidecs2.com/assets/optimized/xertion-portrait-v2-a5931eac-640.webp"),
  torzsi: photo("https://dropguidecs2.com/assets/optimized/torzsi-portrait-v2-dd59331d-640.webp"),
  flameZ: photo("https://dropguidecs2.com/assets/optimized/flamez-ca849e6b-640.webp"),
  broky: photo("https://dropguidecs2.com/assets/optimized/broky-f1e2187b-640.webp"),
  XANTARES: photo("https://dropguidecs2.com/assets/optimized/xantares-fd737603-640.webp"),
  Jimpphat: photo("https://dropguidecs2.com/assets/optimized/jimpphat-portrait-v2-bb98f101-640.webp"),
  Techno4K: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/techno-768.webp"),
  "910": photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/910-768.webp"),
  bLitz: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/blitz-768.webp"),
  Senzu: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/senzu-768.webp"),
  mzinho: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/mzinho-768.webp"),
  karrigan: photo("https://dropguidecs2.com/assets/optimized/karrigan-759e741f-640.webp"),
  Aleksib: photo("https://dropguidecs2.com/assets/optimized/aleksib-579c352b-640.webp"),
  apEX: photo("https://dropguidecs2.com/assets/optimized/apex-dfbd72fd-640.webp"),
  rain: photo("https://dropguidecs2.com/assets/optimized/rain-493b99cb-640.webp"),
  Twistzz: photo("https://dropguidecs2.com/assets/optimized/twistzz-cd90f7d2-640.webp"),
  EliGE: photo("https://dropguidecs2.com/assets/optimized/elige-21e9107a-640.webp"),
  cadiaN: photo("https://dropguidecs2.com/assets/optimized/cadian-portrait-v2-990029d5-640.webp"),
  Jame: photo("https://dropguidecs2.com/assets/optimized/jame-portrait-v2-96048606-640.webp"),
  "huNter-": photo("https://dropguidecs2.com/assets/optimized/hunter-portrait-v2-f81ba75f-640.webp"),
  stavn: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/stavn-768.webp"),
  jabbi: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/jabbi-768.webp"),
  frozen: photo("https://dropguidecs2.com/assets/optimized/frozen-portrait-v2-d658cf9a-640.webp"),
  mezii: photo("https://dropguidecs2.com/assets/optimized/mezii-portrait-v2-bd3fe0a9-640.webp"),
  Magisk: photo("https://dropguidecs2.com/assets/optimized/magisk-portrait-v2-37fafdd1-640.webp"),
  yuurih: photo("https://dropguidecs2.com/assets/optimized/yuurih-portrait-v2-076f35d9-640.webp"),
  zont1x: photo("https://dropguidecs2.com/assets/optimized/zont1x-portrait-v2-4312abc1-640.webp"),
  tN1R: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/tn1r-768.webp"),
  PR: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/pr-768.webp"),
  device: photo("https://dropguidecs2.com/assets/optimized/dev1ce-69f6beff-640.webp"),
  chopper: photo("https://dropguidecs2.com/assets/player-illustrations/chopper-portrait-v2.webp"),
  magixx: photo("https://dropguidecs2.com/assets/player-illustrations/magixx-portrait-v2.webp"),
  jL: photo("https://dropguidecs2.com/assets/player-illustrations/jl-portrait-v2.webp"),
  iM: photo("https://dropguidecs2.com/assets/player-illustrations/im-portrait-v2.webp"),
  w0nderful: photo("https://dropguidecs2.com/assets/player-illustrations/w0nderful-portrait-v2.webp"),
  malbsMd: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/malbsmd-768.webp"),
  Snax: photo("https://dropguidecs2.com/assets/player-illustrations/snax.webp"),
  HeavyGod: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/heavygod-768.webp"),
  NertZ: photo("https://dropguidecs2.com/assets/player-illustrations/nertz-portrait-v2.webp"),
  sunPayus: photo("https://dropguidecs2.com/assets/player-illustrations/sunpayus-portrait-v2.webp"),
  Wicadia: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/wicadia-768.webp"),
  MAJ3R: photo("https://dropguidecs2.com/assets/player-illustrations/maj3r-portrait-v2.webp"),
  woxic: photo("https://dropguidecs2.com/assets/player-illustrations/woxic-portrait-v2.webp"),
  NAF: photo("https://dropguidecs2.com/assets/player-illustrations/naf-portrait-v2.webp"),
  skullz: photo("https://csdb.gg/images/players/skullz.webp"),
  insani: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/insani-768.webp"),
  biguzera: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/biguzera-768.webp"),
  snow: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/snow-768.webp"),
  dgt: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/dgt-768.webp"),
  try: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/try-768.webp"),
  exit: photo("https://csdb.gg/images/players/exit.webp"),
  Vexite: photo("https://csdb.gg/images/players/vexite.webp"),
  liazz: photo("https://csdb.gg/images/players/liazz.webp"),
  Dexter: photo("https://csdb.gg/images/players/dexter.webp"),
  JamYoung: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/jamyoung-768.webp"),
  Jee: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/jee-768.webp"),
  Mercury: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/mercury-768.webp"),
  z4kr: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/z4kr-768.webp"),
  Brollan: photo("https://dropguidecs2.com/assets/player-illustrations/brollan-portrait-v2.webp"),
  siuhy: photo("https://dropguidecs2.com/assets/player-illustrations/siuhy-portrait-v2.webp"),
  gla1ve: photo("https://dropguidecs2.com/assets/player-illustrations/gla1ve-portrait-v2.webp"),
  blameF: photo("https://dropguidecs2.com/assets/player-illustrations/blamef-portrait-v2.webp"),
  k0nfig: photo("https://csdb.gg/images/players/k0nfig.webp"),
  hallzerk: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/hallzerk-768.webp"),
  Grim: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/grim-768.webp"),
  JT: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/jt-768.webp"),
  floppy: photo("https://csdb.gg/images/players/floppy.webp"),
  oSee: photo("https://csdb.gg/images/players/osee.webp"),
  HObbit: photo("https://dropguidecs2.com/assets/player-illustrations/hobbit-portrait-v2.webp"),
  electronic: photo("https://dropguidecs2.com/assets/player-illustrations/electronic-portrait-v2.webp"),
  Perfecto: photo("https://dropguidecs2.com/assets/player-illustrations/perfecto-portrait-v2.webp"),
  Boombl4: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/boombl4-768.webp"),
  FL1T: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/fl1t-768.webp"),
  fame: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/fame-768.webp"),
  n0rb3r7: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/n0rb3r7-768.webp"),
  ICY: photo("https://csdb.gg/images/players/icy.webp"),
  B1ad3: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/b1ad3-768.webp"),
  zonic: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/zonic-768.webp"),
  maaRaa: photo("https://shot.band/esports/portraits/new-f39bf1df-049d-4170-874c-4cf7e5a68989-c62688f2b38e-720.webp"),
  XTQZZZ: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/xtqzzz-768.webp"),
  groove: photo("https://shot.band/esports/portraits/105-groove-ce293a14e8c3-720.webp"),
  sycrone: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/sycrone-768.webp"),
  olofmeister: photo("https://dropguidecs2.com/assets/player-illustrations/olofmeister-portrait-v2.webp"),
  coldzera: photo("https://dropguidecs2.com/assets/player-illustrations/coldzera.webp"),
  flusha: photo("https://csdb.gg/images/players/flusha.webp"),
  JW: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/jw-768.webp"),
  Krimz: photo("https://dropguidecs2.com/assets/player-illustrations/krimz-portrait-v2.webp"),
  GeT_RiGhT: photo("https://dropguidecs2.com/assets/optimized/get_right-76d91133-768.webp"),
  f0rest: photo("https://dropguidecs2.com/assets/optimized/f0rest-e7809463-768.webp"),
  PashaBiceps: photo("https://dropguidecs2.com/assets/optimized/pashabiceps-cf94f4c7-768.webp"),
  ScreaM: photo("https://dropguidecs2.com/assets/player-illustrations/scream-portrait-v2.webp"),
  kennyS: photo("https://dropguidecs2.com/assets/optimized/kennys-9b9c60b8-768.webp"),
  shox: photo("https://dropguidecs2.com/assets/player-illustrations/shox.webp"),
  "NBK-": photo("https://csdb.gg/images/players/nbk.webp"),
  dupreeh: photo("https://dropguidecs2.com/assets/player-illustrations/dupreeh.webp"),
  Xyp9x: photo("https://dropguidecs2.com/assets/player-illustrations/xyp9x-portrait-v2.webp"),
  Zeus: photo("https://csdb.gg/images/players/zeus.webp"),
  Edward: photo("https://csdb.gg/images/players/edward.webp"),
  flamie: photo("https://csdb.gg/images/players/flamie.webp"),
  GuardiaN: photo("https://dropguidecs2.com/assets/player-illustrations/guardian-portrait-v2.webp"),
  tarik: photo("https://csdb.gg/images/players/tarik.webp"),
  Stewie2K: photo("https://dropguidecs2.com/assets/player-illustrations/stewie2k.webp"),
  nitr0: photo("https://dropguidecs2.com/assets/player-illustrations/nitr0-portrait-v2.webp"),
  autimatic: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/autimatic-768.webp"),
  Skadoodle: photo("https://csdb.gg/images/players/skadoodle.webp"),
  CeRq: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/cerq-768.webp"),
  Brehze: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/brehze-768.webp"),
  Ethan: photo("https://csdb.gg/images/players/ethan.webp"),
  tabseN: photo("https://dropguidecs2.com/assets/player-illustrations/tabsen.webp"),
  syrsoN: photo("https://csdb.gg/images/players/syrson.webp"),
  faveN: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/faven-768.webp"),
  k1to: photo("https://csdb.gg/images/players/k1to.webp"),
  mantuu: photo("https://csdb.gg/images/players/mantuu.webp"),
  degster: photo("https://csdb.gg/images/players/degster.webp"),
  mir: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/mir-768.webp"),
  Qikert: photo("https://csdb.gg/images/players/qikert.webp"),
  buster: photo("https://csdb.gg/images/players/buster.webp"),
  SANJI: photo("https://csdb.gg/images/players/sanji.webp"),
  Norwi: photo("https://csdb.gg/images/players/norwi.webp"),
  "KaiR0N-": photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/kair0n-768.webp"),
  ArtFr0st: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/artfr0st-768.webp"),
  zorte: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/zorte-768.webp"),
  Patsi: photo("https://csdb.gg/images/players/patsi.webp"),
  sdy: photo("https://csdb.gg/images/players/sdy.webp"),
  headtr1ck: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/headtr1ck-768.webp"),
  rigoN: photo("https://csdb.gg/images/players/rigon.webp"),
  NEO: photo("https://dropguidecs2.com/assets/player-illustrations/neo.webp"),
  TaZ: photo("https://dropguidecs2.com/assets/player-illustrations/taz-portrait-v2.webp"),
  Dosia: photo("https://csdb.gg/images/players/dosia.webp"),
  seized: photo("https://csdb.gg/images/players/seized.webp"),
  mou: photo("https://csdb.gg/images/players/mou.webp"),
  BnTeT: photo("https://csdb.gg/images/players/bntet.webp"),
  xccurate: photo("https://csdb.gg/images/players/xccurate.webp"),
  somebody: photo("https://csdb.gg/images/players/somebody.webp"),
  Attacker: photo("https://csdb.gg/images/players/attacker.webp"),
  Summer: photo("https://csdb.gg/images/players/summer.webp"),
  RpK: photo("https://csdb.gg/images/players/rpk.webp"),
  dd: photo("https://csdb.gg/images/players/dd.webp"),
  chelo: photo("https://csdb.gg/images/players/chelo.webp"),
  arT: photo("https://csdb.gg/images/players/art.webp"),
  boltz: photo("https://csdb.gg/images/players/boltz.webp"),
  fer: photo("https://csdb.gg/images/players/fer.webp"),
  fnx: photo("https://csdb.gg/images/players/fnx.webp"),
  TACO: photo("https://csdb.gg/images/players/taco.webp"),
  HEN1: photo("https://csdb.gg/images/players/hen1.webp"),
  LUCAS1: photo("https://csdb.gg/images/players/lucas1.webp"),
  felps: photo("https://csdb.gg/images/players/felps.webp"),
  jks: photo("https://csdb.gg/images/players/jks.webp"),
  AZR: photo("https://csdb.gg/images/players/azr.webp"),
  ChildKing: photo("https://csdb.gg/images/players/childking.webp"),
  Starry: photo("https://csdb.gg/images/players/starry.webp"),
  ErkaSt: photo("https://csdb.gg/images/players/erkast.webp"),
  kabal: photo("https://csdb.gg/images/players/kabal.webp"),
  nin9: photo("https://csdb.gg/images/players/nin9.webp"),
  Bart4k: photo("https://csdb.gg/images/players/bart4k.webp"),
  dobu: photo("https://csdb.gg/images/players/dobu.webp"),
  sk0R: photo("https://csdb.gg/images/players/sk0r.webp"),
  yAmi: photo("https://csdb.gg/images/players/yami.webp"),
  story: photo("https://csdb.gg/images/players/story.webp"),
  ricKeh: photo("https://csdb.gg/images/players/rickeh.webp"),
  "kNgV-": photo("https://csdb.gg/images/players/kngv.webp"),
  saffee: photo("https://csdb.gg/images/players/saffee.webp"),
  nqz: photo("https://csdb.gg/images/players/nqz.webp"),
  brnz4n: photo("https://csdb.gg/images/players/brnz4n.webp"),
  INS: photo("https://csdb.gg/images/players/ins.webp"),
  Gratisfaction: photo("https://csdb.gg/images/players/gratisfaction.webp"),
  malta: photo("https://csdb.gg/images/players/malta.webp"),
  aliStair: photo("https://csdb.gg/images/players/alistair.webp"),
  Hatz: photo("https://csdb.gg/images/players/hatz.webp"),
  USTILO: photo("https://csdb.gg/images/players/ustilo.webp"),
  Moseyuh: photo("https://csdb.gg/images/players/moseyuh.webp"),
  westmelon: photo("https://csdb.gg/images/players/westmelon.webp"),
  freeman: photo("https://csdb.gg/images/players/freeman.webp"),
  captainMo: photo("https://csdb.gg/images/players/captainmo.webp"),
  daps: photo("https://csdb.gg/images/players/daps.webp"),
  junior: photo("https://csdb.gg/images/players/junior.webp"),
  oBo: photo("https://csdb.gg/images/players/obo.webp"),
  RUSH: photo("https://csdb.gg/images/players/rush.webp"),
  stanislaw: photo("https://csdb.gg/images/players/stanislaw.webp"),
  shahZaM: photo("https://csdb.gg/images/players/shahzam.webp"),
  Demqq: photo("https://csdb.gg/images/players/demqq.webp"),
  rallen: photo("https://csdb.gg/images/players/rallen.webp"),
  mhL: photo("https://csdb.gg/images/players/mhl.webp"),
  Goofy: photo("https://csdb.gg/images/players/goofy.webp"),
  Kylar: photo("https://csdb.gg/images/players/kylar.webp"),
  mopoz: photo("https://csdb.gg/images/players/mopoz.webp"),
  dav1g: photo("https://csdb.gg/images/players/dav1g.webp"),
  JDC: photo("https://csdb.gg/images/players/jdc.webp"),
  alex: photo("https://csdb.gg/images/players/alex.webp"),
  // Fifth wave: Tier-2 and young European / international profiles. Every CSDB
  // URL below returned HTTP 200; the three portraits outside CSDB use verified
  // HLTV images through a public image proxy. Broken URLs still fall back to
  // the built-in silhouette.
  isak: photo("https://csdb.gg/images/players/isak.webp"),
  maxx: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FFcuMjBajZ0nHqIyUBp7a3v.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D7add8e5baf5911bd4cc01e8eda97224f&w=400&output=webp"),
  pau: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fgallerypicture%2F2zILj2vZ81Cip-r5ZZu36N.jpg%3Fbg%3D3e4c54%26h%3D200%26ixlib%3Djava-2.1.0%26rect%3D1498%252C550%252C2156%252C2156%26w%3D200%26s%3D530bc40ec5635170550a37c36342c2d8&w=400&output=webp"),
  kaze: photo("https://csdb.gg/images/players/kaze.webp"),
  CYPHER: photo("https://csdb.gg/images/players/cypher.webp"),
  volt: photo("https://csdb.gg/images/players/volt.webp"),
  Thomas: photo("https://csdb.gg/images/players/thomas.webp"),
  smooya: photo("https://csdb.gg/images/players/smooya.webp"),
  sausol: photo("https://csdb.gg/images/players/sausol.webp"),
  AdamS: photo("https://csdb.gg/images/players/adams.webp"),
  MartinezSa: photo("https://csdb.gg/images/players/martinezsa.webp"),
  ewjerkz: photo("https://csdb.gg/images/players/ewjerkz.webp"),
  roman: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2Ff37Yu0QpoPlAnkIeyDbeLG.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D0842ab20bab4250a2e4db22b212b4054&w=400&output=webp"),
  MUTiRiS: photo("https://csdb.gg/images/players/mutiris.webp"),
  arrozdoce: photo("https://csdb.gg/images/players/arrozdoce.webp"),
  ag1l: photo("https://csdb.gg/images/players/ag1l.webp"),
  bodyy: photo("https://csdb.gg/images/players/bodyy.webp"),
  Lucky: photo("https://csdb.gg/images/players/lucky.webp"),
  Maka: photo("https://csdb.gg/images/players/maka.webp"),
  Djoko: photo("https://csdb.gg/images/players/djoko.webp"),
  Ex3rcice: photo("https://csdb.gg/images/players/ex3rcice.webp"),
  afro: photo("https://csdb.gg/images/players/afro.webp"),
  Hadji: photo("https://csdb.gg/images/players/hadji.webp"),
  Kyojin: photo("https://csdb.gg/images/players/kyojin.webp"),
  misutaaa: photo("https://csdb.gg/images/players/misutaaa.webp"),
  Jackz: photo("https://csdb.gg/images/players/jackz.webp"),
  Nivera: photo("https://csdb.gg/images/players/nivera.webp"),
  keoz: photo("https://csdb.gg/images/players/keoz.webp"),
  "slaxz-": photo("https://csdb.gg/images/players/slaxz.webp"),
  Krimbo: photo("https://csdb.gg/images/players/krimbo.webp"),
  hyped: photo("https://csdb.gg/images/players/hyped.webp"),
  tiziaN: photo("https://csdb.gg/images/players/tizian.webp"),
  spiidi: photo("https://csdb.gg/images/players/spiidi.webp"),
  denis: photo("https://csdb.gg/images/players/denis.webp"),
  draken: photo("https://csdb.gg/images/players/draken.webp"),
  Plopski: photo("https://csdb.gg/images/players/plopski.webp"),
  nawwk: photo("https://csdb.gg/images/players/nawwk.webp"),
  twist: photo("https://csdb.gg/images/players/twist.webp"),
  hampus: photo("https://csdb.gg/images/players/hampus.webp"),
  ztr: photo("https://csdb.gg/images/players/ztr.webp"),
  phzy: photo("https://csdb.gg/images/players/phzy.webp"),
  Tauson: photo("https://csdb.gg/images/players/tauson.webp"),
  nicoodoz: photo("https://csdb.gg/images/players/nicoodoz.webp"),
  roeJ: photo("https://csdb.gg/images/players/roej.webp"),
  sjuush: photo("https://csdb.gg/images/players/sjuush.webp"),
  TeSeS: photo("https://csdb.gg/images/players/teses.webp"),
  Snappi: photo("https://csdb.gg/images/players/snappi.webp"),
  maden: photo("https://csdb.gg/images/players/maden.webp"),
  Anlelele: photo("https://csdb.gg/images/players/anlelele.webp"),
  Altekz: photo("https://csdb.gg/images/players/altekz.webp"),
  // Sixth wave: regional and Tier-2 veterans. Every URL below returned HTTP 200;
  // Machinegun and Tsogoo use their verified Profilerr portraits.
  Machinegun: photo("https://profilerr.net/static/content/thumbs/335x335/8/71/fap32o---c1x1x200px0p-rc--8025cf8d86b917a0702d023883f13718.png"),
  Tsogoo: photo("https://profilerr.net/static/content/thumbs/335x335/c/f1/vecdk5---c1x1x200px0p-rc--714b132de1204384026f704361985f1c.png"),
  Lekr0: photo("https://csdb.gg/images/players/lekr0.webp"),
  kraghen: photo("https://csdb.gg/images/players/kraghen.webp"),
  NEOFRAG: photo("https://csdb.gg/images/players/neofrag.webp"),
  szejn: photo("https://csdb.gg/images/players/szejn.webp"),
  cej0t: photo("https://csdb.gg/images/players/cej0t.webp"),
  f1ku: photo("https://csdb.gg/images/players/f1ku.webp"),
  ex1st: photo("https://csdb.gg/images/players/ex1st.webp"),
  kRaSnaL: photo("https://csdb.gg/images/players/krasnal.webp"),
  dycha: photo("https://csdb.gg/images/players/dycha.webp"),
  lucaozy: photo("https://csdb.gg/images/players/lucaozy.webp"),
  destiny: photo("https://csdb.gg/images/players/destiny.webp"),
  br0: photo("https://csdb.gg/images/players/br0.webp"),
  Bymas: photo("https://csdb.gg/images/players/bymas.webp"),
  kyxsan: photo("https://csdb.gg/images/players/kyxsan.webp"),
  MATYS: photo("https://csdb.gg/images/players/matys.webp"),
  LNZ: photo("https://csdb.gg/images/players/lnz.webp"),
  FaNg: photo("https://csdb.gg/images/players/fang.webp"),
  HexT: photo("https://csdb.gg/images/players/hext.webp"),
  Cxzi: photo("https://csdb.gg/images/players/cxzi.webp"),
  s1ren: photo("https://csdb.gg/images/players/s1ren.webp"),
  kisserek: photo("https://csdb.gg/images/players/kisserek.webp"),
  kadziu: photo("https://csdb.gg/images/players/kadziu.webp"),
  MICHU: photo("https://csdb.gg/images/players/michu.webp"),
  buda: photo("https://csdb.gg/images/players/buda.webp"),
  kensizor: photo("https://csdb.gg/images/players/kensizor.webp"),
  kjaerbye: photo("https://csdb.gg/images/players/kjaerbye.webp"),
  AcilioN: photo("https://csdb.gg/images/players/acilion.webp"),
  refrezh: photo("https://csdb.gg/images/players/refrezh.webp"),
  Zyphon: photo("https://csdb.gg/images/players/zyphon.webp"),
  fessor: photo("https://csdb.gg/images/players/fessor.webp"),
  mertz: photo("https://csdb.gg/images/players/mertz.webp"),
  HooXi: photo("https://csdb.gg/images/players/hooxi.webp"),
  kRYSTAL: photo("https://csdb.gg/images/players/krystal.webp"),
  ScrunK: photo("https://csdb.gg/images/players/scrunk.webp"),
  stfN: photo("https://csdb.gg/images/players/stfn.webp"),
  ZEDKO: photo("https://csdb.gg/images/players/zedko.webp"),
  h4rn: photo("https://csdb.gg/images/players/h4rn.webp"),
  anarkez: photo("https://csdb.gg/images/players/anarkez.webp"),
  doto: photo("https://csdb.gg/images/players/doto.webp"),
  nexa: photo("https://csdb.gg/images/players/nexa.webp"),
  gxx: photo("https://csdb.gg/images/players/gxx.webp"),
  acoR: photo("https://csdb.gg/images/players/acor.webp"),
  sinnopsyy: photo("https://csdb.gg/images/players/sinnopsyy.webp"),
  juanflatroo: photo("https://csdb.gg/images/players/juanflatroo.webp"),
  innocent: photo("https://csdb.gg/images/players/innocent.webp"),
  SZPERO: photo("https://csdb.gg/images/players/szpero.webp"),
  kressy: photo("https://csdb.gg/images/players/kressy.webp"),
  raalz: photo("https://csdb.gg/images/players/raalz.webp"),
  toao: photo("https://csdb.gg/images/players/toao.webp"),
  kioShiMa: photo("https://csdb.gg/images/players/kioshima.webp"),
  // Seventh wave: additional Tier-2 and international professionals.
  drop: photo("https://csdb.gg/images/players/drop.webp"),
  EmiliaQAQ: photo("https://csdb.gg/images/players/emiliaqaq.webp"),
  Chr1zN: photo("https://csdb.gg/images/players/chr1zn.webp"),
  valde: photo("https://csdb.gg/images/players/valde.webp"),
  es3tag: photo("https://csdb.gg/images/players/es3tag.webp"),
  aizy: photo("https://csdb.gg/images/players/aizy.webp"),
  allu: photo("https://csdb.gg/images/players/allu.webp"),
  AmaNEk: photo("https://csdb.gg/images/players/amanek.webp"),
  ANGE1: photo("https://csdb.gg/images/players/ange1.webp"),
  AdreN: photo("https://csdb.gg/images/players/adren-kazakhstan.webp"),
  advent: photo("https://csdb.gg/images/players/advent.webp"),
  Ax1Le: photo("https://csdb.gg/images/players/ax1le.webp"),
  s1n: photo("https://csdb.gg/images/players/s1n.webp"),
  b0RUP: photo("https://csdb.gg/images/players/b0rup.webp"),
  b4rtiN: photo("https://csdb.gg/images/players/b4rtin.webp"),
  beastik: photo("https://csdb.gg/images/players/beastik.webp"),
  bnox: photo("https://csdb.gg/images/players/bnox.webp"),
  bobeksde: photo("https://csdb.gg/images/players/bobeksde.webp"),
  Bibu: photo("https://csdb.gg/images/players/bibu.webp"),
  blocker: photo("https://csdb.gg/images/players/blocker.webp"),
  Blytz: photo("https://csdb.gg/images/players/blytz.webp"),
  Byali: photo("https://csdb.gg/images/players/byali.webp"),
  dumau: photo("https://csdb.gg/images/players/dumau.webp"),
  fitch: photo("https://csdb.gg/images/players/fitch.webp"),
  gade: photo("https://csdb.gg/images/players/gade.webp"),
  MSL: photo("https://csdb.gg/images/players/msl.webp"),
  morelz: photo("https://csdb.gg/images/players/morelz.webp"),
  n0thing: photo("https://csdb.gg/images/players/n0thing.webp"),
  shroud: photo("https://csdb.gg/images/players/shroud.webp"),
  mixwell: photo("https://csdb.gg/images/players/mixwell.webp"),
  "0SAMAS": photo("https://csdb.gg/images/players/0samas.webp"),
  "1eer": photo("https://csdb.gg/images/players/1eer.webp"),
  "1mpala": photo("https://csdb.gg/images/players/1mpala.webp"),
  "7nation": photo("https://csdb.gg/images/players/7nation.webp"),
  Aaron: photo("https://csdb.gg/images/players/aaron.webp"),
  ableJ: photo("https://csdb.gg/images/players/ablej.webp"),
  AccuracyTG: photo("https://csdb.gg/images/players/accuracytg.webp"),
  adamb: photo("https://csdb.gg/images/players/adamb.webp"),
  ADDICT: photo("https://csdb.gg/images/players/addict.webp"),
  adeX: photo("https://csdb.gg/images/players/adex.webp"),
  Aerial: photo("https://csdb.gg/images/players/aerial.webp"),
  aidKiT: photo("https://csdb.gg/images/players/aidkit.webp"),
  aiM: photo("https://csdb.gg/images/players/aim.webp"),
  Airax: photo("https://csdb.gg/images/players/airax.webp"),
  AJTT: photo("https://csdb.gg/images/players/ajtt.webp"),
  alex666: photo("https://csdb.gg/images/players/alex666.webp"),
  alkarenn: photo("https://csdb.gg/images/players/alkarenn.webp"),
  almazer: photo("https://csdb.gg/images/players/almazer.webp"),
  Alone: photo("https://csdb.gg/images/players/alone.webp"),
  aristo: photo("https://csdb.gg/images/players/aristo.webp"),
  // Eighth wave: additional Tier-2 and regional professionals.
  xsepower: photo("https://csdb.gg/images/players/xsepower.webp"),
  Jerry: photo("https://csdb.gg/images/players/jerry.webp"),
  Forester: photo("https://csdb.gg/images/players/forester.webp"),
  TRAVIS: photo("https://csdb.gg/images/players/travis.webp"),
  synyx: photo("https://csdb.gg/images/players/synyx.webp"),
  alpha: photo("https://csdb.gg/images/players/alpha.webp"),
  Alv: photo("https://csdb.gg/images/players/alv.webp"),
  AMSALEM: photo("https://csdb.gg/images/players/amsalem.webp"),
  amster: photo("https://csdb.gg/images/players/amster.webp"),
  ANa: photo("/portraits/ana.jpg"),
  andr1x: photo("https://csdb.gg/images/players/andr1x.webp"),
  aNdu: photo("https://csdb.gg/images/players/andu.webp"),
  ANeraX: photo("https://csdb.gg/images/players/anerax.webp"),
  Annihilation: photo("https://csdb.gg/images/players/annihilation.webp"),
  aragornN: photo("https://csdb.gg/images/players/aragornn.webp"),
  ariucle: photo("https://csdb.gg/images/players/ariucle.webp"),
  arki: photo("https://csdb.gg/images/players/arki.webp"),
  ArroW: photo("https://csdb.gg/images/players/arrow.webp"),
  asran: photo("https://csdb.gg/images/players/asran.webp"),
  atarax1a: photo("https://csdb.gg/images/players/atarax1a.webp"),
  aumaN: photo("https://csdb.gg/images/players/auman.webp"),
  Aunkere: photo("https://csdb.gg/images/players/aunkere.webp"),
  austin: photo("https://csdb.gg/images/players/austin.webp"),
  Avid: photo("https://csdb.gg/images/players/avid.webp"),
  aVN: photo("https://csdb.gg/images/players/avn.webp"),
  AW: photo("https://csdb.gg/images/players/aw.webp"),
  awzek: photo("https://csdb.gg/images/players/awzek.webp"),
  ay0k: photo("https://csdb.gg/images/players/ay0k.webp"),
  AyeZ: photo("https://csdb.gg/images/players/ayez.webp"),
  Ayteel: photo("https://csdb.gg/images/players/ayteel.webp"),
  AZK: photo("https://csdb.gg/images/players/azk.webp"),
  AZUWU: photo("https://csdb.gg/images/players/azuwu.webp"),
  b0denmaster: photo("https://csdb.gg/images/players/b0denmaster.webp"),
  b1elany: photo("https://csdb.gg/images/players/b1elany.webp"),
  b1st: photo("https://csdb.gg/images/players/b1st.webp"),
  bajmi: photo("https://csdb.gg/images/players/bajmi.webp"),
  balblna: photo("https://csdb.gg/images/players/balblna.webp"),
  Bambosh: photo("https://csdb.gg/images/players/bambosh.webp"),
  Banjo: photo("https://csdb.gg/images/players/banjo.webp"),
  baz: photo("https://csdb.gg/images/players/baz.webp"),
  Beccie: photo("https://csdb.gg/images/players/beccie.webp"),
  bekker: photo("https://csdb.gg/images/players/bekker.webp"),
  BELCHONOKK: photo("https://csdb.gg/images/players/belchonokk.webp"),
  bevve: photo("https://csdb.gg/images/players/bevve.webp"),
  oskar: photo("https://csdb.gg/images/players/oskar.webp"),
  Xizt: photo("https://csdb.gg/images/players/xizt.webp"),
  friberg: photo("https://csdb.gg/images/players/friberg.webp"),
  dennis: photo("https://csdb.gg/images/players/dennis.webp"),
  REZ: photo("https://csdb.gg/images/players/rez.webp"),
  ChrisJ: photo("https://csdb.gg/images/players/chrisj.webp"),
  kelieN: photo("https://csdailygame.com/images/players/kelien.png"),
  // Wave 9 — Tier-2, Academy and ESL Impact portraits.
  vilga: photo("https://csdb.gg/images/players/vilga.webp"),
  twenty3: photo("/portraits/twenty3.jpg"),
  zAAz: photo("https://csdb.gg/images/players/zaaz.webp"),
  ramz1kBO$$: photo("https://csdb.gg/images/players/ramz1k.webp"),
  lollipop21k: photo("https://csdb.gg/images/players/lollipop21k.webp"),
  "1eeR": photo("https://csdb.gg/images/players/1eer.webp"),
  boX: photo("https://csdb.gg/images/players/box.webp"),
  d1Ledez: photo("https://csdb.gg/images/players/d1ledez.webp"),
  iDISBALANCE: photo("https://csdb.gg/images/players/idisbalance.webp"),
  Krad: photo("https://csdb.gg/images/players/krad.webp"),
  Lack1: photo("https://csdb.gg/images/players/lack1.webp"),
  neaLaN: photo("https://csdb.gg/images/players/nealan.webp"),
  FinigaN: photo("https://csdb.gg/images/players/finigan.webp"),
  NickelBack: photo("https://csdb.gg/images/players/nickelback.webp"),
  kyousuke: photo("https://csdb.gg/images/players/kyousuke.webp"),
  zweih: photo("https://csdb.gg/images/players/zweih.webp"),
  motm: photo("https://csdb.gg/images/players/motm.webp"),
  cooper: photo("https://csdb.gg/images/players/cooper.webp"),
  freakazoid: photo("https://csdb.gg/images/players/freakazoid.webp"),
  brax: photo("https://csdb.gg/images/players/brax.webp"),
  tory: photo("/portraits/tory.jpg"),
  Kat: photo("https://assets.blast.tv/images/players/b2359a96-0aa8-406d-9dcf-122ed6829993?height=512&format=auto"),
  Vicu: photo("/portraits/liquipedia/vicu-at-esl-impact-league-s6.jpg"),
  juliano: photo("/portraits/liquipedia/juliano-at-esl-impact-league-s6.jpg"),
  kl1m: photo("https://csdb.gg/images/players/kl1m.webp"),
  nota: photo("https://csdb.gg/images/players/nota.webp"),
  magnojez: photo("https://csdb.gg/images/players/magnojez.webp"),
  npl: photo("https://csdb.gg/images/players/npl.webp"),
  KEi: photo("https://csdb.gg/images/players/kei.webp"),
  Staehr: photo("https://csdb.gg/images/players/staehr.webp"),
  nilo: photo("https://csdb.gg/images/players/nilo.webp"),
  susp: photo("https://csdb.gg/images/players/susp.webp"),
  Gizmy: photo("https://csdb.gg/images/players/gizmy.webp"),
  poiii: photo("https://csdb.gg/images/players/poiii.webp"),
  sirah: photo("https://csdb.gg/images/players/sirah.webp"),
  decenty: photo("https://csdb.gg/images/players/decenty.webp"),
  saadzin: photo("https://csdb.gg/images/players/saadzin.webp"),
  noway: photo("https://csdb.gg/images/players/noway.webp"),
  VINI: photo("https://csdb.gg/images/players/vini.webp"),
  Woro2k: photo("https://csdb.gg/images/players/woro2k.webp"),
  nettik: photo("https://csdb.gg/images/players/nettik.webp"),
  sl3nd: photo("https://csdb.gg/images/players/sl3nd.webp"),
  hades: photo("https://csdb.gg/images/players/hades.webp"),
  fr3nd: photo("https://csdb.gg/images/players/fr3nd.webp"),
  poppins: photo("https://csdb.gg/images/players/poppins.webp"),
  yungher: photo("https://csdb.gg/images/players/yungher.webp"),
  dani: photo("https://csdb.gg/images/players/dani.webp"),
  olga: photo("https://csdb.gg/images/players/olga.webp"),
  gabi: photo("https://csdb.gg/images/players/gabi.webp"),
  nayomy: photo("https://csdb.gg/images/players/nayomy.webp"),
  qiyarah: photo("https://csdb.gg/images/players/qiyarah.webp"),
  tenzki: photo("https://csdb.gg/images/players/tenzki.webp"),
  kauez: photo("https://csdb.gg/images/players/kauez.webp"),
  Krabeni: photo("https://csdb.gg/images/players/krabeni.webp"),
  kyuubii: photo("https://csdb.gg/images/players/kyuubii.webp"),
  // Wave 10 — remaining Tier-2, Academy and international portraits.
  HEAP: photo("https://csdb.gg/images/players/heap.webp"),
  "alex-british": photo("https://csdb.gg/images/players/alex-british.webp"),
  birdfromsky: photo("https://csdb.gg/images/players/birdfromsky.webp"),
  bl1x1: photo("https://csdb.gg/images/players/bl1x1.webp"),
  blogg1s: photo("https://csdb.gg/images/players/blogg1s.webp"),
  bluepho3nix: photo("https://csdb.gg/images/players/bluepho3nix.webp"),
  boghmagic: photo("https://csdb.gg/images/players/boghmagic.webp"),
  bondik: photo("https://csdb.gg/images/players/bondik.webp"),
  boros: photo("https://csdb.gg/images/players/boros.webp"),
  boye: photo("https://csdb.gg/images/players/boye.webp"),
  brutmonster: photo("https://csdb.gg/images/players/brutmonster.webp"),
  brzer: photo("https://csdb.gg/images/players/brzer.webp"),
  bsd: photo("https://csdb.gg/images/players/bsd.webp"),
  bubble: photo("https://csdb.gg/images/players/bubble.webp"),
  bubzkji: photo("https://csdb.gg/images/players/bubzkji.webp"),
  burmylov: photo("https://csdb.gg/images/players/burmylov.webp"),
  c0llins: photo("https://csdb.gg/images/players/c0llins.webp"),
  c4llm3su3: photo("https://csdb.gg/images/players/c4llm3su3.webp"),
  cabbi: photo("https://csdb.gg/images/players/cabbi.webp"),
  cacanito: photo("https://csdb.gg/images/players/cacanito.webp"),
  cairne: photo("https://csdb.gg/images/players/cairne.webp"),
  cajunb: photo("https://csdb.gg/images/players/cajunb.webp"),
  calyx: photo("https://csdb.gg/images/players/calyx.webp"),
  casey: photo("https://csdb.gg/images/players/casey.webp"),
  chawzyyy: photo("https://csdb.gg/images/players/chawzyyy.webp"),
  chay: photo("https://csdb.gg/images/players/chay.webp"),
  choiv7: photo("https://csdb.gg/images/players/choiv7.webp"),
  chudy: photo("https://csdb.gg/images/players/chudy.webp"),
  cj: photo("https://csdb.gg/images/players/cj.webp"),
  cjoffo: photo("https://csdb.gg/images/players/cjoffo.webp"),
  clax: photo("https://csdb.gg/images/players/clax.webp"),
  cmtry: photo("https://csdb.gg/images/players/cmtry.webp"),
  cobra: photo("https://csdb.gg/images/players/cobra.webp"),
  cojomo: photo("https://csdb.gg/images/players/cojomo.webp"),
  controlez: photo("https://csdb.gg/images/players/controlez.webp"),
  cool4st: photo("https://csdb.gg/images/players/cool4st.webp"),
  cptkurtka023: photo("https://csdb.gg/images/players/cptkurtka023.webp"),
  cromen: photo("https://csdb.gg/images/players/cromen.webp"),
  cruc1al: photo("https://csdb.gg/images/players/cruc1al.webp"),
  crush: photo("https://csdb.gg/images/players/crush.webp"),
  cryptic: photo("https://csdb.gg/images/players/cryptic.webp"),
  cso: photo("https://csdb.gg/images/players/cso.webp"),
  cutler: photo("https://csdb.gg/images/players/cutler.webp"),
  d0cc: photo("https://csdb.gg/images/players/d0cc.webp"),
  d4rty: photo("https://csdb.gg/images/players/d4rty.webp"),
  daffu: photo("https://csdb.gg/images/players/daffu.webp"),
  danistzz: photo("https://csdb.gg/images/players/danistzz.webp"),
  dank1ng: photo("https://csdb.gg/images/players/dank1ng.webp"),
  danoco: photo("https://csdb.gg/images/players/danoco.webp"),
  darchevile: photo("https://csdb.gg/images/players/darchevile.webp"),
  dare: photo("https://csdb.gg/images/players/dare.webp"),
  dav1d: photo("https://csdb.gg/images/players/dav1d.webp"),
  davcost: photo("https://csdb.gg/images/players/davcost.webp"),
  day0s: photo("https://csdb.gg/images/players/day0s.webp"),
  dea: photo("https://csdb.gg/images/players/dea.webp"),
  deathzz: photo("https://csdb.gg/images/players/deathzz.webp"),
  deco: photo("https://csdb.gg/images/players/deco.webp"),
  deko: photo("https://csdb.gg/images/players/deko.webp"),
  delle: photo("https://csdb.gg/images/players/delle.webp"),
  dem0n: photo("https://csdb.gg/images/players/dem0n.webp"),
  dementor: photo("https://csdb.gg/images/players/dementor.webp"),
  dennyslaw: photo("https://csdb.gg/images/players/dennyslaw.webp"),
  dephh: photo("https://csdb.gg/images/players/dephh.webp"),
  depreshn: photo("https://csdb.gg/images/players/depreshn.webp"),
  devil: photo("https://csdb.gg/images/players/devil.webp"),
  devils274: photo("https://csdb.gg/images/players/devils274.webp"),
  freddieb: photo("https://images.cybersport.ru/images/details-photo/plain/dc/dcfa8a51c5ea8a06f5e1d90b2e5b6305.jpeg@jpg"),
  // Wave 11: verified Tier-2, Academy and international portraits (CSDB / Cyberport / Settiny).
  prosus: photo("https://csdb.gg/images/players/prosus.webp"),
  rusty: photo("https://csdb.gg/images/players/rusty.webp"),
  sdaim: photo("https://csdb.gg/images/players/sdaim.webp"),
  sterling: photo("https://csdb.gg/images/players/sterling.webp"),
  pyth: photo("https://csdb.gg/images/players/pyth.webp"),
  queenix: photo("https://csdb.gg/images/players/queenix.webp"),
  r1nkle: photo("https://csdb.gg/images/players/r1nkle.webp"),
  rainwaker: photo("https://csdb.gg/images/players/rainwaker.webp"),
  reiko: photo("https://csdb.gg/images/players/reiko.webp"),
  relyks: photo("https://csdb.gg/images/players/relyks.webp"),
  rmn: photo("https://csdb.gg/images/players/rmn.webp"),
  robiin: photo("https://csdb.gg/images/players/robiin.webp"),
  roga: photo("https://csdb.gg/images/players/roga.webp"),
  rubino: photo("https://csdb.gg/images/players/rubino.webp"),
  s0m: photo("https://csdb.gg/images/players/s0m.webp"),
  sapec: photo("https://csdb.gg/images/players/sapec.webp"),
  sbt: photo("https://csdb.gg/images/players/sbt.webp"),
  seangares: photo("https://csdb.gg/images/players/seangares.webp"),
  sener1: photo("https://csdb.gg/images/players/sener1.webp"),
  sergej: photo("https://csdb.gg/images/players/sergej.webp"),
  shalfey: photo("https://csdb.gg/images/players/shalfey.webp"),
  shane: photo("https://csdb.gg/images/players/shane.webp"),
  shokz: photo("https://csdb.gg/images/players/shokz.webp"),
  shoowtime: photo("https://csdb.gg/images/players/shoowtime.webp"),
  shz: photo("https://csdb.gg/images/players/shz.webp"),
  sick: photo("https://csdb.gg/images/players/sick.webp"),
  sico: photo("https://csdb.gg/images/players/sico.webp"),
  sk1tt: photo("https://csdb.gg/images/players/sk1tt.webp"),
  slowi: photo("https://csdb.gg/images/players/slowi.webp"),
  smithzz: photo("https://csdb.gg/images/players/smithzz.webp"),
  snapy: photo("https://csdb.gg/images/players/snapy.webp"),
  snatchie: photo("https://csdb.gg/images/players/snatchie.webp"),
  snav: photo("https://csdb.gg/images/players/snav.webp"),
  sobol: photo("https://csdb.gg/images/players/sobol.webp"),
  "sonic-sa": photo("https://csdb.gg/images/players/sonic-sa.webp"),
  soulfly: photo("https://csdb.gg/images/players/soulfly.webp"),
  speed4k: photo("https://csdb.gg/images/players/speed4k.webp"),
  spellan: photo("https://csdb.gg/images/players/spellan.webp"),
  spooke: photo("https://csdb.gg/images/players/spooke.webp"),
  stadodo: photo("https://csdb.gg/images/players/stadodo.webp"),
  steel: photo("https://csdb.gg/images/players/steel.webp"),
  stressarn: photo("https://csdb.gg/images/players/stressarn.webp"),
  strogo: photo("https://csdb.gg/images/players/strogo.webp"),
  styko: photo("https://csdb.gg/images/players/styko.webp"),
  subroza: photo("https://csdb.gg/images/players/subroza.webp"),
  suns1de: photo("https://csdb.gg/images/players/suns1de.webp"),
  suprA: photo("https://csdb.gg/images/players/supra.webp"),
  surreal: photo("https://csdb.gg/images/players/surreal.webp"),
  svedjehed: photo("https://csdb.gg/images/players/svedjehed.webp"),
  swisher: photo("https://csdb.gg/images/players/swisher.webp"),
  syph0: photo("https://csdb.gg/images/players/syph0.webp"),
  t0rick: photo("https://csdb.gg/images/players/t0rick.webp"),
  t9rnay: photo("https://csdb.gg/images/players/t9rnay.webp"),
  tapewaare: photo("https://csdb.gg/images/players/tapewaare.webp"),
  tatazin: photo("https://csdb.gg/images/players/tatazin.webp"),
  tenz: photo("https://csdb.gg/images/players/tenz.webp"),
  thour: photo("https://csdb.gg/images/players/thour.webp"),
  tiger: photo("https://csdb.gg/images/players/tiger.webp"),
  timo: photo("https://csdb.gg/images/players/timo.webp"),
  tmkj: photo("https://csdb.gg/images/players/tmkj.webp"),
  to0ro: photo("https://csdb.gg/images/players/to0ro.webp"),
  togs: photo("https://csdb.gg/images/players/togs.webp"),
  tomaszin: photo("https://csdb.gg/images/players/tomaszin.webp"),
  tomiko: photo("https://csdb.gg/images/players/tomiko.webp"),
  topa: photo("https://csdb.gg/images/players/topa.webp"),
  topz: photo("https://csdb.gg/images/players/topz.webp"),
  trk: photo("https://csdb.gg/images/players/trk.webp"),
  tuurtle: photo("https://csdb.gg/images/players/tuurtle.webp"),
  uli: photo("https://csdb.gg/images/players/uli.webp"),
  ultimate: photo("https://csdb.gg/images/players/ultimate.webp"),
  upe: photo("https://csdb.gg/images/players/upe.webp"),
  urban0: photo("https://csdb.gg/images/players/urban0.webp"),
  v1c7or: photo("https://csdb.gg/images/players/v1c7or.webp"),
  vanity: photo("https://csdb.gg/images/players/vanity.webp"),
  veccil: photo("https://csdb.gg/images/players/veccil.webp"),
  prosuh: photo("https://csdb.gg/images/players/prosus.webp"),
  Owen: photo("https://csdb.gg/images/players/smooya.webp"),
  kaoday: photo("https://images.cybersport.ru/images/details-photo/plain/8a/8a923e66-496f-4b41-a1b2-e6a1e33f5244.png"),
  manka: photo("https://settiny.com/storage/players/CYlKpTHuOUcsv3nmgjcAD6ezFEghO9mETmSJO0qJ.png"),
  // Waves 12–14: remaining CIS, Americas and Mongolian/Asian pros.
  makazze: photo("https://csdb.gg/images/players/makazze.webp"),
  gr1ks: photo("https://csdb.gg/images/players/gr1ks.webp"),
  interz: photo("https://csdb.gg/images/players/interz.webp"),
  nafany: photo("https://csdb.gg/images/players/nafany.webp"),
  max: photo("https://csdb.gg/images/players/max.webp"),
  hasteka: photo("https://csdb.gg/images/players/hasteka.webp"),
  tamir: photo("https://profilerr.net/static/content/thumbs/335x335/0/fa/exr2pp---c1x1x200px0p-rc--650ca69b841bf339f965ab6a88886fa0.png"),
  // "controllo" is the community spelling used in the roster list; his CSDB handle is controlez.
  controllo: photo("https://csdb.gg/images/players/controlez.webp"),
  // Waves 15–18: verified Tier-1/Tier-2, Academy and Americas/Asia-Pacific portraits.
  imorr: photo("https://csdb.gg/images/players/imorr.webp"),
  kvem: photo("https://csdb.gg/images/players/kvem.webp"),
  fear: photo("https://csdb.gg/images/players/fear.webp"),
  // The roster uses niko2 for the Danish niko; NiKo already covers the Bosnian star.
  niko2: photo("/portraits/liquipedia/niko-at-antwerp-major-2022-eu-rmr.jpg"),
  maNkz: photo("https://csdb.gg/images/players/mankz.webp"),
  Nodios: photo("https://csdb.gg/images/players/nodios.webp"),
  Buzz: photo("/portraits/liquipedia/buzz-at-blast-austin-major-2025.jpg"),
  Kristou: photo("https://csdb.gg/images/players/kristou.webp"),
  TMB: photo("https://csdb.gg/images/players/tmb.webp"),
  regali: photo("https://csdb.gg/images/players/regali.webp"),
  lauNX: photo("https://csdb.gg/images/players/launx.webp"),
  xfl0ud: photo("https://csdb.gg/images/players/xfl0ud.webp"),
  meyern: photo("https://csdb.gg/images/players/meyern.webp"),
  maluk3: photo("https://csdb.gg/images/players/maluk3.webp"),
  nak: photo("https://images.cybersport.ru/images/details-photo/plain/3e/3e6cbd829996a9fd986739545127160c.jpg@jpg"),
  bit: photo("https://csdb.gg/images/players/bit.webp"),
  zhokiNg: photo("https://images.cybersport.ru/images/details-photo/plain/33/33139f30507fbaac9acc8600e97a90b5.jpg@jpg"),
  Rate: photo("/portraits/liquipedia/rate-ihc.jpg"),
  Zilkenberg: photo("https://files.bo3.gg/uploads/player/17787/image/webp-d192bc4f4cd997a202feb3d897394483.webp"),
  ncl: photo("https://files.bo3.gg/uploads/player/17786/image/webp-a56ce493ef658f54a1e7571eb85b7862.webp"),
  anomaly: photo("https://images.cybersport.ru/images/details-photo/plain/83/83db4cde5a4fdb9cdd04c501053eac4a.jpeg@jpg"),
  // Wave 20: WORLD_DB tier-1/tier-2 core portraits (csdb.gg + Cybersport CS2 profiles).
  xelex: photo("https://csdb.gg/images/players/xelex.webp"),
  cobrazera: photo("https://images.cybersport.ru/images/details-photo/plain/96/968dfeee-63fd-4ae1-84c2-b233f77622c2.png"),
  dziugss: photo("https://csdb.gg/images/players/dziugss.webp"),
  Jorko: photo("https://csdb.gg/images/players/jorko.webp"),
  Xant3r: photo("https://csdb.gg/images/players/xant3r.webp"),
  khaN: photo("https://csdb.gg/images/players/khan.webp"),
  robo: photo("https://csdb.gg/images/players/robo.webp"),
  xiELO: photo("https://csdb.gg/images/players/xielo.webp"),
  latto: photo("https://csdb.gg/images/players/latto.webp"),
  n1ssim: photo("https://csdb.gg/images/players/n1ssim.webp"),
  jcobbb: photo("https://csdb.gg/images/players/jcobbb.webp"),
  Neityu: photo("https://csdb.gg/images/players/neityu.webp"),
  JBOEN: photo("https://images.cybersport.ru/images/details-photo/plain/85/853bb634-6e37-46c6-96bf-46497fda82b2.png"),
  venomzera: photo("https://csdb.gg/images/players/venomzera.webp"),
  ryu: photo("https://csdb.gg/images/players/ryu.webp"),
  FL4MUS: photo("https://csdb.gg/images/players/fl4mus.webp"),
  hypex: photo("https://csdb.gg/images/players/hypex.webp"),
  s1zzi: photo("https://images.cybersport.ru/images/details-photo/plain/b5/b59a0154-16ae-4807-ba38-8fad84f79f02.jpg@jpg"),
  esenthial: photo("https://csdb.gg/images/players/esenthial.webp"),
  // Wave 21: WORLD_DB international and Asian core portraits (csdb.gg + Cybersport CS2 profiles).
  Zero: photo("https://csdb.gg/images/players/zero.webp"),
  jottAAA: photo("https://csdb.gg/images/players/jottaaa.webp"),
  MisteM: photo("https://csdb.gg/images/players/mistem.webp"),
  Rkzinho: photo("https://files.bo3.gg/uploads/player/68792/image/webp-a41c3ced9eacef8cf7cd4f7d6c5970b1.webp"),
  Tatu: photo("/portraits/liquipedia/tatu-pain.png"),
  NOPEEj: photo("https://csdb.gg/images/players/nopeej.webp"),
  krazy: photo("https://csdb.gg/images/players/krazy.webp"),
  jambo: photo("https://csdb.gg/images/players/jambo.webp"),
  mazay: photo("https://images.cybersport.ru/images/details-photo/plain/87/876f1037-faa3-4f36-9c2d-7335cf80b4dc.jpg@jpg"),
  jackasmo: photo("https://csdb.gg/images/players/jackasmo.webp"),
  xKacpersky: photo("https://csdb.gg/images/players/xkacpersky.webp"),
  JBa: photo("https://csdb.gg/images/players/jba.webp"),
  Lake: photo("https://csdb.gg/images/players/lake.webp"),
  Jeorge: photo("https://csdb.gg/images/players/jeorge.webp"),
  Sonic: photo("https://images.cybersport.ru/images/details-photo/plain/33/33cd2e962c7e001d7d8d27a13abf6e95.PNG@jpg"),
  Graviti: photo("https://csdb.gg/images/players/graviti.webp"),
  Kursy: photo("https://csdb.gg/images/players/kursy.webp"),
  MiQ: photo("https://csdb.gg/images/players/miq.webp"),
  Zesta: photo("https://csdb.gg/images/players/zesta.webp"),
  ROUX: photo("https://csdb.gg/images/players/roux.webp"),
  tikuak: photo("https://images.cybersport.ru/images/details-photo/plain/61/615087cc-09ab-43c7-bf7b-c21cde91c192.jpg@jpg"),
  asap: photo("https://images.cybersport.ru/images/details-photo/plain/31/31559799-4300-4e0d-a495-5182028b075c.jpg@jpg"),
  Noktse: photo("https://csdb.gg/images/players/noktse.webp"),
  zock: photo("https://csdb.gg/images/players/zock.webp"),
  cass1n: photo("https://files.bo3.gg/uploads/player/29661/image/webp-387cdb3996f254aba5868dd549f61dcc.webp"),
  MaiL09: photo("https://csdb.gg/images/players/mail09.webp"),
  forsyy: photo("https://csdb.gg/images/players/forsyy.webp"),
  podi: photo("https://csdb.gg/images/players/podi.webp"),
  Matheos: photo("https://csdb.gg/images/players/matheos.webp"),
  jocab: photo("https://csdb.gg/images/players/jocab.webp"),
  // Wave 22: WORLD_DB challengers and regional portraits (csdb.gg + bo3.gg player CDN).
  Prism: photo("https://files.bo3.gg/uploads/player/28381/image/webp-badd913983406a6e850a41ac10a39235.webp"),
  Qlocuu: photo("https://csdb.gg/images/players/qlocuu.webp"),
  Demho: photo("https://files.bo3.gg/uploads/player/30387/image/webp-9146c04cfbd1d6c166ab12aa3a4faa52.webp"),
  H4SAN4TOR: photo("https://images.cybersport.ru/images/details-photo/plain/64/64cece4a-c8b8-4aca-a8f7-a6b6652870f9.png"),
  sh1nejezzz: photo("https://files.bo3.gg/uploads/player/35818/image/webp-baec26c49bf95b1c635567cf6fbbe9ca.webp"),
  sowalio: photo("https://csdb.gg/images/players/sowalio.webp"),
  z1k4: photo("https://files.bo3.gg/uploads/player/39388/image/webp-b6a7e79e39f21d99d98568cef8c53d47.webp"),
  kye: photo("https://csdb.gg/images/players/kye.webp"),
  Ltz: photo("https://files.bo3.gg/uploads/player/38765/image/webp-9d960ed5facc0aadbad5b220abfc468a.webp"),
  zevy: photo("https://csdb.gg/images/players/zevy.webp"),
  Cozen: photo("https://files.bo3.gg/uploads/player/68418/image/webp-6a21297743035a4998a0ba9bc0b4879e.webp"),
  bexyz: photo("https://files.bo3.gg/uploads/player/83893/image/webp-3b076c542af29eeb4466865797d959ef.webp"),
  DarkMeister: photo("https://files.bo3.gg/uploads/player/84771/image/webp-0ce3e6a911bd29ff8c96ffa4687360fb.webp"),
  MagnumZ: photo("https://files.bo3.gg/uploads/player/29348/image/webp-1901a4bab947a2fcfe818e178e708395.webp"),
  fury5k: photo("https://images.cybersport.ru/images/details-photo/plain/18/1820f289-914f-414e-bdce-7304613bb0b7.png"),
  xenization: photo("https://files.bo3.gg/uploads/player/72633/image/webp-fb9fa486f34d3a90f54ba592e1579aec.webp"),
  sideffect: photo("https://files.bo3.gg/uploads/player/52643/image/webp-547f1abec1ac1a54ed787d6b1c88277c.webp"),
  QQLIGHTNING: photo("https://files.bo3.gg/uploads/player/74982/image/webp-4d7d087a64f5506a715ca27ed82ca8b0.webp"),
  "3gl": photo("https://files.bo3.gg/uploads/player/51897/image/webp-0feb06875e8a7aa3408a6c84547e5a8b.webp"),
  L1haNg: photo("https://csdb.gg/images/players/l1hang.webp"),
  st0m4k: photo("https://images.cybersport.ru/images/details-photo/plain/a5/a565ceac-eca9-47c3-bb21-2738378ae31f.png"),
  MoDo: photo("https://csdb.gg/images/players/modo.webp"),
  SHOCK: photo("https://csdb.gg/images/players/shock.webp"),
  history: photo("https://csdb.gg/images/players/history.webp"),
  HUASOPEEK: photo("https://csdb.gg/images/players/huasopeek.webp"),
  luchov: photo("https://csdb.gg/images/players/luchov.webp"),
  dav1deuS: photo("https://files.bo3.gg/uploads/player/25589/image/webp-70b6128ff2001c53b3f6780d86354f00.webp"),
  chayJESUS: photo("https://files.bo3.gg/uploads/player/53557/image/webp-d75b99fb67f82992f44a94254a8a4c19.webp"),
  AquaRS: photo("https://images.cybersport.ru/images/details-photo/plain/81/810f0d8d-96d7-4c78-97ab-6429858bef33.png"),
  reck: photo("https://csdb.gg/images/players/reck.webp"),
  flayy: photo("https://csdb.gg/images/players/flayy.webp"),
  kade0: photo("https://images.cybersport.ru/images/details-photo/plain/d8/d8b481164c98cc9ac1685a8c097f1b76.jpg@jpg"),
  yxngstxr: photo("https://csdb.gg/images/players/yxngstxr.webp"),
  lux: photo("https://csdb.gg/images/players/lux.webp"),
  // Wave 23: SILVER_DB divisions 6-10 core portraits (csdb.gg + Cybersport CS2 profiles).
  jkaem: photo("https://csdb.gg/images/players/jkaem.webp"),
  sense: photo("https://csdb.gg/images/players/sense.webp"),
  Xoma: photo("https://files.bo3.gg/uploads/player/26657/image/webp-e907371df70f0534017c4e11db4f0600.webp"),
  glowiing: photo("https://csdb.gg/images/players/glowiing.webp"),
  Peppzor: photo("https://csdb.gg/images/players/peppzor.webp"),
  Patti: photo("https://csdb.gg/images/players/patti.webp"),
  salazar: photo("https://csdb.gg/images/players/salazar.webp"),
  pr1metapz: photo("https://csdb.gg/images/players/pr1metapz.webp"),
  spardaus: photo("https://files.bo3.gg/uploads/player/34942/image/webp-d0156a5f79bccc9f107684e8aa4d4c7e.webp"),
  Adam9130: photo("https://files.bo3.gg/uploads/player/24713/image/webp-848eed843efe006d619ddda2c3466802.webp"),
  niki1: photo("https://files.bo3.gg/uploads/player/30111/image/webp-9a0475082f4527b425a264a5bdf371b8.webp"),
  kreaz: photo("https://csdb.gg/images/players/kreaz.webp"),
  grux: photo("https://files.bo3.gg/uploads/player/19986/image/webp-9e4c29949e08aefe7c815bd0c0c901eb.webp"),
  kzy: photo("https://images.cybersport.ru/images/details-photo/plain/af/af188a484e5de37e3eed7fde2438ece2.jpeg@jpg"),
  PANIX: photo("https://csdb.gg/images/players/panix.webp"),
  PALM1: photo("https://files.bo3.gg/uploads/player/27122/image/webp-9a91ebf08ee85be761b8483662e31ca9.webp"),
  Stev0se: photo("https://files.bo3.gg/uploads/player/30084/image/webp-33598650b3de0c6a31c54632eda2995e.webp"),
  Ro1f: photo("https://csdb.gg/images/players/ro1f.webp"),
  sugaR: photo("https://files.bo3.gg/uploads/player/30763/image/webp-dff81d96bea46fa5d2363cc872c2f196.webp"),
  fostar: photo("https://csdb.gg/images/players/fostar.webp"),
  SENSEi: photo("https://files.bo3.gg/uploads/player/26543/image/webp-b26b22806a613ac5b6dbfd166f7293bd.webp"),
  Porya: photo("https://csdb.gg/images/players/porya.webp"),
  lov1kus: photo("https://csdb.gg/images/players/lov1kus.webp"),
  xseveN: photo("https://csdb.gg/images/players/xseven.webp"),
  ZOREE: photo("https://csdb.gg/images/players/zoree.webp"),
  Furlan: photo("https://csdb.gg/images/players/furlan.webp"),
  gokushima: photo("https://csdb.gg/images/players/gokushima.webp"),
  // Wave 24: SILVER_DB and BRONZE_DB legends/pro portraits (csdb.gg + bo3.gg player CDN).
  vice: photo("https://csdb.gg/images/players/vice.webp"),
  Hiko: photo("https://csdb.gg/images/players/hiko.webp"),
  LETN1: photo("https://files.bo3.gg/uploads/player/17957/image/webp-a45079c16e845c99f0f8eb8997ba8a9e.webp"),
  WorldEdit: photo("https://images.cybersport.ru/images/details-photo/plain/2c/2ca01752-3103-4da2-9dd3-2db0ca0f98b4.jpg@jpg"),
  jR: photo("https://csdb.gg/images/players/jr.webp"),
  hooch: photo("https://images.cybersport.ru/images/details-photo/plain/d6/d625c1f5-3f10-41a0-a213-d76d8dc282c4.jpg@jpg"),
  waterfaLLZ: photo("https://csdb.gg/images/players/waterfallz.webp"),
  Kvik: photo("https://csdb.gg/images/players/kvik.webp"),
  Loord: photo("https://images.cybersport.ru/images/details-photo/plain/2c/2c4137bf80465798eaddedcdcfc9e381.jpg@jpg"),
  EspiranTo: photo("https://csdb.gg/images/players/espiranto.webp"),
  Jugi: photo("https://csdb.gg/images/players/jugi.webp"),
  suNny: photo("https://csdb.gg/images/players/sunny.webp"),
  zehn: photo("https://csdb.gg/images/players/zehn.webp"),
  pronax: photo("https://images.cybersport.ru/images/details-photo/plain/49/49d0b17c306b5024ab647517e1a98076.jpeg@jpg"),
  pesadelo: photo("https://csdb.gg/images/players/pesadelo.webp"),
  Reversive: photo("https://csdb.gg/images/players/reversive.webp"),
  pancc: photo("https://csdb.gg/images/players/pancc.webp"),
  WOOD7: photo("https://csdb.gg/images/players/wood7.webp"),
  JOTA: photo("https://csdb.gg/images/players/jota.webp"),
  nosraC: photo("https://csdb.gg/images/players/nosrac.webp"),
  MarKE: photo("https://csdb.gg/images/players/marke.webp"),
  consti: photo("https://files.bo3.gg/uploads/player/27456/image/webp-cbf8ad133a3bf2b36672b8f62039cc34.webp"),
  Infinite: photo("https://csdb.gg/images/players/infinite.webp"),
  Peeping: photo("https://csdb.gg/images/players/peeping.webp"),
  m1N1: photo("https://files.bo3.gg/uploads/player/31204/image/webp-a14840498ff2971afd2a6db5e939bb51.webp"),
  MistR: photo("https://csdb.gg/images/players/mistr.webp"),
  Mo: photo("https://images.cybersport.ru/images/details-photo/plain/5c/5c4cca4ed69f5d84b918fbef9e585bc8.PNG@jpg"),
  djay: photo("https://files.bo3.gg/uploads/player/23776/image/webp-59b22a7a5e0d208de497217d0b33cc66.webp"),
  SLIGHT: photo("https://csdb.gg/images/players/slight.webp"),
  Bwills: photo("https://images.cybersport.ru/images/details-photo/plain/a4/a42bda9f-a06a-42bf-95a1-cf40310757cb.png"),
  vsm: photo("https://csdb.gg/images/players/vsm.webp"),
  // Wave 24 gap: COLDavaa, Skywalker, Aapestt, ZELIN, BORKUM, DubsteP, Jremy,
  // Sergiz, znajder, Savage and qz have no verified public portrait yet;
  // FutCard fallback covers them until one is published.
  // Wave 25-28 gap: 58 requested nicknames have no verified public portrait yet,
  // so FutCard keeps rendering its silhouette fallback for them.
  // Wave 25: WORLD_DB remaining roster portraits (csdb.gg, Cybersport CS2 profiles and bo3.gg CDN).
  X1RON: photo("https://files.bo3.gg/uploads/player/28930/image/webp-8b2f52fd23ddc02e6d526a6ce157b4ad.webp"),
  Dant1k: photo("https://files.bo3.gg/uploads/player/28928/image/webp-9afbebb8d336b4fa1ec940ce3e636167.webp"),
  PokemoN: photo("https://files.bo3.gg/uploads/player/24776/image/webp-9e0726a2174fe6c7b228a4f9ac3ae3aa.webp"),
  shadiy: photo("https://files.bo3.gg/uploads/player/29280/image/webp-b00a9098cc7ac67fac268e713f60354f.webp"),
  rekonz: photo("https://files.bo3.gg/uploads/player/25026/image/webp-7d438f4ff3db3c9140f4333a770ec524.webp"),
  chelleos: photo("https://files.bo3.gg/uploads/player/21454/image/webp-1353bd3bd03ee59223bbe7062bef9b3d.webp"),
  SkulL: photo("https://files.bo3.gg/uploads/player/30197/image/webp-4d1807eba999d13054bbe00f99624fd1.webp"),
  foggers: photo("https://files.bo3.gg/uploads/player/33320/image/webp-36caa0fc2c2bf648874682faa5935bc2.webp"),
  Kras: photo("https://files.bo3.gg/uploads/player/51408/image/webp-86a40f9b858e270c292a2152a975352c.webp"),
  Crunchy: photo("https://files.bo3.gg/uploads/player/26983/image/webp-2f9821cdf1836352551afff143dc55a6.webp"),
  "7Kick": photo("https://files.bo3.gg/uploads/player/33637/image/webp-829996d61ca38fa7b37dfc06f9e173a5.webp"),
  apocdud: photo("https://files.bo3.gg/uploads/player/23764/image/webp-efe2a7927024e450acd7539131855f44.webp"),
  hazr: photo("https://csdb.gg/images/players/hazr.webp"),
  Forleks: photo("https://files.bo3.gg/uploads/player/34230/image/webp-96883b1c30d363cdb88f4845fc959f61.webp"),
  freshie: photo("https://csdb.gg/images/players/freshie.webp"),
  nicx: photo("https://csdb.gg/images/players/nicx.webp"),
  Grizz: photo("https://files.bo3.gg/uploads/player/50452/image/webp-576dddcf8b52fc3b26b12a7369c616e1.webp"),
  ogwizard: photo("https://files.bo3.gg/uploads/player/39251/image/webp-d668ffd404e5678309ee5b8c0c5370f1.webp"),
  Crisp: photo("https://files.bo3.gg/uploads/player/51094/image/webp-ed4cbf1b55812bbe892446a043260c29.webp"),
  Jared: photo("https://files.bo3.gg/uploads/player/74805/image/webp-a932ac97775b1fa730aebc79952e7d26.webp"),
  Wolffe: photo("https://files.bo3.gg/uploads/player/27387/image/webp-09f921e27c5e639988876dcf6811598f.webp"),
  stesso: photo("https://csdb.gg/images/players/stesso.webp"),
  doltn: photo("https://files.bo3.gg/uploads/player/28747/image/webp-e6b39ac6c4a2959f602de238c267f566.webp"),
  flixxy: photo("https://files.bo3.gg/uploads/player/31387/image/webp-1332195de124eddbe85a5f18828fd217.webp"),
  denz: photo("https://files.bo3.gg/uploads/player/73750/image/webp-4193129527cc543c8968ecd20315d9d5.webp"),
  // Wave 26: SILVER_DB remaining roster portraits (csdb.gg, Cybersport CS2 profiles and bo3.gg CDN).
  kiR: photo("https://files.bo3.gg/uploads/player/24717/image/webp-093c0f511bdc9e062efe1607cef9ac2e.webp"),
  HECTOz: photo("https://images.cybersport.ru/images/details-photo/plain/c1/c13312b098cab9dca11dcf4a0ad499ab.jpeg@jpg"),
  desty: photo("https://files.bo3.gg/uploads/player/29847/image/webp-e52d70f3ba42a4d186f9e1c002d7a2c1.webp"),
  jaydee: photo("https://files.bo3.gg/uploads/player/40639/image/webp-2c0de6a6ba7b1c439e86230cc902cc05.webp"),
  Kind0: photo("https://csdb.gg/images/players/kind0.webp"),
  VLDN: photo("https://csdb.gg/images/players/vldn.webp"),
  Jumpy: photo("https://files.bo3.gg/uploads/player/30422/image/webp-230fc06123f3f370d2c39063d1f55718.webp"),
  PerX: photo("https://csdb.gg/images/players/perx.webp"),
  FreeZe: photo("https://csdb.gg/images/players/freeze.webp"),
  PIZITUH: photo("https://files.bo3.gg/uploads/player/24566/image/webp-09221ca9bd534bf91424bc8d0a950fe4.webp"),
  Rytter: photo("https://images.cybersport.ru/images/details-photo/plain/d6/d6eeed045b6b3f000626d4decf3a47be.jpg@jpg"),
  Kevve: photo("https://files.bo3.gg/uploads/player/24239/image/webp-0da0b621a06a0f42a03e50c85a4d65c8.webp"),
  quix: photo("https://images.cybersport.ru/images/details-photo/plain/a5/a56895481c93b8bbcfefb8674abed1df.jpg@jpg"),
  // Wave 27: SILVER_DB tier-3 roster portraits (csdb.gg, Cybersport CS2 profiles and bo3.gg CDN).
  cronuss: photo("https://files.bo3.gg/uploads/player/49751/image/webp-db802cef4eb854d1c5bee788794aa657.webp"),
  fen2k: photo("https://files.bo3.gg/uploads/player/32659/image/webp-b47390b63ca83c14821b7e291c716e98.webp"),
  Kaide: photo("https://files.bo3.gg/uploads/player/35135/image/webp-009bb14441844186cc0797067cce6997.webp"),
  fenvicious: photo("https://files.bo3.gg/uploads/player/23241/image/webp-1ca69d5e684926c89e2589b758987585.webp"),
  juho: photo("https://csdb.gg/images/players/juho.webp"),
  KrizzeN: photo("https://csdb.gg/images/players/krizzen.webp"),
  Kamo: photo("https://files.bo3.gg/uploads/player/78777/image/webp-395a071cf7abee079ff64fa5e8b7db8e.webp"),
  EXUS: photo("https://images.cybersport.ru/images/details-photo/plain/ae/ae9e15e71aa02710a0df0b1a0632e5e3.png"),
  zaNNN: photo("https://files.bo3.gg/uploads/player/29289/image/webp-775fd0602265eefd6447d56f567f017b.webp"),
  jedqr: photo("https://csdb.gg/images/players/jedqr.webp"),
  AiyvaN: photo("https://files.bo3.gg/uploads/player/18731/image/webp-cf0f060bdb3e11dea61eebacfd107aea.webp"),
  pita: photo("https://files.bo3.gg/uploads/player/30627/image/webp-198df4060065fb659eeffabf463e8f51.webp"),
  Delpan: photo("https://images.cybersport.ru/images/details-photo/plain/87/874a11c2ccf476ea0cd054e7a9d58fbc.PNG@jpg"),
  sL1m3: photo("https://csdb.gg/images/players/sl1m3.webp"),
  kap1: photo("https://images.cybersport.ru/images/details-photo/plain/47/47d0cee886b450d892e2179709415db9.PNG@jpg"),
  emi: photo("https://csdb.gg/images/players/emi.webp"),
  Katalic: photo("https://files.bo3.gg/uploads/player/29225/image/webp-ea9f54e8dcb844a50349c06b50b37f94.webp"),
  flasi: photo("https://files.bo3.gg/uploads/player/35807/image/webp-c66658dd43475b6f887415094788d64c.webp"),
  // Wave 28: BRONZE_DB and regional roster portraits (csdb.gg, Cybersport CS2 profiles and bo3.gg CDN).
  zmb: photo("https://files.bo3.gg/uploads/player/30076/image/webp-d6b577dfc977dac041412b97a07a382a.webp"),
  ksloks: photo("https://csdb.gg/images/players/ksloks.webp"),
  card: photo("https://files.bo3.gg/uploads/player/28819/image/webp-53ee1be6603cf4b0ca2229946faef866.webp"),
  fozil: photo("https://images.cybersport.ru/images/details-photo/plain/07/07506079-f9a3-4144-805e-1b0d6a4f0dc6.png"),
  nekiz: photo("https://csdb.gg/images/players/nekiz.webp"),
  Twista: photo("https://files.bo3.gg/uploads/player/29796/image/webp-da9edb68d148d9f1ca21e8c06aecff19.webp"),
  SlaavaR: photo("https://files.bo3.gg/uploads/player/29796/image/webp-da9edb68d148d9f1ca21e8c06aecff19.webp"),
  gas: photo("https://files.bo3.gg/uploads/player/24437/image/webp-7767ad37ee59d8df72e8be8d79d6688e.webp"),
  Purely: photo("https://files.bo3.gg/uploads/player/30819/image/webp-86ab109b38f44427a162a0212e879d3c.webp"),
  Paranormal: photo("https://files.bo3.gg/uploads/player/53669/image/webp-8da855ecec0cba4a10aad0cbfc4d3457.webp"),
  soloooS: photo("https://files.bo3.gg/uploads/player/45377/image/webp-568a0b277cff525dee29741a1ebf21e3.webp"),
  Kamui: photo("https://files.bo3.gg/uploads/player/68417/image/webp-7fc3560b981283360fe412fed971c854.webp"),
  grizzly: photo("https://files.bo3.gg/uploads/player/82307/image/webp-5c96647a4bc8b7428bdecb63fc466137.webp"),
  chucky: photo("https://files.bo3.gg/uploads/player/30188/image/webp-d79e987c1abd04c1ff6f3dfb3bad7147.webp"),
  Psycho: photo("https://files.bo3.gg/uploads/player/24661/image/webp-dd5b99d46714d18343c475786b78f228.webp"),
  s4ltovsk1yy: photo("https://files.bo3.gg/uploads/player/35559/image/webp-ceb8ae760736dd545da28fd55f46190c.webp"),
  Smash: photo("https://files.bo3.gg/uploads/player/29085/image/webp-807a75f684beffb4e516b3b53390fcc0.webp"),
  tyr1k: photo("https://files.bo3.gg/uploads/player/78994/image/webp-74afd50cadae5e3547f55c9f8dde5557.webp"),
  eraa: photo("https://csdb.gg/images/players/eraa.webp"),
  zeRRoFIX: photo("https://csdb.gg/images/players/zerrofix.webp"),
  Dawy: photo("https://files.bo3.gg/uploads/player/40536/image/webp-e033d9e045893de521ace9161a1d85e8.webp"),
  emstar: photo("https://csdb.gg/images/players/emstar.webp"),
  souv: photo("https://files.bo3.gg/uploads/player/76497/image/webp-2ba4a205fda7a2f78deeb5543a629056.webp"),
  cyber: photo("https://files.bo3.gg/uploads/player/75626/image/webp-7563e5e7531f5a183317c455f9970d3e.webp"),
  XELLOW: photo("https://csdb.gg/images/players/xellow.webp"),
  ragga: photo("https://images.cybersport.ru/images/details-photo/plain/01/018c43ea-ccf9-4dbe-93ff-1401edf3f70d.png"),
  lugseN: photo("https://files.bo3.gg/uploads/player/36518/image/webp-4141761ab28e82ae9f98098486dd1fb2.webp"),
  scolleN: photo("https://files.bo3.gg/uploads/player/36987/image/webp-3eecd30fb64198052dc35c0d99b0ba57.webp"),
  SHiNE: photo("https://csdb.gg/images/players/shine.webp"),
  Junyme: photo("https://files.bo3.gg/uploads/player/51721/image/webp-8c9da5a0aed72bd28d684c7922f24ec8.webp"),
  hitori: photo("https://files.bo3.gg/uploads/player/48725/image/webp-8ce54abc111bef64fc50d1fc39486ef0.webp"),
  // Wave 29-32 gap: 101 requested nicknames have no verified public portrait yet;
  // FutCard keeps rendering its role-themed operator silhouette fallback for them.
  // Wave 29: WORLD_DB remaining club portraits (csdb.gg and bo3.gg player CDN).
  Mechanical: photo("https://files.bo3.gg/uploads/player/31568/image/webp-66e9dbc9b55f289b7e11bc1b8fe5c07b.webp"),
  "74LOR": photo("https://files.bo3.gg/uploads/player/51047/image/webp-4a17d4db2dbf8495c8b8e1bb4173e333.webp"),
  miwo: photo("https://csdb.gg/images/players/miwo.webp"),
  // Wave 30: WORLD_DB and SILVER_DB Americas/EU portraits (csdb.gg and bo3.gg player CDN).
  Jachro: photo("https://files.bo3.gg/uploads/player/31744/image/webp-a0bb2ff7e9bf22c66150d437dddc6c91.webp"),
  Krs7N: photo("https://files.bo3.gg/uploads/player/28460/image/webp-c4ace5cafb5681761efb6a14cc688f4c.webp"),
  // Wave 31: SILVER_DB remaining club portraits (csdb.gg and bo3.gg player CDN).
  B\u00E5\u00E5ten: photo("https://files.bo3.gg/uploads/player/19022/image/webp-51420fca3abb276678866c7ca113a0cd.webp"),
  DGL: photo("https://csdb.gg/images/players/dgl.webp"),
  M1KA: photo("https://files.bo3.gg/uploads/player/37613/image/webp-49528d5df7924fa035b1be56c128d733.webp"),
  XCR: photo("https://files.bo3.gg/uploads/player/35989/image/webp-f9f578834151bddae0ac606c01f04a23.webp"),
  Viggo: photo("https://csdb.gg/images/players/viggo.webp"),
  // Wave 32: SILVER_DB and BRONZE_DB final cleanup portraits (csdb.gg and bo3.gg player CDN).
  spirit: photo("https://files.bo3.gg/uploads/player/31663/image/webp-89abf3ea40183c5c82d381f27e75a44a.webp"),
  mds: photo("https://csdb.gg/images/players/mds.webp"),
  Fierce: photo("https://files.bo3.gg/uploads/player/29868/image/webp-b7bbeb7a1a24ee34a43b76f66fad1e2f.webp"),
  // Bob (EYEBALLERS), Pley and 4ever have no verified public portrait yet;
  // FutCard's built-in silhouette fallback covers them until one is available.
  // Local 300x400 portraits saved under public/players (see CREDITS.md).
  dex: photo("/players/dex.webp"),
  discoStar: photo("/players/discostar.webp"),
  doc: photo("/players/doc.webp"),
  Dragon: photo("/players/dragon.webp"),
  Dytor: photo("/players/dytor.webp"),
  Easy: photo("/players/easy.webp"),
  efire: photo("/players/efire.webp"),
  FASHR: photo("/players/fashr.webp"),
  FAZERY: photo("/players/fazery.webp"),
  flying: photo("/players/flying.webp"),
  fREQ: photo("/players/freq.webp"),
  HENU: photo("/players/henu.webp"),
  honda: photo("/players/honda.webp"),
  HS: photo("/players/hs.webp"),
  Icarus: photo("/players/icarus.webp"),
  IceBerg: photo("/players/iceberg.webp"),
  jnt: photo("/players/jnt.webp"),
  Joey: photo("/players/joey.webp"),
  jresy: photo("/players/jresy.webp"),
  KENSI: photo("/players/kensi.webp"),
  kodak: photo("/players/kodak.webp"),
  kroK: photo("/players/krok.webp"),
  Kunai: photo("/players/kunai.webp"),
  KWERTZZ: photo("/players/kwertzz.webp"),
  laser: photo("/players/laser.webp"),
  Leakz: photo("/players/leakz.webp"),
  leo_drk: photo("/players/leo-drk.webp"),
  M1key: photo("/players/m1key.webp"),
  maaryy: photo("/players/maaryy.webp"),
  MahaR: photo("/players/mahar.webp"),
  Marek: photo("/players/marek.webp"),
  matios: photo("/players/matios.webp"),
  maxster: photo("/players/maxster.webp"),
  MiGHTYMAX: photo("/players/mightymax.webp"),
  mirbit: photo("/players/mirbit.webp"),
  mizu: photo("/players/mizu.webp"),
  mlhzin: photo("/players/mlhzin.webp"),
  Mokuj1n: photo("/players/mokuj1n.webp"),
  Mol011: photo("/players/mol011.webp"),
  MoriiSko: photo("/players/moriisko.webp"),
  n1cks: photo("/players/n1cks.webp"),
  Nami: photo("/players/nami.webp"),
  NaToSaphiX: photo("/players/natosaphix.webp"),
  nbqq: photo("/players/nbqq.webp"),
  nEMANHA: photo("/players/nemanha.webp"),
  Nexius: photo("/players/nexius.webp"),
  NickyB: photo("/players/nickyb.webp"),
  Nifty: photo("/players/nifty.webp"),
  Nikodeon: photo("/players/nikodeon.webp"),
  nyezin: photo("/players/nyezin.webp"),
  Pechyn: photo("/players/pechyn.webp"),
  Pepo: photo("/players/pepo.webp"),
  phr: photo("/players/phr.webp"),
  PKL: photo("/players/pkl.webp"),
  poizon: photo("/players/poizon.webp"),
  r3salt: photo("/players/r3salt.webp"),
  rage: photo("/players/rage.webp"),
  REDSTAR: photo("/players/redstar.webp"),
  RICIOLI: photo("/players/ricioli.webp"),
  righi: photo("/players/righi.webp"),
  "s-chilla": photo("/players/s-chilla.webp"),
  S0tF1k: photo("/players/s0tf1k.webp"),
  s0und: photo("/players/s0und.webp"),
  Shr: photo("/players/shr.webp"),
  SIXER: photo("/players/sixer.webp"),
  Skejs: photo("/players/skejs.webp"),
  sstiNiX: photo("/players/sstinix.webp"),
  swicher: photo("/players/swicher.webp"),
  xand: photo("/players/xand.webp"),
  Xeppaa: photo("/players/xeppaa.webp"),
  yepz: photo("/players/yepz.webp"),
  yvro: photo("/players/yvro.webp"),
  zecco: photo("/players/zecco.webp"),
  zewts: photo("/players/zewts.webp"),
  // Wave 20: remaining catalog players — verified Liquipedia, Drop Guide and HLTV portraits.
  "1962": photo("/portraits/liquipedia/1962-pgl-antwerp-2022-americas-rmr.jpg"),
  R4DYX: photo("/portraits/liquipedia/r4dyx-at-stake-pulse-beat-ii.jpg"),
  puuha: photo("/portraits/liquipedia/puuha-at-stake-pulse-beat-ii.jpg"),
  "2high": photo("/portraits/liquipedia/2high-at-stake-ranked-episode-6.jpg"),
  Sn0w: photo("/portraits/liquipedia/sn0w-at-stake-ranked-episode-6.jpg"),
  shield: photo("/portraits/liquipedia/lll-shield-2021.png"),
  fNk: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2F2lklsEB7fzk5cLMC_xF4YY.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3De5a4a53e870f437badf628ba270856dd&w=400&output=webp"),
  NEUZ: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FcvLbvbsmBjGJ5b9JFBcrR5.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Dab105ecbfca77cafcffd740aad81543b&w=400&output=webp"),
  clouden: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2Fdq5QcM6uiF-UpTyXF0LxQU.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Dca440e1392fc25b0be916263c90d542b&w=400&output=webp"),
  Kiryasoo: photo("/portraits/liquipedia/kiryasoo-at-landalan-3.jpg"),
  D0nii: photo("/portraits/liquipedia/d0nii-at-dach-cs-masters-season-6-finals.jpg"),
  Wonderzce: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FFED28cYfvV2CznGkbbzadA.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Dc0d9a2fe71e94cec6c162f4dff619823&w=400&output=webp"),
  frontales: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2Fk9D-EiGZ2pzpu0DpZnSmLq.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Db0b47052f9a815ddf4eb798088e9ff45&w=400&output=webp"),
  dwushka: photo("/portraits/liquipedia/dwushka-at-stake-pulse-beat-i.jpg"),
  detr0ittJ: photo("/portraits/liquipedia/galorys-detr0ittj-2024.png"),
  gbb: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2Fwalw1qWxh-Wu7q9dnSMK_J.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D7a3f8e1220395f59c1099aed1e169066&w=400&output=webp"),
  gafolo: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FBYP8SIfnyFjTNTP-QN5SUC.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D103caa7a4f8bbfa406c556a31b0002ca&w=400&output=webp"),
  maxxkor: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FPgr4-l5m73VNEcZhjBvcAU.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Df62376ace851f4f0db4d1ae058b7fc80&w=400&output=webp"),
  koala: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2Fbg5GtWQdwBrAz-r1_T_ijj.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D4f282a947abaf7d2a671e0874bd39d5d&w=400&output=webp"),
  rdnzao: photo("/portraits/liquipedia/rdnzao-at-esports-world-cup-2026-lcq.jpg"),
  onic: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2F7qTCTgVZSUENDBzOQsQ6Qt.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Dec17241ff1c7d99511d237df065b58ee&w=400&output=webp"),
  mhN1: photo("/portraits/liquipedia/infinite-mhn1-2025.png"),
  Misfit: photo("/portraits/liquipedia/misfit-at-dbe-2024.jpg"),
  yksjupe: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FKexgXnLTVRx3ddG5crNsEI.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Db63b88e2a1591308b088891a3a47f63f&w=400&output=webp"),
  mo0N: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2F6er02815fzpmeQ8Gmrjoxl.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D9cc2109016cae6fee70d3bb1d6aa7510&w=400&output=webp"),
  kAlash: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FTl0OCC5H1hiN9zHA6UIKsy.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D5daf7d742a227b98b97748f227b72019&w=400&output=webp"),
  MaSvAl: photo("/portraits/liquipedia/masval-at-pgl-astana-2026.jpg"),
  tENZY: photo("/portraits/liquipedia/tenzy-at-pgl-astana-2026.jpg"),
  Vert: photo("/portraits/liquipedia/vert-at-landalan-3.jpg"),
  Skrimo: photo("/portraits/liquipedia/skrimo-at-roman-imperium-cup-vii.jpg"),
  dezt: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FVk7xEOz1VgYvilHtxcUSG_.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D27d2a98d6c42ea913fa895036a099fdc&w=400&output=webp"),
  zodi: photo("/portraits/liquipedia/zodi-at-esl-premiership-autumn-2023.jpg"),
  "The eLiVe": photo("/portraits/liquipedia/sampi-the-elive-2023.png"),
  zur1s: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FDzxl8dbb2XG-DK0JmM7DqJ.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D3c78fa81beb05b09419e44c1eaf92891&w=400&output=webp"),
  system: photo("/portraits/liquipedia/enterprise-system-2023.png"),
  Brooxsy: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FMugMpXkcRH3cHxxkLOv54-.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D9ebc6414dc846c31ba672bc38e69b813&w=400&output=webp"),
  f4stzin: photo("/portraits/liquipedia/f4stzin-pgl-antwerp-2022-americas-rmr.jpg"),
  souz4h: photo("/portraits/liquipedia/case-esports-souz4h-2023.png"),
  P3R3IIRA: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2F2qou1D2r1w72qzlYLhVjAt.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D9468049425bff4b43687ca7018fe9cad&w=400&output=webp"),
  seabraez: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2F1w23x2NWeqDM8jlA7dajF5.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D6d0c91629169eff17c1ac90b322e8895&w=400&output=webp"),
  DDias: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2F6GfiJMB5dRBRLoe3uYtBRd.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D965a3241ef1734ae865dc5df50a9f4bd&w=400&output=webp"),
  Jayy2s: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2Fx7dv4Q_WzNHL4geR0nrd1O.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D67a36dc44b648dbfb519ecb9e76463ab&w=400&output=webp"),
  renatoohaxx: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FiAHZEQ0zG50DeyPcsZ3w7J.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D366fa42df0dc1bfbe2c721bf34eab91d&w=400&output=webp"),
  rafaxF: photo("/portraits/liquipedia/rafaxf-at-roman-imperium-cup-iii.jpg"),
  rilax: photo("/portraits/liquipedia/rilax-at-iem-rio-major-2022-eu-rmr.png"),
  ritchiEE: photo("/portraits/liquipedia/ritchiee-at-la-coupe-2022-3.jpg"),
  ottob: photo("/portraits/liquipedia/ottob-at-journey-autumn-2026.jpg"),
  BORKUM: photo("/portraits/liquipedia/borkum-at-extremesland-2019.jpg"),
  DubsteP: photo("/portraits/liquipedia/dubstep-at-the-vct-2023-lockin-sao-paulo.jpg"),
  TjP: photo("/portraits/liquipedia/tjp-at-iem-cologne-2026.jpg"),
  bsover: photo("/portraits/liquipedia/bsover-at-stake-pulse-beat-i.jpg"),
  Rack: photo("/portraits/liquipedia/rack-at-stake-pulse-beat-i.jpg"),
  p1ke: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2F5xrCTDYpdXrAySmbD3k0Df.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Dc457902e9ef0de58ddb4a9bcebc1fc80&w=400&output=webp"),
  Wonder: photo("/portraits/liquipedia/wonder-at-stake-pulse-beat-i.jpg"),
  faydett: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2Fvf0GguWGr8Yd3EeBTIjxk5.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D00a30dcfd23071af15b1ac1d9e63ec42&w=400&output=webp"),
  mag1k3Y: photo("/portraits/liquipedia/mag1k3y-at-stake-ranked-episode-1.jpg"),
  Alkaren: photo("/portraits/liquipedia/alkaren-at-esports-world-cup-2025.jpg"),
  DSSj: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2F_MsfmhLfIacGO9BHv8Dfp3.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D7c3e7ef68c5447a656aa2a5e41677745&w=400&output=webp"),
  kumao: photo("/portraits/liquipedia/kumao-2025.jpg"),
  p3kko: photo("/portraits/liquipedia/p3kko-at-journey-autumn-2026.jpg"),
  Alxc: photo("/portraits/liquipedia/alxc-at-journey-autumn-2026.jpg"),
  "8Juho8": photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FGWmdBKTdPlzMPYJXL3E7W1.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Dc922b1da4a68a387309e649a214dad6e&w=400&output=webp"),
  YumsaN: photo("/portraits/liquipedia/yumsan-forze-reload-2026.png"),
  KusMe: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FU3ghLU19TdBpaMNp9hmYuQ.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D5bcdcebc344e620aa87135b790347ef2&w=400&output=webp"),
  HeCkBNk: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2Fz60rFYP3ppwpltUtRsOtfF.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Dd485a09a2e063178ceb1a5f32726a86a&w=400&output=webp"),
  Pipw: photo("/portraits/liquipedia/pipw-sep-2025-playerphoto.png"),
  Crazy_Gamer: photo("/portraits/liquipedia/gods-reign-crazy-gamer-2023.png"),
  f1redup: photo("/portraits/liquipedia/f1redup-skyesports-grand-slam-2024.jpg"),
  Ph1NNN: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FqQ0tMKLTuxjnKBsgHTBG_-.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D9082689823a1c173c430903919950651&w=400&output=webp"),
  fanatyk: photo("/portraits/liquipedia/fanatyk-sep-2024-playerphoto.png"),
  Frontsiderr: photo("/portraits/liquipedia/frontsiderr-sep-2024-playerphoto.png"),
  suonko: photo("/portraits/liquipedia/suonko-sep-2024-playerphoto.png"),
  lunAtic: photo("/portraits/liquipedia/lunatic-at-stake-ranked-episode-3.jpg"),
  Bielany: photo("/portraits/liquipedia/b1elany-at-stake-pulse-beat-i.jpg"),
  kuben: photo("/portraits/liquipedia/kuben-at-stake-pulse-beat-ii.jpg"),
  Frazehh: photo("/portraits/liquipedia/frazehh-fraser-sollom-epic-lan-26.jpg"),
  Extinct: photo("/portraits/liquipedia/extinct-at-stake-pulse-beat-i.jpg"),
  Tadpole: photo("/portraits/liquipedia/tadpole-itb-2022.jpg"),
  noleN: photo("/portraits/liquipedia/nolen-2026.jpg"),
  arvid: photo("/portraits/liquipedia/arvid-dreamhack-winter-2019.jpg"),
  oopee: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2F2pZZqmfwwKz6_xvh4JVRNS.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D312eb173ce34440036948c15cc5fc826&w=400&output=webp"),
  Brillo: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2F2qXGCnK2WztL_IwRj6lFt-.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D5ef99d2f00df9dd9b09a90001290b247&w=400&output=webp"),
  Rezst: photo("/portraits/liquipedia/lll-rezst-2021.png"),
  teme: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2Fm4P5XHkWwfhrZb0FSLbwEp.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Dee367a2542a0c33f0ea725248f937017&w=400&output=webp"),
  millert: photo("/portraits/liquipedia/millert-at-elisa-open-suomi-s7.jpg"),
  Schwarz: photo("/portraits/liquipedia/schwarz-at-elisa-nordic-championship-2025.jpg"),
  iDk: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FFZcjHMNaGm8q8cGdmK0n3W.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D22ab448487b45096b97552f18f1dc09a&w=400&output=webp"),
  Leomonster: photo("/portraits/liquipedia/leomonster-at-roman-imperium-cup-viii.jpg"),
  realz1n: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2Fm2tykqKc-nEaoqythvewWa.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D88dd11ce3f4066ac9b5017e60f7a44c9&w=400&output=webp"),
  supLexN1: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2Fo9D2UccCzNYGSQLsfyGkJr.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Dca1914e6d782514fc90ade9ac06c142e&w=400&output=webp"),
  w1: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2F6-rL1K-1P5uvu_6p92YZoR.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Db9dea2524db546e6333223ce9e362cb3&w=400&output=webp"),
  zews: photo("/portraits/liquipedia/zews-at-esl-pro-league-s19.jpg"),
  znajder: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fgallerypicture%2FHrOdngBudnsOMwMA1DnP3U.jpg%3Fbg%3D3e4c54%26h%3D200%26ixlib%3Djava-2.1.0%26rect%3D993%252C0%252C3424%252C3424%26w%3D200%26s%3Def09ce11fc5f4df3b6c155e34f185327&w=400&output=webp"),
  n0te: photo("/portraits/liquipedia/n0te-at-stake-ranked-episode-3.jpg"),
  Mann3n: photo("/portraits/liquipedia/coalesce-mann3n-2022.png"),
  Juhob: photo("/portraits/liquipedia/juho-at-elisa-masters-espoo-2024.jpg"),
  "3ippoch": photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2F6pFNm9gFFm5Vpv3-oHwMhJ.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Df652b53093ecc2e6d75e2b913b3523b8&w=400&output=webp"),
  Rita: photo("/portraits/liquipedia/rita-at-wesg-2016-chn.jpg"),
  prom1se: photo("/portraits/liquipedia/jewelry-at-wesg-2016-chn.jpg"),
  Sa1nTy: photo("/portraits/liquipedia/sa1nty-sep-2025-playerphoto.png"),
  Tree: photo("/portraits/liquipedia/tree-at-esl-premiership-autumn-2023.jpg"),
  Goody: photo("/portraits/liquipedia/goody-at-la-coupe-2023.jpg"),
  rud: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FK37GZgnDP_FvXb9zSQjyno.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D3e9244a4a7445ad2296dc31453b1073c&w=400&output=webp"),
  H1te: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FQR5kchgruSSuA-ighu_z0E.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D2be197a6bc2058ac4ac44e288ea2a81d&w=400&output=webp"),
  dekz: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FrDA5I_MkfVTejEyBadGozQ.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Dbd5d3a83caefc1505a0c05b270c2e628&w=400&output=webp"),
  Re1GN: photo("/portraits/liquipedia/re1gn-at-landalan-3.jpg"),
  SaVage: photo("/portraits/liquipedia/savage-at-antwerp-major-2022-apac-rmr.jpg"),
  Noobster: photo("/portraits/liquipedia/noobster-at-extremesland-2019.jpg"),
  aelor: photo("/portraits/liquipedia/aelor-rowan8.jpg"),
  ben1337: photo("/portraits/liquipedia/ben1337-at-esl-challenger-melbourne-2024.jpg"),
  viz: photo("/portraits/liquipedia/viz-pgl-antwerp-2022-americas-rmr.jpg"),
  Grave: photo("/portraits/liquipedia/grave-take-flyte-2024.png"),
  cbass: photo("/portraits/liquipedia/cbass-chicken-coop.png"),
  Seb: photo("/portraits/liquipedia/seb-team-singularity.png"),
  Snakes: photo("/portraits/liquipedia/snakes-fragadelphia.jpg"),
  Fadey: photo("/portraits/liquipedia/fadey-at-dreamhack-open-winter-2018.jpg"),
  wilj: photo("/portraits/liquipedia/bravado-wilj-2023.png"),
  bLazE: photo("/portraits/liquipedia/blaze-atk-new.jpg"),
  Doru: photo("/portraits/liquipedia/doru-at-esl-challenger-katowice-2023.jpg"),
  ptr: photo("/portraits/liquipedia/ptr-iem-cologne-2021.jpg"),
  bokor: photo("/portraits/liquipedia/bokor-mar-2024-playerphoto.png"),
  s1non: photo("/portraits/liquipedia/s1non-mar-2024-playerphoto.png"),
  LyttleZ: photo("/portraits/liquipedia/lyttlez-mar-2024-playerphoto.png"),
  REGIANE: photo("/portraits/liquipedia/mibr-female-regiane-2023.png"),
  remix: photo("/portraits/liquipedia/remix-at-cbcs-season-2.jpg"),
  drg: photo("/portraits/liquipedia/drg-at-esl-pro-league-19.jpg"),
  dok: photo("/portraits/liquipedia/dok-at-phygital-games-6.jpg"),
  ALLE: photo("/portraits/liquipedia/alle-pgl-antwerp-2022-americas-rmr.jpg"),
  caike: photo("/portraits/liquipedia/caikett-at-esl-brasil-premier-league-finals-s1.jpg"),
  v$m: photo("/portraits/liquipedia/v-m-at-iem-atlanta-2026.jpg"),
  SeveN89: photo("/portraits/liquipedia/seven89-at-1xesport-csgo-challenge-2020.jpg"),
  RoLEX: photo("/portraits/liquipedia/rolex-at-fpsthailand-csgo-pro-league-season-6.jpg"),
  MAIROLLS: photo("/portraits/liquipedia/mairolls-at-asia-minor-championship-berlin-2019.jpg"),
  Geniuss: photo("/portraits/liquipedia/geniuss-at-extremesland-2018.jpg"),
  Olivia: photo("/portraits/liquipedia/olivia-berlin-minors-2019.jpg"),
  tutu: photo("/portraits/liquipedia/tutu-at-perfect-world-cs-challenge-series-2-on-november-7-2025.jpg"),
  "2X2X": photo("/portraits/liquipedia/2x2x-at-xse-pro-league-2023.jpg"),
  risk: photo("/portraits/liquipedia/r1sk-at-xse-pro-league-s2.jpg"),
  B1NGO: photo("/portraits/liquipedia/b1ngo-at-esl-challenger-at-dreamhack-melbourne-2022-jpg.jpg"),
  FIOURN: photo("/portraits/liquipedia/equal-epicenter-2019.jpg"),
  SPine: photo("/portraits/liquipedia/morningstar-spine.jpg"),
  Cate: photo("/portraits/liquipedia/cate-at-cs-go-super-league-2017-spring.jpg"),
  lan: photo("/portraits/liquipedia/lan-at-xse-pro-league-s2.jpg"),
  Roninbaby: photo("/portraits/liquipedia/roninbaby-as-shpl-s-player.jpg"),
  twy: photo("/portraits/liquipedia/twy-as-shpl-s-player.jpg"),
  "0i": photo("/portraits/liquipedia/0i-at-wesg-2016-chn.jpg"),
  DeStRoYeR: photo("/portraits/liquipedia/destroyer-epicenter-2019.jpg"),
  Viva: photo("/portraits/liquipedia/viva-berlin-minors-2019.jpg"),
  void: photo("/portraits/liquipedia/void-at-extremesland-2019.jpg"),
  BRACE: photo("/portraits/liquipedia/brace-at-skyesports-grand-slam-2024.jpg"),
  pz: photo("/portraits/liquipedia/pz-at-skyesports-grand-slam-2024.jpg"),
  yourwombat: photo("/portraits/liquipedia/yourwombat-at-skyesports-grand-slam-2024.jpg"),
  AE: photo("/portraits/liquipedia/ae-at-xse-pro-league-s2.jpg"),
  "18yM": photo("/portraits/liquipedia/18ym.jpg"),
  xiaosaGe: photo("/portraits/liquipedia/xiaosage-at-iem-chengdu-2024.jpg"),
  Kingfisher: photo("/portraits/liquipedia/kingfisher-at-antwerp-major-2022-apac-rmr.jpg"),
  prakM: photo("/portraits/liquipedia/prakm-acl-melbourne-2015.jpg"),
  tom1jed: photo("/portraits/liquipedia/tom1jed-at-esl-pro-league-s24.jpg"),
  guty: photo("/portraits/liquipedia/guty-at-esl-pro-league-s24.jpg"),
  CutzMeretz: photo("/portraits/liquipedia/cutzmeretz-meta-gaming.png"),
  peqexino: photo("/portraits/liquipedia/peqexino-2025-playerphoto.png"),
  LEEROY: photo("/portraits/liquipedia/leeroy-aorus-league.jpg"),
  fara: photo("/portraits/liquipedia/fara-clutch-la-league-2019.jpg"),
  lenci: photo("/portraits/liquipedia/boca-juniors-gaming-lenci-2023.png"),
  BK1: photo("/portraits/liquipedia/bk1-2025-playerphoto.png"),
  pavv: photo("/portraits/liquipedia/boca-juniors-gaming-pavv-2023.png"),
  delboNi: photo("/portraits/liquipedia/delboni-pgl-antwerp-2022-americas-rmr.jpg"),
  KAOS: photo("/portraits/liquipedia/kaos-pgl-antwerp-2022-americas-rmr.jpg"),
  brn: photo("/portraits/liquipedia/brn-at-pgl-masters-bucharest-2025.jpg"),
  hoolig4n: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FsrCK5IU4sKBg2lj353mQhm.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Dc3834824d1e02fc462951218a5aeb929&w=400&output=webp"),
  "nut nut": photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/nut-nut-768.webp"),
  VILBy: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FJKe43GVvuEUgn6_OBNhoVN.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Ddfc128339dbdb7f9eec3b221926114df&w=400&output=webp"),
  eSx: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FoXZ2D2zKkcezKeXk13mXJP.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D3c312cfcfb1d3f91d2fc24721be7c25e&w=400&output=webp"),
  Hrdina: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FUPyyHXGqltDPJYlwjSS36R.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Dbc98620804b60c51efb30e1b6318ef7c&w=400&output=webp"),
  rhittacrit: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FmEqvKZy_4onaR_Ge_HBCmY.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Dcf52657d1744b71b4ecdead74e8c561d&w=400&output=webp"),
  chengking: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2Fl2ompW-0EXW_3HP_H5lZA5.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D4d04ffc88a0e3a74764f879960dffde5&w=400&output=webp"),
  h0kz: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FJLrAc-CoKhvMIq_dSFxhvY.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Dff2d60d3d40865e682c750db2a0a736e&w=400&output=webp"),
  Villeboe: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2F8wn1HwQsNQUj7PC0wCKVsc.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3De7856f7ffefbca45cd462ad81d12a140&w=400&output=webp"),
  Markz: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2Fd4k48g5G-u6E5nzpXUfhTs.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D0f3b297da6e685fb251dc0e9b5a4ac7e&w=400&output=webp"),
  Thom: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2F-Cu0vmvPVdMjgPJQGFvfgr.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D09e935f57131289847c96fcf6f88cd06&w=400&output=webp"),
  Botman: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FD-6cLOZ5xWfti-nglWTo17.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Dc1e8457e1c9483da7c3d6ae405da1093&w=400&output=webp"),
  c0mplex: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FCmwrhFQ16-d-hqr4XS_Pfc.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D88ffbf289434a587f50e4bf0c9300c42&w=400&output=webp"),
  chucker: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2F98ZIhpDm4YrwnwIMgLlimH.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D897a98407ecdac933e87c165879af3fb&w=400&output=webp"),
  n0tice: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FeN0-s2P56C2aJ2BdjXAUf5.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Dd6dbc384c2395465d1c813380368f728&w=400&output=webp"),
  icyvl0ne: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FZToHpJCifLIHJWRnrLmnZi.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3De637d2cc8ff064bcf03e1e5bf974be22&w=400&output=webp"),
  beyaz: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fgallerypicture%2FjZUda2NJDJWxaKDxRu2KRH.jpg%3Fbg%3D3e4c54%26h%3D200%26ixlib%3Djava-2.1.0%26rect%3D414%252C105%252C395%252C395%26w%3D200%26s%3Dadcb7675b8f2b032cd9bc42b61010d98&w=400&output=webp"),
  Stark: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fgallerypicture%2FBMmNKKmanILDdrGcKekDJz.jpg%3Fbg%3D3e4c54%26h%3D200%26ixlib%3Djava-2.1.0%26rect%3D88%252C155%252C587%252C587%26w%3D200%26s%3D08348cd717449694bd2cafe1c40f11ca&w=400&output=webp"),
  Showk: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2F5pj9rCCGsnjYXxJ58kdQym.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D72611d78b4e337b110bab196658e88db&w=400&output=webp"),
  redzed: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FhQ7qrcQ_piy8IxXxLjpia4.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D264f14094808cd4522f956825be34116&w=400&output=webp"),
  Osku: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fgallerypicture%2Fqfmtpdh1Pivag3WD8G5pRF.jpg%3Fbg%3D3e4c54%26h%3D200%26ixlib%3Djava-2.1.0%26rect%3D792%252C0%252C3444%252C3444%26w%3D200%26s%3D7eecbc06c45ce83971a3636c89d00217&w=400&output=webp"),
  CycloneF: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2F3H2Oh5C-VrFyMgzpo1vCbr.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D59276af0256a417423fb27c131ef4d20&w=400&output=webp"),
  DEFAULTER: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2F2UtJ2GdS1SndtCm7sbd2I9.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D5b97828555904e82007d2d001c39e3c1&w=400&output=webp"),
  Char: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fgallerypicture%2FeaFvXEANaKBt1hU0D1zm5i.jpg%3Fbg%3D3e4c54%26h%3D200%26ixlib%3Djava-2.1.0%26rect%3D620%252C318%252C521%252C521%26w%3D200%26s%3De71199eb4925090980595db992d72b7d&w=400&output=webp"),
  AntyVirus: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FkUOMJ1YKwFfxAMtsJaoKsh.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D044081e3862fdbb8b6271e23de7f95ab&w=400&output=webp"),
  azizz: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FE496k93arBlqO_Q4-oghJD.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D8b75697b2a6f5b65a99a1299119a60be&w=400&output=webp"),
  Zulu: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FO19udYQznWFtVa0idzZE_8.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Da546f6823a537567b89ba8e2c7ee2352&w=400&output=webp"),
  esor: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2Fnge2BXlVfrYCU-G_-7kwEr.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Dc781355a2b9dc139d97486e348bd397c&w=400&output=webp"),
  japE: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FmC0HqzYSlNmeUrJq9wqoll.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Da884c9cd85d4e91d9398c4a3af0fa8b6&w=400&output=webp"),
  marTineZ: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2Fs7WG41XlX0TeB2rTe__5nC.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Dfc662ac1559cd41586e7f68cd7f99f9a&w=400&output=webp"),
  joeski: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FUQBkAGDt4pMBfT3a_d1yN1.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D850fe1156c1397b9d863aa44b5f8b15d&w=400&output=webp"),
  nardes: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FiljpAOPObTBgvvePJVMFoh.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D4816ec9914cfb204355108dbae950856&w=400&output=webp"),
  z0mb1e: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2Fzl0tBo-ehJ3rZI9i0jTLSU.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Dbdc0e07caa2b97d4db48df108a100238&w=400&output=webp"),
  febreeze: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FIJlOVeNyyCAGeVr62I2kFc.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D1c87099a75022e91828ba5dea9468393&w=400&output=webp"),
  f4st: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FTyxIZjJj1BUC8P-4AsrDT7.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D8e7995efa29d57e4a743cfacdc013649&w=400&output=webp"),
  bruninho: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2F5nHOQTuq0Z4im6IzoE_cKc.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D55777f2ca97c19c0c6d2f231420609fa&w=400&output=webp"),
  ANSG1: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FwY5YIzxtr4SgPS35fNsD3m.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Da258eedb65898541cb6f4de25e1bbd8e&w=400&output=webp"),
  L1seYoung: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FA-_SnatqJn-c7m8RZydmw3.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D2d09cb3af6668d9705e270a65c5c523d&w=400&output=webp"),
  tamefear: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FGmZfyib9_5XUt4oTVCETMJ.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D989659c24ac2664be4d122d8f2d1a70c&w=400&output=webp"),
  sh1geo: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2F-YgrtAeq7S-9u1jOnJmuzf.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D7eb1feed3a35cb38cdeb43f6a006c68b&w=400&output=webp"),
  lukz: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2Fo3E9BO8KNUV4mlp0u-dmXq.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Db99013d28460fa1f22972b99280e6147&w=400&output=webp"),
  DALIEN: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2Fzqa5CpduASUJ2ZqaETSwcg.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Db91b6bbe08a43c987b023c435ec83b93&w=400&output=webp"),
  sm3t: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FwXI9gMyXtEcUe8cUxnEwpA.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D04f3984d2c168423487200ec8fca8206&w=400&output=webp"),
  meetyoxanaji: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2F637L9WKlcYKjusSNdLF7LW.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D7454f4e497a300fa73f26846fa1b3fd4&w=400&output=webp"),
  starmie: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FFla1NKn2QuXkRGmx48z71t.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Df7765591a15059683023729e76247bdd&w=400&output=webp"),
  mRmN: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fgallerypicture%2F7XrwzFkT7jKqiMb2rtk9gz.jpg%3Fbg%3D3e4c54%26h%3D200%26ixlib%3Djava-2.1.0%26rect%3D606%252C42%252C836%252C836%26w%3D200%26s%3Db9bca61e1fc18e25e2ff10c5780454bd&w=400&output=webp"),
  laxiee: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2F7O6c3JFhvwSWxFeiJvUFSU.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D2686f78f2c78de16235cdc1b089792c8&w=400&output=webp"),
  Fruitcupx: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FQvv2qC3Z4xwemnxUsNqshZ.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Da3a3f2586d8f85b92c110382aa3ae652&w=400&output=webp"),
  REKMEISTER: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2Fk1Rpjgi16WJMtSDfkRIW_V.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D7a0c9bb692551bc4f34b4e7ca90a24c0&w=400&output=webp"),
  Beastman: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FGuSkp8410BEKyvNZeUGnZr.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D8c91da121ea37a1413953b7e42839273&w=400&output=webp"),
  // Wave 20: remaining catalog players — verified Liquipedia, Drop Guide and HLTV portraits.
  n0rths: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FgpEky747wqte2CxZgtN78v.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Df9210e9b4c8614a12b9d34a6d69d1423&w=400&output=webp"),
  Valter0k: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FUIXniEpS0_iFbsis8RwvRo.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Dd2ff82af4f3d0081c0543861e084471e&w=400&output=webp"),
  nooz: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FslAiYveYf-bPh5EZlQvD-c.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Dd31c2a7c0db12abcf1c5c3224a3edeaf&w=400&output=webp"),
  Valiance: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2F5x_1NxDFJ1s-2ZQ7S78C1I.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Db455142cbe37ea7c9db6a05d4e942f4d&w=400&output=webp"),
  Kiyo: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2F1O6e5-lVhbcxD96wudAR9j.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Da7cda9bf44720b4a609a8668551d485e&w=400&output=webp")
};
var COACH_PORTRAITS = {
  B1ad3: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fgallerypicture%2FBj1oU0jZVczhZUb2vq6L1G.jpg%3Fbg%3D3e4c54%26h%3D200%26ixlib%3Djava-2.1.0%26rect%3D1814%252C165%252C3650%252C3650%26w%3D200%26s%3D0930eca3c38a6ebfb05ec247186fbdb0&w=400&output=webp"),
  zonic: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FtWScDg49uj85_LiYAnQyOM.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D72e9ec44aa83c90e300af089c062bdcf&w=400&output=webp"),
  maaRaa: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FRpPDKERXpunXE67DgqlUHB.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D1c88cb8b768c27194c7bc94550810ea0&w=400&output=webp"),
  XTQZZZ: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FPCcD-8f5bvVBDEqLxHBmf1.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D48c85b739befe4f653c45842e2d22e0a&w=400&output=webp"),
  groove: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FoQmSS0G5B76XTjK6pwOLlj.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D8bbf183e5f96b4210fe59853bd72bb92&w=400&output=webp"),
  sycrone: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FRCbEswYQ10m-Y5N-eZ6wmi.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Da170fb67230f6076a49ce28a6606f282&w=400&output=webp"),
  peacemaker: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2Fcl3bnH9ozAkhGUgOtp7n2E.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Da7532299d47377696a766713972b06f8&w=400&output=webp"),
  pita: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2Fk6T8JKKBiE3iyUMIVohHWU.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D6016e32895a5eb92a23939a1e65db968&w=400&output=webp"),
  kassad: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FHYOUsVWMBkbwg59ow0aluP.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Dcd54c136c4a5ce56b4ec0c61b6cebbcf&w=400&output=webp"),
  zews: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FqXuOfZca4B7QU2SfmGYN2-.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D2817d2563fadf49c34e93f1cde13c3a8&w=400&output=webp"),
  RobbaN: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fgallerypicture%2FFV9EnOtDkhAJ6JAXa2q_kN.jpg%3Fbg%3D3e4c54%26h%3D200%26ixlib%3Djava-2.1.0%26rect%3D499%252C37%252C1468%252C1468%26w%3D200%26s%3D6a382b158df0678ecfd8b78ec6fdb518&w=400&output=webp"),
  ruggah: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FkmXINYrEYEQAavPZMfk5st.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Dd5eb74c76f1b295f6ed874892a01ed52&w=400&output=webp"),
  // Wave 19: verified coach and Hall-of-Fame portraits for the coach cards.
  mithR: photo("https://files.bo3.gg/uploads/player/30128/image/webp-ca6b6d7844ad01e69b67f0cdbfe04e51.webp"),
  kuben: photo("https://images.cybersport.ru/images/details-photo/plain/8c/8c16edac-ea70-4b72-a103-d287a4dda2dc.png"),
  NEO: photo("https://dropguidecs2.com/assets/player-illustrations/neo.webp"),
  hally: photo("https://images.cybersport.ru/images/details-photo/plain/d2/d28a4e1f-df22-4283-a014-a34d28a52042.jpg@jpg"),
  saw: photo("https://files.bo3.gg/uploads/player/23567/image/webp-394e1ffc9f02de72ab8f56f9022d8535.webp"),
  Taz: photo("https://dropguidecs2.com/assets/player-illustrations/taz-portrait-v2.webp"),
  Ash: photo("https://files.bo3.gg/uploads/player/30712/image/webp-340a1026184e14982805b8be939a61e3.webp"),
  daps: photo("https://csdb.gg/images/players/daps.webp"),
  olofmeister: photo("https://dropguidecs2.com/assets/player-illustrations/olofmeister-portrait-v2.webp"),
  flusha: photo("https://csdb.gg/images/players/flusha.webp"),
  JW: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/jw-768.webp"),
  Krimz: photo("https://dropguidecs2.com/assets/player-illustrations/krimz-portrait-v2.webp"),
  GeT_RiGhT: photo("https://dropguidecs2.com/assets/optimized/get_right-76d91133-768.webp"),
  f0rest: photo("https://dropguidecs2.com/assets/optimized/f0rest-e7809463-768.webp"),
  friberg: photo("https://csdb.gg/images/players/friberg.webp"),
  PashaBiceps: photo("https://dropguidecs2.com/assets/optimized/pashabiceps-cf94f4c7-768.webp"),
  ScreaM: photo("https://dropguidecs2.com/assets/player-illustrations/scream-portrait-v2.webp"),
  kennyS: photo("https://dropguidecs2.com/assets/optimized/kennys-9b9c60b8-768.webp"),
  shox: photo("https://dropguidecs2.com/assets/player-illustrations/shox.webp"),
  "NBK-": photo("https://csdb.gg/images/players/nbk.webp"),
  dupreeh: photo("https://dropguidecs2.com/assets/player-illustrations/dupreeh.webp"),
  Xyp9x: photo("https://dropguidecs2.com/assets/player-illustrations/xyp9x-portrait-v2.webp"),
  Magisk: photo("https://dropguidecs2.com/assets/optimized/magisk-portrait-v2-37fafdd1-640.webp"),
  gla1ve: photo("https://dropguidecs2.com/assets/player-illustrations/gla1ve-portrait-v2.webp"),
  Zeus: photo("https://csdb.gg/images/players/zeus.webp"),
  Edward: photo("https://csdb.gg/images/players/edward.webp"),
  flamie: photo("https://csdb.gg/images/players/flamie.webp"),
  GuardiaN: photo("https://dropguidecs2.com/assets/player-illustrations/guardian-portrait-v2.webp"),
  tarik: photo("https://csdb.gg/images/players/tarik.webp"),
  Stewie2K: photo("https://dropguidecs2.com/assets/player-illustrations/stewie2k.webp"),
  nitr0: photo("https://dropguidecs2.com/assets/player-illustrations/nitr0-portrait-v2.webp"),
  autimatic: photo("https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/autimatic-768.webp"),
  Skadoodle: photo("https://csdb.gg/images/players/skadoodle.webp"),
  // Coach-seed expansion: coaches who already had a player headshot reuse it here.
  Bubble: photo("https://csdb.gg/images/players/bubble.webp"),
  Xizt: photo("https://csdb.gg/images/players/xizt.webp"),
  hooch: photo("https://images.cybersport.ru/images/details-photo/plain/d6/d625c1f5-3f10-41a0-a213-d76d8dc282c4.jpg@jpg"),
  Twista: photo("https://files.bo3.gg/uploads/player/29796/image/webp-da9edb68d148d9f1ca21e8c06aecff19.webp"),
  Loord: photo("https://images.cybersport.ru/images/details-photo/plain/2c/2c4137bf80465798eaddedcdcfc9e381.jpg@jpg"),
  Jumpy: photo("https://files.bo3.gg/uploads/player/30422/image/webp-230fc06123f3f370d2c39063d1f55718.webp"),
  dephh: photo("https://csdb.gg/images/players/dephh.webp"),
  ErkaSt: photo("https://csdb.gg/images/players/erkast.webp"),
  nak: photo("https://images.cybersport.ru/images/details-photo/plain/3e/3e6cbd829996a9fd986739545127160c.jpg@jpg"),
  advent: photo("https://csdb.gg/images/players/advent.webp"),
  bit: photo("https://csdb.gg/images/players/bit.webp"),
  steel: photo("https://csdb.gg/images/players/steel.webp"),
  ChrisJ: photo("https://csdb.gg/images/players/chrisj.webp"),
  kabal: photo("https://csdb.gg/images/players/kabal.webp"),
  Chucky: photo("https://files.bo3.gg/uploads/player/30188/image/webp-d79e987c1abd04c1ff6f3dfb3bad7147.webp"),
  kaze: photo("https://csdb.gg/images/players/kaze.webp"),
  Zilkenberg: photo("https://files.bo3.gg/uploads/player/17787/image/webp-d192bc4f4cd997a202feb3d897394483.webp"),
  ustilo: photo("https://csdb.gg/images/players/ustilo.webp"),
  ncl: photo("https://files.bo3.gg/uploads/player/17786/image/webp-a56ce493ef658f54a1e7571eb85b7862.webp"),
  pronax: photo("https://images.cybersport.ru/images/details-photo/plain/49/49d0b17c306b5024ab647517e1a98076.jpeg@jpg"),
  seized: photo("https://csdb.gg/images/players/seized.webp"),
  Dosia: photo("https://csdb.gg/images/players/dosia.webp"),
  allu: photo("https://csdb.gg/images/players/allu.webp"),
  kzy: photo("https://images.cybersport.ru/images/details-photo/plain/af/af188a484e5de37e3eed7fde2438ece2.jpeg@jpg"),
  dennis: photo("https://csdb.gg/images/players/dennis.webp"),
  TOAO: photo("https://csdb.gg/images/players/toao.webp"),
  // Coaches without a player entry fetched from Cybersport, bo3.gg or CSDB.
  SPUNJ: photo("https://images.cybersport.ru/images/details-photo/plain/3e/3e07520af013be8718ede39351145603.jpg@jpg"),
  YNk: photo("https://images.cybersport.ru/images/details-photo/plain/5f/5fbd3453-5fda-47f3-99f0-bfd54703dd59.jpg@jpg"),
  trace: photo("https://images.cybersport.ru/images/details-photo/plain/72/72053e387c48c63f66e2fc9b44e644b6.jpg@jpg"),
  swani: photo("https://files.bo3.gg/uploads/player/32672/image/webp-48ef39276e3b4c72027f8b6aaf8f74c1.webp"),
  Kane: photo("https://files.bo3.gg/uploads/player/29967/image/webp-203979dd76716122cc2e173838c4b221.webp"),
  Rejin: photo("https://files.bo3.gg/uploads/player/30492/image/webp-868473896f9693816a89552f61b5970e.webp"),
  lmbt: photo("https://files.bo3.gg/uploads/player/38775/image/webp-709c13350d98b3c5d0aa591cac83939f.webp"),
  Starix: photo("https://files.bo3.gg/uploads/player/17602/image/webp-d0f93e28754108ea7e0fcfd9f2a0dc27.webp"),
  djL: photo("https://files.bo3.gg/uploads/player/18291/image/webp-0fbd531e3c086a06218903e8e997e8aa.webp"),
  berry: photo("https://files.bo3.gg/uploads/player/17881/image/webp-7de9fa365d744e1b577b63211f92d98a.webp"),
  Devilwalk: photo("https://images.cybersport.ru/images/details-photo/plain/3e/3ed89abd0761583b8af56bec5d6408c9.jpg@jpg"),
  Johnta: photo("https://files.bo3.gg/uploads/player/30377/image/webp-c62de910ed98b73d5620d62515b58387.webp"),
  kakafu: photo("https://files.bo3.gg/uploads/player/33164/image/webp-891096a148267e67981e11bd5316e58a.webp"),
  IMD: photo("https://files.bo3.gg/uploads/player/29888/image/webp-231f7f295084b220b95a79384e2adff6.webp"),
  OverDrive: photo("https://images.cybersport.ru/images/details-photo/plain/5b/5bc35d2d-6c33-4a0a-be1c-938217341058.jpg@jpg"),
  Dastan: photo("https://files.bo3.gg/uploads/player/31377/image/webp-160364ca3dbfe9a64ba66e12b6225ca5.webp"),
  sidde: photo("https://files.bo3.gg/uploads/player/31381/image/webp-1388d093bbd3779381ae718a71c0af63.webp"),
  valens: photo("https://files.bo3.gg/uploads/player/18399/image/webp-03be3fb947fd6cd195432055dde6bfc8.webp"),
  rikz: photo("https://files.bo3.gg/uploads/player/27880/image/webp-ba2d9d64a9ba5c5919d4d54a4122527b.webp"),
  tacitus: photo("https://files.bo3.gg/uploads/player/29929/image/webp-480525f831cb0e07f6cbc08e05630f71.webp"),
  zak: photo("https://images.cybersport.ru/images/details-photo/plain/78/78e0ce4e9b9f67f72dc88ad9b8982557.png"),
  Maniac: photo("https://csdb.gg/images/players/maniac.webp"),
  natu: photo("https://images.cybersport.ru/images/details-photo/plain/1e/1e1eb4aaccdf5b381cf3a162f9eaff32.jpg@jpg"),
  Pimp: photo("https://csdb.gg/images/players/pimp.webp"),
  Markeloff: photo("https://csdb.gg/images/players/markeloff.webp"),
  FejtZ: photo("https://files.bo3.gg/uploads/player/17722/image/webp-4a37f452be718c506f97dc06ac495495.webp"),
  F_1N: photo("https://images.cybersport.ru/images/details-photo/plain/24/24f094c8-b20c-4cde-8063-fb1fe6d5b156.jpg@jpg"),
  coolio: photo("https://files.bo3.gg/uploads/player/26393/image/webp-5625cbbeb0d39c0a802f6e709f90de54.webp"),
  boX: photo("https://csdb.gg/images/players/box.webp"),
  "enkay J": photo("https://images.cybersport.ru/images/details-photo/plain/11/11d36da9-cb39-4355-8bd6-4c14dcb67db2.png"),
  guerri: photo("https://images.cybersport.ru/images/details-photo/plain/89/89205f28f3d1b72ddea5ea00081d2c45.jpg@jpg"),
  adreN: photo("https://files.bo3.gg/uploads/player/30668/image/webp-09b3fa9bbf6769e319f0dbc48c54c2f3.webp"),
  // No public headshot on any reachable source, so these keep the role silhouette fallback:
  // T.c, gobb, miLLe, Ettore, THREAT, Elmapuddy, vENdetta, Chet, ImaPet, apoka, KingSnake,
  // maLeK, Sliggy, B1GGY, vash, NiaK, tr1, ami, Tyn, betinho, shaW, chk, hellff, King, xf, kingfisher, Xirreth.
  // Coach-seed expansion two: reused player headshots and fresh Cybersport/bo3.gg/CSDB portrait lookups.
  ScrunK: photo("https://csdb.gg/images/players/scrunk.webp"),
  Rytter: photo("https://images.cybersport.ru/images/details-photo/plain/d6/d6eeed045b6b3f000626d4decf3a47be.jpg@jpg"),
  balblna: photo("https://csdb.gg/images/players/balblna.webp"),
  AIm: photo("https://csdb.gg/images/players/aim.webp"),
  emi: photo("https://csdb.gg/images/players/emi.webp"),
  Tsogoo: photo("https://profilerr.net/static/content/thumbs/335x335/c/f1/vecdk5---c1x1x200px0p-rc--714b132de1204384026f704361985f1c.png"),
  dexter: photo("https://csdb.gg/images/players/dexter.webp"),
  Machinegun: photo("https://profilerr.net/static/content/thumbs/335x335/8/71/fap32o---c1x1x200px0p-rc--8025cf8d86b917a0702d023883f13718.png"),
  Fabre: photo("https://files.bo3.gg/uploads/player/38108/image/webp-87144a7b5791f859c8647e2216e8d378.webp"),
  ave: photo("https://images.cybersport.ru/images/details-photo/plain/4e/4e0f1496800b9b1fd0a4868870d08f7f.jpeg@jpg"),
  casle: photo("https://files.bo3.gg/uploads/player/30094/image/webp-9d8a723435092519e7ea0bcb7d54fbfb.webp"),
  BARBARR: photo("https://files.bo3.gg/uploads/player/30595/image/webp-0812f713e1d0083a99a873feabfa69e2.webp"),
  ToH1o: photo("https://files.bo3.gg/uploads/player/31751/image/webp-7ad508cd719a3f59bb48f79407f1f24b.webp"),
  naSu: photo("https://images.cybersport.ru/images/details-photo/plain/ec/ecc3da67691c8b2ffa5fe1b16fc036bd.PNG@jpg"),
  Chrille: photo("https://files.bo3.gg/uploads/player/30337/image/webp-97ba9dfbf1206ee09a3b3c823a47a70e.webp"),
  ozstrik3r: photo("https://images.cybersport.ru/images/details-photo/plain/a0/a0050b8478391ace2d92705cea50114b.jpg@jpg"),
  iksou: photo("https://files.bo3.gg/uploads/player/35085/image/webp-921187870bf0fda75dc19dd2211aac14.webp"),
  flashie: photo("https://files.bo3.gg/uploads/player/28505/image/webp-d77def474ee9956135575082018c27ac.webp"),
  cau: photo("https://files.bo3.gg/uploads/player/33140/image/webp-f1dce4faa359a07303d240d103b15127.webp"),
  bullet: photo("https://files.bo3.gg/uploads/player/32705/image/webp-d305374b62c38930ccc3a8680dd6cf68.webp"),
  liTTle: photo("https://images.cybersport.ru/images/details-photo/plain/a5/a515c56d-422f-401a-81e0-049d1ca5923e.jpg@jpg"),
  tomkeejs: photo("https://files.bo3.gg/uploads/player/30749/image/webp-88c50cc63934bee5eb037b94a56300ee.webp"),
  hoolig4n: photo("https://files.bo3.gg/uploads/player/38519/image/webp-98e349d803965663e614403a455c5536.webp"),
  uNdo: photo("https://files.bo3.gg/uploads/player/23239/image/webp-892f5c1d21086a815656b8976687f224.webp"),
  Certus: photo("https://images.cybersport.ru/images/details-photo/plain/ed/edd74fb5-2c7a-4399-b9ac-bef1b1b467b2.png"),
  pino: photo("https://files.bo3.gg/uploads/player/79828/image/webp-a15d67dcdeb052689622544843792adb.webp"),
  cogu: photo("https://files.bo3.gg/uploads/player/30581/image/webp-a451223a2b5462bedbbb6312f666e005.webp"),
  RUGO: photo("https://files.bo3.gg/uploads/player/39566/image/webp-8e33352f74d97c3d03bf1a570814e155.webp"),
  xp3: photo("https://files.bo3.gg/uploads/player/35269/image/webp-8b305e2e78ab0c595062de1183412739.webp"),
  Kaos: photo("https://files.bo3.gg/uploads/player/32929/image/webp-ebbea0a652694b69e0566132c9c0dff3.webp"),
  semphis: photo("https://files.bo3.gg/uploads/player/17598/image/webp-bd75e8e1c5d2b270052a2c762dfaf418.webp"),
  warden: photo("https://files.bo3.gg/uploads/player/33138/image/webp-672a68f505be6d546152cad1021d2147.webp"),
  jnt: photo("https://csdb.gg/images/players/jnt.webp"),
  Shakezullah: photo("https://files.bo3.gg/uploads/player/21903/image/webp-32e48e6ecd5fbc30e68c4803f601caea.webp"),
  Savage: photo("https://files.bo3.gg/uploads/player/28696/image/webp-c8a3c0d2664a41d4e45ffed46ce41634.webp"),
  Rate: photo("https://files.bo3.gg/uploads/player/26684/image/webp-88c86e3677bc5826aef9b0275cf989a9.webp"),
  tb: photo("https://images.cybersport.ru/images/details-photo/plain/9b/9bb2108293243d1486df8c82b43c530f.jpg@jpg"),
  Ferg: photo("https://images.cybersport.ru/images/details-photo/plain/48/48ff11bb909345b20890c2596c5d6588.jpg@jpg"),
  // Wave 20: remaining coaches — verified HLTV portraits.
  ko5te: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FYWMSV4Gg1K6Sdcg6JPYQ57.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D2c027fcc59d7c390b6538ccae3110566&w=400&output=webp"),
  "T.c": photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FmbMwCSM4t4XIz40VejVo9h.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D8b05b04aeaa1c0d37a5da314e175f958&w=400&output=webp"),
  xenn: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FP399rmvlOFj778MgIZQZ_1.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D716217b9e005797345862b2351777b11&w=400&output=webp"),
  Independent: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FWosAL5ju7fwrBKAzf4W6TO.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D94b62e411927024d00adb4dad8e0ae5b&w=400&output=webp"),
  THREAT: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FxP2xPT0MiH3q0NJZJX0laM.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D27322f022a2a69dca3c5adc2c25f0982&w=400&output=webp"),
  apoka: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2F0Y2yga2qxVJ2IpT_WAhCq9.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D6c826f9e514f3e109e11316ad7a475c8&w=400&output=webp"),
  zakk: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FLjCkl6Lf4rHeMp-wOjvlHr.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D030b92283f9d1b92032faef95b236b2b&w=400&output=webp"),
  AZR: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2F9jgD8FUoflRDoN62AXZWzM.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Dd85734d94ebdb05879bbcfb9f665b213&w=400&output=webp"),
  z8z: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2Fu4uL8ABdYwcHt0hxDkMML_.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D84460fea26babc8cc4b6322211eb45be&w=400&output=webp"),
  Redka: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FxC9V7ArlfX8WRXm7P4z_uj.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D481a89750ccc729b2768ee2b2aad413a&w=400&output=webp"),
  Boll: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FrmmOmko7IeWAuHKHzvI6zQ.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Ddaceab829a7c8d3735eae515db261144&w=400&output=webp"),
  fenvicious: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FWpqui-whCXIKnUMaHX6EQ4.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D1c79179ce98afd4e995b210f44451fac&w=400&output=webp"),
  snatchie: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2F5UoPfJNc2UhtdCEDJVyr8N.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D085211700b6f73a41c89ce1a64f984c9&w=400&output=webp"),
  Equip: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FaUl80zIy90v1u33D_IVB_5.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Df08bc2c861c2bc641e89b703a3167b62&w=400&output=webp"),
  nawrot: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FQ6ImabV2mMa-eJtzf_yWnM.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D9d5d302fc3b4758a10592284a926e8fd&w=400&output=webp"),
  Bfull: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FVAeWlzk9TyGgucy1ks-m1o.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3De6048803b99042daa08a34689d63f281&w=400&output=webp"),
  rjy: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FbPf8ms98-EhtKMEAV1arvI.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D213a0b3e4fa7fd2f7b105bba80313ec8&w=400&output=webp"),
  sagez: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FyU5Zl6vUlMy8X7qn0aLgn9.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Df18ed73312a6e4977d32605115d373d3&w=400&output=webp"),
  ben1337: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FLNZt2n5Qkbv0CMXzTjO81f.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Ddf6cae7c3c57fdb18dde8da918847264&w=400&output=webp"),
  B1GGY: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fgallerypicture%2F2ubHhe9RCJaPr2EdAd8pVC.jpg%3Fbg%3D3e4c54%26h%3D200%26ixlib%3Djava-2.1.0%26rect%3D680%252C185%252C674%252C674%26w%3D200%26s%3D3dcbc1c44910c702700a2ac2e7b19bce&w=400&output=webp"),
  wasiNk: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2Fq11dJU652JKqsG0LVu0heG.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D73aa3eba3a0a3db46c641c619bbb8292&w=400&output=webp"),
  ProbLeM: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FIkJ6zMLHpEZoQ3Agf_smQQ.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D3c15c331bf583b5acd7627f625dc52f6&w=400&output=webp"),
  ami: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FzveHSjz640uYVnPbLmtQjm.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D0c123e397f0ff72e7c87ab4fd8134b2a&w=400&output=webp"),
  maddened: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FRDUdL-OvJ8OwkVaox4huvH.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3De8f3a0fff4e3b77662ba880a69bbb7c8&w=400&output=webp"),
  Fierce: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FGtAoy9FAZhnjgZ7UW2ds8p.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D61fdfa991fe493ed51fbbdc17cc5f1eb&w=400&output=webp"),
  tge: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FVJ5slI50Uzrodl9whBFPx5.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D4e81a1069952db7bb75c9f35af054962&w=400&output=webp"),
  zhokiNg: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FhWL3Z9wtshhXsZZtfjZpdg.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D769a798821f9bc5bb1c5563dbb718495&w=400&output=webp"),
  Marek: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FCTXv5dCNDsZv1dJO8pK8rq.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D1dbae7eab349efff230aa880419b0a1c&w=400&output=webp"),
  aNSeLMO: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FWe3w9lwJNKxvyifgmj3o8I.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D3c0ccdfc3adc62ab071204d2764cfce2&w=400&output=webp"),
  DANZ: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fgallerypicture%2FA5PKClJWEK-KBx6iyaXpbO.jpg%3Fbg%3D3e4c54%26h%3D200%26ixlib%3Djava-2.1.0%26rect%3D611%252C81%252C848%252C848%26w%3D200%26s%3D15b050d47674683627a738039d584a61&w=400&output=webp"),
  BestronG: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FdwWyVXO_DRBxl_rbRZLbGL.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D0dc2ae74aefa17bfbb9da53a244317a3&w=400&output=webp"),
  kingfisher: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fgallerypicture%2FoU3CT4NdiLDVDobJGejclg.jpg%3Fbg%3D3e4c54%26h%3D200%26ixlib%3Djava-2.1.0%26rect%3D830%252C0%252C3487%252C3487%26w%3D200%26s%3D8b5fa348e9a01bb1c15eb4a59d112b6a&w=400&output=webp"),
  TOBIZ: photo("https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FyFMP58UNLS1dyN7VoYdSCp.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3Df45de8011fb2eefd69d58018ed77573d&w=400&output=webp"),
  // Wave 21: women's catalog portraits. Local files verified against player profiles
  // (name + team + country): csdb.gg (MIBR fe), HLTV, and X profile (RushX).
  Olga: photo("/portraits/olga-mibr-fe.webp"),
  GaBi: photo("/portraits/gabi-mibr-fe.webp"),
  Dani: photo("/portraits/dani-mibr-fe.webp"),
  empathy: photo("/portraits/empathy-shimmer.webp"),
  alicerawr: photo("/portraits/alicerawr-shimmer.jpg"),
  Juna: photo("/portraits/juna-shimmer.webp"),
  Stx: photo("/portraits/stx-shimmer.webp"),
  BiBiAhn: photo("/portraits/bibiahn-flyquest-red.webp"),
  emy: photo("/portraits/emy-flyquest-red.webp"),
  marie: photo("/portraits/marie-flyquest-red.webp"),
  Fawx: photo("/portraits/fawx-flyquest-red.webp"),
  vanessa: photo("/portraits/vanessa-flyquest-red.webp"),
  madssCS: photo("/portraits/madss-koi-pond.webp"),
  RAVEN0U5: photo("/portraits/raven0u5-koi-pond.webp"),
  RushX: photo("/portraits/rushx-koi-pond.jpg"),
  PippySippy: photo("/portraits/pippysippy-nyx-empyre.webp"),
  MamaAlien: photo("/portraits/mamaalien-nyx-empyre.webp"),
  Joanana: photo("/portraits/joanana-let-her-cook.webp"),
  meli: photo("/portraits/meli-let-her-cook.webp"),
  ManeschijnX: photo("/portraits/maneschijnx-let-her-cook.webp"),
  kezziwOw: photo("/portraits/kezziwow-let-her-cook.webp"),
  sofiaxyz: photo("/portraits/sofiaxyz-o-plano.webp"),
  // Wave 22: remaining women's catalog portraits. Sources: HLTV player bodyshots
  // (JennyR, ujliana, spike, xia), X profile @Lexy15k linked from HLTV (ADK),
  // X profile @MinxyCS tied to Koi Pond by teammate RushX (Minxy), FACEIT avatar
  // from the Koi Pond roster page (ElaineKeyCS, aka eLane).
  JennyR: photo("/portraits/jennyr-let-her-cook.webp"),
  ujliana: photo("/portraits/ujliana-o-plano.webp"),
  spike: photo("/portraits/spike-let-her-cook.webp"),
  xia: photo("/portraits/xia-let-her-cook.webp"),
  ADK: photo("/portraits/adk-nyx-empyre.jpg"),
  Minxy: photo("/portraits/minxy-koi-pond.jpg"),
  ElaineKeyCS: photo("/portraits/elainekeycs-koi-pond.jpg")
};
var CHAMPION_PORTRAITS = {
  ZywOo: photo("/portraits/champion-zywoo.webp"),
  donk: photo("/portraits/champion-donk.webp"),
  s1mple: photo("/portraits/champion-s1mple.webp"),
  coldzera: photo("/portraits/champion-coldzera.webp"),
  olofmeister: photo("/portraits/champion-olofmeister.webp"),
  GeT_RiGhT: photo("/portraits/champion-get-right.webp"),
  markeloff: photo("/portraits/champion-markeloff.webp"),
  ANa: photo("/portraits/ana.jpg"),
  ASTRA: photo("/portraits/champion-astra.webp")
};
var CHAMPION_PORTRAIT_BY_LOWER = new Map(Object.entries(CHAMPION_PORTRAITS).map(([name, url]) => [name.toLowerCase(), url]));
var championPortraitFor = (name) => CHAMPION_PORTRAITS[name.trim()] ?? CHAMPION_PORTRAIT_BY_LOWER.get(name.trim().toLowerCase());
var HLTV_NUMBER_ONE_CHAMPIONS = [
  { name: "ZywOo", realName: "Mathieu Herbaut", years: "2019 \xB7 2020 \xB7 2023 \xB7 2025", team: "Team Vitality", country: "FR", role: "AWPer", ovr: 99, adr: 87.2, kast: 75.8, majors: 3, top20: 7, mvps: 34, summary: "\u0414\u04E9\u0440\u0432\u04E9\u043D \u0443\u0434\u0430\u0430\u0433\u0438\u0439\u043D HLTV #1 \u2014 2019, 2020, 2023, 2025. Team Vitality-\u0438\u0439\u043D AWPER, 3 \u043C\u044D\u0439\u0436\u043E\u0440 \u0430\u0432\u0430\u0440\u0433\u0430." },
  { name: "donk", realName: "Danil Kryshkovets", years: "2024", team: "Team Spirit", country: "RU", role: "Entry", ovr: 99, adr: 94.1, kast: 76.4, majors: 1, top20: 2, mvps: 11, summary: "2024 \u043E\u043D\u044B HLTV #1. Team Spirit-\u0438\u0439\u043D ENTRY, \u043D\u044D\u0433 \u043C\u044D\u0439\u0436\u043E\u0440 \u0430\u0432\u0430\u0440\u0433\u0430, 94.1 ADR-\u0438\u0439\u043D \u044D\u043B\u0438\u0442 \u0434\u0430\u0439\u0440\u0430\u043B\u0442." },
  { name: "s1mple", realName: "Oleksandr Kostyliev", years: "2018 \xB7 2021 \xB7 2022", team: "NAVI", country: "UA", role: "AWPer", ovr: 99, adr: 86.5, kast: 74.9, majors: 1, top20: 8, mvps: 21, summary: "\u0413\u0443\u0440\u0432\u0430\u043D \u0443\u0434\u0430\u0430\u0433\u0438\u0439\u043D HLTV #1 \u2014 2018, 2021, 2022. NAVI-\u0438\u0439\u043D AWPER, 8 \u0443\u0434\u0430\u0430 Top 20-\u0434." },
  { name: "coldzera", realName: "Marcelo David", years: "2016 \xB7 2017", team: "SK Gaming", country: "BR", role: "Rifler", ovr: 99, adr: 82.8, kast: 74.2, majors: 2, top20: 3, mvps: 8, summary: "\u0425\u043E\u0451\u0440 \u0443\u0434\u0430\u0430\u0433\u0438\u0439\u043D HLTV #1 \u2014 2016, 2017. SK Gaming-\u0438\u0439\u043D RIFLER, \u0445\u043E\u0451\u0440 \u043C\u044D\u0439\u0436\u043E\u0440 \u0430\u0432\u0430\u0440\u0433\u0430." },
  { name: "olofmeister", realName: "Olof Kajbjer", years: "2015", team: "Fnatic", country: "SE", role: "Rifler", ovr: 99, adr: 81.9, kast: 73.6, majors: 2, top20: 4, mvps: 6, summary: "2015 \u043E\u043D\u044B HLTV #1. Fnatic-\u0438\u0439\u043D RIFLER, \u0445\u043E\u0451\u0440 \u043C\u044D\u0439\u0436\u043E\u0440 \u0430\u0432\u0430\u0440\u0433\u0430, 4 \u0443\u0434\u0430\u0430 Top 20-\u0434." },
  { name: "GeT_RiGhT", realName: "Christopher Alesund", years: "2013 \xB7 2014", team: "Ninjas in Pyjamas", country: "SE", role: "Rifler", ovr: 99, adr: 83.4, kast: 75.1, majors: 1, top20: 6, mvps: 10, summary: "\u0425\u043E\u0451\u0440 \u0443\u0434\u0430\u0430\u0433\u0438\u0439\u043D HLTV #1 \u2014 2013, 2014. NiP-\u0438\u0439\u043D RIFLER, \u043D\u044D\u0433 \u043C\u044D\u0439\u0436\u043E\u0440 \u0430\u0432\u0430\u0440\u0433\u0430, 6 \u0443\u0434\u0430\u0430 Top 20-\u0434." },
  { name: "markeloff", realName: "Yegor Markelov", years: "2010", team: "NAVI", country: "UA", role: "AWPer", ovr: 99, adr: 80.5, kast: 72.8, majors: 0, majorsNote: "3\xD7 1.6 Majors", top20: 3, mvps: 5, summary: "2010 \u043E\u043D\u044B \u0430\u043D\u0445\u043D\u044B HLTV #1. NAVI-\u0438\u0439\u043D AWPER, 1.6 \u04AF\u0435\u0438\u0439\u043D \u0433\u0443\u0440\u0432\u0430\u043D \u043C\u044D\u0439\u0436\u043E\u0440\u044B\u043D \u0430\u0432\u0430\u0440\u0433\u0430." },
  { name: "ANa", team: "Imperial Fe", country: "RO", role: "AWPer", category: "female", ovr: 99 },
  { name: "ASTRA", team: "BIG EQUIPA", country: "FR", role: "IGL", category: "female", ovr: 99 }
];
var HLTV_CHAMPION_BY_LOWER = new Map(HLTV_NUMBER_ONE_CHAMPIONS.map((champion) => [champion.name.toLowerCase(), champion]));
var COACH_PORTRAIT_BY_LOWER = new Map(Object.entries(COACH_PORTRAITS).map(([name, url]) => [name.toLowerCase(), url]));
var PRO_PLAYERS_2026 = [
  // Team Vitality (November 2026 lineup)
  { name: "ZywOo", team: "Team Vitality", ovr: 97, role: "AWPer", country: "FR" },
  { name: "ropz", team: "Team Vitality", ovr: 92, role: "Rifler", country: "EE" },
  { name: "flameZ", team: "Team Vitality", ovr: 89, role: "Entry", country: "IL" },
  { name: "mezii", team: "Team Vitality", ovr: 86, role: "Support", country: "GB" },
  { name: "apEX", team: "Team Vitality", ovr: 84, role: "IGL", country: "FR" },
  // The MongolZ (November 2026 lineup)
  { name: "Techno4K", team: "The MongolZ", ovr: 88, role: "Entry", country: "MN" },
  { name: "910", team: "The MongolZ", ovr: 86, role: "AWPer", country: "MN" },
  { name: "bLitz", team: "The MongolZ", ovr: 86, role: "IGL", country: "MN" },
  { name: "cobrazera", team: "The MongolZ", ovr: 85, role: "Rifler", country: "MN" },
  { name: "nin9", team: "The MongolZ", ovr: 84, role: "Support", country: "MN" },
  // FURIA (November 2026 lineup)
  { name: "molodoy", team: "FURIA", ovr: 94, role: "AWPer", country: "KZ" },
  { name: "KSCERATO", team: "FURIA", ovr: 93, role: "Support", country: "BR" },
  { name: "YEKINDAR", team: "FURIA", ovr: 90, role: "Entry", country: "LV" },
  { name: "FalleN", team: "FURIA", ovr: 89, role: "IGL", country: "BR" },
  { name: "yuurih", team: "FURIA", ovr: 88, role: "Rifler", country: "BR" },
  // MOUZ (November 2026 lineup)
  { name: "torzsi", team: "MOUZ", ovr: 91, role: "AWPer", country: "HU" },
  { name: "xertioN", team: "MOUZ", ovr: 90, role: "Support", country: "IL" },
  { name: "Spinx", team: "MOUZ", ovr: 89, role: "Rifler", country: "IL" },
  { name: "xelex", team: "MOUZ", ovr: 87, role: "Entry", country: "RS" },
  { name: "PR", team: "MOUZ", ovr: 86, role: "IGL", country: "PL" },
  // Team Spirit (November 2026 lineup)
  { name: "donk", team: "Team Spirit", ovr: 96, role: "Entry", country: "RU" },
  { name: "sh1ro", team: "Team Spirit", ovr: 93, role: "AWPer", country: "RU" },
  { name: "zont1x", team: "Team Spirit", ovr: 86, role: "Rifler", country: "UA" },
  { name: "magixx", team: "Team Spirit", ovr: 84, role: "Support", country: "RU" },
  { name: "tN1R", team: "Team Spirit", ovr: 81, role: "IGL", country: "BY" },
  // Team Falcons (November 2026 lineup)
  { name: "m0NESY", team: "Team Falcons", ovr: 94, role: "AWPer", country: "RU" },
  { name: "NiKo", team: "Team Falcons", ovr: 90, role: "Rifler", country: "BA" },
  { name: "kyousuke", team: "Team Falcons", ovr: 86, role: "Entry", country: "RU" },
  { name: "TeSeS", team: "Team Falcons", ovr: 84, role: "Support", country: "DK" },
  { name: "karrigan", team: "Team Falcons", ovr: 82, role: "IGL", country: "DK" },
  // NAVI (November 2026 lineup)
  { name: "w0nderful", team: "NAVI", ovr: 89, role: "AWPer", country: "UA" },
  { name: "b1t", team: "NAVI", ovr: 87, role: "Rifler", country: "UA" },
  { name: "iM", team: "NAVI", ovr: 85, role: "Entry", country: "RO" },
  { name: "makazze", team: "NAVI", ovr: 84, role: "Support", country: "XK" },
  { name: "Aleksib", team: "NAVI", ovr: 83, role: "IGL", country: "FI" },
  // G2 Esports (November 2026 lineup)
  { name: "huNter-", team: "G2 Esports", ovr: 88, role: "IGL", country: "BA" },
  { name: "HeavyGod", team: "G2 Esports", ovr: 87, role: "Support", country: "IL" },
  { name: "MATYS", team: "G2 Esports", ovr: 86, role: "Entry", country: "SK" },
  { name: "NertZ", team: "G2 Esports", ovr: 85, role: "Rifler", country: "IL" },
  { name: "r1nkle", team: "G2 Esports", ovr: 84, role: "AWPer", country: "DK" },
  // Aurora (November 2026 lineup)
  { name: "XANTARES", team: "Aurora", ovr: 90, role: "Entry", country: "TR" },
  { name: "woxic", team: "Aurora", ovr: 87, role: "AWPer", country: "TR" },
  { name: "Wicadia", team: "Aurora", ovr: 87, role: "Rifler", country: "TR" },
  { name: "Jimpphat", team: "Aurora", ovr: 84, role: "Support", country: "FI" },
  { name: "kyxsan", team: "Aurora", ovr: 84, role: "IGL", country: "MK" },
  // BC.Game (November 2026 lineup)
  { name: "s1mple", team: "BC.Game", ovr: 91, role: "AWPer", country: "UA" },
  { name: "Senzu", team: "BC.Game", ovr: 88, role: "Rifler", country: "MN" },
  { name: "mzinho", team: "BC.Game", ovr: 87, role: "Entry", country: "MN" },
  { name: "Magisk", team: "BC.Game", ovr: 82, role: "IGL", country: "DK" },
  { name: "BnTeT", team: "BC.Game", ovr: 76, role: "Support", country: "ID" },
  // FUT Esports (PGL Major Singapore 2026 lineup)
  { name: "SunPayus", team: "FUT Esports", ovr: 86, role: "AWPer", country: "ES" },
  { name: "dem0n", team: "FUT Esports", ovr: 86, role: "Entry", country: "RU" },
  { name: "xfl0ud", team: "FUT Esports", ovr: 85, role: "Rifler", country: "TR" },
  { name: "Krabeni", team: "FUT Esports", ovr: 84, role: "Support", country: "XK" },
  { name: "dziugss", team: "FUT Esports", ovr: 83, role: "Rifler", country: "LT" },
  // Nemiga (PGL Major Singapore 2026 lineup)
  { name: "KaiR0N-", team: "Nemiga", ovr: 86, role: "AWPer", country: "RU" },
  { name: "syph0", team: "Nemiga", ovr: 85, role: "Entry", country: "BY" },
  { name: "Xant3r", team: "Nemiga", ovr: 84, role: "Rifler", country: "RU" },
  { name: "khaN", team: "Nemiga", ovr: 83, role: "IGL", country: "RU" },
  { name: "robo", team: "Nemiga", ovr: 82, role: "Support", country: "BY" },
  // Mongolian and regional scene additions
  { name: "sk0R", team: "Chinggis Warriors", ovr: 78, role: "Rifler", country: "MN" },
  { name: "kabal", team: "ATOX", ovr: 77, role: "IGL", country: "MN" },
  { name: "dobu", team: "ATOX", ovr: 75, role: "AWPer", country: "MN" },
  { name: "controlez", team: "The Huns", ovr: 74, role: "Entry", country: "MN" },
  { name: "Bart4k", team: "The Huns", ovr: 74, role: "Support", country: "MN" },
  // Remaining majors roster slots
  { name: "device", team: "100 Thieves", ovr: 90, role: "AWPer", country: "DK" },
  { name: "broky", team: "FaZe Clan", ovr: 88, role: "AWPer", country: "LV" },
  { name: "frozen", team: "FaZe Clan", ovr: 88, role: "Rifler", country: "SK" },
  { name: "Twistzz", team: "FaZe Clan", ovr: 87, role: "Entry", country: "CA" },
  { name: "rain", team: "FaZe Clan", ovr: 84, role: "Rifler", country: "NO" },
  { name: "ROUX", team: "Chinggis Warriors", ovr: 76, role: "Entry", country: "MN" },
  { name: "fury5k", team: "Eruption", ovr: 74, role: "Rifler", country: "MN" },
  { name: "EliGE", team: "Team Liquid", ovr: 87, role: "Entry", country: "US" },
  { name: "cadiaN", team: "Team Liquid", ovr: 85, role: "AWPer", country: "DK" },
  { name: "Jame", team: "PARIVISION", ovr: 88, role: "AWPer", country: "RU" },
  { name: "malbsMd", team: "G2 Esports", ovr: 87, role: "Rifler", country: "GT" },
  { name: "stavn", team: "NiP", ovr: 85, role: "Rifler", country: "DK" },
  { name: "jabbi", team: "NiP", ovr: 84, role: "Rifler", country: "DK" },
  // Retired legends and free agents: their portraits stay in the catalog pools
  // for the Wonderkid Pack and Legend Pack instead of sitting unused.
  { name: "olofmeister", team: "Legends", ovr: 86, role: "Rifler", country: "SE" },
  { name: "GeT_RiGhT", team: "Legends", ovr: 85, role: "Support", country: "SE" },
  { name: "f0rest", team: "Legends", ovr: 85, role: "Rifler", country: "SE" },
  { name: "kennyS", team: "Legends", ovr: 84, role: "AWPer", country: "FR" },
  { name: "ScreaM", team: "Legends", ovr: 84, role: "Rifler", country: "BE" },
  { name: "chopper", team: "Free Agent", ovr: 84, role: "IGL", country: "RU" },
  { name: "shox", team: "Legends", ovr: 83, role: "Rifler", country: "FR" },
  { name: "GuardiaN", team: "Legends", ovr: 83, role: "AWPer", country: "SK" },
  { name: "tarik", team: "Legends", ovr: 83, role: "Entry", country: "US" },
  { name: "gla1ve", team: "Legends", ovr: 82, role: "IGL", country: "DK" },
  { name: "dupreeh", team: "Legends", ovr: 82, role: "Entry", country: "DK" },
  { name: "Stewie2K", team: "Legends", ovr: 82, role: "Entry", country: "US" },
  { name: "JW", team: "Legends", ovr: 81, role: "AWPer", country: "SE" },
  { name: "Xyp9x", team: "Legends", ovr: 81, role: "Support", country: "DK" },
  { name: "flamie", team: "Legends", ovr: 81, role: "Rifler", country: "RU" },
  { name: "pashaBiceps", team: "Legends", ovr: 81, role: "Entry", country: "PL" },
  { name: "Xizt", team: "Legends", ovr: 80, role: "IGL", country: "SE" },
  { name: "friberg", team: "Legends", ovr: 80, role: "Support", country: "SE" },
  { name: "Krimz", team: "Legends", ovr: 80, role: "Support", country: "SE" },
  { name: "autimatic", team: "Legends", ovr: 80, role: "Rifler", country: "US" },
  { name: "nitr0", team: "Legends", ovr: 80, role: "IGL", country: "US" },
  { name: "Zeus", team: "Legends", ovr: 80, role: "IGL", country: "UA" },
  { name: "Edward", team: "Legends", ovr: 80, role: "Support", country: "UA" },
  { name: "Skadoodle", team: "Legends", ovr: 79, role: "AWPer", country: "US" },
  { name: "NBK-", team: "Legends", ovr: 79, role: "Rifler", country: "FR" }
];
var PRO_BY_NAME = new Map(PRO_PLAYERS_2026.map((player) => [player.name.toLowerCase(), player]));
var proOverrideFor = (name) => PRO_BY_NAME.get(name.trim().toLowerCase());
var PRO_PORTRAIT_BY_LOWER = new Map(Object.entries(PRO_PORTRAITS).map(([name, url]) => [name.toLowerCase(), url]));
var PRO_PORTRAIT_ALIASES = {
  Techno: "Techno4K",
  ElectroNic: "electronic",
  KRIMZ: "Krimz",
  azr: "AZR",
  Liazz: "liazz"
};
var PRO_PORTRAIT_ALIAS_BY_LOWER = new Map(
  Object.entries(PRO_PORTRAIT_ALIASES).map(([alias, target]) => [alias.toLowerCase(), target])
);
var portraitByKey = (key) => PRO_PORTRAITS[key] ?? PRO_PORTRAIT_BY_LOWER.get(key.toLowerCase());
var proPortraitFor = (name) => {
  const key = name.trim();
  const alias = PRO_PORTRAIT_ALIASES[key] ?? PRO_PORTRAIT_ALIAS_BY_LOWER.get(key.toLowerCase());
  return portraitByKey(key) ?? (alias ? portraitByKey(alias) : void 0) ?? PRO_PORTRAITS[PRO_PLAYERS_2026.find((player) => player.name.toLowerCase() === key.toLowerCase())?.name ?? ""];
};
var scaleLegacyOvr = (ovr) => {
  const value = Math.max(40, Math.min(97, Math.round(ovr)));
  if (value >= 90) return value;
  if (value >= 86) return Math.min(89, 87 + (value - 86));
  if (value >= 78) return Math.min(86, 80 + Math.round((value - 78) / 7 * 6));
  if (value >= 68) return Math.min(79, 68 + Math.round((value - 68) / 9 * 11));
  if (value >= 58) return Math.min(67, 55 + Math.round((value - 58) / 9 * 12));
  return Math.min(54, 40 + Math.round((value - 50) / 7 * 14));
};
var rarityForOvr = (ovr) => forOvr(ovr).name;
var TIER1_STARS = [
  "ZywOo",
  "donk",
  "m0NESY",
  "NiKo",
  "ropz",
  "sh1ro",
  "b1t",
  "broky",
  "frozen",
  "XANTARES",
  "torzsi",
  "Spinx",
  "xertioN",
  "flameZ",
  "molodoy",
  "KSCERATO",
  "s1mple",
  "Techno4K",
  "910",
  "bLitz",
  "Senzu",
  "device",
  "FalleN",
  "dupreeh",
  "apEX",
  "karrigan",
  "rain",
  "Twistzz",
  "Jame",
  "coldzera",
  "shox",
  "kennyS",
  "JW",
  "olofmeister",
  "GuardiaN",
  "GeT_RiGhT",
  "f0rest",
  "electroNic",
  "electronic",
  "Ax1Le",
  "NAF",
  "EliGE",
  "huNter-",
  "Aleksib",
  "stavn",
  "jabbi",
  "cadiaN",
  "Snappi",
  "SunPayus",
  "w0nderful",
  "HeavyGod",
  "yuurih",
  "mzinho",
  "woxic",
  "YEKINDAR",
  "gla1ve",
  "Magisk",
  "Snax",
  "NEO"
];
var TIER1_BY_LOWER = new Set(TIER1_STARS.map((name) => name.toLowerCase()));
var TIER1_ALIASES = { techno: "Techno4K" };
var isTier1Star = (name) => {
  const key = name.trim().toLowerCase();
  if (TIER1_BY_LOWER.has(key)) return true;
  const alias = TIER1_ALIASES[key];
  return Boolean(alias && TIER1_BY_LOWER.has(alias.toLowerCase()));
};

// src/data/coachSeeds.ts
var STARTER_COACH_ID = "coach-starter";
var COACH_SEEDS = [
  { id: STARTER_COACH_ID, name: "Starter Coach", team: "Academy", country: "INT", ovr: 42, specialty: "Fundamentals and discipline", starter: true },
  { id: "coach-kuben", name: "kuben", team: "FOKUS", country: "PL", ovr: 50, specialty: "Fundamentals and discipline" },
  { id: "coach-peacemaker", name: "peacemaker", team: "Bad News Eagles", country: "BR", ovr: 52, specialty: "Default structures" },
  { id: "coach-pita", name: "pita", team: "EYEBALLERS", country: "SE", ovr: 54, specialty: "Anchor discipline" },
  { id: "coach-bubble", name: "Bubble", team: "Phantom Esports", country: "BG", ovr: 58, specialty: "Young-core development" },
  { id: "coach-ko5te", name: "ko5te", team: "Prestige Esport", country: "DK", ovr: 59, specialty: "Fundamentals and discipline" },
  { id: "coach-ynk", name: "YNk", team: "FaZe", country: "RS", ovr: 60, specialty: "Demo review" },
  { id: "coach-kassad", name: "kassad", team: "BLEED Esports", country: "RS", ovr: 64, specialty: "Anti-strat preparation" },
  { id: "coach-zews", name: "zews", team: "Team Liquid", country: "BR", ovr: 83, specialty: "Major-winning preparation" },
  { id: "coach-xizt", name: "Xizt", team: "NiP", country: "SE", ovr: 74, specialty: "Mid-round structure" },
  { id: "coach-robban", name: "RobbaN", team: "FaZe", country: "SE", ovr: 72, specialty: "Player-led systems" },
  { id: "coach-ruggah", name: "ruggah", team: "Astralis", country: "DK", ovr: 74, specialty: "Utility-heavy protocols" },
  { id: "coach-neo", name: "NEO", team: "Astralis", country: "PL", ovr: 84, specialty: "Tactical discipline" },
  { id: "coach-trace", name: "trace", team: "Astralis", country: "DK", ovr: 78, specialty: "Aggressive mid-round calls" },
  { id: "coach-tc", name: "T.c", team: "Monte", country: "ZA", ovr: 80, specialty: "Structured defaults" },
  { id: "coach-gobb", name: "gobb", team: "BIG", country: "DE", ovr: 81, specialty: "Trade-heavy defaults" },
  { id: "coach-saw", name: "sAw", team: "G2 Esports", country: "FI", ovr: 86, specialty: "Iberian discipline" },
  { id: "coach-xenn", name: "xenn", team: "BIG", country: "DE", ovr: 84, specialty: "Map-control protocols" },
  { id: "coach-independent", name: "Independent", team: "fnatic", country: "LV", ovr: 85, specialty: "Defensive anchors" },
  { id: "coach-groove", name: "groove", team: "1WIN", country: "RU", ovr: 86, specialty: "Young-core development" },
  { id: "coach-maaraa", name: "maaRaa", team: "The MongolZ", country: "MN", ovr: 88, specialty: "Aggressive mid-round calls" },
  { id: "coach-sycrone", name: "sycrone", team: "MOUZ", country: "DK", ovr: 88, specialty: "Structured defaults" },
  { id: "coach-xtqzzz", name: "XTQZZZ", team: "Vitality", country: "FR", ovr: 90, specialty: "Utility-heavy protocols" },
  { id: "coach-b1ad3", name: "B1ad3", team: "NAVI", country: "UA", ovr: 91, specialty: "Structured defaults" },
  { id: "coach-zonic", name: "zonic", team: "Falcons", country: "DK", ovr: 92, specialty: "Major-winning preparation" },
  // Tier-1 and Tier-2 European coaches
  { id: "coach-hally", name: "hally", team: "Team Spirit", country: "RU", ovr: 91, specialty: "Structured defaults" },
  { id: "coach-taz", name: "TaZ", team: "BC.Game", country: "PL", ovr: 85, specialty: "Player-led systems" },
  { id: "coach-ash", name: "Ash", team: "Aurora Gaming", country: "GB", ovr: 86, specialty: "Anti-strat preparation" },
  { id: "coach-mithr", name: "mithR", team: "JiJieHao", country: "DK", ovr: 85, specialty: "Utility-heavy protocols" },
  { id: "coach-swani", name: "swani", team: "G2 Esports", country: "DE", ovr: 85, specialty: "Map-control protocols" },
  { id: "coach-kane", name: "Kane", team: "WBT", country: "UA", ovr: 83, specialty: "Defensive anchors" },
  { id: "coach-threat", name: "THREAT", team: "NiP", country: "SE", ovr: 82, specialty: "Demo review" },
  { id: "coach-hooch", name: "hooch", team: "1WIN", country: "RU", ovr: 82, specialty: "Aggressive mid-round calls" },
  { id: "coach-rejin", name: "Rejin", team: "ASTRAL", country: "DK", ovr: 81, specialty: "Trade-heavy defaults" },
  { id: "coach-lmbt", name: "lmbt", team: "MOUZ NXT", country: "UA", ovr: 81, specialty: "Mid-round structure" },
  { id: "coach-starix", name: "Starix", team: "NAVI", country: "UA", ovr: 80, specialty: "Structured defaults" },
  { id: "coach-elmapuddy", name: "Elmapuddy", team: "Cloud9", country: "AU", ovr: 80, specialty: "Demo review" },
  { id: "coach-djl", name: "djL", team: "KOI", country: "SE", ovr: 80, specialty: "Utility-heavy protocols" },
  { id: "coach-f1n", name: "F_1N", team: "XMETA", country: "RU", ovr: 79, specialty: "Anti-strat preparation" },
  { id: "coach-berry", name: "berry", team: "9INE", country: "DK", ovr: 78, specialty: "Young-core development" },
  { id: "coach-enkayj", name: "enkay J", team: "FaZe", country: "DE", ovr: 78, specialty: "Map-control protocols" },
  { id: "coach-devilwalk", name: "Devilwalk", team: "GODSENT", country: "SE", ovr: 77, specialty: "Defensive anchors" },
  { id: "coach-twista", name: "Twista", team: "ROUNDS", country: "FI", ovr: 77, specialty: "Anchor discipline" },
  { id: "coach-loord", name: "Loord", team: "JiJieHao", country: "PL", ovr: 77, specialty: "Trade-heavy defaults" },
  { id: "coach-jumpy", name: "Jumpy", team: "Sangal", country: "SE", ovr: 76, specialty: "Mid-round structure" },
  { id: "coach-johnta", name: "Johnta", team: "HellRaisers", country: "UA", ovr: 76, specialty: "Structured defaults" },
  { id: "coach-kakafu", name: "kakafu", team: "Luminosity", country: "AT", ovr: 76, specialty: "Demo review" },
  { id: "coach-vendetta", name: "vENdetta", team: "Dignitas", country: "NO", ovr: 75, specialty: "Anti-strat preparation" },
  { id: "coach-imd", name: "IMD", team: "GamerLegion", country: "PL", ovr: 75, specialty: "Fundamentals and discipline" },
  { id: "coach-overdrive", name: "OverDrive", team: "Spirit Academy", country: "RU", ovr: 75, specialty: "Young-core development" },
  // Americas, Asian and Mongolian coaches
  { id: "coach-dastan", name: "Dastan", team: "PARIVISION", country: "KZ", ovr: 86, specialty: "Utility-heavy protocols" },
  { id: "coach-sidde", name: "sidde", team: "FURIA", country: "BR", ovr: 88, specialty: "Structured defaults" },
  { id: "coach-guerri", name: "guerri", team: "FURIA", country: "BR", ovr: 85, specialty: "Aggressive mid-round calls" },
  { id: "coach-chet", name: "Chet", team: "NRG", country: "US", ovr: 84, specialty: "Demo review" },
  { id: "coach-adren", name: "adreN", team: "Team Liquid", country: "US", ovr: 84, specialty: "Major-winning preparation" },
  { id: "coach-daps", name: "daps", team: "NRG", country: "CA", ovr: 83, specialty: "Structured defaults" },
  { id: "coach-valens", name: "valens", team: "Cloud9", country: "US", ovr: 82, specialty: "Anti-strat preparation" },
  { id: "coach-rikz", name: "rikz", team: "paiN", country: "BR", ovr: 81, specialty: "Defensive anchors" },
  { id: "coach-qikert", name: "Qikert", team: "Team Spirit Academy", country: "KZ", ovr: 78, specialty: "Young-core development" },
  { id: "coach-tacitus", name: "tacitus", team: "Imperial", country: "BR", ovr: 80, specialty: "Map-control protocols" },
  { id: "coach-apoka", name: "apoka", team: "MIBR", country: "BR", ovr: 79, specialty: "Trade-heavy defaults" },
  { id: "coach-dephh", name: "dephh", team: "M80", country: "GB", ovr: 79, specialty: "Anchor discipline" },
  { id: "coach-zakk", name: "zakk", team: "Imperial", country: "BR", ovr: 78, specialty: "Mid-round structure" },
  { id: "coach-erkast", name: "ErkaSt", team: "FlyQuest", country: "MN", ovr: 78, specialty: "Aggressive mid-round calls" },
  { id: "coach-nak", name: "nak", team: "MIBR", country: "BR", ovr: 77, specialty: "Young-core development" },
  { id: "coach-advent", name: "advent", team: "ViCi Gaming", country: "CN", ovr: 77, specialty: "Structured defaults" },
  { id: "coach-bit", name: "bit", team: "9z", country: "BR", ovr: 76, specialty: "Utility-heavy protocols" },
  { id: "coach-steel", name: "steel", team: "Without a Roof", country: "CA", ovr: 76, specialty: "Demo review" },
  { id: "coach-gum", name: "GUM", team: "Lynn Vision", country: "CN", ovr: 75, specialty: "Anti-strat preparation" },
  { id: "coach-azr", name: "AZR", team: "FlyQuest", country: "AU", ovr: 76, specialty: "Map-control protocols" },
  { id: "coach-carnage", name: "Carnage", team: "The Huns", country: "MN", ovr: 75, specialty: "Young-core development" },
  { id: "coach-chucky", name: "Chucky", team: "Legacy", country: "BR", ovr: 75, specialty: "Fundamentals and discipline" },
  { id: "coach-z8z", name: "z8z", team: "Rare Atom", country: "CN", ovr: 74, specialty: "Structured defaults" },
  { id: "coach-redka", name: "Redka", team: "Chinggis Warriors", country: "MN", ovr: 74, specialty: "Trade-heavy defaults" },
  { id: "coach-jd", name: "JD", team: "Rooster", country: "AU", ovr: 74, specialty: "Mid-round structure" },
  { id: "coach-noks", name: "Noks", team: "The MongolZ", country: "MN", ovr: 72, specialty: "Fundamentals and discipline" },
  // Academy and tier-3 coaches
  { id: "coach-boll", name: "Boll", team: "Phantom Academy", country: "PL", ovr: 68, specialty: "Player-led systems" },
  { id: "coach-tenzki", name: "TENZKI", team: "Glitch", country: "DK", ovr: 68, specialty: "Mid-round structure" },
  { id: "coach-pashanoj", name: "PASHANOJ", team: "FORZE Reload", country: "RU", ovr: 68, specialty: "Defensive anchors" },
  { id: "coach-fenvicious", name: "fenvicious", team: "DONSTU", country: "RU", ovr: 68, specialty: "Utility-heavy protocols" },
  { id: "coach-snatchie", name: "snatchie", team: "NAVI Junior", country: "PL", ovr: 68, specialty: "Fundamentals and discipline" },
  { id: "coach-guardian", name: "GuardiaN", team: "BC.Game", country: "SK", ovr: 68, specialty: "Anchor discipline" },
  { id: "coach-maniac", name: "Maniac", team: "Envy", country: "CH", ovr: 67, specialty: "Demo review" },
  { id: "coach-natu", name: "natu", team: "NiP", country: "FI", ovr: 67, specialty: "Young-core development" },
  { id: "coach-friberg", name: "friberg", team: "Johnny Speeds", country: "SE", ovr: 67, specialty: "Trade-heavy defaults" },
  { id: "coach-equip", name: "Equip", team: "Spectre", country: "DK", ovr: 66, specialty: "Broadcast-level prep" },
  { id: "coach-allu", name: "allu", team: "ENCE", country: "FI", ovr: 66, specialty: "Map-control protocols" },
  { id: "coach-hkta", name: "Hkta", team: "B8 Academy", country: "UA", ovr: 66, specialty: "Fundamentals and discipline" },
  { id: "coach-nawrot", name: "nawrot", team: "Betclic Apogee Esports", country: "PL", ovr: 66, specialty: "Default structures" },
  { id: "coach-bfull", name: "Bfull", team: "SINNERS", country: "CZ", ovr: 64, specialty: "Anti-strat preparation" },
  { id: "coach-hawk", name: "Hawk", team: "Alliance", country: "SE", ovr: 64, specialty: "Aggressive mid-round calls" },
  { id: "coach-vins", name: "vinS", team: "Metizport", country: "PL", ovr: 63, specialty: "Fundamentals and discipline" },
  { id: "coach-whitey", name: "Whitey", team: "ENCE", country: "GB", ovr: 69, specialty: "Player-led systems" },
  { id: "coach-rjy", name: "rjy", team: "Leo", country: "UA", ovr: 69, specialty: "Defensive anchors" },
  { id: "coach-zeus", name: "Zeus", team: "SKYFURY", country: "UA", ovr: 72, specialty: "Major-winning preparation" },
  { id: "coach-wolf", name: "WOLF", team: "NT", country: "UA", ovr: 66, specialty: "Utility-heavy protocols" },
  { id: "coach-sagez", name: "sagez", team: "BESTIA Academy", country: "AR", ovr: 63, specialty: "Aggressive mid-round calls" },
  { id: "coach-xyp9x", name: "Xyp9x", team: "MOUZ", country: "DK", ovr: 66, specialty: "Trade-heavy defaults" },
  { id: "coach-obyj", name: "Obyj", team: "Fire Flux", country: "TR", ovr: 64, specialty: "Map-control protocols" },
  { id: "coach-ben1337", name: "ben1337", team: "Marsborne", country: "US", ovr: 62, specialty: "Demo review" },
  { id: "coach-carbs", name: "carbs", team: "Iowa Stormboar", country: "US", ovr: 61, specialty: "Young-core development" },
  // Tier-1 and Tier-2 European coaches (second expansion)
  { id: "coach-fabre", name: "Fabre", team: "Eternal Fire", country: "TR", ovr: 83, specialty: "Anti-strat preparation" },
  { id: "coach-malek", name: "maLeK", team: "G2 Esports", country: "FR", ovr: 82, specialty: "Structured defaults" },
  { id: "coach-ave", name: "ave", team: "Astralis", country: "DK", ovr: 81, specialty: "Utility-heavy protocols" },
  { id: "coach-gla1ve", name: "gla1ve", team: "100 Thieves", country: "DK", ovr: 80, specialty: "Major-winning preparation" },
  { id: "coach-b1ggy", name: "B1GGY", team: "Team Heretics", country: "FR", ovr: 78, specialty: "Mid-round structure" },
  { id: "coach-casle", name: "casle", team: "Fnatic", country: "DK", ovr: 77, specialty: "Demo review" },
  { id: "coach-barbarr", name: "BARBARR", team: "Apeks", country: "SE", ovr: 77, specialty: "Defensive anchors" },
  { id: "coach-wasink", name: "wasiNk", team: "Envy", country: "FR", ovr: 77, specialty: "Trade-heavy defaults" },
  { id: "coach-niak", name: "NiaK", team: "G2 Esports", country: "FR", ovr: 77, specialty: "Young-core development" },
  { id: "coach-toh1o", name: "ToH1o", team: "500", country: "BG", ovr: 76, specialty: "Anchor discipline" },
  { id: "coach-scrunk", name: "ScrunK", team: "BIG", country: "DE", ovr: 76, specialty: "Aggressive mid-round calls" },
  { id: "coach-nasu", name: "naSu", team: "HAVU", country: "FI", ovr: 75, specialty: "Fundamentals and discipline" },
  { id: "coach-rytter", name: "Rytter", team: "Sashi", country: "DK", ovr: 74, specialty: "Map-control protocols" },
  { id: "coach-chrille", name: "Chrille", team: "Johnny Speeds", country: "SE", ovr: 74, specialty: "Demo review" },
  { id: "coach-ozstrik3r", name: "ozstrik3r", team: "Vitality Academy", country: "FR", ovr: 74, specialty: "Young-core development" },
  // CIS, Ukrainian and Eastern European coaches
  { id: "coach-balblna", name: "balblna", team: "Morningstar", country: "RU", ovr: 81, specialty: "Structured defaults" },
  { id: "coach-problem", name: "ProbLeM", team: "Virtus.pro", country: "RU", ovr: 79, specialty: "Utility-heavy protocols" },
  { id: "coach-aim", name: "AIm", team: "Nemiga", country: "BY", ovr: 78, specialty: "Anti-strat preparation" },
  { id: "coach-iksou", name: "iksou", team: "ARCRED", country: "RU", ovr: 77, specialty: "Trade-heavy defaults" },
  { id: "coach-ami", name: "ami", team: "NAVI Junior", country: "UA", ovr: 77, specialty: "Young-core development" },
  { id: "coach-flashie", name: "flashie", team: "Team Liquid", country: "HU", ovr: 76, specialty: "Fundamentals and discipline" },
  { id: "coach-cau", name: "cau", team: "HOTU", country: "KZ", ovr: 75, specialty: "Mid-round structure" },
  { id: "coach-bullet", name: "bullet", team: "Drama Esports", country: "RU", ovr: 75, specialty: "Aggressive mid-round calls" },
  { id: "coach-little", name: "liTTle", team: "forZe", country: "RU", ovr: 75, specialty: "Defensive anchors" },
  { id: "coach-maddened", name: "maddened", team: "B8", country: "RU", ovr: 75, specialty: "Map-control protocols" },
  { id: "coach-tomkeejs", name: "tomkeejs", team: "SINNERS", country: "CZ", ovr: 75, specialty: "Demo review" },
  { id: "coach-mou", name: "mou", team: "HOTU", country: "KZ", ovr: 74, specialty: "Fundamentals and discipline" },
  { id: "coach-fierce", name: "Fierce", team: "BETBOOM", country: "RU", ovr: 74, specialty: "Anchor discipline" },
  { id: "coach-certus", name: "Certus", team: "Team Spirit", country: "RU", ovr: 73, specialty: "Trade-heavy defaults" },
  { id: "coach-emi", name: "emi", team: "BC.Game", country: "RS", ovr: 73, specialty: "Structured defaults" },
  // North and South American coaches
  { id: "coach-betinho", name: "betinho", team: "paiN", country: "BR", ovr: 78, specialty: "Anti-strat preparation" },
  { id: "coach-pino", name: "pino", team: "Isurus", country: "AR", ovr: 76, specialty: "Map-control protocols" },
  { id: "coach-tge", name: "tge", team: "BESTIA", country: "BR", ovr: 76, specialty: "Defensive anchors" },
  { id: "coach-cogu", name: "cogu", team: "O PLANO", country: "BR", ovr: 76, specialty: "Major-winning preparation" },
  { id: "coach-rugo", name: "RUGO", team: "BESTIA", country: "AR", ovr: 75, specialty: "Aggressive mid-round calls" },
  { id: "coach-xp3", name: "xp3", team: "Ghost Gaming", country: "FR", ovr: 75, specialty: "Demo review" },
  { id: "coach-turner", name: "turner", team: "Galorys", country: "BR", ovr: 74, specialty: "Mid-round structure" },
  { id: "coach-luq", name: "luq", team: "Gr\xEAmio", country: "BR", ovr: 74, specialty: "Young-core development" },
  { id: "coach-kaos", name: "Kaos", team: "Fluxo W7M", country: "BR", ovr: 74, specialty: "Utility-heavy protocols" },
  { id: "coach-semphis", name: "semphis", team: "Team Voca", country: "CA", ovr: 74, specialty: "Structured defaults" },
  { id: "coach-warden", name: "warden", team: "Complexity", country: "US", ovr: 74, specialty: "Anti-strat preparation" },
  { id: "coach-jnt", name: "jnt", team: "Galorys", country: "BR", ovr: 73, specialty: "Fundamentals and discipline" },
  { id: "coach-shakezullah", name: "Shakezullah", team: "FlyQuest RED", country: "US", ovr: 72, specialty: "Anchor discipline" },
  // Asian, Mongolian and Oceania coaches
  { id: "coach-zhoking", name: "zhokiNg", team: "TYLOO", country: "CN", ovr: 76, specialty: "Structured defaults" },
  { id: "coach-shinobi", name: "shinobi", team: "5star eSports", country: "MN", ovr: 74, specialty: "Trade-heavy defaults" },
  { id: "coach-splawik", name: "splawik", team: "Wildcard", country: "PL", ovr: 74, specialty: "Mid-round structure" },
  { id: "coach-marek", name: "Marek", team: "Rare Atom", country: "TW", ovr: 73, specialty: "Aggressive mid-round calls" },
  { id: "coach-anselmo", name: "aNSeLMO", team: "The QUBE", country: "MN", ovr: 68, specialty: "Fundamentals and discipline" },
  { id: "coach-rifle", name: "Rifle", team: "The MongolZ Academy", country: "MN", ovr: 68, specialty: "Young-core development" },
  { id: "coach-bestrong", name: "BestronG", team: "Eruption", country: "MN", ovr: 70, specialty: "Fundamentals and discipline" },
  { id: "coach-danz", name: "DANZ", team: "Rooster", country: "AU", ovr: 69, specialty: "Demo review" },
  { id: "coach-bnk3", name: "bnk3", team: "Low Cortisol", country: "BR", ovr: 69, specialty: "Anchor discipline" },
  { id: "coach-kingfisher", name: "kingfisher", team: "Ground Zero", country: "AU", ovr: 69, specialty: "Defensive anchors" },
  // PGL Major Singapore 2026 coaching staff
  { id: "coach-coolio", name: "coolio", team: "FUT Esports", country: "HU", ovr: 82, specialty: "Structured defaults" },
  { id: "coach-box", name: "boX", team: "Nemiga", country: "BY", ovr: 81, specialty: "Anti-strat preparation" },
  { id: "coach-tobiz", name: "TOBIZ", team: "HEROIC", country: "DK", ovr: 76, specialty: "Young-core development" },
  // Women's team coaches
  { id: "coach-nax", name: "nax", team: "MIBR Fe", country: "BR", ovr: 74, specialty: "Structured defaults", chemBonus: 2, tacticalBonus: 2 },
  { id: "coach-serendipity", name: "Serendipity", team: "Shimmer", country: "US", ovr: 72, specialty: "Structured defaults", chemBonus: 2, tacticalBonus: 1 },
  { id: "coach-hyskeee", name: "hyskeee (bubble)", team: "Clutchain Fe", country: "BG", ovr: 76, specialty: "Young-core development", chemBonus: 3, tacticalBonus: 2 },
  { id: "coach-shakezullah-fe", name: "Shakezullah", team: "FlyQuest RED", country: "US", ovr: 73, specialty: "Structured defaults", chemBonus: 2, tacticalBonus: 2 },
  { id: "coach-nanokidz", name: "nanoKidz", team: "Souls Heart Esport", country: "NL", ovr: 68, specialty: "Fundamentals and discipline", chemBonus: 1, tacticalBonus: 1 },
  { id: "coach-valkenn", name: "Valkenn", team: "NYX", country: "US", ovr: 69, specialty: "Structured defaults", chemBonus: 1, tacticalBonus: 1 }
];

// src/data/femalePlayers.ts
var FEMALE_TEAM_NAMES = /* @__PURE__ */ new Set(["O PLANO"]);
var REPLACED_FEMALE_TEAM_NAMES = /* @__PURE__ */ new Set(["Nigma Galaxy"]);
var FEMALE_PLAYERS = [
  // MIBR Fe
  { name: "Olga", team: "MIBR Fe", country: "BR", role: "Support", ovr: 92, aim: 93, rfl: 92, sns: 92, clt: 91 },
  { name: "GaBi", team: "MIBR Fe", country: "BR", role: "Rifler", ovr: 91, aim: 92, rfl: 92, sns: 90, clt: 90 },
  { name: "yungher", team: "MIBR Fe", country: "BR", role: "AWPer", ovr: 91, aim: 92, rfl: 93, sns: 90, clt: 89 },
  { name: "poppins", team: "MIBR Fe", country: "BR", role: "Rifler", ovr: 90, aim: 91, rfl: 91, sns: 89, clt: 89 },
  { name: "Dani", team: "MIBR Fe", country: "BR", role: "IGL", ovr: 90, aim: 87, rfl: 88, sns: 95, clt: 90 },
  // Shimmer
  { name: "empathy", team: "Shimmer", country: "US", role: "AWPer", ovr: 89, aim: 91, rfl: 90, sns: 87, clt: 88 },
  { name: "alicerawr", team: "Shimmer", country: "US", role: "Rifler", ovr: 89, aim: 90, rfl: 90, sns: 88, clt: 88 },
  { name: "Stx", team: "Shimmer", country: "US", role: "IGL", ovr: 88, aim: 86, rfl: 87, sns: 92, clt: 87 },
  { name: "Juna", team: "Shimmer", country: "US", role: "Support", ovr: 87, aim: 87, rfl: 88, sns: 87, clt: 86 },
  { name: "AVA174", team: "Shimmer", country: "US", role: "Rifler", ovr: 87, aim: 88, rfl: 88, sns: 86, clt: 86 },
  // Clutchain Fe
  { name: "vicu", team: "Clutchain Fe", country: "PL", role: "AWPer", ovr: 86, aim: 88, rfl: 87, sns: 84, clt: 85 },
  { name: "zAAz", team: "Clutchain Fe", country: "SE", role: "Entry", ovr: 86, aim: 88, rfl: 87, sns: 85, clt: 84 },
  { name: "tory", team: "Clutchain Fe", country: "RU", role: "IGL", ovr: 85, aim: 82, rfl: 83, sns: 91, clt: 84 },
  { name: "twenty3", team: "Clutchain Fe", country: "RU", role: "Rifler", ovr: 85, aim: 87, rfl: 86, sns: 83, clt: 84 },
  { name: "Kat", team: "Clutchain Fe", country: "SK", role: "Rifler", ovr: 84, aim: 85, rfl: 86, sns: 82, clt: 83 },
  // FlyQuest RED
  { name: "BiBiAhn", team: "FlyQuest RED", country: "AU", role: "Rifler", ovr: 84, aim: 85, rfl: 85, sns: 83, clt: 83 },
  { name: "emy", team: "FlyQuest RED", country: "US", role: "IGL", ovr: 83, aim: 81, rfl: 82, sns: 87, clt: 82 },
  { name: "vanessa", team: "FlyQuest RED", country: "US", role: "Support", ovr: 82, aim: 83, rfl: 83, sns: 82, clt: 80 },
  { name: "Fawx", team: "FlyQuest RED", country: "CA", role: "Rifler", ovr: 82, aim: 83, rfl: 83, sns: 81, clt: 81 },
  { name: "marie", team: "FlyQuest RED", country: "DK", role: "AWPer", ovr: 81, aim: 83, rfl: 82, sns: 80, clt: 79 },
  // Koi Pond
  { name: "Minxy", team: "Koi Pond", country: "US", role: "AWPer", ovr: 81, aim: 83, rfl: 82, sns: 80, clt: 79 },
  { name: "RushX", team: "Koi Pond", country: "US", role: "IGL", ovr: 80, aim: 78, rfl: 79, sns: 84, clt: 79 },
  { name: "RAVEN0U5", team: "Koi Pond", country: "US", role: "Entry", ovr: 80, aim: 82, rfl: 81, sns: 78, clt: 79 },
  { name: "madssCS", team: "Koi Pond", country: "US", role: "Rifler", ovr: 79, aim: 80, rfl: 80, sns: 78, clt: 78 },
  { name: "ElaineKeyCS", team: "Koi Pond", country: "US", role: "Support", ovr: 78, aim: 79, rfl: 79, sns: 77, clt: 77 },
  // NYX Empyre
  { name: "PippySippy", team: "NYX Empyre", country: "US", role: "Rifler", ovr: 78, aim: 79, rfl: 79, sns: 77, clt: 77 },
  { name: "MamaAlien", team: "NYX Empyre", country: "US", role: "Support", ovr: 77, aim: 77, rfl: 78, sns: 77, clt: 76 },
  { name: "jaydee", team: "NYX Empyre", country: "AU", role: "AWPer", ovr: 77, aim: 79, rfl: 78, sns: 76, clt: 75 },
  { name: "ADK", team: "NYX Empyre", country: "CA", role: "Rifler", ovr: 76, aim: 77, rfl: 77, sns: 75, clt: 75 },
  { name: "Viv", team: "NYX Empyre", country: "US", role: "Rifler", ovr: 76, aim: 82, rfl: 83, sns: 70, clt: 69 },
  // Let Her Cook
  { name: "JennyR", team: "Let Her Cook", country: "ES", role: "Rifler", ovr: 75, aim: 84, rfl: 82, sns: 68, clt: 66 },
  { name: "spike", team: "Let Her Cook", country: "DE", role: "Rifler", ovr: 75, aim: 82, rfl: 81, sns: 67, clt: 70 },
  { name: "Joanana", team: "Let Her Cook", country: "BG", role: "Rifler", ovr: 74, aim: 76, rfl: 75, sns: 72, clt: 73 },
  { name: "xia", team: "Let Her Cook", country: "SK", role: "AWPer", ovr: 73, aim: 85, rfl: 62, sns: 68, clt: 77 },
  { name: "meli", team: "Let Her Cook", country: "RO", role: "AWPer", ovr: 73, aim: 75, rfl: 74, sns: 71, clt: 72 }
];

// src/utils/cardStats.ts
var CARD_STAT_AXES = ["aim", "rfl", "sns", "clt"];
var MIN_STAT_SPREAD = 12;
var MIN_STAT = 1;
var MAX_STAT = 99;
var ROLE_PROFILE = {
  AWPer: { aim: 10, rfl: -11, sns: -4, clt: 5 },
  Entry: { aim: 9, rfl: 6, sns: -8, clt: -7 },
  IGL: { aim: -9, rfl: -7, sns: 10, clt: 6 },
  Rifler: { aim: 8, rfl: 5, sns: -7, clt: -6 },
  Lurker: { aim: -7, rfl: 6, sns: 8, clt: -7 }
};
var normalizeCardRole = (role) => role === "Support" ? "Lurker" : role === "AWPer" || role === "Entry" || role === "IGL" || role === "Rifler" || role === "Lurker" ? role : "Rifler";
var profileFor = (role) => ROLE_PROFILE[normalizeCardRole(role)];
var hash32 = (value) => {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  hash ^= hash >>> 15;
  hash = Math.imul(hash, 2246822507);
  hash ^= hash >>> 13;
  return hash >>> 0;
};
var clampStat = (value) => Math.max(MIN_STAT, Math.min(MAX_STAT, Math.round(value)));
var spreadOf = (values) => Math.max(...values) - Math.min(...values);
var indexOfMax = (values) => values.indexOf(Math.max(...values));
var indexOfMin = (values) => values.indexOf(Math.min(...values));
var roleSubStats = (ovr, role, seed) => {
  const base = clampStat(Number(ovr) || 1);
  const profile = profileFor(role);
  const key = `${typeof seed === "number" ? "n" : "s"}:${seed}`;
  const offsets = CARD_STAT_AXES.map((axis) => profile[axis] + (hash32(`${key}#${axis}`) >>> 11) % 7 - 3);
  const drift = Math.round(offsets.reduce((sum, value) => sum + value, 0) / offsets.length);
  const wanted = offsets.map((offset) => base + offset - drift);
  const slide = Math.min(0, MAX_STAT - Math.max(...wanted)) + Math.max(0, MIN_STAT - Math.min(...wanted));
  const values = wanted.map((value) => clampStat(value + slide));
  for (let guard = 0; guard < 4 * MAX_STAT && spreadOf(values) < MIN_STAT_SPREAD; guard += 1) {
    const high = indexOfMax(values);
    const low = indexOfMin(values);
    if (values[high] < MAX_STAT) values[high] += 1;
    else if (values[low] > MIN_STAT) values[low] -= 1;
    else break;
  }
  const priority = CARD_STAT_AXES.map((_, index) => index).sort((left, right) => profile[CARD_STAT_AXES[right]] - profile[CARD_STAT_AXES[left]]);
  const fits = (next) => spreadOf(next) >= MIN_STAT_SPREAD && new Set(next).size === next.length;
  let difference = 4 * base - values.reduce((sum, value) => sum + value, 0);
  while (difference !== 0) {
    let changed = false;
    for (const index of priority) {
      if (difference > 0 && values[index] < MAX_STAT) {
        const next = [...values];
        next[index] += 1;
        if (!fits(next)) continue;
        values[index] += 1;
        difference -= 1;
        changed = true;
      } else if (difference < 0 && values[index] > MIN_STAT) {
        const next = [...values];
        next[index] -= 1;
        if (!fits(next)) continue;
        values[index] -= 1;
        difference += 1;
        changed = true;
      }
      if (difference === 0) break;
    }
    if (!changed) break;
  }
  for (let guard = 0; guard < 2 * MAX_STAT && new Set(values).size < values.length; guard += 1) {
    const index = [...priority].reverse().find((axis) => values.some((value, other) => other !== axis && value === values[axis]));
    if (index === void 0) break;
    let moved = false;
    for (const delta of [-1, 1]) {
      const candidate = values[index] + delta;
      if (candidate < MIN_STAT || candidate > MAX_STAT) continue;
      if (values.some((value, other) => other !== index && value === candidate)) continue;
      const next = [...values];
      next[index] = candidate;
      if (spreadOf(next) < MIN_STAT_SPREAD) continue;
      values[index] = candidate;
      moved = true;
      break;
    }
    if (!moved) break;
  }
  return { aim: values[0], rfl: values[1], sns: values[2], clt: values[3] };
};

// src/data/majorMvp.ts
var MAJOR_MVP_MAX_SUPPLY = 5;
var card = (id, player, team, country, role, tournament, rating, kd, adr) => ({
  id,
  player,
  team,
  country,
  role,
  tournament,
  ovr: 98,
  maxSupply: 5,
  stats: { aim: 98, rfl: 98, sns: 98, clt: 98 },
  majorStats: { rating, kd, adr }
});
var MAJOR_MVP_CARDS = [
  card("mvp_singapore_2026", "molodoy", "FURIA", "KZ", "AWPER", "Singapore 2026", "1.44", "1.58", "91.2"),
  card("mvp_cologne_2026", "m0NESY", "Falcons", "RU", "AWPER", "Cologne 2026", "1.25", "1.49", "82.4"),
  card("mvp_budapest_2025", "ZywOo", "Team Vitality", "FR", "AWPER", "Budapest 2025", "1.38", "1.52", "90.8"),
  card("mvp_austin_2025", "ZywOo", "Team Vitality", "FR", "AWPER", "Austin 2025", "1.42", "1.56", "93.1"),
  card("mvp_shanghai_2024", "donk", "Team Spirit", "RU", "ENTRY", "Shanghai 2024", "1.49", "1.64", "97.5"),
  card("mvp_copenhagen_2024", "jL", "Natus Vincere", "LT", "RIFLER", "Copenhagen 2024", "1.22", "1.26", "84.0"),
  card("mvp_paris_2023", "ZywOo", "Team Vitality", "FR", "AWPER", "Paris 2023", "1.39", "1.55", "91.6"),
  card("mvp_rio_2022", "Jame", "Outsiders", "RU", "IGL", "Rio 2022", "1.30", "1.62", "79.8"),
  card("mvp_antwerp_2022", "rain", "FaZe Clan", "NO", "ENTRY", "Antwerp 2022", "1.24", "1.25", "88.3"),
  card("mvp_stockholm_2021", "s1mple", "Natus Vincere", "UA", "AWPER", "Stockholm 2021", "1.47", "1.65", "95.2"),
  card("mvp_berlin_2019", "device", "Astralis", "DK", "AWPER", "Berlin 2019", "1.26", "1.38", "83.5"),
  card("mvp_katowice_2019", "Magisk", "Astralis", "DK", "RIFLER", "Katowice 2019", "1.28", "1.34", "86.1"),
  card("mvp_faceit_2018", "device", "Astralis", "DK", "AWPER", "FACEIT 2018", "1.34", "1.48", "87.9"),
  card("mvp_eleague_2018", "tarik", "Cloud9", "US", "IGL", "ELEAGUE 2018", "1.22", "1.24", "85.4"),
  card("mvp_krakow_2017", "AdreN", "Gambit", "KZ", "RIFLER", "Krakow 2017", "1.26", "1.31", "86.8"),
  card("mvp_eleague_2017", "Kjaerbye", "Astralis", "DK", "ENTRY", "ELEAGUE 2017", "1.19", "1.21", "84.2"),
  card("mvp_cologne_2016", "coldzera", "SK Gaming", "BR", "RIFLER", "Cologne 2016", "1.37", "1.52", "89.4"),
  card("mvp_columbus_2016", "coldzera", "Luminosity", "BR", "RIFLER", "Columbus 2016", "1.36", "1.48", "88.9"),
  card("mvp_cluj_2015", "kennyS", "EnVyUs", "FR", "AWPER", "Cluj-Napoca 2015", "1.23", "1.35", "81.7"),
  card("mvp_cologne_2015", "flusha", "Fnatic", "SE", "RIFLER", "Cologne 2015", "1.24", "1.33", "83.6"),
  card("mvp_katowice_2015", "olofmeister", "Fnatic", "SE", "ENTRY", "Katowice 2015", "1.31", "1.38", "89.0"),
  card("mvp_dreamhack_2014", "Happy", "LDLC", "FR", "IGL", "DreamHack 2014", "1.25", "1.32", "84.5"),
  card("mvp_cologne_2014", "friberg", "NiP", "SE", "ENTRY", "Cologne 2014", "1.17", "1.18", "82.1"),
  card("mvp_katowice_2014", "pashaBiceps", "Virtus.pro", "PL", "AWPER", "Katowice 2014", "1.38", "1.46", "91.4"),
  card("mvp_dreamhack_2013", "JW", "Fnatic", "SE", "AWPER", "DreamHack 2013", "1.23", "1.31", "83.0")
];
var MAJOR_MVP_BY_ID = new Map(MAJOR_MVP_CARDS.map((entry) => [entry.id, entry]));
var MAJOR_MVP_BY_NAME = new Map(MAJOR_MVP_CARDS.map((entry) => [entry.player.trim().toLowerCase(), entry]));
var majorMvpRoleFor = (role) => {
  if (role === "AWPER") return "AWPer";
  if (role === "ENTRY") return "Entry";
  if (role === "IGL") return "IGL";
  if (role === "SUPPORT") return "Lurker";
  return "Rifler";
};
var majorMvpBaseCard = (entry) => ({
  id: entry.id,
  name: entry.player,
  team: entry.team,
  country: entry.country,
  role: majorMvpRoleFor(entry.role),
  ovr: entry.ovr,
  aim: entry.stats.aim,
  rfl: entry.stats.rfl,
  sns: entry.stats.sns,
  clt: entry.stats.clt,
  tier: "OTW",
  rarity: "OTW",
  category: "male",
  portrait: proPortraitFor(entry.player),
  serial: void 0,
  oneOfOne: false,
  majorMvp: true,
  tournament: entry.tournament,
  majorStats: { ...entry.majorStats },
  majorMvpRole: entry.role,
  maxSupply: entry.maxSupply
});
var MAJOR_MVP_BASE_CARDS = MAJOR_MVP_CARDS.map(majorMvpBaseCard);
var rollMajorMvpSerial = (roll = Math.random()) => formatSerial(Math.min(MAJOR_MVP_MAX_SUPPLY, Math.max(1, Math.floor(roll * MAJOR_MVP_MAX_SUPPLY) + 1)), MAJOR_MVP_MAX_SUPPLY);

// src/services/packEngine.ts
var PACK_NAMES = {
  daily: "Daily Free Pack",
  starter: "Starter Pack",
  prime: "Prime Pack",
  wonderkid: "Wonderkid Pack",
  legend: "Legend Pack"
};
var PACK_PRICES = {
  daily: 0,
  starter: 1500,
  prime: 4e3,
  wonderkid: 7500,
  legend: 25e3
};
var PACK_XP = {
  daily: 40,
  starter: 75,
  prime: 75,
  wonderkid: 150,
  legend: 150
};
var PACK_PITY_LIMIT = 30;
var STORE_DISCOUNT_LEVEL = 10;
var STORE_DISCOUNT_DEEP_LEVEL = 35;
var STORE_DISCOUNT = 0.15;
var STORE_DISCOUNT_DEEP = 0.25;
var MANAGER_MAX_LEVEL = 50;
var EARLY_LEVEL_XP = [400, 500, 600, 800];
var STANDARD_LEVEL_XP = 1e3;
var packIds = ["daily", "starter", "prime", "wonderkid", "legend"];
var managerLevel = (xp) => {
  let remaining = Math.max(0, Math.floor(Number(xp) || 0));
  let level = 1;
  while (level < MANAGER_MAX_LEVEL && remaining >= (EARLY_LEVEL_XP[level - 1] ?? STANDARD_LEVEL_XP)) {
    remaining -= EARLY_LEVEL_XP[level - 1] ?? STANDARD_LEVEL_XP;
    level += 1;
  }
  return level;
};
var storeDiscount = (level) => level >= STORE_DISCOUNT_DEEP_LEVEL ? STORE_DISCOUNT_DEEP : level >= STORE_DISCOUNT_LEVEL ? STORE_DISCOUNT : 0;
var packUnitPrice = (id, level) => Math.round(PACK_PRICES[id] * (1 - storeDiscount(level)));
var UTC8_OFFSET_MS = 8 * 60 * 60 * 1e3;
var utc8DayKey = (timestamp) => new Date(timestamp + UTC8_OFFSET_MS).toISOString().slice(0, 10);
var isDailyClaimedToday = (dailyClaimAt, now = Date.now()) => Number(dailyClaimAt) > 0 && utc8DayKey(Number(dailyClaimAt)) === utc8DayKey(now);
var RARITY_RANK = Object.fromEntries(CARD_TAGS.map((tag2, index) => [tag2.name, index]));
var roleFromEco = (role) => role === "Support" ? "Lurker" : role;
var tierFromOvr = (ovr) => cardTagFor(ovr).name;
var patchRealRoster = () => {
  const roster = REAL_DB["Team Vitality"];
  const slot = roster?.findIndex(([name]) => name.trim().toLowerCase() === "jl") ?? -1;
  if (roster && slot >= 0) roster[slot] = ["apEX", "IGL", 84, "FR"];
  const entry = WORLD_PLAYERS.find((player) => player.team === "Team Vitality" && player.name.trim().toLowerCase() === "jl");
  if (entry) Object.assign(entry, { name: "apEX", role: "IGL", ovr: 84, country: "FR" });
};
patchRealRoster();
var RETIRED_NIGMA_NAMES = /* @__PURE__ */ new Set(["ana", "vilga"]);
var isRetiredNigmaName = (name) => RETIRED_NIGMA_NAMES.has(name.trim().toLowerCase());
var isRetiredNigmaCard = (card2) => REPLACED_FEMALE_TEAM_NAMES.has(card2.team) || isRetiredNigmaName(card2.name);
var seededDatabase = WORLD_PLAYERS.filter((player) => !REPLACED_FEMALE_TEAM_NAMES.has(player.team) && !isRetiredNigmaName(player.name)).map((player, index) => {
  const role = roleFromEco(player.role);
  const ovr = player.ovr;
  return {
    id: `player-${index + 1}`,
    name: player.name,
    team: player.team,
    country: player.country,
    role,
    ovr,
    tier: tierFromOvr(ovr),
    category: FEMALE_TEAM_NAMES.has(player.team) ? "female" : "male",
    ...roleSubStats(ovr, role, player.name)
  };
});
var seededNames = new Set(seededDatabase.map((card2) => card2.name.trim().toLowerCase()));
var extraPros = PRO_PLAYERS_2026.filter((player) => !seededNames.has(player.name.trim().toLowerCase()) && !isRetiredNigmaName(player.name)).map((player, index) => {
  const role = roleFromEco(player.role);
  return {
    id: `pro-${player.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${index + 1}`,
    name: player.name,
    team: player.team,
    country: player.country,
    role,
    ovr: player.ovr,
    tier: tierFromOvr(player.ovr),
    category: "male",
    ...roleSubStats(player.ovr, role, player.name)
  };
});
var bestSeedByName = /* @__PURE__ */ new Map();
[...seededDatabase, ...extraPros].forEach((card2) => {
  const key = card2.name.trim().toLowerCase();
  const current = bestSeedByName.get(key);
  if (!current || card2.ovr > current.ovr) bestSeedByName.set(key, card2);
});
var PLAYER_NAME_ALIASES = { techno: "techno4k", madss: "madsscs", elainekey: "elainekeycs" };
var playerNameKey = (name) => {
  const key = name.trim().toLowerCase();
  return PLAYER_NAME_ALIASES[key] ?? key;
};
var rosterSeedIds = new Set(seededDatabase.map((card2) => card2.id));
var seedCards = [...seededDatabase, ...extraPros].filter((card2) => !isRetiredNigmaCard(card2)).map((card2) => {
  const override = proOverrideFor(card2.name);
  const isLeadCard = bestSeedByName.get(card2.name.trim().toLowerCase())?.id === card2.id;
  const rosterOvr = isLeadCard && rosterSeedIds.has(card2.id) && card2.ovr >= 90 && card2.ovr <= 96 ? card2.ovr : void 0;
  const legacyOvr = override && isLeadCard ? override.ovr : FEMALE_TEAM_NAMES.has(card2.team) ? card2.ovr : scaleLegacyOvr(card2.ovr);
  const ovr = rosterOvr ?? Math.min(legacyOvr, 89);
  const tier = tierFromOvr(ovr);
  const role = override && isLeadCard ? roleFromEco(override.role) : card2.role;
  const team = card2.name.trim().toLowerCase() === "malbsmd" ? "G2 Esports" : override && isLeadCard ? override.team : card2.team;
  return {
    ...card2,
    team,
    country: override && isLeadCard ? override.country : card2.country,
    role,
    ovr,
    tier,
    ...roleSubStats(ovr, role, card2.name),
    portrait: proPortraitFor(card2.name),
    rarity: rarityForOvr(ovr),
    oneOfOne: false,
    serial: void 0
  };
});
var leadCardByName = /* @__PURE__ */ new Map();
seedCards.forEach((card2) => {
  const key = playerNameKey(card2.name);
  const current = leadCardByName.get(key);
  if (!current || card2.ovr > current.ovr) leadCardByName.set(key, card2);
});
var femaleEngineCards = FEMALE_PLAYERS.filter((player) => !isRetiredNigmaCard(player)).map((player, index) => ({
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
  category: "female",
  portrait: proPortraitFor(player.name),
  rarity: rarityForOvr(player.ovr),
  oneOfOne: false,
  serial: void 0
}));
var PACK_CARD_DATABASE = [
  ...seedCards.filter((card2) => leadCardByName.get(playerNameKey(card2.name)) === card2),
  ...femaleEngineCards
].filter((card2) => !isRetiredNigmaCard(card2));
var PRO_2026_NAMES = new Set(PRO_PLAYERS_2026.map((player) => player.name.trim().toLowerCase()));
var ACADEMY_DB_NAMES = new Set([
  ...Object.values(BRONZE_DB).flat(),
  ...Object.values(SILVER_DB).flat()
].map(([name]) => name.trim().toLowerCase()));
var FREE_STARTER_POOL = PACK_CARD_DATABASE.filter((card2) => {
  const name = card2.name.trim().toLowerCase();
  return (ACADEMY_DB_NAMES.has(name) || card2.category === "female") && !PRO_2026_NAMES.has(name) && !isTier1Star(card2.name) && !isRetiredNigmaCard(card2) && !card2.oneOfOne && card2.ovr <= 79;
});
var coachBonusesFor = (ovr) => ovr <= 54 ? { chemBonus: 1, tacticalBonus: 0 } : ovr <= 64 ? { chemBonus: 2, tacticalBonus: 0 } : ovr <= 79 ? { chemBonus: 3, tacticalBonus: 1 } : ovr <= 87 ? { chemBonus: 4, tacticalBonus: 1 } : { chemBonus: 5, tacticalBonus: 2 };
var ENGINE_COACHES = COACH_SEEDS.map((coach) => ({
  ...coach,
  category: "coach",
  tier: tierFromOvr(coach.ovr),
  ...coachBonusesFor(coach.ovr),
  ...typeof coach.chemBonus === "number" ? { chemBonus: coach.chemBonus } : {},
  ...typeof coach.tacticalBonus === "number" ? { tacticalBonus: coach.tacticalBonus } : {}
}));
var ELITE_COACHES = ENGINE_COACHES.filter((coach) => !coach.starter);
var COACH_PACK_DROP_RATE = { daily: 0.1, starter: 0.1, prime: 0.11, wonderkid: 0.11, legend: 0.12 };
var COACH_PACK_RANGE = { daily: [45, 64], starter: [45, 64], prime: [55, 82], wonderkid: [65, 88], legend: [80, 92] };
var randomId = () => {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj?.randomUUID) return cryptoObj.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
};
var defaultDeps = (now, managerName, clubName) => ({
  rng: Math.random,
  now,
  nextInstanceId: randomId,
  managerName,
  clubName
});
var pickCard = (pool, rng) => pool[Math.floor(rng() * pool.length)];
var toPackCard = (card2, deps) => {
  const instanceId = `${deps.nextInstanceId()}-${card2.id}`;
  const oneOfOne = Boolean(card2.oneOfOne);
  const tag2 = oneOfOne ? cardTagFor(99) : cardTagFor(card2.ovr);
  return {
    ...card2,
    instanceId,
    level: 1,
    tier: tag2.name,
    rarity: tag2.name,
    oneOfOne,
    serial: oneOfOne ? "1 OF 1" : card2.majorMvp ? rollMajorMvpSerial(deps.rng()) : rollSerialForOvr(card2.ovr, deps.rng(), deps.rng()),
    pulledBy: deps.managerName || "Manager",
    pulledAt: deps.now,
    packSource: "",
    matches: 0,
    mvps: 0
  };
};
var championCard = (deps) => {
  const cap = (value) => Math.min(99, Math.max(1, value));
  const champion = HLTV_NUMBER_ONE_CHAMPIONS[Math.floor(deps.rng() * HLTV_NUMBER_ONE_CHAMPIONS.length)];
  const ovr = champion.ovr;
  return toPackCard({
    id: `hltv-number-one-${champion.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    name: champion.name,
    team: champion.team,
    country: champion.country,
    category: champion.category ?? "male",
    role: roleFromEco(champion.role),
    tier: "1 of 1",
    ovr,
    aim: cap(ovr + 2),
    rfl: cap(ovr + 1),
    sns: cap(ovr + 1),
    clt: cap(ovr + 2),
    portrait: championPortraitFor(champion.name) ?? proPortraitFor(champion.name),
    rarity: "1 of 1",
    oneOfOne: true,
    serial: "1 OF 1",
    champion: "HLTV #1",
    realName: champion.realName,
    hltvYears: champion.years,
    hltvAdr: champion.adr,
    hltvKast: champion.kast,
    hltvMajors: champion.majors,
    hltvMajorsNote: champion.majorsNote,
    hltvTop20: champion.top20,
    hltvMvps: champion.mvps,
    careerSummary: champion.summary
  }, deps);
};
var majorMvpCard = (deps) => {
  const entry = MAJOR_MVP_CARDS[Math.floor(deps.rng() * MAJOR_MVP_CARDS.length)];
  return toPackCard(majorMvpBaseCard(entry), deps);
};
var bandPool = (min, max) => PACK_CARD_DATABASE.filter((card2) => card2.ovr >= min && card2.ovr <= max && !card2.oneOfOne && !isRetiredNigmaCard(card2));
var pullFromPool = (pool, min, max, deps) => {
  const inBand = pool.filter((card2) => card2.ovr >= min && card2.ovr <= max);
  if (inBand.length) return toPackCard(pickCard(inBand, deps.rng), deps);
  const reachable = pool.filter((card2) => card2.ovr >= min);
  if (!reachable.length) {
    const base2 = pool.reduce((best, card2) => card2.ovr > best.ovr ? card2 : best, pool[0]);
    const ovr2 = Math.min(max, Math.max(min, base2.ovr));
    return toPackCard({ ...base2, ovr: ovr2, ...roleSubStats(ovr2, base2.role, base2.name) }, deps);
  }
  const base = pickCard(reachable, deps.rng);
  const ceiling = Math.min(max, base.ovr);
  const ovr = min + Math.floor(deps.rng() * (ceiling - min + 1));
  return toPackCard({
    ...base,
    ovr,
    tier: tierFromOvr(ovr),
    rarity: rarityForOvr(ovr),
    ...roleSubStats(ovr, base.role, base.name)
  }, deps);
};
var pullBand = (min, max, deps) => pullFromPool(bandPool(0, 99), min, max, deps);
var pullAcademy = (min, max, deps) => pullFromPool(FREE_STARTER_POOL, min, max, deps);
var generatePack = (id, forceIcon, deps) => {
  const rollCard = () => {
    const band = rollPackBand(id, deps.rng());
    if (id === "daily" || id === "starter") return pullAcademy(band.min, band.max, deps);
    if (id === "legend" && band.min === 99 && band.max === 99) return championCard(deps);
    if (id === "legend" && band.min === 98 && band.max === 98) return majorMvpCard(deps);
    const maxOvr = Math.min(band.max, PACK_ODDS[id].maxOvr);
    return pullBand(band.min, maxOvr, deps);
  };
  const cards = [rollCard(), rollCard(), rollCard()];
  if (forceIcon) {
    if (id === "legend") cards[0] = pullBand(95, 96, deps);
    else if (id === "wonderkid") cards[0] = pullBand(90, 92, deps);
    else if (id === "prime") cards[0] = pullBand(76, 79, deps);
  }
  return cards;
};
var rollCoachDrop = (packId, ownedIds, deps) => {
  if (deps.rng() >= COACH_PACK_DROP_RATE[packId]) return null;
  const [min, max] = COACH_PACK_RANGE[packId];
  const inBand = ELITE_COACHES.filter((coach2) => coach2.ovr >= min && coach2.ovr <= max && !ownedIds.includes(coach2.id));
  const fallback = packId === "daily" || packId === "starter" ? ELITE_COACHES.filter((coach2) => coach2.ovr <= max && !ownedIds.includes(coach2.id)) : ELITE_COACHES.filter((coach2) => !ownedIds.includes(coach2.id));
  const available = inBand.length ? inBand : fallback;
  if (!available.length) return null;
  const coach = pickCard(available, deps.rng);
  return {
    ...coach,
    instanceId: `${coach.id}-${deps.nextInstanceId()}`,
    stars: 1,
    packSource: PACK_NAMES[packId],
    pulledBy: deps.managerName || "Manager",
    pulledAt: deps.now
  };
};
var withOrigin = (card2, packName) => ({
  ...card2,
  packSource: card2.packSource || packName,
  ...card2.fallbackCard ? { fallbackCard: withOrigin(card2.fallbackCard, packName) } : {}
});
var fail = (request, code, message) => ({
  ok: false,
  requestId: request.requestId,
  packId: request.packId,
  error: { code, message }
});
var planPackOpen = (profile, request, options = {}) => {
  const id = request.packId;
  if (!packIds.includes(id)) return fail(request, "INVALID_PACK", "Unknown pack.");
  const quantity = id === "daily" ? 1 : Number(request.quantity ?? 1);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 5) {
    return fail(request, "INVALID_QUANTITY", "Pack quantity must be between 1 and 5.");
  }
  const source = request.source;
  if (source !== "paid" && source !== "daily" && source !== "reward") {
    return fail(request, "INVALID_SOURCE", "Unknown pack source.");
  }
  const now = options.now ?? Date.now();
  const managerXp = Number(profile.managerXp);
  const level = Number.isFinite(managerXp) && managerXp >= 0 ? managerLevel(managerXp) : Math.max(1, Math.min(MANAGER_MAX_LEVEL, Math.floor(Number(profile.level) || 1)));
  const unitPrice = packUnitPrice(id, level);
  const totalPrice = unitPrice * quantity;
  const coinsBefore = Math.max(0, Math.floor(Number(profile.coins) || 0));
  let freePacks = Array.isArray(profile.freePacks) ? profile.freePacks.filter((entry) => typeof entry === "string") : [];
  let dailyClaimAt = 0;
  if (source === "daily") {
    if (id !== "daily") return fail(request, "INVALID_SOURCE", "Only the Daily Pack is free daily.");
    if (profile.dailyClaimedToday) return fail(request, "DAILY_ALREADY_CLAIMED", "The daily free pack is already claimed today.");
    dailyClaimAt = now;
  } else if (source === "reward") {
    const index = freePacks.indexOf(id);
    if (index < 0) return fail(request, "FREE_PACK_NOT_AVAILABLE", "No free pack of this type is waiting.");
    freePacks = [...freePacks.slice(0, index), ...freePacks.slice(index + 1)];
  } else {
    if (id === "daily") return fail(request, "INVALID_SOURCE", "The Daily Pack uses the daily source.");
    if (coinsBefore < totalPrice) return fail(request, "INSUFFICIENT_COINS", "Not enough coins.");
  }
  const packName = PACK_NAMES[id];
  const deps = {
    ...defaultDeps(now, profile.managerName || "Manager", profile.clubName || "Club"),
    ...options.rng ? { rng: options.rng } : {},
    ...options.nextInstanceId ? { nextInstanceId: options.nextInstanceId } : {},
    now
  };
  let pity = Math.max(0, Math.min(PACK_PITY_LIMIT, Math.floor(Number(profile.pity) || 0)));
  const pityBefore = pity;
  let pityHit = false;
  const generated = [];
  const coaches = [];
  const ownedCoachIds = [...profile.ownedCoachIds ?? []];
  for (let index = 0; index < quantity; index += 1) {
    const guarantee = id !== "daily" && id !== "starter" && pity >= PACK_PITY_LIMIT;
    const cards = generatePack(id, guarantee, deps);
    for (const card2 of cards) {
      let stored = card2;
      if (stored.oneOfOne) {
        const fallback = pullBand(95, 96, deps);
        fallback.instanceId = stored.instanceId;
        stored = { ...stored, fallbackCard: fallback };
      }
      if (stored.majorMvp) {
        const fallback = pullBand(95, 96, deps);
        fallback.instanceId = stored.instanceId;
        stored = { ...stored, fallbackCard: fallback };
      }
      generated.push(withOrigin(stored, packName));
    }
    const coach = rollCoachDrop(id, ownedCoachIds, deps);
    if (coach) {
      coaches.push(coach);
      ownedCoachIds.push(coach.id);
    }
    if (id !== "daily") {
      if (guarantee) pityHit = true;
      const rolledMythic = cards.some((card2) => RARITY_RANK[cardTagForCard(card2).name] >= RARITY_RANK.Mythic);
      pity = rolledMythic ? 0 : Math.min(PACK_PITY_LIMIT, pity + 1);
    }
  }
  return {
    ok: true,
    requestId: request.requestId,
    packId: id,
    quantity,
    source,
    unitPrice,
    totalPrice,
    coinsBefore,
    coinsAfter: coinsBefore - (source === "paid" ? totalPrice : 0),
    cards: generated,
    coaches,
    pityBefore,
    pity,
    pityHit,
    xpGain: PACK_XP[id] * quantity,
    dailyClaimAt,
    freePacks,
    season: Math.max(1, Math.floor(Number(profile.season) || 1))
  };
};
export {
  ENGINE_COACHES,
  FREE_STARTER_POOL,
  MANAGER_MAX_LEVEL,
  PACK_CARD_DATABASE,
  PACK_NAMES,
  PACK_PITY_LIMIT,
  PACK_PRICES,
  PACK_XP,
  STORE_DISCOUNT,
  STORE_DISCOUNT_DEEP,
  STORE_DISCOUNT_DEEP_LEVEL,
  STORE_DISCOUNT_LEVEL,
  isDailyClaimedToday,
  managerLevel,
  packIds,
  packUnitPrice,
  planPackOpen,
  storeDiscount,
  utc8DayKey
};
