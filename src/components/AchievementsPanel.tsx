import { Check, Coins, Lock, Medal, Trophy } from 'lucide-react';
import { useI18n } from '../i18n';
import { ACHIEVEMENTS, BETA_TESTER_TITLE, achievementProgress, type AchievementContext, type AchievementState } from '../achievements';

/**
 * Trophy room: the 15 manager milestones, their progress, claimable coin
 * rewards and the profile titles they unlock.
 */
export function AchievementsPanel({ ctx, state, activeTitle, extraTitles = [], onClaim, onEquipTitle }: {
  ctx: AchievementContext;
  state: AchievementState;
  activeTitle?: string;
  extraTitles?: string[];
  onClaim: (id: string) => void;
  onEquipTitle: (title?: string) => void;
}) {
  const { t } = useI18n();
  // Saved achievement state can be partial after a restore; never index it blind.
  const claimedIds = Array.isArray(state?.claimed) ? state.claimed : [];
  const earned = ACHIEVEMENTS.filter((def) => achievementProgress(def, ctx) >= def.target).length;
  const claimed = ACHIEVEMENTS.filter((def) => claimedIds.includes(def.id)).length;
  const titles = ACHIEVEMENTS.filter((def) => def.title && claimedIds.includes(def.id));
  const specialTitles = extraTitles.filter((title) => title && !titles.some((def) => def.title === title));
  return <section className="achievements-panel" aria-label={t('Manager Achievements')}>
    <header className="achievements-head">
      <div className="achievements-icon"><Trophy size={22} /></div>
      <div className="achievements-copy">
        <div className="eyebrow orange">{t('TROPHY ROOM')} · 🏆</div>
        <h3>{t('Manager Achievements')}</h3>
        <p>{t('Fifteen milestones. Claim each reward and wear its profile title.')}</p>
      </div>
      <div className="achievements-count"><strong>{claimed}/{ACHIEVEMENTS.length}</strong><span>{earned} {t('unlocked')}</span></div>
    </header>
    {(titles.length > 0 || specialTitles.length > 0 || state?.betaTester) && <div className="achievements-titles">
      <span className="eyebrow">{t('PROFILE TITLES')}</span>
      <div className="title-chip-row">
        <button type="button" className={`title-chip ${!activeTitle ? 'active' : ''}`} onClick={() => onEquipTitle(undefined)}>{t('No title')}</button>
        {state?.betaTester && <button type="button" className={`title-chip beta-title-chip ${activeTitle === BETA_TESTER_TITLE ? 'active' : ''}`} onClick={() => onEquipTitle(activeTitle === BETA_TESTER_TITLE ? undefined : BETA_TESTER_TITLE)}><Medal size={12} /> {BETA_TESTER_TITLE}</button>}
        {titles.map((def) => <button type="button" key={def.id} className={`title-chip ${activeTitle === def.title ? 'active' : ''}`} onClick={() => onEquipTitle(activeTitle === def.title ? undefined : def.title)}><Medal size={12} /> {t(def.title ?? '')}</button>)}
        {specialTitles.map((title) => <button type="button" key={title} className={`title-chip grand-collector-chip ${activeTitle === title ? 'active' : ''}`} onClick={() => onEquipTitle(activeTitle === title ? undefined : title)}><Medal size={12} /> {t(title)}</button>)}
      </div>
    </div>}
    <div className="achievements-list">
      {ACHIEVEMENTS.map((def) => {
        const value = achievementProgress(def, ctx);
        const unlocked = value >= def.target;
        const isClaimed = claimedIds.includes(def.id);
        const pct = Math.round((value / def.target) * 100);
        return <div key={def.id} className={`achievement-row ${unlocked ? 'unlocked' : ''} ${isClaimed ? 'claimed' : ''}`}>
          <span className="achievement-icon">{isClaimed ? <Check size={16} /> : def.icon}</span>
          <div className="achievement-copy">
            <strong>{t(def.name)}</strong>
            <small>{t(def.description)}</small>
            <div className="achievement-bar"><i style={{ width: `${pct}%` }} /></div>
            <span className="achievement-progress">{Math.min(value, def.target).toLocaleString()} / {def.target.toLocaleString()}</span>
          </div>
          <div className="achievement-action">
            <span className="achievement-reward"><Coins size={12} /> {def.reward.toLocaleString()}</span>
            {isClaimed
              ? <span className="achievement-done"><Check size={12} /> {t('Claimed')}</span>
              : unlocked
                ? <button type="button" className="primary-button achievement-claim" onClick={() => onClaim(def.id)}><Trophy size={12} /> {t('Claim')}</button>
                : <span className="achievement-locked"><Lock size={12} /> {t('Locked milestone')}</span>}
          </div>
        </div>;
      })}
    </div>
  </section>;
}
