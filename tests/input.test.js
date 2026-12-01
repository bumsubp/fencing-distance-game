import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInput } from '../app/src/input.js';

// Minimal event target: records listeners, dispatch calls them synchronously.
function fakeTarget() {
  const listeners = {};
  return {
    addEventListener(type, fn) { (listeners[type] ||= new Set()).add(fn); },
    removeEventListener(type, fn) { listeners[type]?.delete(fn); },
    dispatch(type, ev) { for (const fn of listeners[type] || []) fn({ preventDefault() {}, ...ev }); },
    count: () => Object.values(listeners).reduce((n, s) => n + s.size, 0),
  };
}

// An element-like event.target: closest() finds the nearest [data-action] ancestor.
function button(action) {
  const el = { dataset: { action }, closest: (sel) => (sel === '[data-action]' ? el : null) };
  return el;
}

test('keydown with repeat:true produces no action', () => {
  const target = fakeTarget();
  const input = createInput(target);
  target.dispatch('keydown', { key: '2', repeat: true, timeStamp: 10 });
  assert.deepEqual(input.poll(), []);
});

test('keys 1-4, arrows and Enter map to actions with t = timeStamp; poll drains', () => {
  const target = fakeTarget();
  const input = createInput(target);
  const keys = [['1', 'ext'], ['2', 'lunge'], ['3', 'adv1'], ['4', 'adv2'], ['ArrowLeft', 'left'], ['ArrowRight', 'right'], ['ArrowDown', 'circle'], ['Enter', 'attack']];
  keys.forEach(([key], i) => target.dispatch('keydown', { key, repeat: false, timeStamp: 100 + i }));
  target.dispatch('keydown', { key: 'x', repeat: false, timeStamp: 200 });
  assert.deepEqual(input.poll(), keys.map(([, action], i) => ({ action, t: 100 + i })));
  assert.deepEqual(input.poll(), []);
});

test('pointerdown on [data-action=lunge] produces {action:"lunge", t: timeStamp}', () => {
  const target = fakeTarget();
  const input = createInput(target);
  target.dispatch('pointerdown', { target: button('lunge'), timeStamp: 1234.5 });
  assert.deepEqual(input.poll(), [{ action: 'lunge', t: 1234.5 }]);
});

test('pointerdown outside a button or on an unknown action is ignored', () => {
  const target = fakeTarget();
  const input = createInput(target);
  target.dispatch('pointerdown', { target: { closest: () => null }, timeStamp: 1 });
  target.dispatch('pointerdown', { target: button('fly'), timeStamp: 2 });
  target.dispatch('pointerdown', { target: null, timeStamp: 3 });
  assert.deepEqual(input.poll(), []);
});

test('destroy removes every listener', () => {
  const target = fakeTarget();
  const input = createInput(target);
  assert.ok(target.count() > 0);
  input.destroy();
  assert.equal(target.count(), 0);
});

test('keys typed into a form field, or while blocked, queue nothing and are not prevented', () => {
  const target = fakeTarget();
  let blocked = false;
  const input = createInput(target, { isBlocked: () => blocked });
  let prevented = 0;
  const ev = (extra) => ({ key: '1', timeStamp: 1, preventDefault() { prevented++; }, ...extra });
  target.dispatch('keydown', ev({ target: { tagName: 'INPUT' } }));
  target.dispatch('keydown', ev({ key: 'ArrowLeft', target: { tagName: 'TEXTAREA' } }));
  target.dispatch('keydown', ev({ target: { tagName: 'DIV', isContentEditable: true } }));
  blocked = true;
  target.dispatch('keydown', ev({ target: { tagName: 'BODY' } }));
  assert.deepEqual(input.poll(), []);
  assert.equal(prevented, 0);
  blocked = false;
  target.dispatch('keydown', ev({ target: { tagName: 'BODY' } }));
  assert.deepEqual(input.poll(), [{ action: 'ext', t: 1 }]);
});

test('Enter is the attack key: prevented on the page and on a hidden focused button, not on a visible button', () => {
  const target = fakeTarget();
  const input = createInput(target);
  const hiddenAncestor = (sel) => (sel === '[hidden]' ? {} : null);
  const cases = [
    [{ tagName: 'BODY' }, true],
    [{ tagName: 'BUTTON', closest: hiddenAncestor }, true], // e.g. the menu's stage button after the stage started
    [{ tagName: 'BUTTON', closest: () => null }, false], // a visible menu button still activates
    [{ tagName: 'A', closest: () => null }, false],
  ];
  for (const [el, want] of cases) {
    let prevented = false;
    target.dispatch('keydown', { key: 'Enter', timeStamp: 5, target: el, preventDefault() { prevented = true; } });
    assert.equal(prevented, want, el.tagName);
  }
  assert.equal(input.poll().length, cases.length, 'every Enter still queues an attack');
  let prevented = false;
  target.dispatch('keydown', { key: 'ArrowRight', timeStamp: 6, target: { tagName: 'BUTTON', closest: () => null }, preventDefault() { prevented = true; } });
  assert.equal(prevented, true, 'arrows are always prevented');
});

test('ArrowDown is preventDefault-ed only while a stage is playing (the menu keeps scrolling)', () => {
  let playing = false;
  const target = fakeTarget();
  createInput(target, { isPlaying: () => playing });
  const prevented = () => { let p = false; target.dispatch('keydown', { key: 'ArrowDown', repeat: false, timeStamp: 1, preventDefault() { p = true; } }); return p; };
  assert.equal(prevented(), false);
  playing = true;
  assert.equal(prevented(), true);
});
