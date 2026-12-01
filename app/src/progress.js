// Stars, unlocks and best scores. Pure functions over settings and result records.

import { DRILLS } from './drills.js';

/** Two independent unlock tracks: distance stages 1-5, connection drills 6-8. */
export const TRACKS = [[1, 2, 3, 4, 5], DRILLS.map((d) => d.stage)];
export const ALL_STAGES = TRACKS.flat();
export const MAX_STAGE = Math.max(...ALL_STAGES);

const trackOf = (stage) => TRACKS.find((t) => t.includes(stage));

/** The stage after this one in its own track, or null at the end of the track. */
export const nextInTrack = (stage) => {
  const t = trackOf(stage);
  return t && t.includes(stage + 1) ? stage + 1 : null;
};

/** Stage 1 is always open; every other track's first stage is open unless the parent locked it. */
export function isOpen(settings, stage) {
  if (stage === 1) return true;
  if (TRACKS.some((t, i) => i > 0 && t[0] === stage)) return !settings.parentLocks[stage];
  return settings.unlocked.includes(stage);
}

const isCorrect = (r) => {
  if (r.mode === 'drill') return r.ok === true;
  return r.mode === 'defense' ? r.result === 'ontime' : r.choice != null && r.choice === r.correct;
};

/** A correct answer is worth 1, or 0.5 when the player used "재보기" (measure) that round. */
export const scoreOf = (r) => (isCorrect(r) ? (r.measured ? 0.5 : 1) : 0);

const countCorrect = (records) => records.reduce((n, r) => n + scoreOf(r), 0);

/** 0..3 stars for a score out of 10 (halves allowed). */
export const starsForCount = (n) => (n >= 10 ? 3 : n >= 8 ? 2 : n >= 6 ? 1 : 0);

/** 0..3 stars for one session's records (10 rounds). */
export const starsFor = (sessionRecords) => starsForCount(countCorrect(sessionRecords));

/** A session with >= 8 correct opens the next stage, unless the parent locked it. Returns new settings. */
export function nextUnlocks(settings, sessionRecords) {
  const next = { ...settings, unlocked: [...settings.unlocked] };
  if (!sessionRecords.length || countCorrect(sessionRecords) < 8) return next;
  const target = nextInTrack(sessionRecords[0].stage);
  if (target == null || settings.parentLocks[target] || next.unlocked.includes(target)) return next;
  next.unlocked.push(target);
  next.unlocked.sort((a, b) => a - b);
  return next;
}

/** Parent override: lock removes the stage and blocks auto-unlock; unlock opens it. Stage 1 is always open. */
export function setLock(settings, stage, locked) {
  const next = { ...settings, unlocked: settings.unlocked.filter((s) => s !== stage), parentLocks: { ...settings.parentLocks } };
  if (stage === 1) { next.unlocked = [...settings.unlocked]; return next; }
  if (locked) {
    next.parentLocks[stage] = true;
  } else {
    delete next.parentLocks[stage];
    next.unlocked.push(stage);
    next.unlocked.sort((a, b) => a - b);
  }
  return next;
}

export const sessionRecords = (results, sid) => results.filter((r) => r.sid === sid);

/** Best correct count of any session on this stage, or null if never played. Records without sid are ignored. */
export function bestFor(results, stage) {
  const sessions = new Map();
  for (const r of results) {
    if (r.stage !== stage || r.sid == null) continue;
    sessions.set(r.sid, (sessions.get(r.sid) || 0) + scoreOf(r));
  }
  return sessions.size ? Math.max(...sessions.values()) : null;
}
