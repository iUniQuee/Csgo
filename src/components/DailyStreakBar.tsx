import { useState } from 'react';
import { CalendarDays, Check, ChevronDown, Coins, Gift } from 'lucide-react';
import { useI18n } from '../i18n';
import { STREAK_REWARDS, streakClaimDay, type StreakState } from '../achievements';

/**
 * Seven-day login check-in strip. Every consecutive day pays more coins and
 * day 7 adds a free Starter Pack; missing a day restarts the cycle.
 */
export function DailyStreakBar({ streak, today, yesterday, onClaim }: {
  streak: StreakState;
  today: string;
  yesterday: string;
  onClaim: () => void;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const claimDay = streakClaimDay(streak, today, yesterday);
  // Days already collected inside the current cycle.
  const collected = claimDay === 0 ? streak.count : streak.lastDay === yesterday ? streak.count : 0;
  const checkedIn = claimDay === 0;
  const nextReward = checkedIn ? STREAK_REWARDS.find((reward) => reward.day === (collected >= 7 ? 1 : collected + 1)) : undefined;
  if (checkedIn) {
    return <section className="streak-bar is-compact" aria-label={t('7-Day Daily Login Streak')}>
      <button type="button" className="streak-compact" onClick={() => setExpanded((value) => !value)} aria-expanded={expanded}>
        <span className="streak-compact-check"><Check size={13} /></span>
        <strong>{t('Checked in')}</strong>
        <i className="streak-compact-sep" aria-hidden="true">·</i>
        <span>{t('DAY')} {collected}/7</span>
        {nextReward && <><i className="streak-compact-sep" aria-hidden="true">·</i><span>{t('Next reward:')} {nextReward.pack ? t('Starter Pack') : `+${nextReward.coins.toLocaleString()} ${t('coins')}`}</span></>}
        <ChevronDown size={15} className={expanded ? 'streak-compact-arrow open' : 'streak-compact-arrow'} />
      </button>
      {expanded && <div className="streak-track">
        {STREAK_REWARDS.map((reward) => {
          const done = reward.day <= collected;
          return <div key={reward.day} className={`streak-day ${done ? 'done' : ''}`}>
            <span className="streak-day-label">{t('DAY')} {reward.day}</span>
            <strong>{reward.pack ? <><Gift size={16} /> {t('Starter Pack')}</> : <><Coins size={14} /> {reward.coins.toLocaleString()}</>}</strong>
            {reward.pack && reward.coins > 0 && <small>+{reward.coins.toLocaleString()} {t('coins')}</small>}
            {done ? <i className="streak-check"><Check size={11} /></i> : <i className="streak-dot" />}
          </div>;
        })}
      </div>}
    </section>;
  }
  return <section className={`streak-bar ${claimDay ? 'is-ready' : ''}`} aria-label={t('7-Day Daily Login Streak')}>
    <header className="streak-head">
      <div className="streak-icon"><CalendarDays size={20} /></div>
      <div className="streak-copy">
        <div className="eyebrow orange">{t('DAILY LOGIN REWARDS')} · 📅</div>
        <h3>{t('7-Day Daily Login Streak')}</h3>
        {claimDay > 0 && <p>{t('Check in today to keep the streak alive.')}</p>}
      </div>
      <button type="button" className="primary-button streak-claim" onClick={onClaim} disabled={!claimDay}>
        {claimDay ? <><Gift size={15} /> {t('Check in')} · {t('Day')} {claimDay}</> : <><Check size={15} /> {t('Checked in')}</>}
      </button>
    </header>
    <div className="streak-track">
      {STREAK_REWARDS.map((reward) => {
        const done = reward.day <= collected;
        const active = reward.day === claimDay;
        return <div key={reward.day} className={`streak-day ${done ? 'done' : ''} ${active ? 'active' : ''}`}>
          <span className="streak-day-label">{t('DAY')} {reward.day}</span>
          <strong>{reward.pack ? <><Gift size={16} /> {t('Starter Pack')}</> : <><Coins size={14} /> {reward.coins.toLocaleString()}</>}</strong>
          {reward.pack && reward.coins > 0 && <small>+{reward.coins.toLocaleString()} {t('coins')}</small>}
          {done ? <i className="streak-check"><Check size={11} /></i> : <i className="streak-dot" />}
        </div>;
      })}
    </div>
    <div className="streak-foot">
      <span>{t('Streak')}: <b>{collected}/7</b></span>
      <span>{t('Missing a day restarts the cycle at Day 1.')}</span>
    </div>
  </section>;
}
