/**
 * Real club logos on player cards, stored locally under public/teams so no
 * card depends on a hotlinked third-party image.
 *
 * The card components are shared by Squad, Collection, packs, Market and the
 * inspect window; this small DOM pass keeps that one rendering path untouched
 * and adds the logo under the serial stamp whenever a card's team has a stored
 * logo. Cards without a logo keep the existing flag + team name layout.
 */
const TEAM_LOGOS: Record<string, string> = {
  '1win': '/teams/1win.webp',
  'team vitality': '/teams/vitality.webp',
  'vitality': '/teams/vitality.webp',
  'team spirit': '/teams/spirit.webp',
  'spirit': '/teams/spirit.webp',
  'navi': '/teams/navi.webp',
  'natus vincere': '/teams/navi.webp',
  'sk gaming': '/teams/sk-gaming.webp',
  'fnatic': '/teams/fnatic.webp',
  'ninjas in pyjamas': '/teams/nip.webp',
  'nip': '/teams/nip.webp',
  'imperial fe': '/teams/imperial-fe.webp',
  'big equipa': '/teams/big-equipa.webp',
  'mibr': '/teams/mibr.svg',
  'faze': '/teams/faze.svg',
  'faze clan': '/teams/faze.svg',
  'g2 esports': '/teams/g2.svg',
  'team liquid': '/teams/liq.svg',
  'furia': '/teams/furia.svg',
  'virtus.pro': '/teams/vp.svg',
  'big': '/teams/big.svg',
  'complexity': '/teams/col.svg',
  'ence': '/teams/ence.svg',
  'og': '/teams/og.svg',
  'falcons': '/teams/fal.svg',
  'team falcons': '/teams/fal.svg',
  'astralis': '/teams/astr.svg',
  'mouz': '/teams/mouz.svg',
  'cloud9': '/teams/c9.svg',
  'heroic': '/teams/hero.svg',
  'koi': '/teams/koi.svg',
  'm80': '/teams/m80.svg',
};

const STYLE = `
.card-team-logo {
  position: absolute;
  right: 5.913%;
  top: 16.2cqw;
  z-index: 12;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18cqw;
  height: 10.3cqw;
  padding: 1cqw 1.8cqw;
  border-radius: 2.7cqw;
  border: 1px solid rgba(226,232,240,.55);
  background: rgba(248,250,252,.92);
  box-shadow: 0 2px 7px rgba(2,6,23,.4);
  pointer-events: none;
}
.card-team-logo img {
  display: block;
  max-width: 100%;
  max-height: 100%;
  width: auto;
  height: auto;
  object-fit: contain;
}
.card-team-logo img.is-mono { filter: brightness(0); opacity: .82; }
`;

/** Juknum logos drawn in near-white only, darkened so they read on the light logo box. */
const MONO_LOGOS = new Set([
  '/teams/big.svg',
  '/teams/col.svg',
  '/teams/furia.svg',
  '/teams/hero.svg',
  '/teams/mibr.svg',
]);

const normalizeTeam = (team: string): string => team.trim().toLowerCase().replace(/\s+/g, ' ');

const ensureStyle = (): void => {
  if (document.getElementById('team-logo-styles')) return;
  const style = document.createElement('style');
  style.id = 'team-logo-styles';
  style.textContent = STYLE;
  document.head.appendChild(style);
};

const decorateCards = (): void => {
  document.querySelectorAll<HTMLElement>('.fut-card.master-card').forEach((card) => {
    const existing = card.querySelector<HTMLElement>(':scope > .card-team-logo');
    const teamText = card.querySelector('.card-team')?.textContent ?? '';
    const serial = card.querySelector('.card-serial');
    const src = TEAM_LOGOS[normalizeTeam(teamText)];
    const skip = !src || !serial
      || card.classList.contains('locked')
      || card.classList.contains('is-mypro')
      || card.classList.contains('coach-fut-card');
    if (skip) {
      if (existing) existing.remove();
      return;
    }
    if (existing) return;
    const logo = document.createElement('span');
    logo.className = 'card-team-logo';
    logo.setAttribute('aria-hidden', 'true');
    const img = document.createElement('img');
    img.src = src;
    if (MONO_LOGOS.has(src)) img.className = 'is-mono';
    img.alt = '';
    img.loading = 'lazy';
    logo.appendChild(img);
    card.appendChild(logo);
  });
};

let scheduled = false;

const scheduleDecorate = (): void => {
  if (scheduled) return;
  scheduled = true;
  window.requestAnimationFrame(() => {
    scheduled = false;
    decorateCards();
  });
};

export const installTeamLogos = (): void => {
  if (typeof document === 'undefined') return;
  ensureStyle();
  const observer = new MutationObserver(scheduleDecorate);
  observer.observe(document.body, { childList: true, subtree: true });
  decorateCards();
};
