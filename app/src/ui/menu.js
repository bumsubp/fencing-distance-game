// Stage menu: big stage buttons with stars, mode label and best score; a gear that opens the parent screen
// only after a 2 s hold, so a child does not tap into it by accident.

import { bestFor, starsForCount, TRACKS, isOpen } from '../progress.js';
import { DRILLS } from '../drills.js';

export const MODE_LABELS = { 1: '공격 · 거리 띠', 2: '공격', 3: '공격 · 1인칭', 4: '들어올 때 찌르기', 5: '들어올 때 찌르기 · 1인칭' };
export const TRACK_TITLES = ['거리와 타이밍', '막고 찌르기'];
export const stageLabel = (stage) => MODE_LABELS[stage] ?? DRILLS.find((d) => d.stage === stage)?.name ?? '';
export const HOLD_MS = 2000;

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

export const starText = (n) => '★'.repeat(n) + '☆'.repeat(3 - n);

/** Hold-to-open gear. pointerdown starts a timer and a CSS fill ring; pointerup/leave/cancel stops them. */
function createGear(onOpen) {
  const gear = el('button', 'gear');
  gear.type = 'button';
  gear.setAttribute('aria-label', '부모 설정 (2초간 누르기)');
  gear.innerHTML = '<svg viewBox="0 0 44 44" aria-hidden="true"><circle class="ring-bg" cx="22" cy="22" r="19"/>'
    + '<circle class="ring" cx="22" cy="22" r="19"/></svg><span>⚙</span>';
  let timer = null;
  const cancel = () => {
    clearTimeout(timer); timer = null;
    gear.classList.remove('holding');
  };
  gear.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    cancel();
    gear.classList.add('holding');
    timer = setTimeout(() => { cancel(); onOpen(); }, HOLD_MS);
  });
  for (const t of ['pointerup', 'pointerleave', 'pointercancel']) gear.addEventListener(t, cancel);
  gear.addEventListener('contextmenu', (e) => e.preventDefault());
  return gear;
}

export function createMenu({ root, onStart, onParent }) {
  const title = el('h1', null, '거리 게임');
  const hello = el('p', 'hello');
  const tracks = el('div', 'tracks');
  const hint = el('p', 'hint', '스테이지에서 8번 이상 맞히면 다음 스테이지가 열려요');
  root.replaceChildren(createGear(onParent), title, hello, tracks, hint);
  tracks.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-stage]');
    if (b && !b.disabled) onStart(Number(b.dataset.stage));
  });

  function render({ settings, results }) {
    hello.textContent = `${settings.nickname}, 오늘도 한 판 해볼까?`;
    tracks.replaceChildren();
    TRACKS.forEach((stages, ti) => {
      tracks.append(el('h2', 'track', TRACK_TITLES[ti] ?? ''));
      const grid = el('div', 'stages');
      for (const stage of stages) {
        const open = isOpen(settings, stage);
        const best = bestFor(results, stage);
        const b = el('button', open ? 'stage' : 'stage locked');
        b.dataset.stage = stage;
        b.disabled = !open;
        b.append(el('span', 'num', `스테이지 ${stage}`), el('span', 'mode', stageLabel(stage)));
        if (open) {
          b.append(el('span', 'stars', starText(best == null ? 0 : starsForCount(best))),
            el('span', 'best', best == null ? '첫 도전!' : `지난 기록 깨기: ${best}/10`));
        } else {
          b.append(el('span', 'best', '잠겨 있어요'));
        }
        grid.append(b);
      }
      tracks.append(grid);
    });
  }
  return { render, focus: () => tracks.querySelector('button:not([disabled])')?.focus() };
}
