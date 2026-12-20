/**
 * Store foil booster packs and swipe-to-tear opening.
 *
 * The site keeps its own pack catalogue, artwork, prices, card logic and reveal
 * flow. This module only adds the tear step in front of the existing pack
 * overlay: the cards stay hidden behind the pack until the player drags across
 * the tear line (65%).
 */
import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { PackTearModal, type FoilPackType } from './components/FoilPack';
import { playSound } from './utils/sound';

const TYPE_BY_COLOR: Array<[string, FoilPackType]> = [
  ['#34d399', 'free'],
  ['#cbd5e1', 'starter'],
  ['#facc15', 'prime'],
  ['#3b82f6', 'wonderkid'],
  ['#ef4444', 'legendary'],
];

const REVEAL_RARITY: Record<FoilPackType, string> = {
  free: 'Common',
  starter: 'Common',
  prime: 'Rare',
  wonderkid: 'Mythic',
  legendary: '1 of 1',
};

const BURST_COLOR: Record<FoilPackType, string> = {
  free: '#34d399',
  starter: '#cbd5e1',
  prime: '#facc15',
  wonderkid: '#3b82f6',
  legendary: '#ef4444',
};

const typeFromColor = (raw: string): FoilPackType => {
  const color = raw.trim().toLowerCase();
  return TYPE_BY_COLOR.find(([hex]) => hex === color)?.[1] ?? 'starter';
};

let lastPackType: FoilPackType = 'starter';

function completeTear(modal: HTMLElement, mount: HTMLElement, root: Root, type: FoilPackType): void {
  modal.dataset.fbTear = 'done';
  modal.classList.remove('is-tearing');
  root.unmount();
  mount.remove();
  const burst = document.createElement('div');
  burst.className = 'pack-burst';
  burst.setAttribute('aria-hidden', 'true');
  burst.style.setProperty('--burst-color', BURST_COLOR[type]);
  modal.appendChild(burst);
  window.setTimeout(() => burst.remove(), 1300);
  playSound('reveal', REVEAL_RARITY[type]);
}

/** Put the tear step in front of the existing reveal overlay. */
function syncPackOverlays(): void {
  document.querySelectorAll('.pack-overlay .pack-modal').forEach((node) => {
    if (!(node instanceof HTMLElement)) return;
    const modal = node;
    const cards = modal.querySelector('.pack-cards');
    if (!cards) return;
    if (modal.dataset.fbTear === 'done') {
      modal.classList.remove('is-tearing');
      return;
    }
    modal.classList.add('is-tearing');
    if (modal.querySelector('.pack-tear-mount')) return;
    const mount = document.createElement('div');
    mount.className = 'pack-tear-mount';
    cards.before(mount);
    const root = createRoot(mount);
    const type = lastPackType;
    root.render(createElement(PackTearModal, {
      packType: type,
      onClose: () => {
        const close = modal.querySelector('.overlay-close');
        if (close instanceof HTMLElement) close.click();
      },
      onTearComplete: () => completeTear(modal, mount, root, type),
    }));
  });
}

let scheduled = false;
const schedule = (): void => {
  if (scheduled) return;
  scheduled = true;
  window.requestAnimationFrame(() => {
    scheduled = false;
    syncPackOverlays();
  });
};

/** Remember which pack was bought, and restart the tear on "Open Again". */
const onCaptureClick = (event: MouseEvent): void => {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const product = target.closest('.pack-product');
  if (product instanceof HTMLElement) {
    lastPackType = typeFromColor(window.getComputedStyle(product).getPropertyValue('--pack-color'));
    return;
  }
  const again = target.closest('.reveal-actions button');
  if (again && again.querySelector('.lucide-sparkles')) {
    const modal = again.closest('.pack-modal');
    if (modal instanceof HTMLElement) {
      modal.dataset.fbTear = 'pending';
      schedule();
    }
  }
};

export function installPackBoosters(): void {
  if (typeof document === 'undefined') return;
  document.addEventListener('click', onCaptureClick, true);
  const observer = new MutationObserver(schedule);
  observer.observe(document.body, { childList: true, subtree: true });
  schedule();
}
