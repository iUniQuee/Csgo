import { useEffect, useMemo, useState } from 'react';
import { Radio, Sparkles } from 'lucide-react';
import {
  fetchLiveDrops,
  isServerRareDrop,
  subscribeLiveDrops,
  type LiveDrop,
} from '../services/liveSocialService';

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
  const [remoteDrops, setRemoteDrops] = useState<LiveDrop[]>([]);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    let alive = true;
    void fetchLiveDrops().then((drops) => { if (alive) setRemoteDrops(drops); });
    const unsubscribe = subscribeLiveDrops((drop) => {
      if (!alive) return;
      setRemoteDrops((current) => current.some((item) => item.id === drop.id) ? current : [drop, ...current].slice(0, 16));
      if (isServerRareDrop(drop)) onServerAlert(drop);
    });
    return () => { alive = false; unsubscribe(); };
  }, [onServerAlert]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 20000);
    return () => window.clearInterval(timer);
  }, []);

  const feed = useMemo(() => {
    const merged = [...ownDrops, ...remoteDrops];
    const seen = new Set<string>();
    const unique = merged.filter((drop) => {
      if (seen.has(drop.id)) return false;
      seen.add(drop.id);
      return true;
    });
    return unique.slice(0, 16);
  }, [ownDrops, remoteDrops]);

  return <section className="live-drops-bar" aria-label="Live rare drops">
    <div className="live-drops-title">
      <span className="live-drops-dot" />
      <Radio size={13} />
      <strong>LIVE DROPS</strong>
      <small>SERVER FEED</small>
    </div>
    <div className="live-drops-track">
      {feed.length === 0 && <span className="live-drops-empty">Waiting for verified manager pulls…</span>}
      {feed.map((drop) => (
        <button type="button" className={`live-drop-pill ${rarityClass(drop)}`} key={drop.id} onClick={() => onInspect(drop.card)} title={`${drop.puller} pulled ${drop.playerName} ${drop.serial}`}>
          <DropThumb drop={drop} />
          <span className="live-drop-copy">
            <span className="live-drop-rarity"><Sparkles size={9} /> {dropLabel(drop)}</span>
            <strong>{drop.playerName}</strong>
            <span className="live-drop-serial">{drop.serial || dropLabel(drop)}</span>
            <small>{drop.puller} · {timeAgo(drop.createdAt || now, now)}</small>
          </span>
        </button>
      ))}
    </div>
  </section>;
}
