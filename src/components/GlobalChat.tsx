import { useEffect, useRef, useState } from 'react';
import { MessageCircle, Send, Users, X } from 'lucide-react';
import {
  fetchChatMessages,
  sendChatMessage,
  subscribeChat,
  type ChatMessage,
} from '../services/liveSocialService';

const STORAGE_KEY = 'cs2-ut-global-chat-v1';
const MAX_MESSAGES = 80;

const seedMessages = (): ChatMessage[] => {
  const now = Date.now();
  return [
    { id: 'seed-1', userId: 'bot-1', managerName: 'fragfather', clubName: 'Nuke Enjoyers', message: 'Anyone up for a scrim? We need a 5th.', createdAt: now - 1000 * 60 * 18, local: true },
    { id: 'seed-2', userId: 'bot-2', managerName: 'awpDiff', clubName: 'S1mple Tax', message: 'WTB a Mythic AWPer, paying 40k + fodder.', createdAt: now - 1000 * 60 * 11, local: true },
    { id: 'seed-3', userId: 'bot-3', managerName: 'clutchgod', clubName: 'Eco Warriors', message: 'GG on that 1 of 1 pull 🔥', createdAt: now - 1000 * 60 * 4, local: true },
  ];
};

const readLocal = (): ChatMessage[] => {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return seedMessages();
    const parsed = JSON.parse(raw) as ChatMessage[];
    if (!Array.isArray(parsed) || !parsed.length) return seedMessages();
    return parsed.filter((item) => typeof item?.message === 'string').slice(-MAX_MESSAGES);
  } catch {
    return seedMessages();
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
  const [messages, setMessages] = useState<ChatMessage[]>(() => readLocal());
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [unread, setUnread] = useState(0);
  const openRef = useRef(open);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    openRef.current = open;
    if (open) setUnread(0);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [messages, open]);

  useEffect(() => {
    let alive = true;
    if (remote) {
      void fetchChatMessages().then((remoteMessages) => {
        if (alive && remoteMessages.length) setMessages((current) => mergeMessages(current, remoteMessages));
      });
    }
    const unsubscribe = subscribeChat((message) => {
      if (!alive) return;
      setMessages((current) => mergeMessages(current, [message]));
      if (!openRef.current) setUnread((count) => count + 1);
    });
    return () => { alive = false; unsubscribe(); };
  }, [remote]);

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

    setMessages((current) => {
      const next = mergeMessages(current, [delivered as ChatMessage]);
      writeLocal(next.filter((message) => message.local || message.userId === 'local-manager'));
      return next;
    });
    setSending(false);
  };

  const online = Math.max(2, new Set(messages.map((message) => message.userId)).size);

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
          <small><Users size={11} /> {online} managers online · {remote ? 'server feed' : 'local lobby'}</small>
        </div>
        <button type="button" onClick={() => setOpen(false)} aria-label="Close global chat"><X size={16} /></button>
      </header>
      <div className="global-chat-messages" aria-live="polite">
        {messages.map((message) => {
          const mine = message.userId === 'local-manager' || (message.managerName === managerName && message.clubName === clubName);
          return <div className={`chat-message ${mine ? 'is-mine' : ''}`} key={message.id}>
            <div className="chat-message-meta">
              <b>{mine ? 'You' : message.managerName}</b>
              <span>{message.clubName}</span>
              <time>{clock(message.createdAt)}</time>
            </div>
            <p>{message.message}</p>
          </div>;
        })}
        <div ref={bottomRef} />
      </div>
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
