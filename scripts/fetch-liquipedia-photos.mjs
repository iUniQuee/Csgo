/**
 * Fetch player portrait file names from Liquipedia for every card without a
 * photo. Resumable: names already resolved or already known to be missing are
 * skipped, and the map is written after every batch.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const UA = 'BuffyBot/1.0 (contact haanaabaina@gmail.com)';
const API = 'https://liquipedia.net/counterstrike/api.php';
const MAP_FILE = 'scripts/photo-map.json';
const MISS_FILE = 'scripts/photo-misses.json';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const readJson = (path, fallback) => existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : fallback;

const names = JSON.parse(readFileSync('scripts/missing-photos.json', 'utf8'));
const map = readJson(MAP_FILE, {});
const misses = readJson(MISS_FILE, {});
const pending = names.filter((name) => !map[name] && !misses[name]);
console.log('names', names.length, 'mapped', Object.keys(map).length, 'missed', Object.keys(misses).length, 'pending', pending.length);

const fetchBatch = async (titles) => {
  const url = `${API}?action=query&prop=revisions&rvprop=content&rvslots=main&titles=${titles.map(encodeURIComponent).join('|')}&redirects=1&format=json&formatversion=2`;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const response = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Encoding': 'gzip' } });
    if (response.status === 429) { console.log('429, waiting 30s'); await sleep(30_000); continue; }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  }
  throw new Error('rate limited');
};

const imageOf = (text) => {
  const match = /^\s*\|\s*image\s*=\s*(.+)$/m.exec(text);
  if (!match) return '';
  const value = match[1].trim();
  if (!value || /^(none|no|n\/a)$/i.test(value)) return '';
  if (/NoImage|No_image|placeholder|Unknown/i.test(value)) return '';
  return value;
};
const idOf = (text) => (/^\s*\|\s*id\s*=\s*(.+)$/m.exec(text)?.[1] ?? '').trim();

for (let index = 0; index < pending.length; index += 50) {
  const batch = pending.slice(index, index + 50);
  const data = await fetchBatch(batch);
  const pages = data?.query?.pages ?? [];
  const redirectTo = new Map((data?.query?.redirects ?? []).map((item) => [item.from, item.to]));
  const normalizedTo = new Map((data?.query?.normalized ?? []).map((item) => [item.from, item.to]));
  const byTitle = new Map(pages.map((page) => [page.title, page]));
  for (const name of batch) {
    const target = redirectTo.get(normalizedTo.get(name) ?? name) ?? normalizedTo.get(name) ?? name;
    const page = byTitle.get(target) ?? pages.find((item) => item.title.toLowerCase() === target.toLowerCase());
    const text = page?.revisions?.[0]?.slots?.main?.content ?? '';
    const image = text ? imageOf(text) : '';
    if (!text || page?.missing || !image) { misses[name] = 'no-page-or-image'; continue; }
    const id = idOf(text).toLowerCase();
    if (id !== name.toLowerCase() && page.title.toLowerCase() !== name.toLowerCase()) {
      misses[name] = `id-mismatch:${page.title}`;
      continue;
    }
    map[name] = image;
  }
  writeFileSync(MAP_FILE, JSON.stringify(map, null, 1));
  writeFileSync(MISS_FILE, JSON.stringify(misses, null, 1));
  console.log(`batch ${index / 50 + 1}: hits ${Object.keys(map).length} misses ${Object.keys(misses).length}`);
  await sleep(2100);
}
console.log('done: hits', Object.keys(map).length, 'misses', Object.keys(misses).length);
