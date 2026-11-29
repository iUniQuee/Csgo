import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Radio, Sparkles } from 'lucide-react';
import {
  fetchLiveDrops,
  fetchProfileRareDrops,
  isServerRareDrop,
  subscribeLiveDrops,
  type LiveDrop,
} from '../services/liveSocialService';

/** The ticker keeps the last 20 rare pulls, exactly as many as the cache stores. */
const FEED_LIMIT = 20;
/** Polling keeps the feed alive when Realtime is not enabled on the table. */
const POLL_MS = 20000;
const CACHE_KEY = 'cs2-live-drops-cache-v2';
const CACHE_LIMIT = 20;
const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** Historic profile pulls are only scanned occasionally, not on every poll. */
const SEED_INTERVAL_MS = 2 * 60 * 1000;

const timeAgo = (timestamp: number, now: number): string => {
  const seconds = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (seconds < 45) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
};

const dropLabel = (drop: LiveDrop): string => {
  const serial = drop.serial.toLowerCase();
  if (drop.rarity === '1 of 1' || serial === '1 of 1' || Boolean(drop.card.oneOfOne)) return '1 OF 1';
  if (drop.tier === 'Major MVP') return 'MAJOR MVP';
  if (serial.includes('/50') || drop.rarity === 'Mythic') return 'MYTHIC /50';
  if (serial.includes('/100') || drop.rarity === 'Legendary') return 'LEGENDARY /100';
  return drop.rarity === 'Epic' ? 'EPIC 80+' : (drop.rarity || drop.tier || 'RARE').toUpperCase();
};

const rarityClass = (drop: LiveDrop): string => {
  if (dropLabel(drop).includes('1 OF 1')) return 'one-of-one';
  if (dropLabel(drop).includes('MYTHIC')) return 'mythic';
  if (dropLabel(drop).includes('LEGENDARY')) return 'legendary';
  if (dropLabel(drop).includes('MAJOR')) return 'major';
  return 'epic';
};

/** Local pulls and their server echo are the same event: collapse them by content. */
const dropKey = (drop: LiveDrop): string => `${drop.puller}|${drop.cardName}|${drop.serial}`;

/** Newest first, one row per pull, capped to the ticker length. */
const mergeDrops = (incoming: LiveDrop[], current: LiveDrop[]): LiveDrop[] => {
  const seen = new Set<string>();
  return [...incoming, ...current]
    .filter((drop) => {
      const key = dropKey(drop);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((left, right) => right.createdAt - left.createdAt)
    .slice(0, FEED_LIMIT);
};

/** Cached feed: still shows the last server pulls when the table is not created yet. */
const readCachedDrops = (): LiveDrop[] => {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const cutoff = Date.now() - CACHE_TTL_MS;
    return (parsed as LiveDrop[])
      .filter((drop) => drop && typeof drop.id === 'string' && typeof drop.cardName === 'string' && Number(drop.createdAt) > cutoff)
      .slice(0, CACHE_LIMIT);
  } catch {
    return [];
  }
};

const writeCachedDrops = (drops: LiveDrop[]): void => {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(drops.slice(0, CACHE_LIMIT)));
  } catch { /* storage unavailable */ }
};

function DropThumb({ drop }: { drop: LiveDrop }) {
  const card = drop.card;
  const portrait = typeof card.portrait === 'string' ? card.portrait : '';
  const tier = String(card.tier ?? drop.tier ?? 'Gold').toLowerCase().replace(/\s+/g, '-');
  const initials = drop.playerName.replace(/[^a-z0-9]/gi, '').slice(0, 2).toUpperCase() || 'CS';
  return <span className={`live-drop-thumb tier-${tier}`} aria-hidden="true">
    {portrait ? <img src={portrait} alt="" loading="lazy" /> : <b>{initials}</b>}
    <i>{drop.ovr || '—'}</i>
  </span>;
}

export function LiveDropsTicker({ ownDrops = [], onInspect, onServerAlert }: {
  ownDrops?: LiveDrop[];
  onInspect: (card: Record<string, unknown>) => void;
  onServerAlert: (drop: LiveDrop) => void;
}) {
  const [remoteDrops, setRemoteDrops] = useState<LiveDrop[]>(() => readCachedDrops());
  const [now, setNow] = useState(Date.now());
  const lastSeedRef = useRef(0);

  useEffect(() => {
    let alive = true;
    /** When the table has no rows yet, fill the ticker from managers' rare cards. */
    const seed = (): void => {
      const nowAt = Date.now();
      if (nowAt - lastSeedRef.current < SEED_INTERVAL_MS) return;
      lastSeedRef.current = nowAt;
      void fetchProfileRareDrops(FEED_LIMIT).then((drops) => {
        if (!alive || drops.length === 0) return;
        setRemoteDrops((current) => mergeDrops(drops, current));
      });
    };
    const pull = (): void => {
      void fetchLiveDrops(FEED_LIMIT).then((drops) => {
        if (!alive) return;
        if (drops.length === 0) { seed(); return; }
        setRemoteDrops((current) => mergeDrops(drops, current));
      });
    };
    pull();
    const unsubscribe = subscribeLiveDrops((drop) => {
      if (!alive) return;
      setRemoteDrops((current) => mergeDrops([drop], current));
      if (isServerRareDrop(drop)) onServerAlert(drop);
    });
    // Polling fallback: the shared feed still fills in without Realtime, and a
    // returning tab refreshes immediately instead of waiting for the next tick.
    const timer = window.setInterval(pull, POLL_MS);
    const onVisible = (): void => { if (document.visibilityState === 'visible') pull(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      unsubscribe();
    };
  }, [onServerAlert]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 20000);
    return () => window.clearInterval(timer);
  }, []);

  const feed = useMemo(() => mergeDrops(ownDrops, remoteDrops), [ownDrops, remoteDrops]);

  useEffect(() => { writeCachedDrops(feed); }, [feed]);

  // The marquee needs the row repeated so the seam is invisible; short feeds get
  // an extra copy so the strip still covers wide screens.
  const loopCount = feed.length >= 8 ? 2 : 3;
  const loop = useMemo(() => {
    if (feed.length === 0) return [];
    return Array.from({ length: loopCount }, () => feed).flat();
  }, [feed, loopCount]);
  const marqueeStyle = {
    '--marquee-shift': `-${100 / loopCount}%`,
    '--marquee-duration': `${Math.max(30, feed.length * 9)}s`,
  } as CSSProperties;

  return <section className="live-drops-bar" aria-label="Live rare drops">
    <div className="live-drops-title">
      <span className="live-drops-dot" />
      <Radio size={13} />
      <strong>LIVE DROPS</strong>
      <small>SERVER FEED</small>
    </div>
    <div className="live-drops-track">
      {feed.length === 0 && <span className="live-drops-empty">Scanning the server feed…</span>}
      {feed.length > 0 && <div className="live-drops-marquee" style={marqueeStyle}>
        {loop.map((drop, index) => {
          const clone = index >= feed.length;
          return <button
            type="button"
            className={`live-drop-pill ${rarityClass(drop)}`}
            key={`${dropKey(drop)}-${index}`}
            onClick={() => onInspect(drop.card)}
            title={`${drop.puller} pulled ${drop.playerName} ${drop.serial}`}
            aria-hidden={clone || undefined}
            tabIndex={clone ? -1 : undefined}
          >
            <DropThumb drop={drop} />
            <span className="live-drop-copy">
              <span className="live-drop-rarity"><Sparkles size={9} /> {dropLabel(drop)}</span>
              <strong>{drop.playerName}</strong>
              <span className="live-drop-serial">{drop.serial || dropLabel(drop)}</span>
              <small>{drop.puller} · {drop.clubName} · {timeAgo(drop.createdAt || now, now)}</small>
            </span>
          </button>;
        })}
      </div>}
    </div>
  </section>;
}
