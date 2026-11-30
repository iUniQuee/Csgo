import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowLeftRight, Check, Coins, Handshake, Inbox, Loader2, Lock, Plus, Search, Send, X } from 'lucide-react';
import { useI18n } from '../i18n';
import { fetchRivalInventory, type P2PTrade, type RivalInventory, type TradeBundle } from '../services/tradeService';
import { searchManagers, type ChallengeManager } from '../services/challengeService';

export type TradeTarget = { userId: string; managerName: string; clubName: string };

type TradeCardItem = {
  instanceId: string;
  id: string;
  name: string;
  team: string;
  role: string;
  tier: string;
  ovr: number;
  level: number;
  myPro?: boolean;
};

type TradeCoachItem = { id: string; name: string; ovr: number; tier: string; starter?: boolean };

const MAX_ITEMS = 3;
const cardRecord = (card: TradeCardItem): Record<string, unknown> => card as unknown as Record<string, unknown>;

/** Cards and coaches share the three-slot offer limit. */
const toggleId = (list: string[], id: string, otherCount = 0): string[] => list.includes(id)
  ? list.filter((entry) => entry !== id)
  : list.length + otherCount >= MAX_ITEMS ? list : [...list, id];

/** Two-way offer composer: up to 3 cards + coaches + coins on each side. */
export function TradeComposer({ target, me, coins, owned, albumLocks, squad, ownedCoaches, coachCard, coaches, renderCard, renderCoach, onClose, onSend }: {
  target: TradeTarget;
  me: { userId: string; managerName: string; clubName: string };
  coins: number;
  owned: TradeCardItem[];
  albumLocks: Record<string, string>;
  squad: Record<string, string>;
  ownedCoaches: string[];
  coachCard: string;
  coaches: TradeCoachItem[];
  renderCard: (card: Record<string, unknown>, options: { compact?: boolean; onClick?: () => void }) => ReactNode;
  renderCoach: (coach: TradeCoachItem, options?: { onClick?: () => void }) => ReactNode;
  onClose: () => void;
  onSend: (payload: { offer: TradeBundle; request: TradeBundle }) => Promise<boolean>;
}) {
  const { t } = useI18n();
  const [inventory, setInventory] = useState<RivalInventory | null>(null);
  const [loading, setLoading] = useState(true);
  const [mineCards, setMineCards] = useState<string[]>([]);
  const [mineCoaches, setMineCoaches] = useState<string[]>([]);
  const [myCoins, setMyCoins] = useState('');
  const [theirCards, setTheirCards] = useState<string[]>([]);
  const [theirCoaches, setTheirCoaches] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    void fetchRivalInventory(target.userId).then((result) => {
      if (!active) return;
      setInventory(result);
      setLoading(false);
    });
    return () => { active = false; };
  }, [target.userId]);

  const lockedIds = useMemo(() => new Set(Object.values(albumLocks).filter((id): id is string => Boolean(id))), [albumLocks]);
  const squadIds = useMemo(() => new Set(Object.values(squad).filter(Boolean)), [squad]);
  const spareCards = owned.filter((card) => !card.myPro && !lockedIds.has(card.instanceId) && !squadIds.has(card.instanceId));
  const myCoachOptions = ownedCoaches
    .filter((id) => id !== 'coach-starter' && id !== coachCard)
    .map((id) => coaches.find((coach) => coach.id === id))
    .filter((coach): coach is TradeCoachItem => Boolean(coach));
  const theirSpareCards = inventory?.cards ?? [];
  const theirCoachOptions = (inventory?.coaches ?? [])
    .filter((id) => id !== inventory?.equippedCoach)
    .map((id) => coaches.find((coach) => coach.id === id))
    .filter((coach): coach is TradeCoachItem => Boolean(coach));

  const coinValue = Math.max(0, Math.min(coins, Math.floor(Number(myCoins) || 0)));
  const hasOffer = mineCards.length + mineCoaches.length + theirCards.length + theirCoaches.length > 0 || coinValue > 0;
  const submit = async (): Promise<void> => {
    if (!hasOffer || sending) return;
    setSending(true);
    setError('');
    const offer: TradeBundle = {
      cards: spareCards.filter((card) => mineCards.includes(card.instanceId)).map((card) => ({ ...card })),
      coaches: mineCoaches,
      coins: coinValue,
    };
    const request: TradeBundle = {
      cards: theirSpareCards.filter((card) => theirCards.includes(String(card.instanceId ?? card.id ?? ''))),
      coaches: theirCoaches,
      coins: 0,
    };
    const ok = await onSend({ offer, request });
    setSending(false);
    if (!ok) setError(t('Could not send the offer. Check your connection and try again.'));
  };

  return <div className="league-overlay trade-overlay" onClick={onClose}>
    <div className="trade-modal" role="dialog" aria-modal="true" aria-label={t('Direct Trade')} onClick={(event) => event.stopPropagation()}>
      <button className="overlay-close" onClick={onClose} aria-label={t('Close')}><X size={18} /></button>
      <header className="trade-head">
        <div className="eyebrow orange">🤝 {t('PLAYER-TO-PLAYER TRADE')}</div>
        <h2>{t('Trade with')} {target.managerName}</h2>
        <p>{target.clubName} · {t('Offer up to 3 unlocked cards, coaches and coins. The other manager must accept.')}</p>
      </header>
      <div className="trade-columns">
        <section className="trade-side">
          <header><span className="trade-side-label">{t('YOU GIVE')}</span><b>{me.clubName}</b><small>{coins.toLocaleString()} {t('coins')}</small></header>
          <div className="trade-hint">{t('Unlocked, non-MY-PRO cards outside your lineup.')} · {mineCards.length + mineCoaches.length}/3</div>
          <div className="trade-card-grid">
            {spareCards.length ? spareCards.slice(0, 24).map((card) => {
              const selected = mineCards.includes(card.instanceId);
              const toggle = (): void => setMineCards((current) => toggleId(current, card.instanceId, mineCoaches.length));
              return <div key={card.instanceId} className={`trade-card ${selected ? 'selected' : ''}`} aria-pressed={selected}>
                {renderCard(cardRecord(card), { compact: true, onClick: toggle })}
                {selected && <i className="trade-tick"><Check size={11} /></i>}
              </div>;
            }) : <p className="trade-empty"><Lock size={14} /> {t('No spare cards available to trade.')}</p>}
          </div>
          {myCoachOptions.length > 0 && <div className="trade-coach-grid">
            <span className="eyebrow trade-coach-label">{t('COACHES')}</span>
            {myCoachOptions.map((coach) => {
              const selected = mineCoaches.includes(coach.id);
              const toggle = (): void => setMineCoaches((current) => toggleId(current, coach.id, mineCards.length));
              return <div key={coach.id} className={`trade-coach-card ${selected ? 'selected' : ''}`} aria-pressed={selected}>
                {renderCoach(coach, { onClick: toggle })}
                {selected && <i className="trade-tick"><Check size={11} /></i>}
              </div>;
            })}
          </div>}
          <label className="trade-coins"><span><Coins size={13} /> {t('Coins to add')}</span><input type="number" min={0} max={coins} value={myCoins} onChange={(event) => setMyCoins(event.target.value)} placeholder="0" /><small>/ {coins.toLocaleString()}</small></label>
        </section>
        <div className="trade-vs"><ArrowLeftRight size={20} /><span>{t('VS')}</span></div>
        <section className="trade-side rival">
          <header><span className="trade-side-label">{t('YOU RECEIVE')}</span><b>{target.managerName}</b><small>{inventory ? `${inventory.cards.length} ${t('spare cards')}` : ''}</small></header>
          {loading ? <div className="trade-loading"><Loader2 size={18} className="spin" /> {t('Reading the rival club…')}</div> : !inventory ? <div className="trade-loading"><Lock size={16} /> {t('Sign in with Supabase to trade with real managers.')}</div> : <>
            <div className="trade-hint">{t('Pick up to 3 cards from their available inventory.')} · {theirCards.length + theirCoaches.length}/3</div>
            <div className="trade-card-grid">
              {theirSpareCards.length ? theirSpareCards.slice(0, 24).map((card) => {
                const id = String(card.instanceId ?? card.id ?? '');
                const selected = theirCards.includes(id);
                const toggle = (): void => setTheirCards((current) => toggleId(current, id, theirCoaches.length));
                return <div key={id} className={`trade-card ${selected ? 'selected' : ''}`} aria-pressed={selected}>
                  {renderCard(card, { compact: true, onClick: toggle })}
                  {selected && <i className="trade-tick"><Check size={11} /></i>}
                </div>;
              }) : <p className="trade-empty"><Lock size={14} /> {t('This manager has no tradable cards right now.')}</p>}
            </div>
            {theirCoachOptions.length > 0 && <div className="trade-coach-grid">
              <span className="eyebrow trade-coach-label">{t('COACHES')}</span>
              {theirCoachOptions.map((coach) => {
                const selected = theirCoaches.includes(coach.id);
                const toggle = (): void => setTheirCoaches((current) => toggleId(current, coach.id, theirCards.length));
                return <div key={coach.id} className={`trade-coach-card ${selected ? 'selected' : ''}`} aria-pressed={selected}>
                  {renderCoach(coach, { onClick: toggle })}
                  {selected && <i className="trade-tick"><Check size={11} /></i>}
                </div>;
              })}
            </div>}
          </>}
        </section>
      </div>
      {error && <div className="trade-error">{error}</div>}
      <footer className="trade-foot">
        <div className="trade-summary">
          <span>{t('You give')}: <b>{mineCards.length} {t('cards')}</b>{mineCoaches.length ? ` · ${mineCoaches.length} ${t('coaches')}` : ''}{coinValue ? ` · ${coinValue.toLocaleString()} ${t('coins')}` : ''}</span>
          <span>{t('You receive')}: <b>{theirCards.length} {t('cards')}</b>{theirCoaches.length ? ` · ${theirCoaches.length} ${t('coaches')}` : ''}</span>
        </div>
        <div className="confirm-actions">
          <button type="button" className="league-ghost" onClick={onClose}>{t('Cancel')}</button>
          <button type="button" className="primary-button" disabled={!hasOffer || sending || loading} onClick={() => void submit()}>{sending ? <Loader2 size={14} className="spin" /> : <Send size={14} />} {t('Send Trade Offer')}</button>
        </div>
      </footer>
    </div>
  </div>;
}

const bundleLine = (bundle: TradeBundle, coachName: (id: string) => string, t: (english: string) => string): string => {
  const parts: string[] = [];
  if (bundle.cards.length) parts.push(`${bundle.cards.length} ${t(bundle.cards.length === 1 ? 'card' : 'cards')}`);
  if (bundle.coaches.length) parts.push(bundle.coaches.map(coachName).join(', '));
  if (bundle.coins) parts.push(`${bundle.coins.toLocaleString()} ${t('coins')}`);
  return parts.length ? parts.join(' · ') : '—';
};

/** Inbox with incoming offers, sent offers, recent history and a manager picker. */
export function TradeInbox({ trades, userId, busyId, coachNameFor, onClose, onAccept, onDecline, onCancel, onNewTrade }: {
  trades: P2PTrade[];
  userId: string;
  busyId: string | null;
  coachNameFor: (id: string) => string;
  onClose: () => void;
  onAccept: (trade: P2PTrade) => void;
  onDecline: (trade: P2PTrade) => void;
  onCancel: (trade: P2PTrade) => void;
  onNewTrade: (target: TradeTarget) => void;
}) {
  const { t } = useI18n();
  const [starting, setStarting] = useState(false);
  const [managerTerm, setManagerTerm] = useState('');
  const [managers, setManagers] = useState<ChallengeManager[]>([]);
  const [managerLoading, setManagerLoading] = useState(false);
  const incoming = trades.filter((trade) => trade.status === 'pending' && trade.recipientId === userId);
  const outgoing = trades.filter((trade) => trade.status === 'pending' && trade.senderId === userId);
  const history = trades.filter((trade) => trade.status !== 'pending').slice(0, 10);
  const loadManagers = (term: string): void => {
    setManagerLoading(true);
    void searchManagers(term, userId).then((rows) => {
      setManagers(rows);
      setManagerLoading(false);
    });
  };
  const beginNewTrade = (): void => {
    setStarting(true);
    loadManagers(managerTerm);
  };
  const chooseManager = (manager: ChallengeManager): void => {
    onNewTrade({ userId: manager.userId, managerName: manager.managerName, clubName: manager.clubName });
    setStarting(false);
    onClose();
  };
  const row = (trade: P2PTrade, direction: 'in' | 'out' | 'history') => {
    const other = trade.senderId === userId ? trade.recipientName : trade.senderName;
    const busy = busyId === trade.id;
    return <div className={`trade-inbox-row ${direction}`} key={trade.id}>
      <div className="trade-inbox-top">
        <strong>{direction === 'in' ? `${trade.senderName} → ${t('you')}` : direction === 'out' ? `${t('you')} → ${trade.recipientName}` : `${trade.senderName} ⇄ ${trade.recipientName}`}</strong>
        <span className={`trade-status ${trade.status}`}>{t(trade.status === 'pending' ? 'Pending' : trade.status === 'accepted' ? 'Accepted' : trade.status === 'declined' ? 'Declined' : 'Cancelled')}</span>
      </div>
      <div className="trade-inbox-copy">
        <span>{t('They give')}: {bundleLine(direction === 'out' ? trade.request : trade.offer, coachNameFor, t)}</span>
        <span>{t('You give')}: {bundleLine(direction === 'out' ? trade.offer : trade.request, coachNameFor, t)}</span>
      </div>
      {direction !== 'history' && <div className="trade-inbox-actions">
        {direction === 'in'
          ? <><button type="button" className="league-ghost" disabled={busy} onClick={() => onDecline(trade)}>{t('Decline')}</button><button type="button" className="primary-button" disabled={busy} onClick={() => onAccept(trade)}><Handshake size={13} /> {busy ? t('Swapping…') : t('Accept')}</button></>
          : <button type="button" className="league-ghost" disabled={busy} onClick={() => onCancel(trade)}>{busy ? t('Cancelling…') : t('Cancel Offer')}</button>}
      </div>}
      {direction === 'history' && trade.status === 'accepted' && <small className="trade-inbox-note">{trade.senderApplied && trade.recipientApplied ? t('Both clubs settled.') : t('Waiting for both clubs to apply the swap.')}</small>}
      <small className="trade-inbox-other">{other} · {new Date(trade.createdAt || Date.now()).toLocaleDateString()}</small>
    </div>;
  };
  return <div className="league-overlay trade-overlay" onClick={onClose}>
    <div className="trade-modal trade-inbox-modal" role="dialog" aria-modal="true" aria-label={t('Trade Inbox')} onClick={(event) => event.stopPropagation()}>
      <button className="overlay-close" onClick={onClose} aria-label={t('Close')}><X size={18} /></button>
      <header className="trade-head">
        <div className="eyebrow orange">🔔 {t('TRADE INBOX')}</div>
        <h2>{t('Trade offers')}</h2>
        <p>{incoming.length ? `${incoming.length} ${t('offer(s) waiting for your answer.')}` : t('No new offers. Sent offers and history appear below.')}</p>
      </header>
      <button type="button" className="primary-button trade-new-button" onClick={beginNewTrade}><Plus size={15} /> {t('Start new trade')}</button>
      {starting && <section className="trade-manager-picker">
        <div className="trade-manager-picker-head"><strong>{t('Choose a manager')}</strong><button type="button" className="league-ghost" onClick={() => setStarting(false)}>{t('Close')}</button></div>
        <form className="trade-manager-search" onSubmit={(event) => { event.preventDefault(); loadManagers(managerTerm); }}>
          <Search size={14} />
          <input value={managerTerm} onChange={(event) => setManagerTerm(event.target.value)} placeholder={t('Search manager or club...')} />
          <button type="submit" className="league-ghost">{t('Search')}</button>
        </form>
        {managerLoading ? <div className="trade-loading"><Loader2 size={16} className="spin" /> {t('Loading managers...')}</div> : managers.length ? <div className="trade-manager-list">{managers.map((manager) => <button type="button" key={manager.userId} className="trade-manager-option" onClick={() => chooseManager(manager)}>
          <span><strong>{manager.managerName}</strong><small>{manager.clubName} · {t('DIVISION')} {manager.division + 1} · OVR {manager.ovr}</small></span>
          <b><Handshake size={13} /> {t('Offer Trade')}</b>
        </button>)}</div> : <div className="trade-empty"><Lock size={14} /> {t('No registered managers found.')}</div>}
      </section>}
      {incoming.length > 0 && <section className="trade-inbox-group"><h3>{t('Incoming')}</h3>{incoming.map((trade) => row(trade, 'in'))}</section>}
      {outgoing.length > 0 && <section className="trade-inbox-group"><h3>{t('Sent')}</h3>{outgoing.map((trade) => row(trade, 'out'))}</section>}
      {history.length > 0 && <section className="trade-inbox-group"><h3>{t('History')}</h3>{history.map((trade) => row(trade, 'history'))}</section>}
      {!incoming.length && !outgoing.length && !history.length && <div className="empty-club"><Inbox size={30} /><h3>{t('No trades yet')}</h3><p>{t('Open a rival profile or the global chat and press Trade.')}</p></div>}
    </div>
  </div>;
}
