// Keyboard + on-screen button input, queued with the event's own timeStamp.
// Timing is judged from event.timeStamp (same clock as performance.now()), never from frames.

const KEYS = { 1: 'ext', 2: 'lunge', 3: 'adv1', 4: 'adv2', ArrowLeft: 'left', ArrowRight: 'right', ArrowDown: 'circle', Enter: 'attack', ' ': 'measure', m: 'measure', M: 'measure' };
const ACTIONS = new Set(Object.values(KEYS));

/**
 * Listen on `target` (normally window) for keydown and for pointerdown on any
 * [data-action] element. Buttons fire on touch-down, not click. Key repeats are ignored.
 * Keys are ignored while typing in a form field, and while `isBlocked()` returns true (e.g. an overlay is open).
 * Mapped keys are preventDefault-ed, except Enter on a visible button or link.
 * poll() returns and clears the queued [{action, t}] in arrival order.
 */
const isTyping = (t) => !!t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || '') || t.isContentEditable === true);
/** A button or link the player can see: Enter on it keeps its default (activating a menu button). */
const isVisibleControl = (t) => !!t && /^(BUTTON|A)$/.test(t.tagName || '')
  && !(typeof t.closest === 'function' && t.closest('[hidden]'));

export function createInput(target, { isBlocked = () => false, isPlaying = () => true } = {}) {
  const queue = [];

  const onKey = (e) => {
    if (e.repeat || isTyping(e.target) || isBlocked()) return;
    const action = KEYS[e.key];
    if (!action) return;
    // Enter keeps activating a focused, visible menu button; on anything else (the page, or a
    // button hidden when the stage started but still focused) it is only the attack key
    // (Space likewise keeps pressing a focused menu button; in play it is "재보기", measure)
    if (action === 'circle' && !isPlaying()) return queue.push({ action, t: e.timeStamp }); // ArrowDown still scrolls the menu
    if ((action !== 'attack' && action !== 'measure') || !isVisibleControl(e.target)) e.preventDefault();
    queue.push({ action, t: e.timeStamp });
  };

  const onPointer = (e) => {
    const el = e.target && typeof e.target.closest === 'function' ? e.target.closest('[data-action]') : null;
    const action = el?.dataset?.action;
    if (!ACTIONS.has(action)) return;
    e.preventDefault(); // no focus, no synthetic click, no double-tap zoom
    queue.push({ action, t: e.timeStamp });
  };

  target.addEventListener('keydown', onKey);
  target.addEventListener('pointerdown', onPointer);

  return {
    poll: () => queue.splice(0),
    destroy() {
      target.removeEventListener('keydown', onKey);
      target.removeEventListener('pointerdown', onPointer);
    },
  };
}
