"""Resolve Liquipedia Commons image URLs and download them as 300x400 webp portraits.

Resumable: finished portraits and cached image URLs are skipped on a re-run.
Usage: /tmp/venv/bin/python scripts/download-player-photos.py [--limit N]
"""
import io
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request
from PIL import Image

UA = 'BuffyBot/1.0 (contact haanaabaina@gmail.com)'
API = 'https://liquipedia.net/counterstrike/api.php'
MAP_FILE = 'scripts/photo-map.json'
URL_FILE = 'scripts/photo-urls.json'
LOG_FILE = 'scripts/photo-fetch-log.json'
OUT_DIR = 'public/players'
IMG_HEADERS = {
    'User-Agent': UA,
    'Accept': 'image/avif,image/webp,image/*,*/*;q=0.8',
    'Referer': 'https://liquipedia.net/counterstrike/',
    'Sec-Fetch-Dest': 'image',
    'Sec-Fetch-Mode': 'no-cors',
    'Sec-Fetch-Site': 'same-origin',
}


def slug(name):
    value = re.sub(r'[^a-z0-9]+', '-', name.lower()).strip('-')
    return value or 'player'


def load(path, fallback):
    if not os.path.exists(path):
        return fallback
    with open(path, encoding='utf-8') as handle:
        return json.load(handle)


def save(path, data):
    with open(path, 'w', encoding='utf-8') as handle:
        json.dump(data, handle, indent=1, ensure_ascii=False)


def api_json(url, attempts=3):
    for attempt in range(attempts):
        request = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept-Encoding': 'gzip'})
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                payload = response.read()
                if response.headers.get('Content-Encoding') == 'gzip':
                    import gzip
                    payload = gzip.decompress(payload)
                return json.loads(payload)
        except urllib.error.HTTPError as error:
            if error.code == 429:
                print('  429, waiting 35s', flush=True)
                time.sleep(35)
                continue
            raise
    return None


photo_map = load(MAP_FILE, {})
urls = load(URL_FILE, {})
log = load(LOG_FILE, {})
os.makedirs(OUT_DIR, exist_ok=True)

pending_urls = [name for name in photo_map if name not in urls]
for start in range(0, len(pending_urls), 40):
    batch = pending_urls[start:start + 40]
    titles = '|'.join('File:' + photo_map[name] for name in batch)
    url = (f'{API}?action=query&prop=imageinfo&iiprop=url|size&iiurlwidth=400'
           f'&titles={urllib.parse.quote(titles, safe="")}&format=json&formatversion=2')
    data = api_json(url)
    pages = (data or {}).get('query', {}).get('pages', [])
    found = {}
    for page in pages:
        info = (page.get('imageinfo') or [{}])[0]
        link = info.get('thumburl') or info.get('url')
        if link:
            found[page['title'].replace('File:', '', 1)] = link
    for name in batch:
        link = found.get(photo_map[name])
        urls[name] = link or ''
    save(URL_FILE, urls)
    print(f'urls {len(urls)}/{len(photo_map)}', flush=True)
    time.sleep(2.2)

limit = None
if '--limit' in sys.argv:
    limit = int(sys.argv[sys.argv.index('--limit') + 1])

done = 0
for name, link in urls.items():
    target = os.path.join(OUT_DIR, slug(name) + '.webp')
    if os.path.exists(target):
        continue
    if limit is not None and done >= limit:
        break
    if not link:
        log[name] = {'status': 'no-url'}
        continue
    try:
        request = urllib.request.Request(link, headers=IMG_HEADERS)
        with urllib.request.urlopen(request, timeout=90) as response:
            raw = response.read(20 * 1024 * 1024)
        image = Image.open(io.BytesIO(raw))
        image = image.convert('RGB')
        width, height = image.size
        # Center-crop to the 3:4 card frame, then resize.
        want = 3 / 4
        if width / height > want:
            new_width = int(height * want)
            left = (width - new_width) // 2
            image = image.crop((left, 0, left + new_width, height))
        else:
            new_height = int(width / want)
            top = max(0, int((height - new_height) * 0.2))
            image = image.crop((0, top, width, top + new_height))
        image = image.resize((300, 400), Image.LANCZOS)
        saved = False
        for quality in (82, 72, 62, 52, 42):
            buffer = io.BytesIO()
            image.save(buffer, format='WEBP', quality=quality, method=6)
            if buffer.tell() <= 40 * 1024:
                with open(target, 'wb') as handle:
                    handle.write(buffer.getvalue())
                log[name] = {'status': 'ok', 'bytes': buffer.tell(), 'quality': quality}
                saved = True
                break
        if not saved:
            log[name] = {'status': 'too-large'}
    except Exception as error:  # keep going: one bad file must not stop the run
        log[name] = {'status': 'error', 'error': str(error)[:120]}
    done += 1
    save(LOG_FILE, log)
    print(f'{done}: {name} -> {log[name]["status"]}', flush=True)
    time.sleep(2.0)

ok = sum(1 for item in log.values() if item.get('status') == 'ok')
print(f'done. portraits {ok} of {len(photo_map)}', flush=True)
