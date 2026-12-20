import { useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import '../packFoil.css';

/** Site pack ids mapped to the booster pack styles. Colours stay the site's own. */
export type FoilPackType = 'free' | 'starter' | 'prime' | 'wonderkid' | 'legendary';

const PACK_STYLES: Record<FoilPackType, { title: string; subtitle: string; color: string; glow: string; badge: string }> = {
  free: {
    title: 'ҮНЭГҮЙ',
    subtitle: 'FREE PACK',
    color: '#34d399',
    glow: 'rgba(52, 211, 153, 0.7)',
    badge: '#a7f3d0',
  },
  starter: {
    title: 'ЭХЛЭЛ',
    subtitle: 'STARTER PACK',
    color: '#cbd5e1',
    glow: 'rgba(203, 213, 225, 0.6)',
    badge: '#e2e8f0',
  },
  prime: {
    title: 'ПРАЙМ',
    subtitle: 'PRIME PACK',
    color: '#facc15',
    glow: 'rgba(250, 204, 21, 0.7)',
    badge: '#fef08a',
  },
  wonderkid: {
    title: 'ГАЙХАМШИГ',
    subtitle: 'WONDERKID PACK',
    color: '#3b82f6',
    glow: 'rgba(59, 130, 246, 0.75)',
    badge: '#bfdbfe',
  },
  legendary: {
    title: 'ДОМОГ',
    subtitle: 'LEGENDARY PACK',
    color: '#ef4444',
    glow: 'rgba(239, 68, 68, 0.8)',
    badge: '#fecaca',
  },
};

export const packStyleMap: Record<string, FoilPackType> = {
  daily: 'free',
  free: 'free',
  starter: 'starter',
  prime: 'prime',
  wonderkid: 'wonderkid',
  legend: 'legendary',
  legendary: 'legendary',
};

/** Custom pack artwork shown in the tear step, keyed by pack type or id. */
const PACK_ART_IMAGE: Record<string, string> = {
  free: '/packs/daily-free.png',
  daily: '/packs/daily-free.png',
  starter: '/packs/starter.png',
  prime: '/packs/prime.png',
  wonderkid: '/packs/wonderkid.png',
  legendary: '/packs/legend.png',
  legend: '/packs/legend.png',
};

/** Гялгар уут урагдах дуу (Web Audio API). */
const playTearSound = (): void => {
  try {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    const bufferSize = Math.floor(ctx.sampleRate * 0.35);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.12));
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 2400;
    noise.connect(filter);
    filter.connect(ctx.destination);
    noise.start();
    window.setTimeout(() => { void ctx.close().catch(() => {}); }, 600);
  } catch {
    // Web Audio unavailable: stay silent.
  }
};

/** Дэлгүүрт харагдах болон нээх үед ашиглагдах Гялбар Уут (Foil Pack). */
export function FoilPack({ type = 'starter', isModal = false, tearProgress = 0, isTorn = false }: {
  type?: FoilPackType | string;
  isModal?: boolean;
  tearProgress?: number;
  isTorn?: boolean;
}) {
  const pack = PACK_STYLES[(type as FoilPackType) in PACK_STYLES ? (type as FoilPackType) : 'starter'];
  const [tilt, setTilt] = useState({ x: 0, y: 0, glareX: 50, glareY: 50 });

  const handleMouseMove = (e: ReactMouseEvent<HTMLDivElement>): void => {
    if (isModal) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width - 0.5;
    const y = (e.clientY - rect.top) / rect.height - 0.5;
    setTilt({ x: -y * 22, y: x * 22, glareX: (x + 0.5) * 100, glareY: (y + 0.5) * 100 });
  };

  const resetTilt = (): void => setTilt({ x: 0, y: 0, glareX: 50, glareY: 50 });

  const style = {
    '--fb-color': pack.color,
    '--fb-glow': pack.glow,
    '--fb-badge': pack.badge,
    '--fb-gx': `${isModal ? 38 : tilt.glareX}%`,
    '--fb-gy': `${isModal ? 26 : tilt.glareY}%`,
    transform: isModal ? undefined : `perspective(900px) rotateX(${tilt.x}deg) rotateY(${tilt.y}deg)`,
  } as CSSProperties;

  const topStyle: CSSProperties = {
    transform: isTorn
      ? 'translate(9rem, -7rem) rotate(35deg)'
      : `translate(${tearProgress * 0.15}px, ${-tearProgress * 0.12}px) rotate(${tearProgress * 0.08}deg)`,
    opacity: isTorn ? 0 : 1,
  };

  return (
    <div
      className={`fb-pack ${isModal ? 'fb-modal' : ''} ${isTorn ? 'is-torn' : ''}`}
      style={style}
      onMouseMove={handleMouseMove}
      onMouseLeave={resetTilt}
    >
      {/* Уутны үндсэн бие */}
      <div className="fb-body">
        <div className="fb-glare" />
        <div className="fb-streaks" />
        <div className="fb-crimp fb-crimp-top" />
        <div className="fb-title">{pack.title}</div>
        <div className="fb-emblem"><span>★</span></div>
        <div className="fb-foot">
          <p className="fb-sub">{pack.subtitle}</p>
          <span className="fb-pill">3 CARDS</span>
        </div>
        <div className="fb-crimp fb-crimp-bottom" />
      </div>

      {/* Урагдсаны дараах ирмэг */}
      <div className="fb-torn-edge" />

      {/* Дээд талд урагдаж унах тууз */}
      <div className="fb-top" style={topStyle}>
        <div className="fb-crimp fb-crimp-top" />
        <div className="fb-zip"><span>✂</span><span>TEAR HERE</span></div>
      </div>

      {/* Урагдах тасархай зураас */}
      <div className="fb-tear"><i style={{ width: `${tearProgress}%` }} /></div>
    </div>
  );
}

/** Дээгүүр нь зурж урж онгойлгох хэсэг. 65% хүрвэл тасарч, onTearComplete дуудна. */
export function PackTearModal({ packType, onTearComplete, onClose }: {
  packType: FoilPackType;
  onTearComplete: () => void;
  onClose?: () => void;
}) {
  const [tearProgress, setTearProgress] = useState(0);
  const [isTorn, setIsTorn] = useState(false);
  const isDragging = useRef(false);
  const tearZoneRef = useRef<HTMLDivElement>(null);

  const progressAt = (clientX: number): number => {
    const rect = tearZoneRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    return Math.min(100, Math.max(0, ((clientX - rect.left) / rect.width) * 100));
  };

  const move = (clientX: number): void => {
    if (!isDragging.current || isTorn) return;
    const progress = progressAt(clientX);
    setTearProgress(progress);
    if (progress >= 65) {
      isDragging.current = false;
      setTearProgress(100);
      setIsTorn(true);
      playTearSound();
      window.setTimeout(() => onTearComplete(), 500);
    }
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (isTorn) return;
    isDragging.current = true;
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* capture unavailable */ }
    setTearProgress(progressAt(e.clientX));
  };
  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>): void => move(e.clientX);
  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (!isTorn && tearProgress < 65) setTearProgress(0);
    isDragging.current = false;
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* already released */ }
  };

  const image = PACK_ART_IMAGE[packType] ?? PACK_ART_IMAGE.starter;
  const topStyle: CSSProperties = {
    transform: isTorn
      ? 'translate(9rem, -7rem) rotate(35deg)'
      : `translate(${tearProgress * 0.15}px, ${-tearProgress * 0.12}px) rotate(${tearProgress * 0.08}deg)`,
    opacity: isTorn ? 0 : 1,
  };

  return (
    <div className="pack-tear-stage">
      <p className="pack-tear-hint">✂ Дээд зураасан дээгүүр зүүнээс баруун тийш чирж урна уу →</p>
      <div className="pack-tear-wrap">
        <div className={`pack-tear-pack ${isTorn ? 'is-torn' : ''}`}>
          <img className="pack-tear-image" src={image} alt="" draggable={false} />
          <div className="fb-top pack-tear-strip" style={{ ...topStyle, backgroundImage: `url(${image})` }}>
            <div className="fb-zip"><span>✂</span><span>TEAR HERE</span></div>
          </div>
          <div className="fb-tear"><i style={{ width: `${tearProgress}%` }} /></div>
          <div className="fb-torn-edge" />
        </div>
        {!isTorn && (
          <div
            ref={tearZoneRef}
            className="pack-tear-zone"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
          />
        )}
      </div>
      {!isTorn && onClose && (
        <button type="button" className="pack-tear-back" onClick={onClose}>Буцах</button>
      )}
    </div>
  );
}
