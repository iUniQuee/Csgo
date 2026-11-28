/**
 * 2026 CS2 pro portrait + roster source.
 *
 * Portrait URLs point at Liquipedia Commons files. A missing/broken URL is
 * expected at runtime: FutCard falls back to the built-in silhouette + team
 * emblem instead of showing a broken image.
 */
export type RarityBand = 'Common' | 'Uncommon' | 'Rare' | 'Epic' | 'Wonderkid' | 'Era' | 'Legendary' | 'TOTW' | 'Mythic' | 'Major MVP' | '1 of 1';

export type ProPlayer2026 = {
  name: string;
  team: string;
  ovr: number;
  role: 'Entry' | 'AWPer' | 'IGL' | 'Rifler' | 'Lurker';
  country: string;
  portrait?: string;
};

const photo = (url: string): string => url;

/** Verified 640/768px portraits served by Drop Guide's public player profiles. */
export const PRO_PORTRAITS: Record<string, string> = {
  ZywOo: photo('https://dropguidecs2.com/assets/optimized/zywoo-f41b6cd1-640.webp'),
  donk: photo('https://dropguidecs2.com/assets/optimized/donk-2069bed0-640.webp'),
  m0NESY: photo('https://dropguidecs2.com/assets/optimized/m0nesy-4b79ba1f-640.webp'),
  NiKo: photo('https://dropguidecs2.com/assets/optimized/niko-a5bb37e8-640.webp'),
  ropz: photo('https://dropguidecs2.com/assets/optimized/ropz-a139cf33-640.webp'),
  s1mple: photo('https://dropguidecs2.com/assets/optimized/s1mple-0269fcfa-640.webp'),
  sh1ro: photo('https://dropguidecs2.com/assets/optimized/sh1ro-portrait-v2-1c6e5560-640.webp'),
  b1t: photo('https://dropguidecs2.com/assets/optimized/b1t-portrait-v2-6f73be0e-640.webp'),
  KSCERATO: photo('https://dropguidecs2.com/assets/optimized/kscerato-portrait-v2-ff0ffa61-640.webp'),
  FalleN: photo('https://dropguidecs2.com/assets/optimized/fallen-557fb51d-640.webp'),
  YEKINDAR: photo('https://dropguidecs2.com/assets/optimized/yekindar-portrait-v2-2c8f3763-640.webp'),
  molodoy: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/molodoy-768.webp'),
  Spinx: photo('https://dropguidecs2.com/assets/optimized/spinx-portrait-v2-1aea49b5-640.webp'),
  xertioN: photo('https://dropguidecs2.com/assets/optimized/xertion-portrait-v2-a5931eac-640.webp'),
  torzsi: photo('https://dropguidecs2.com/assets/optimized/torzsi-portrait-v2-dd59331d-640.webp'),
  flameZ: photo('https://dropguidecs2.com/assets/optimized/flamez-ca849e6b-640.webp'),
  broky: photo('https://dropguidecs2.com/assets/optimized/broky-f1e2187b-640.webp'),
  XANTARES: photo('https://dropguidecs2.com/assets/optimized/xantares-fd737603-640.webp'),
  Jimpphat: photo('https://dropguidecs2.com/assets/optimized/jimpphat-portrait-v2-bb98f101-640.webp'),
  Techno4K: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/techno-768.webp'),
  '910': photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/910-768.webp'),
  bLitz: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/blitz-768.webp'),
  Senzu: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/senzu-768.webp'),
  mzinho: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/mzinho-768.webp'),
  karrigan: photo('https://dropguidecs2.com/assets/optimized/karrigan-759e741f-640.webp'),
  Aleksib: photo('https://dropguidecs2.com/assets/optimized/aleksib-579c352b-640.webp'),
  apEX: photo('https://dropguidecs2.com/assets/optimized/apex-dfbd72fd-640.webp'),
  rain: photo('https://dropguidecs2.com/assets/optimized/rain-493b99cb-640.webp'),
  Twistzz: photo('https://dropguidecs2.com/assets/optimized/twistzz-cd90f7d2-640.webp'),
  EliGE: photo('https://dropguidecs2.com/assets/optimized/elige-21e9107a-640.webp'),
  cadiaN: photo('https://dropguidecs2.com/assets/optimized/cadian-portrait-v2-990029d5-640.webp'),
  Jame: photo('https://dropguidecs2.com/assets/optimized/jame-portrait-v2-96048606-640.webp'),
  'huNter-': photo('https://dropguidecs2.com/assets/optimized/hunter-portrait-v2-f81ba75f-640.webp'),
  stavn: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/stavn-768.webp'),
  jabbi: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/jabbi-768.webp'),
  frozen: photo('https://dropguidecs2.com/assets/optimized/frozen-portrait-v2-d658cf9a-640.webp'),
  mezii: photo('https://dropguidecs2.com/assets/optimized/mezii-portrait-v2-bd3fe0a9-640.webp'),
  Magisk: photo('https://dropguidecs2.com/assets/optimized/magisk-portrait-v2-37fafdd1-640.webp'),
  yuurih: photo('https://dropguidecs2.com/assets/optimized/yuurih-portrait-v2-076f35d9-640.webp'),
  zont1x: photo('https://dropguidecs2.com/assets/optimized/zont1x-portrait-v2-4312abc1-640.webp'),
  tN1R: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/tn1r-768.webp'),
  PR: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/pr-768.webp'),
  device: photo('https://dropguidecs2.com/assets/optimized/dev1ce-69f6beff-640.webp'),
  chopper: photo('https://dropguidecs2.com/assets/player-illustrations/chopper-portrait-v2.webp'),
  magixx: photo('https://dropguidecs2.com/assets/player-illustrations/magixx-portrait-v2.webp'),
  jL: photo('https://dropguidecs2.com/assets/player-illustrations/jl-portrait-v2.webp'),
  iM: photo('https://dropguidecs2.com/assets/player-illustrations/im-portrait-v2.webp'),
  w0nderful: photo('https://dropguidecs2.com/assets/player-illustrations/w0nderful-portrait-v2.webp'),
  malbsMd: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/malbsmd-768.webp'),
  Snax: photo('https://dropguidecs2.com/assets/player-illustrations/snax.webp'),
  HeavyGod: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/heavygod-768.webp'),
  NertZ: photo('https://dropguidecs2.com/assets/player-illustrations/nertz-portrait-v2.webp'),
  sunPayus: photo('https://dropguidecs2.com/assets/player-illustrations/sunpayus-portrait-v2.webp'),
  Wicadia: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/wicadia-768.webp'),
  MAJ3R: photo('https://dropguidecs2.com/assets/player-illustrations/maj3r-portrait-v2.webp'),
  woxic: photo('https://dropguidecs2.com/assets/player-illustrations/woxic-portrait-v2.webp'),
  NAF: photo('https://dropguidecs2.com/assets/player-illustrations/naf-portrait-v2.webp'),
  skullz: photo('https://csdb.gg/images/players/skullz.webp'),
  insani: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/insani-768.webp'),
  biguzera: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/biguzera-768.webp'),
  snow: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/snow-768.webp'),
  dgt: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/dgt-768.webp'),
  try: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/try-768.webp'),
  exit: photo('https://csdb.gg/images/players/exit.webp'),
  Vexite: photo('https://csdb.gg/images/players/vexite.webp'),
  liazz: photo('https://csdb.gg/images/players/liazz.webp'),
  Dexter: photo('https://csdb.gg/images/players/dexter.webp'),
  JamYoung: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/jamyoung-768.webp'),
  Jee: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/jee-768.webp'),
  Mercury: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/mercury-768.webp'),
  z4kr: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/z4kr-768.webp'),
  Brollan: photo('https://dropguidecs2.com/assets/player-illustrations/brollan-portrait-v2.webp'),
  siuhy: photo('https://dropguidecs2.com/assets/player-illustrations/siuhy-portrait-v2.webp'),
  gla1ve: photo('https://dropguidecs2.com/assets/player-illustrations/gla1ve-portrait-v2.webp'),
  blameF: photo('https://dropguidecs2.com/assets/player-illustrations/blamef-portrait-v2.webp'),
  k0nfig: photo('https://csdb.gg/images/players/k0nfig.webp'),
  hallzerk: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/hallzerk-768.webp'),
  Grim: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/grim-768.webp'),
  JT: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/jt-768.webp'),
  floppy: photo('https://csdb.gg/images/players/floppy.webp'),
  oSee: photo('https://csdb.gg/images/players/osee.webp'),
  HObbit: photo('https://dropguidecs2.com/assets/player-illustrations/hobbit-portrait-v2.webp'),
  electronic: photo('https://dropguidecs2.com/assets/player-illustrations/electronic-portrait-v2.webp'),
  Perfecto: photo('https://dropguidecs2.com/assets/player-illustrations/perfecto-portrait-v2.webp'),
  Boombl4: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/boombl4-768.webp'),
  FL1T: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/fl1t-768.webp'),
  fame: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/fame-768.webp'),
  n0rb3r7: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/n0rb3r7-768.webp'),
  ICY: photo('https://csdb.gg/images/players/icy.webp'),
  B1ad3: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/b1ad3-768.webp'),
  zonic: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/zonic-768.webp'),
  maaRaa: photo('https://shot.band/esports/portraits/new-f39bf1df-049d-4170-874c-4cf7e5a68989-c62688f2b38e-720.webp'),
  XTQZZZ: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/xtqzzz-768.webp'),
  groove: photo('https://shot.band/esports/portraits/105-groove-ce293a14e8c3-720.webp'),
  sycrone: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/sycrone-768.webp'),
  olofmeister: photo('https://dropguidecs2.com/assets/player-illustrations/olofmeister-portrait-v2.webp'),
  coldzera: photo('https://dropguidecs2.com/assets/player-illustrations/coldzera.webp'),
  flusha: photo('https://csdb.gg/images/players/flusha.webp'),
  JW: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/jw-768.webp'),
  Krimz: photo('https://dropguidecs2.com/assets/player-illustrations/krimz-portrait-v2.webp'),
  GeT_RiGhT: photo('https://dropguidecs2.com/assets/optimized/get_right-76d91133-768.webp'),
  f0rest: photo('https://dropguidecs2.com/assets/optimized/f0rest-e7809463-768.webp'),
  PashaBiceps: photo('https://dropguidecs2.com/assets/optimized/pashabiceps-cf94f4c7-768.webp'),
  ScreaM: photo('https://dropguidecs2.com/assets/player-illustrations/scream-portrait-v2.webp'),
  kennyS: photo('https://dropguidecs2.com/assets/optimized/kennys-9b9c60b8-768.webp'),
  shox: photo('https://dropguidecs2.com/assets/player-illustrations/shox.webp'),
  'NBK-': photo('https://csdb.gg/images/players/nbk.webp'),
  dupreeh: photo('https://dropguidecs2.com/assets/player-illustrations/dupreeh.webp'),
  Xyp9x: photo('https://dropguidecs2.com/assets/player-illustrations/xyp9x-portrait-v2.webp'),
  Zeus: photo('https://csdb.gg/images/players/zeus.webp'),
  Edward: photo('https://csdb.gg/images/players/edward.webp'),
  flamie: photo('https://csdb.gg/images/players/flamie.webp'),
  GuardiaN: photo('https://dropguidecs2.com/assets/player-illustrations/guardian-portrait-v2.webp'),
  tarik: photo('https://csdb.gg/images/players/tarik.webp'),
  Stewie2K: photo('https://dropguidecs2.com/assets/player-illustrations/stewie2k.webp'),
  nitr0: photo('https://dropguidecs2.com/assets/player-illustrations/nitr0-portrait-v2.webp'),
  autimatic: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/autimatic-768.webp'),
  Skadoodle: photo('https://csdb.gg/images/players/skadoodle.webp'),
  CeRq: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/cerq-768.webp'),
  Brehze: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/brehze-768.webp'),
  Ethan: photo('https://csdb.gg/images/players/ethan.webp'),
  tabseN: photo('https://dropguidecs2.com/assets/player-illustrations/tabsen.webp'),
  syrsoN: photo('https://csdb.gg/images/players/syrson.webp'),
  faveN: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/faven-768.webp'),
  k1to: photo('https://csdb.gg/images/players/k1to.webp'),
  mantuu: photo('https://csdb.gg/images/players/mantuu.webp'),
  degster: photo('https://csdb.gg/images/players/degster.webp'),
  mir: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/mir-768.webp'),
  Qikert: photo('https://csdb.gg/images/players/qikert.webp'),
  buster: photo('https://csdb.gg/images/players/buster.webp'),
  SANJI: photo('https://csdb.gg/images/players/sanji.webp'),
  Norwi: photo('https://csdb.gg/images/players/norwi.webp'),
  'KaiR0N-': photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/kair0n-768.webp'),
  ArtFr0st: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/artfr0st-768.webp'),
  zorte: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/zorte-768.webp'),
  Patsi: photo('https://csdb.gg/images/players/patsi.webp'),
  sdy: photo('https://csdb.gg/images/players/sdy.webp'),
  headtr1ck: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/headtr1ck-768.webp'),
  rigoN: photo('https://csdb.gg/images/players/rigon.webp'),
  NEO: photo('https://dropguidecs2.com/assets/player-illustrations/neo.webp'),
  TaZ: photo('https://dropguidecs2.com/assets/player-illustrations/taz-portrait-v2.webp'),
  Dosia: photo('https://csdb.gg/images/players/dosia.webp'),
  seized: photo('https://csdb.gg/images/players/seized.webp'),
  mou: photo('https://csdb.gg/images/players/mou.webp'),
  BnTeT: photo('https://csdb.gg/images/players/bntet.webp'),
  xccurate: photo('https://csdb.gg/images/players/xccurate.webp'),
  somebody: photo('https://csdb.gg/images/players/somebody.webp'),
  Attacker: photo('https://csdb.gg/images/players/attacker.webp'),
  Summer: photo('https://csdb.gg/images/players/summer.webp'),
  RpK: photo('https://csdb.gg/images/players/rpk.webp'),
  dd: photo('https://csdb.gg/images/players/dd.webp'),
  chelo: photo('https://csdb.gg/images/players/chelo.webp'),
  arT: photo('https://csdb.gg/images/players/art.webp'),
  boltz: photo('https://csdb.gg/images/players/boltz.webp'),
  fer: photo('https://csdb.gg/images/players/fer.webp'),
  fnx: photo('https://csdb.gg/images/players/fnx.webp'),
  TACO: photo('https://csdb.gg/images/players/taco.webp'),
  HEN1: photo('https://csdb.gg/images/players/hen1.webp'),
  LUCAS1: photo('https://csdb.gg/images/players/lucas1.webp'),
  felps: photo('https://csdb.gg/images/players/felps.webp'),
  jks: photo('https://csdb.gg/images/players/jks.webp'),
  AZR: photo('https://csdb.gg/images/players/azr.webp'),
  ChildKing: photo('https://csdb.gg/images/players/childking.webp'),
  Starry: photo('https://csdb.gg/images/players/starry.webp'),
  ErkaSt: photo('https://csdb.gg/images/players/erkast.webp'),
  kabal: photo('https://csdb.gg/images/players/kabal.webp'),
  nin9: photo('https://csdb.gg/images/players/nin9.webp'),
  Bart4k: photo('https://csdb.gg/images/players/bart4k.webp'),
  dobu: photo('https://csdb.gg/images/players/dobu.webp'),
  sk0R: photo('https://csdb.gg/images/players/sk0r.webp'),
  yAmi: photo('https://csdb.gg/images/players/yami.webp'),
  story: photo('https://csdb.gg/images/players/story.webp'),
  ricKeh: photo('https://csdb.gg/images/players/rickeh.webp'),
  'kNgV-': photo('https://csdb.gg/images/players/kngv.webp'),
  saffee: photo('https://csdb.gg/images/players/saffee.webp'),
  nqz: photo('https://csdb.gg/images/players/nqz.webp'),
  brnz4n: photo('https://csdb.gg/images/players/brnz4n.webp'),
  INS: photo('https://csdb.gg/images/players/ins.webp'),
  Gratisfaction: photo('https://csdb.gg/images/players/gratisfaction.webp'),
  malta: photo('https://csdb.gg/images/players/malta.webp'),
  aliStair: photo('https://csdb.gg/images/players/alistair.webp'),
  Hatz: photo('https://csdb.gg/images/players/hatz.webp'),
  USTILO: photo('https://csdb.gg/images/players/ustilo.webp'),
  Moseyuh: photo('https://csdb.gg/images/players/moseyuh.webp'),
  westmelon: photo('https://csdb.gg/images/players/westmelon.webp'),
  freeman: photo('https://csdb.gg/images/players/freeman.webp'),
  captainMo: photo('https://csdb.gg/images/players/captainmo.webp'),
  daps: photo('https://csdb.gg/images/players/daps.webp'),
  junior: photo('https://csdb.gg/images/players/junior.webp'),
  oBo: photo('https://csdb.gg/images/players/obo.webp'),
  RUSH: photo('https://csdb.gg/images/players/rush.webp'),
  stanislaw: photo('https://csdb.gg/images/players/stanislaw.webp'),
  shahZaM: photo('https://csdb.gg/images/players/shahzam.webp'),
  Demqq: photo('https://csdb.gg/images/players/demqq.webp'),
  rallen: photo('https://csdb.gg/images/players/rallen.webp'),
  mhL: photo('https://csdb.gg/images/players/mhl.webp'),
  Goofy: photo('https://csdb.gg/images/players/goofy.webp'),
  Kylar: photo('https://csdb.gg/images/players/kylar.webp'),
  mopoz: photo('https://csdb.gg/images/players/mopoz.webp'),
  dav1g: photo('https://csdb.gg/images/players/dav1g.webp'),
  JDC: photo('https://csdb.gg/images/players/jdc.webp'),
  alex: photo('https://csdb.gg/images/players/alex.webp'),
  // Fifth wave: Tier-2 and young European / international profiles. Every CSDB
  // URL below returned HTTP 200; the three portraits outside CSDB use verified
  // HLTV images through a public image proxy. Broken URLs still fall back to
  // the built-in silhouette.
  isak: photo('https://csdb.gg/images/players/isak.webp'),
  maxx: photo('https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2FFcuMjBajZ0nHqIyUBp7a3v.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D7add8e5baf5911bd4cc01e8eda97224f&w=400&output=webp'),
  pau: photo('https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fgallerypicture%2F2zILj2vZ81Cip-r5ZZu36N.jpg%3Fbg%3D3e4c54%26h%3D200%26ixlib%3Djava-2.1.0%26rect%3D1498%252C550%252C2156%252C2156%26w%3D200%26s%3D530bc40ec5635170550a37c36342c2d8&w=400&output=webp'),
  kaze: photo('https://csdb.gg/images/players/kaze.webp'),
  CYPHER: photo('https://csdb.gg/images/players/cypher.webp'),
  volt: photo('https://csdb.gg/images/players/volt.webp'),
  Thomas: photo('https://csdb.gg/images/players/thomas.webp'),
  smooya: photo('https://csdb.gg/images/players/smooya.webp'),
  sausol: photo('https://csdb.gg/images/players/sausol.webp'),
  AdamS: photo('https://csdb.gg/images/players/adams.webp'),
  MartinezSa: photo('https://csdb.gg/images/players/martinezsa.webp'),
  ewjerkz: photo('https://csdb.gg/images/players/ewjerkz.webp'),
  roman: photo('https://wsrv.nl/?url=https%3A%2F%2Fimg-cdn.hltv.org%2Fplayerbodyshot%2Ff37Yu0QpoPlAnkIeyDbeLG.png%3Fixlib%3Djava-2.1.0%26w%3D400%26s%3D0842ab20bab4250a2e4db22b212b4054&w=400&output=webp'),
  MUTiRiS: photo('https://csdb.gg/images/players/mutiris.webp'),
  arrozdoce: photo('https://csdb.gg/images/players/arrozdoce.webp'),
  ag1l: photo('https://csdb.gg/images/players/ag1l.webp'),
  bodyy: photo('https://csdb.gg/images/players/bodyy.webp'),
  Lucky: photo('https://csdb.gg/images/players/lucky.webp'),
  Maka: photo('https://csdb.gg/images/players/maka.webp'),
  Djoko: photo('https://csdb.gg/images/players/djoko.webp'),
  Ex3rcice: photo('https://csdb.gg/images/players/ex3rcice.webp'),
  afro: photo('https://csdb.gg/images/players/afro.webp'),
  Hadji: photo('https://csdb.gg/images/players/hadji.webp'),
  Kyojin: photo('https://csdb.gg/images/players/kyojin.webp'),
  misutaaa: photo('https://csdb.gg/images/players/misutaaa.webp'),
  Jackz: photo('https://csdb.gg/images/players/jackz.webp'),
  Nivera: photo('https://csdb.gg/images/players/nivera.webp'),
  keoz: photo('https://csdb.gg/images/players/keoz.webp'),
  'slaxz-': photo('https://csdb.gg/images/players/slaxz.webp'),
  Krimbo: photo('https://csdb.gg/images/players/krimbo.webp'),
  hyped: photo('https://csdb.gg/images/players/hyped.webp'),
  tiziaN: photo('https://csdb.gg/images/players/tizian.webp'),
  spiidi: photo('https://csdb.gg/images/players/spiidi.webp'),
  denis: photo('https://csdb.gg/images/players/denis.webp'),
  draken: photo('https://csdb.gg/images/players/draken.webp'),
  Plopski: photo('https://csdb.gg/images/players/plopski.webp'),
  nawwk: photo('https://csdb.gg/images/players/nawwk.webp'),
  twist: photo('https://csdb.gg/images/players/twist.webp'),
  hampus: photo('https://csdb.gg/images/players/hampus.webp'),
  ztr: photo('https://csdb.gg/images/players/ztr.webp'),
  phzy: photo('https://csdb.gg/images/players/phzy.webp'),
  Tauson: photo('https://csdb.gg/images/players/tauson.webp'),
  nicoodoz: photo('https://csdb.gg/images/players/nicoodoz.webp'),
  roeJ: photo('https://csdb.gg/images/players/roej.webp'),
  sjuush: photo('https://csdb.gg/images/players/sjuush.webp'),
  TeSeS: photo('https://csdb.gg/images/players/teses.webp'),
  Snappi: photo('https://csdb.gg/images/players/snappi.webp'),
  maden: photo('https://csdb.gg/images/players/maden.webp'),
  Anlelele: photo('https://csdb.gg/images/players/anlelele.webp'),
  Altekz: photo('https://csdb.gg/images/players/altekz.webp'),
};

/** The 2026 roster / ratings used to replace the legacy seed rows. */
export const PRO_PLAYERS_2026: ProPlayer2026[] = [
  { name: 'ZywOo', team: 'Team Vitality', ovr: 97, role: 'AWPer', country: 'FR' },
  { name: 'ropz', team: 'Team Vitality', ovr: 92, role: 'Rifler', country: 'EE' },
  { name: 'flameZ', team: 'Team Vitality', ovr: 89, role: 'Entry', country: 'IL' },
  { name: 'mezii', team: 'Team Vitality', ovr: 86, role: 'IGL', country: 'GB' },
  { name: 'm0NESY', team: 'Team Falcons', ovr: 95, role: 'AWPer', country: 'RU' },
  { name: 'NiKo', team: 'Team Falcons', ovr: 93, role: 'Rifler', country: 'BA' },
  { name: 'karrigan', team: 'Team Falcons', ovr: 82, role: 'IGL', country: 'DK' },
  { name: 'molodoy', team: 'FURIA', ovr: 93, role: 'AWPer', country: 'KZ' },
  { name: 'KSCERATO', team: 'FURIA', ovr: 92, role: 'Lurker', country: 'BR' },
  { name: 'YEKINDAR', team: 'FURIA', ovr: 90, role: 'Entry', country: 'LV' },
  { name: 'yuurih', team: 'FURIA', ovr: 88, role: 'Rifler', country: 'BR' },
  { name: 'FalleN', team: 'FURIA', ovr: 90, role: 'IGL', country: 'BR' },
  { name: 'donk', team: 'Team Spirit', ovr: 96, role: 'Entry', country: 'RU' },
  { name: 'sh1ro', team: 'Team Spirit', ovr: 92, role: 'AWPer', country: 'RU' },
  { name: 'zont1x', team: 'Team Spirit', ovr: 87, role: 'Rifler', country: 'UA' },
  { name: 'tN1R', team: 'Team Spirit', ovr: 83, role: 'IGL', country: 'BY' },
  { name: 'Spinx', team: 'MOUZ', ovr: 91, role: 'Rifler', country: 'IL' },
  { name: 'xertioN', team: 'MOUZ', ovr: 92, role: 'Lurker', country: 'IL' },
  { name: 'torzsi', team: 'MOUZ', ovr: 91, role: 'AWPer', country: 'HU' },
  { name: 'PR', team: 'MOUZ', ovr: 88, role: 'IGL', country: 'PL' },
  { name: 's1mple', team: 'BC.Game', ovr: 91, role: 'AWPer', country: 'UA' },
  { name: 'Magisk', team: 'BC.Game', ovr: 82, role: 'IGL', country: 'DK' },
  { name: 'Senzu', team: 'BC.Game', ovr: 88, role: 'Rifler', country: 'MN' },
  { name: 'mzinho', team: 'BC.Game', ovr: 87, role: 'Entry', country: 'MN' },
  { name: 'device', team: '100 Thieves', ovr: 90, role: 'AWPer', country: 'DK' },
  { name: 'b1t', team: 'NAVI', ovr: 89, role: 'Rifler', country: 'UA' },
  { name: 'w0nderful', team: 'NAVI', ovr: 88, role: 'AWPer', country: 'UA' },
  { name: 'Aleksib', team: 'NAVI', ovr: 85, role: 'IGL', country: 'FI' },
  { name: 'Jimpphat', team: 'Aurora', ovr: 86, role: 'Lurker', country: 'FI' },
  { name: 'XANTARES', team: 'Aurora', ovr: 90, role: 'Entry', country: 'TR' },
  { name: 'broky', team: 'FaZe Clan', ovr: 88, role: 'AWPer', country: 'LV' },
  { name: 'frozen', team: 'FaZe Clan', ovr: 88, role: 'Rifler', country: 'SK' },
  { name: 'Twistzz', team: 'FaZe Clan', ovr: 87, role: 'Entry', country: 'CA' },
  { name: 'rain', team: 'FaZe Clan', ovr: 84, role: 'Rifler', country: 'NO' },
  { name: 'Techno4K', team: 'The MongolZ', ovr: 88, role: 'Entry', country: 'MN' },
  { name: '910', team: 'The MongolZ', ovr: 86, role: 'IGL', country: 'MN' },
  { name: 'bLitz', team: 'The MongolZ', ovr: 85, role: 'Rifler', country: 'MN' },
  { name: 'fury5k', team: 'Eruption', ovr: 74, role: 'Rifler', country: 'MN' },
  { name: 'ROUX', team: 'Chinggis Warriors', ovr: 76, role: 'Entry', country: 'MN' },
  { name: 'apEX', team: 'Team Vitality', ovr: 84, role: 'IGL', country: 'FR' },
  { name: 'EliGE', team: 'Team Liquid', ovr: 87, role: 'Entry', country: 'US' },
  { name: 'cadiaN', team: 'Team Liquid', ovr: 85, role: 'AWPer', country: 'DK' },
  { name: 'Jame', team: 'PARIVISION', ovr: 88, role: 'AWPer', country: 'RU' },
  { name: 'huNter-', team: 'G2 Esports', ovr: 87, role: 'IGL', country: 'BA' },
  { name: 'malbsMd', team: 'G2 Esports', ovr: 87, role: 'Rifler', country: 'GT' },
  { name: 'stavn', team: 'NiP', ovr: 85, role: 'Rifler', country: 'DK' },
  { name: 'jabbi', team: 'NiP', ovr: 84, role: 'Rifler', country: 'DK' },
];

const PRO_BY_NAME = new Map(PRO_PLAYERS_2026.map((player) => [player.name.toLowerCase(), player]));

export const proOverrideFor = (name: string): ProPlayer2026 | undefined => PRO_BY_NAME.get(name.trim().toLowerCase());

const PRO_PORTRAIT_BY_LOWER = new Map(Object.entries(PRO_PORTRAITS).map(([name, url]) => [name.toLowerCase(), url]));

export const proPortraitFor = (name: string): string | undefined => {
  const key = name.trim();
  return PRO_PORTRAITS[key]
    ?? PRO_PORTRAIT_BY_LOWER.get(key.toLowerCase())
    ?? PRO_PORTRAITS[PRO_PLAYERS_2026.find((player) => player.name.toLowerCase() === key.toLowerCase())?.name ?? ''];
};

/** Transform the legacy 50–96 seed into the 40–97 progression ladder. */
export const scaleLegacyOvr = (ovr: number): number => {
  const value = Math.max(40, Math.min(97, Math.round(ovr)));
  if (value >= 94) return Math.min(97, 95 + (value - 94));
  if (value >= 91) return Math.min(94, 90 + (value - 91));
  if (value >= 86) return Math.min(89, 87 + (value - 86));
  if (value >= 78) return Math.min(86, 80 + Math.round(((value - 78) / 7) * 6));
  if (value >= 68) return Math.min(79, 68 + Math.round(((value - 68) / 9) * 11));
  if (value >= 58) return Math.min(67, 55 + Math.round(((value - 58) / 9) * 12));
  return Math.min(54, 40 + Math.round(((value - 50) / 7) * 14));
};

export const rarityForOvr = (ovr: number): RarityBand => {
  if (ovr >= 95) return '1 of 1';
  if (ovr >= 90) return 'Mythic';
  if (ovr >= 87) return 'Legendary';
  if (ovr >= 80) return 'Epic';
  if (ovr >= 68) return 'Rare';
  if (ovr >= 55) return 'Uncommon';
  return 'Common';
};

/** Stable serial stamp so the same card always shows the same collectible number. */
export const serialFor = (ovr: number, seed: number): string | undefined => {
  if (ovr >= 95) return '1 OF 1';
  if (ovr >= 90) return `#${String((seed % 50) + 1).padStart(2, '0')}/50`;
  if (ovr >= 87) return `#${String((seed % 100) + 1).padStart(3, '0')}/100`;
  return undefined;
};
