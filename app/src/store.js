// Settings + results persistence with validation and markdown export.
// Every storage access is guarded: iPad Safari private mode throws on localStorage.

import { ACTIONS, correctAction } from './judge.js';

export const DEFAULTS = {
  nickname: '선수',
  height: 121,
  distances: { ext: 115, lunge: 172, adv1: 200, adv2: 228 },
  unlocked: [1],
  parentLocks: {},
};

const SETTINGS_KEY = 'fencing.settings';
const RESULTS_KEY = 'fencing.results';
const MAX_RESULTS = 2000;

const LABELS = { ext: '익스텐션', lunge: '런지', adv1: '전진1+런지', adv2: '전진2+런지' };

const clone = (v) => JSON.parse(JSON.stringify(v));

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isUnlocked = (v) => Array.isArray(v) && v.every((n) => Number.isInteger(n) && n >= 1 && n <= 5);

function validate(s) {
  const nick = typeof s.nickname === 'string' ? s.nickname.trim() : '';
  if (nick.length < 1 || nick.length > 12) return '닉네임은 1~12자로 입력해 주세요.';
  const h = s.height;
  if (typeof h !== 'number' || !Number.isFinite(h) || h < 90 || h > 200) return '키는 90~200cm 사이로 입력해 주세요.';
  const d = s.distances || {};
  for (const a of ACTIONS) {
    const v = d[a];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 50 || v > 400) {
      return `${LABELS[a]} 거리는 50~400 사이의 정수로 입력해 주세요.`;
    }
  }
  for (let i = 1; i < ACTIONS.length; i++) {
    if (d[ACTIONS[i]] <= d[ACTIONS[i - 1]]) return '거리는 익스텐션 < 런지 < 전진1+런지 < 전진2+런지 순서로 커져야 해요.';
  }
  if (!isUnlocked(s.unlocked)) return '열린 스테이지 값이 올바르지 않아요.';
  if (!isPlainObject(s.parentLocks)) return '부모 잠금 값이 올바르지 않아요.';
  return null;
}

/** Merge stored data over DEFAULTS field-wise, dropping fields of the wrong type. */
function sanitize(stored) {
  const out = clone(DEFAULTS);
  if (typeof stored.nickname === 'string' && stored.nickname.trim().length >= 1 && stored.nickname.trim().length <= 12) {
    out.nickname = stored.nickname.trim();
  }
  if (typeof stored.height === 'number' && Number.isFinite(stored.height)) out.height = stored.height;
  if (isPlainObject(stored.distances)) {
    for (const a of ACTIONS) {
      if (typeof stored.distances[a] === 'number' && Number.isFinite(stored.distances[a])) out.distances[a] = stored.distances[a];
    }
  }
  if (isUnlocked(stored.unlocked)) out.unlocked = clone(stored.unlocked);
  if (isPlainObject(stored.parentLocks)) out.parentLocks = clone(stored.parentLocks);
  return out;
}

/** "- 런지 거리를 익스텐션으로 고름 ×3" lines, most frequent first; ["- 없음"] when there are none. */
export function confusionLines(results, distances) {
  const pairs = new Map();
  for (const r of results) {
    if (r.choice == null) continue;
    const correct = r.correct ?? correctAction(r.d, distances);
    if (correct == null || r.choice === correct) continue;
    const k = `${correct}|${r.choice}`;
    pairs.set(k, (pairs.get(k) || 0) + 1);
  }
  if (!pairs.size) return ['- 없음'];
  return [...pairs].sort((a, b) => b[1] - a[1]).map(([k, n]) => {
    const [c, ch] = k.split('|');
    return `- ${LABELS[c]} 거리를 ${LABELS[ch] ?? ch}${ch === 'ext' ? '으로' : '로'} 고름 ×${n}`;
  });
}

export function createStore(storage) {
  if (storage === undefined) {
    // Safari can throw a SecurityError just from reading window.localStorage.
    try { storage = globalThis.localStorage; } catch { storage = null; }
  }
  const memory = new Map();
  const writeFailed = new Set();

  const read = (key) => {
    if (writeFailed.has(key) && memory.has(key)) return memory.get(key);
    try {
      const v = storage.getItem(key);
      if (v != null) return v;
    } catch { /* fall through to memory */ }
    return memory.has(key) ? memory.get(key) : null;
  };
  const write = (key, value) => {
    memory.set(key, value);
    try {
      storage.setItem(key, value);
      writeFailed.delete(key);
    } catch { writeFailed.add(key); }
  };

  function loadSettings() {
    let stored = {};
    try {
      const parsed = JSON.parse(read(SETTINGS_KEY));
      if (isPlainObject(parsed)) stored = parsed;
    } catch { /* corrupt or missing */ }
    return sanitize(stored);
  }

  function saveSettings(s) {
    const error = validate(s || {});
    if (error) return { ok: false, error };
    const clean = clone({
      nickname: s.nickname.trim(),
      height: s.height,
      distances: s.distances,
      unlocked: s.unlocked,
      parentLocks: s.parentLocks,
    });
    write(SETTINGS_KEY, JSON.stringify(clean));
    return { ok: true };
  }

  function results() {
    try {
      const parsed = JSON.parse(read(RESULTS_KEY));
      return Array.isArray(parsed) ? parsed : [];
    } catch { return []; }
  }

  function addResult(r) {
    write(RESULTS_KEY, JSON.stringify([...results(), r].slice(-MAX_RESULTS)));
  }

  function exportMarkdown(dateISO) {
    const settings = loadSettings();
    const all = results();
    const lines = [`# ${dateISO} 거리 게임 기록`, ''];

    const attacks = all
      .filter((r) => r.choice != null)
      .map((r) => ({ ...r, correct: r.correct ?? correctAction(r.d, settings.distances) }))
      .filter((r) => r.correct != null);

    lines.push('## 거리별 정답률', '', '| 거리 | 정답 | 정답률 |', '|---|---|---|');
    for (const a of ACTIONS) {
      const rows = attacks.filter((r) => r.correct === a);
      if (!rows.length) continue;
      const ok = rows.filter((r) => r.choice === a).length;
      lines.push(`| ${LABELS[a]} | ${ok}/${rows.length} | ${Math.round((ok / rows.length) * 100)}% |`);
    }
    if (!attacks.length) lines.push('| - | 기록 없음 | - |');

    lines.push('', '## 헷갈린 거리', '', ...confusionLines(all, settings.distances));

    const deltas = all.filter((r) => r.mode === 'defense' && Number.isFinite(r.deltaMs)).map((r) => Math.abs(r.deltaMs));
    lines.push('', '## 디펜스', '');
    lines.push(deltas.length
      ? `- 평균 |deltaMs|: ${Math.round(deltas.reduce((a, b) => a + b, 0) / deltas.length)}ms (${deltas.length}회)`
      : '- 기록 없음');

    lines.push('', '## 열린 스테이지', '', `- ${settings.unlocked.join(', ')}`, '');
    return lines.join('\n');
  }

  return { loadSettings, saveSettings, addResult, results, exportMarkdown };
}
