"""Download missing card portraits from csdb.gg and store 300x400 webp files.

Liquipedia rate-limits this host's IP (HTTP 429 + CAPTCHA), so csdb.gg -- already
used by PRO_PORTRAITS -- is the working source. Resumable: finished files are
skipped on a re-run.
Usage: venv/bin/python scripts/fetch-csdb-photos.py [--limit N]
"""
import io
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from PIL import Image

UA = 'BuffyBot/1.0 (contact haanaabaina@gmail.com)'
BASE = 'https://csdb.gg/images/players/'
NAMES_FILE = 'scripts/missing-photos.json'
LOG_FILE = 'scripts/photo-fetch-log.json'
OUT_DIR = 'public/players'
HEADERS = {'User-Agent': UA, 'Accept': 'image/*,*/*;q=0.8', 'Referer': 'https://csdb.gg/'}


def slug(name):
    return re.sub(r'[^a-z0-9]+', '-', name.lower()).strip('-') or 'player'


def load(path, fallback):
    if not os.path.exists(path):
        return fallback
    with open(path, encoding='utf-8') as handle:
        return json.load(handle)


def save(path, data):
    with open(path, 'w', encoding='utf-8') as handle:
        json.dump(data, handle, indent=1, ensure_ascii=False)


def to_card(raw, target):
    image = Image.open(io.BytesIO(raw)).convert('RGBA')
    image.thumbnail((300, 400), Image.LANCZOS)
    canvas = Image.new('RGBA', (300, 400), (0, 0, 0, 0))
    canvas.paste(image, ((300 - image.width) // 2, (400 - image.height) // 2), image)
    for quality in (82, 72, 62, 52, 42):
        buffer = io.BytesIO()
        canvas.save(buffer, format='WEBP', quality=quality, method=6)
        if buffer.tell() <= 40 * 1024:
            with open(target, 'wb') as handle:
                handle.write(buffer.getvalue())
            return buffer.tell(), quality
    return None, None


names = json.load(open(NAMES_FILE, encoding='utf-8'))
log = load(LOG_FILE, {})
os.makedirs(OUT_DIR, exist_ok=True)
limit = int(sys.argv[sys.argv.index('--limit') + 1]) if '--limit' in sys.argv else None

done = 0
for name in names:
    target = os.path.join(OUT_DIR, slug(name) + '.webp')
    if os.path.exists(target) or log.get(name, {}).get('status') == 'missing':
        continue
    if limit is not None and done >= limit:
        break
    variants = [name.lower()]
    if name not in variants:
        variants.append(name)
    result = {'status': 'missing', 'source': 'csdb'}
    blocked = False
    for variant in variants:
        url = BASE + urllib.parse.quote(variant, safe='') + '.webp'
        try:
            request = urllib.request.Request(url, headers=HEADERS)
            with urllib.request.urlopen(request, timeout=45) as response:
                raw = response.read(6 * 1024 * 1024)
        except urllib.error.HTTPError as error:
            if error.code == 429:
                print('429, waiting 60s', flush=True)
                time.sleep(60)
                blocked = True
            continue
        except Exception:
            continue
        try:
            size, quality = to_card(raw, target)
        except Exception as error:  # one bad file must not stop the run
            result = {'status': 'error', 'error': str(error)[:120], 'source': 'csdb'}
            break
        if size:
            result = {'status': 'ok', 'bytes': size, 'quality': quality, 'source': 'csdb', 'file': slug(name) + '.webp'}
            break
        result = {'status': 'too-large', 'source': 'csdb'}
        break
    if blocked and result['status'] == 'missing':
        print(f'{name}: skipped after 429, will retry', flush=True)
        continue
    log[name] = result
    done += 1
    save(LOG_FILE, log)
    print(f'{done}: {name} -> {result["status"]}', flush=True)
    time.sleep(1.2)

ok = sum(1 for item in log.values() if item.get('status') == 'ok')
print(f'done: portraits {ok}, attempted {done}', flush=True)
