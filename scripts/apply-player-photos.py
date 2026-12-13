"""Add photo rows for the players whose portrait was empty, and write CREDITS.md.

Reads scripts/photo-fetch-log.json (downloaded portraits) and appends one
`name: photo('/players/<name>.webp'),` row per player to PRO_PORTRAITS.
Existing rows are never touched.
"""
import json
import os
import re

TS = 'src/data/playerPhotos.ts'
LOG = 'scripts/photo-fetch-log.json'
CREDITS = 'public/players/CREDITS.md'
MARK = "  // Local 300x400 portraits saved under public/players (see CREDITS.md).\n"


def slug(name):
    return re.sub(r'[^a-z0-9]+', '-', name.lower()).strip('-') or 'player'


def key_of(name):
    if re.fullmatch(r'[A-Za-z_$][A-Za-z0-9_$]*', name) and '$' not in name:
        return name
    return "'" + name.replace("'", "\\'") + "'"


log = json.load(open(LOG, encoding='utf-8'))
ok = {name: item for name, item in log.items() if item.get('status') == 'ok' and os.path.exists(os.path.join('public/players', item['file']))}
print('portraits available', len(ok))

source = open(TS, encoding='utf-8').read()
block_start = source.index('export const PRO_PORTRAITS')
block_end = source.index('\n};', block_start)
block = source[block_start:block_end]
present = set(re.findall(r"^\s*'?([^'\s:]+)'?\s*:", block, re.M))
todo = [name for name in sorted(ok, key=lambda value: value.lower()) if name not in present]
rows = ''.join(f"  {key_of(name)}: photo('/players/{ok[name]['file']}'),\n" for name in todo)
if rows:
    source = source[:block_end] + '\n' + MARK + rows.rstrip('\n') + source[block_end:]
    open(TS, 'w', encoding='utf-8').write(source)
print('rows added', len(todo))

with open(os.path.join('public/players', 'CREDITS.md'), 'w', encoding='utf-8') as handle:
    handle.write('# Player portrait credits\n\n')
    handle.write('Portraits in this folder were downloaded for the CS2 Ultimate Team card art.\n')
    handle.write('Each file is a 300x400 webp copy of the player photo listed below.\n\n')
    handle.write('| Player | File | Source |\n|---|---|---|\n')
    for name in sorted(ok, key=lambda value: value.lower()):
        source_name = ok[name].get('source', 'csdb')
        site = 'https://csdb.gg/' if source_name == 'csdb' else 'https://liquipedia.net/counterstrike/'
        handle.write(f"| {name} | {ok[name]['file']} | {site} |\n")
    handle.write('\nPhotos taken from Liquipedia are licensed CC-BY-SA 4.0 and credit the\n')
    handle.write('Liquipedia contributors. Photos taken from csdb.gg keep the source site credit.\n')
print('credits written')
