import { useEffect, useRef, useState } from 'react';
import { MessageCircle, Send, Users, X } from 'lucide-react';
import {
  fetchActiveManagerCount,
  fetchChatMessages,
  sendChatMessage,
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

const mergeMessages = (current: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] => {
  const byId = new Map(current.map((message) => [message.id, message]));
  incoming.forEach((message) => byId.set(message.id, message));
  return [...byId.values()].sort((a, b) => a.createdAt - b.createdAt).slice(-MAX_MESSAGES);
};

export function GlobalChat({ managerName, clubName, remote }: {
  managerName: string;
  clubName: string;
  remote: boolean;
}) {
  const [open, setOpen] = useState(false);
  const seenRef = useRef<Set<string>>(new Set());
  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    const initial = readLocal();
    seenRef.current = new Set(initial.map((message) => message.id));
    return initial;
  });
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [unread, setUnread] = useState(0);
  const [newBelow, setNewBelow] = useState(0);
  const [online, setOnline] = useState(0);
  const openRef = useRef(open);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const atBottomRef = useRef(true);

  /** Merge incoming server messages and flag the ones the reader has not seen. */
  const absorb = (incoming: ChatMessage[]): void => {
    if (!incoming.length) return;
    const fresh = incoming.filter((message) => !seenRef.current.has(message.id));
    fresh.forEach((message) => seenRef.current.add(message.id));
    if (fresh.length) {
      if (!openRef.current) setUnread((count) => count + fresh.length);
      // Reading history while the drawer is open: keep a dot instead of yanking
      // the scroll position down to the newest message.
      else if (!atBottomRef.current) setNewBelow((count) => count + fresh.length);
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

    let delivered: ChatMessage | null = null;
    if (remote) delivered = await sendChatMessage({ managerName, clubName, message: text });

    if (!delivered) {
      delivered = {
        id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        userId: 'local-manager',
        managerName,
        clubName,
        message: text,
        createdAt: Date.now(),
        local: true,
      };
    }

    seenRef.current.add((delivered as ChatMessage).id);
    setMessages((current) => mergeMessages(current, [delivered as ChatMessage]));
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
          const mine = message.userId === 'local-manager' || (message.managerName === managerName && message.clubName === clubName);
          return <div className={`chat-message ${mine ? 'is-mine' : ''}`} key={message.id}>
            <div className="chat-message-meta">
              <b>{mine ? 'You' : message.managerName}</b>
              <span className="chat-club-tag">· {message.clubName || 'Club'}</span>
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
