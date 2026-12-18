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
};

const STYLE = `
.card-team-logo {
  position: absolute;
  right: .55rem;
  top: 4.05rem;
  z-index: 12;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 2.15rem;
  height: 1.22rem;
  padding: .12rem .22rem;
  border-radius: 5px;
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
`;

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
