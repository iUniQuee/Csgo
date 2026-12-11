import { useEffect, useMemo, useState } from 'react';
import { Radio, Sparkles } from 'lucide-react';
import {
  fetchLiveDropsFeed,
  isSeasonOneDrop,
  isServerRareDrop,
  subscribeLiveDrops,
  type LiveDrop,
} from '../services/liveSocialService';

/** The ticker keeps strictly the ten most recent rare pulls. */
const FEED_LIMIT = 10;
/** Polling keeps the feed alive when Realtime is not enabled on the table. */
const POLL_MS = 20000;
const CACHE_KEY = 'cs2-live-drops-cache-v3';
const CACHE_LIMIT = 10;
const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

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
  if (drop.rarity === 'Legendary' || drop.tier === 'Icon' || drop.tier === 'TOTW') return 'LEGENDARY';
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
    .filter(isSeasonOneDrop)
    // A club-made MY PRO card is never a pack pull: keep it out of the feed and
    // out of the cache that older builds already wrote.
    .filter((drop) => String(drop.serial ?? '').toUpperCase() !== 'MY PRO' && !drop.card?.myPro)
    .filter((drop) => {
      const key = dropKey(drop);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((left, right) => right.createdAt - left.createdAt)
    .slice(0, FEED_LIMIT);
};

/**
 * Beta builds cached the ticker under older keys. Season 1 starts the feed
 * fresh: every earlier `live_drops` cache entry is removed on load, so no
 * legacy pull can be replayed from this browser.
 */
const purgeLegacyCache = (): void => {
  try {
    const legacy: string[] = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key && key !== CACHE_KEY && /live[-_]?drops/i.test(key)) legacy.push(key);
    }
    legacy.forEach((key) => localStorage.removeItem(key));
  } catch { /* storage unavailable */ }
};

/** Cached feed: still shows the last server pulls when the table is not created yet. */
const readCachedDrops = (): LiveDrop[] => {
  purgeLegacyCache();
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const cutoff = Date.now() - CACHE_TTL_MS;
    return (parsed as LiveDrop[])
      .filter((drop) => drop && typeof drop.id === 'string' && typeof drop.cardName === 'string' && Number(drop.createdAt) > cutoff)
      .filter(isSeasonOneDrop)
      .slice(0, CACHE_LIMIT);
  } catch {
    return [];
  }
};

const writeCachedDrops = (drops: LiveDrop[]): void => {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(drops.filter(isSeasonOneDrop).slice(0, CACHE_LIMIT)));
  } catch { /* storage unavailable */ }
};

function DropThumb({ drop }: { drop: LiveDrop }) {
  const card = drop.card;
  const portrait = typeof card.portrait === 'string' ? card.portrait : '';
  const tier = String(card.tier ?? drop.tier ?? 'Gold').toLowerCase().replace(/\s+/g, '-');
  return <span className={`live-drop-thumb tier-${tier}`} aria-hidden="true">
    {portrait ? <img src={portrait} alt="" loading="lazy" /> : <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 15v-3a8 8 0 0 1 16 0v3" />
      <rect x="2.4" y="14.2" width="4.6" height="6.6" rx="1.7" />
      <rect x="17" y="14.2" width="4.6" height="6.6" rx="1.7" />
    </svg>}
    <i>{drop.ovr || '—'}</i>
  </span>;
}

export function LiveDropsTicker({ ownDrops = [], onInspect, onServerAlert }: {
  ownDrops?: LiveDrop[];
  /** The drop travels with the card so the inspector knows whose pull it is. */
  onInspect: (card: Record<string, unknown>, drop: LiveDrop) => void;
  onServerAlert: (drop: LiveDrop) => void;
}) {
  const [remoteDrops, setRemoteDrops] = useState<LiveDrop[]>(() => readCachedDrops());
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    let alive = true;
    /** The service hydrates from managers' 75+ OVR saves when the table is thin. */
    const pull = (): void => {
      void fetchLiveDropsFeed(FEED_LIMIT).then((drops) => {
        if (!alive || drops.length === 0) return;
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

  const feed = useMemo(() => mergeDrops(ownDrops, remoteDrops).slice(0, FEED_LIMIT), [ownDrops, remoteDrops]);

  useEffect(() => { writeCachedDrops(feed); }, [feed]);

  return <section className="live-drops-bar" aria-label="Live rare drops">
    <div className="live-drops-title">
      <span className="live-drops-dot" />
      <Radio size={13} />
      <strong>LIVE DROPS</strong>
      <small>SERVER FEED</small>
    </div>
    <div className="live-drops-track">
      {feed.length === 0 && <span className="live-drops-empty">Scanning the server feed…</span>}
      {feed.length > 0 && <div className="live-drops-row">
        {feed.slice(0, 10).map((drop) => {
          return <button
            type="button"
            className={`live-drop-pill ${rarityClass(drop)}`}
            key={dropKey(drop)}
            onClick={() => onInspect(drop.card, drop)}
            title={`${drop.puller} pulled ${drop.playerName} ${drop.serial}`}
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
