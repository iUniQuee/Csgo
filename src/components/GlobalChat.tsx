import { useEffect, useRef, useState } from 'react';
import { MessageCircle, Send, Users, X } from 'lucide-react';
import { useI18n } from '../i18n';
import {
  fetchActiveManagerCount,
  fetchChatMessages,
  sendChatLive,
  subscribeChat,
  touchPresence,
  type ChatMessage,
} from '../services/liveSocialService';

const STORAGE_KEY = 'cs2-ut-global-chat-v1';
const MAX_MESSAGES = 80;
/** Polling keeps the feed and the online count fresh when Realtime is unavailable. */
const CHAT_POLL_MS = 15_000;
const PRESENCE_HEARTBEAT_MS = 45_000;
const PRESENCE_POLL_MS = 30_000;

const readLocal = (): ChatMessage[] => {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ChatMessage[];
    if (!Array.isArray(parsed)) return [];
    // Drop the old seeded demo bots from any cached panel.
    return parsed
      .filter((item) => typeof item?.message === 'string' && item.message.trim() && !/^seed-/.test(String(item?.id ?? '')))
      .slice(-MAX_MESSAGES);
  } catch {
    return [];
  }
};

const writeLocal = (messages: ChatMessage[]): void => {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(messages.slice(-MAX_MESSAGES)));
  } catch {
    // Chat still works for this session when storage is unavailable.
  }
};

const clock = (timestamp: number): string => new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

const messageKey = (message: ChatMessage): string => `${message.userId}|${message.clubName}|${message.message}`;
/** A broadcast and its persisted row are the same message; they arrive seconds apart. */
const ECHO_WINDOW_MS = 20_000;

const mergeMessages = (current: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] => {
  const byId = new Map(current.map((message) => [message.id, message]));
  incoming.forEach((message) => byId.set(message.id, message));
  const kept: ChatMessage[] = [];
  [...byId.values()].sort((a, b) => a.createdAt - b.createdAt).forEach((message) => {
    const echo = kept.some((existing) => messageKey(existing) === messageKey(message) && Math.abs(existing.createdAt - message.createdAt) < ECHO_WINDOW_MS);
    if (!echo) kept.push(message);
  });
  return kept.slice(-MAX_MESSAGES);
};

export function GlobalChat({ managerName, clubName, title, userId, remote, onTrade }: {
  managerName: string;
  clubName: string;
  /** Equipped profile title, shown as a glowing badge beside the manager name. */
  title?: string;
  userId: string | null;
  remote: boolean;
  onTrade?: (target: { userId: string; managerName: string; clubName: string }) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const seenRef = useRef<Set<string>>(new Set());
  // Recent (author, club, text) pairs: suppresses the broadcast/row double echo.
  const recentRef = useRef<Array<{ key: string; createdAt: number }>>([]);
  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    const initial = readLocal();
    seenRef.current = new Set(initial.map((message) => message.id));
    // Warm the echo guard so a cached broadcast and its saved row never both
    // survive a reload.
    recentRef.current = initial.map((message) => ({ key: messageKey(message), createdAt: message.createdAt }));
    return initial;
  });
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [unread, setUnread] = useState(0);
  const [newBelow, setNewBelow] = useState(0);
  const [online, setOnline] = useState(0);
  const openRef = useRef(open);
  const selfIdRef = useRef(userId);
  selfIdRef.current = userId;
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const atBottomRef = useRef(true);

  /** Merge incoming server messages and flag the ones the reader has not seen. */
  const absorb = (incoming: ChatMessage[]): void => {
    if (!incoming.length) return;
    const cutoff = Date.now() - 5 * 60 * 1000;
    recentRef.current = recentRef.current.filter((entry) => entry.createdAt > cutoff);
    const isEcho = (message: ChatMessage): boolean => recentRef.current
      .some((entry) => entry.key === messageKey(message) && Math.abs(entry.createdAt - message.createdAt) < ECHO_WINDOW_MS);
    const fresh = incoming.filter((message) => !seenRef.current.has(message.id) && !isEcho(message));
    incoming.forEach((message) => seenRef.current.add(message.id));
    fresh.forEach((message) => recentRef.current.push({ key: messageKey(message), createdAt: message.createdAt }));
    // Your own message is never "unread", even when its own broadcast echoes.
    const countables = fresh.filter((message) => !(selfIdRef.current && message.userId === selfIdRef.current));
    if (countables.length) {
      if (!openRef.current) setUnread((count) => count + countables.length);
      // Reading history while the drawer is open: keep a dot instead of yanking
      // the scroll position down to the newest message.
      else if (!atBottomRef.current) setNewBelow((count) => count + countables.length);
    }
    setMessages((current) => mergeMessages(current, incoming));
  };

  useEffect(() => {
    openRef.current = open;
    if (open) {
      setUnread(0);
      setNewBelow(0);
      atBottomRef.current = true;
    }
  }, [open]);

  useEffect(() => {
    if (!open || newBelow > 0) return;
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [messages, open, newBelow]);

  /** Only auto-follow when the reader is already at the live tail. */
  const trackScroll = (): void => {
    const list = listRef.current;
    if (!list) return;
    const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 48;
    atBottomRef.current = nearBottom;
    if (nearBottom) setNewBelow(0);
  };

  const jumpToLatest = (): void => {
    bottomRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' });
    setNewBelow(0);
    atBottomRef.current = true;
  };

  // Keep a cache of real messages so a reload shows the feed immediately.
  useEffect(() => {
    if (messages.length) writeLocal(messages);
  }, [messages]);

  // Realtime inserts + polling fallback: every manager's message lands here.
  useEffect(() => {
    if (!remote) return;
    let alive = true;
    const pull = (): void => {
      void fetchChatMessages().then((remoteMessages) => {
        if (alive) absorb(remoteMessages);
      });
    };
    pull();
    const timer = window.setInterval(pull, CHAT_POLL_MS);
    const onVisible = (): void => { if (document.visibilityState === 'visible') pull(); };
    document.addEventListener('visibilitychange', onVisible);
    const unsubscribe = subscribeChat((message) => {
      if (alive) absorb([message]);
    });
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      unsubscribe();
    };
  }, [remote]);

  // Real presence: heartbeat this manager and count everyone active right now.
  useEffect(() => {
    if (!remote) { setOnline(0); return; }
    let alive = true;
    const beat = (): void => {
      void touchPresence({ managerName, clubName }).then(() => {
        if (!alive) return;
        void fetchActiveManagerCount().then((count) => { if (alive) setOnline(count); });
      });
    };
    beat();
    const heartbeat = window.setInterval(beat, PRESENCE_HEARTBEAT_MS);
    const counter = window.setInterval(() => {
      void fetchActiveManagerCount().then((count) => { if (alive) setOnline(count); });
    }, PRESENCE_POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(heartbeat);
      window.clearInterval(counter);
    };
  }, [remote, managerName, clubName]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setDraft('');

    // Show the author's message immediately; the broadcast/DB round-trip only
    // replaces this optimistic row once it is confirmed.
    const optimistic: ChatMessage = {
      id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      userId: userId ?? 'local-manager',
      managerName,
      clubName,
      title,
      message: text,
      createdAt: Date.now(),
      local: !userId,
    };
    seenRef.current.add(optimistic.id);
    recentRef.current.push({ key: messageKey(optimistic), createdAt: optimistic.createdAt });
    setMessages((current) => mergeMessages(current, [optimistic]));

    let delivered: ChatMessage | null = null;
    // Broadcast reaches every open panel instantly; the row is saved behind it.
    if (remote) delivered = await sendChatLive({ managerName, clubName, title, message: text });

    if (delivered) {
      seenRef.current.add(delivered.id);
      recentRef.current.push({ key: messageKey(delivered), createdAt: delivered.createdAt });
      setMessages((current) => mergeMessages(current.filter((item) => item.id !== optimistic.id), [delivered]));
    }
    setSending(false);
  };

  const onlineLabel = !remote
    ? 'local lobby'
    : online > 0 ? `${online} manager${online === 1 ? '' : 's'} active · server feed` : 'server feed';

  return <>
    <button type="button" className={`global-chat-toggle ${open ? 'is-open' : ''}`} onClick={() => setOpen((value) => !value)} aria-expanded={open} aria-controls="global-chat-panel">
      {open ? <X size={17} /> : <MessageCircle size={17} />}
      <span>GLOBAL CHAT</span>
      {!open && unread > 0 ? <b>{unread > 9 ? '9+' : unread}</b> : <i className={remote ? 'is-live' : ''} />}
    </button>

    {open && <section id="global-chat-panel" className="global-chat-panel" aria-label="Global manager chat">
      <header>
        <div>
          <strong><MessageCircle size={14} /> GLOBAL CHAT</strong>
          <small><Users size={11} /> {onlineLabel}</small>
        </div>
        <button type="button" onClick={() => setOpen(false)} aria-label="Close global chat"><X size={16} /></button>
      </header>
      <div className="global-chat-messages" aria-live="polite" ref={listRef} onScroll={trackScroll}>
        {messages.length === 0 && <p className="chat-empty">{remote ? 'No messages yet — say hi to the server.' : 'Sign in to chat with every manager on the server.'}</p>}
        {messages.map((message) => {
          // Identity, not the display name: two managers may share a nickname.
          const mine = Boolean(message.local) || message.userId === 'local-manager' || (Boolean(userId) && message.userId === userId);
          // Older stored rows have no title column; your own messages still wear
          // the title you have equipped right now.
          const messageTitle = message.title || (mine ? title : undefined);
          return <div className={`chat-message ${mine ? 'is-mine' : ''}`} key={message.id}>
            <div className="chat-message-meta">
              <b>{mine ? 'You' : message.managerName}</b>
              {messageTitle && <em className="manager-title-badge chat-title-badge">🏅 {t(messageTitle)}</em>}
              <span className="chat-club-tag">· {message.clubName || 'Club'}</span>
              {onTrade && !mine && message.userId && message.userId !== 'local-manager' && <button type="button" className="chat-trade-button" onClick={() => onTrade({ userId: message.userId, managerName: message.managerName, clubName: message.clubName || 'Club' })}>🤝 {t('Offer Trade')}</button>}
              <time>{clock(message.createdAt)}</time>
            </div>
            <p>{message.message}</p>
          </div>;
        })}
        <div ref={bottomRef} />
      </div>
      {newBelow > 0 && <button type="button" className="chat-new-indicator" onClick={jumpToLatest} aria-label="Jump to new messages">
        <i /> {newBelow} {newBelow === 1 ? 'new message' : 'new messages'}
      </button>}
      <form onSubmit={submit} className="global-chat-form">
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value.slice(0, 240))}
          placeholder="Congratulate a pull or post a trade…"
          maxLength={240}
          aria-label="Chat message"
        />
        <button type="submit" disabled={!draft.trim() || sending} aria-label="Send message"><Send size={15} /></button>
      </form>
      <footer>{remote ? 'LIVE · server-wide' : 'LOCAL · sign in for server-wide chat'} <span>{draft.length}/240</span></footer>
    </section>}
  </>;
}
