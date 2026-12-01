// Game state machine (DOM-free). Attack mode: menu -> ready(800ms) -> decide -> act -> result(1500ms)
// -> ready ... for 10 rounds, then summary.
// Defense mode (stages 4-5) uses the same phases: decide is the live round (the coach drifts and
// may reposition, then steps in at script.t0; left/right move the player one measured step, so
// the player can follow him; attack lunges, and a press during a step lunges as it lands), act
// is the player's lunge or the coach's scoring lunge. Script time s = t - startAt, startAt =
// the start of decide; moves, launchS and coachLungeS are in script time.
//
// Clock: tick(t) and input t share one clock (performance.now() / event.timeStamp). The first
// tick after start() anchors the session. `now` is the wall clock, used only for record.t.
// Gaps: a tick more than MAX_TICK_GAP_MS after the previous one moves every scheduled time
// forward by the gap, so time spent away never times a round out. setHidden(true, t) pauses;
// setHidden(false, t) resumes the same way, and an unanswered decide round restarts at ready
// (in defense the live round is voided with no record and gets a new script). A tick gap during
// a live defense round voids it the same way instead of rebasing (a press during the stall
// would otherwise be judged against a coach that moved on without being seen).
// Rendering reads game.state, and frameAt(state, t) gives the pose/hit/lamp/banner for time t.

import { scaleBody } from './body.js';
import { solveRig, actionTimeline, lerpPose, ease } from './pose.js';
import { ACTIONS, correctAction, judgeAttack, judgeDefense, idealBracketed, coachAttacks, coachReach, LUNGE_MS } from './judge.js';
import { pickAttackDistance, defenseScript } from './coach.js';
import { DEFAULTS } from './store.js';
import { coachDistances } from './render/side.js';
import { flinchCm } from './render/fx.js';
import { DRILLS } from './drills.js';
import { tierFor, createDrillRound, drillAdvance, drillPress, drillBanner, drillFrame } from './drill.js';
import { bestFor, starsForCount } from './progress.js';

export const ROUNDS = 10;
export const READY_MS = 800;
export const RESULT_MS = 1500;
/** A tick more than this after the previous one is a gap (background tab, app switch, stall). */
export const MAX_TICK_GAP_MS = 250;
const SCHEDULED = ['readyAt', 'decideAt', 'deadline', 'actAt', 'resultAt', 'startAt'];

/** Defense: a left/right move takes MOVE_MS (the advance animation) and locks out further moves. */
export const MOVE_MS = 340;
/** Defense: no launch by script.t0 + stepMs + this -> the coach scores. */
export const NO_LAUNCH_MS = 600;
/** Defense: after a forward repositioning step starts, a gap he closed himself is not attacked for stepMs + this. */
export const REACT_MS = 700;
export const MAX_STEPS = 2; // defense: net steps forward or back from the start position
const COACH_SETTLE_MS = 300; // after the player's contact the coach eases from his frozen pose to guard
const MOVE_KEYS = { right: 1, left: -1 };
/**
 * "재보기" (measure), first-person attack stages only: once per round the arm extends alone
 * (MEASURE_OUT_MS), holds (MEASURE_HOLD_MS) and comes back, so the player sees where the tip
 * gets to. It costs time on the clock, and a correct answer after it scores half.
 */
export const MEASURE_OUT_MS = 250;
export const MEASURE_HOLD_MS = 450;
export const MEASURE_MS = 2 * MEASURE_OUT_MS + MEASURE_HOLD_MS; // the player faces right: right = advance, left = retreat

export const STAGES = {
  1: { view: 'side', bands: true, mode: 'attack', limitMs: null },
  2: { view: 'side', bands: false, mode: 'attack', limitMs: 4000 },
  3: { view: 'pov', bands: false, mode: 'attack', limitMs: 3000 },
  4: { view: 'side', bands: false, mode: 'defense', limitMs: null, hints: true, guide: true },
  5: { view: 'pov', bands: false, mode: 'defense', limitMs: null },
};
for (const d of DRILLS) STAGES[d.stage] = { view: 'pov', bands: false, mode: 'drill', limitMs: null };

/** Drill mode (stages 6-8): left/right/down/Enter are the parries and the riposte; the engine judges. */
export const DRILL_KEYS = { left: 'quarte', right: 'sixte', circle: 'circleSixte', attack: 'riposte' };
/** After a drill round's contact, how long the act phase holds (the lamp and banner stay up). */
export const DRILL_HOLD_MS = 600;

const BANNERS = { touch: '투셰!', jam: '너무 가까워!', short: '조금 멀어!' };
const FAR_BANNER = '멀어!'; // short by more than SHORT_SLIGHT_CM
const SHORT_SLIGHT_CM = 30;
const TIMEOUT_BANNER = '시간 초과!';
const SLIGHT_MS = 200; // |deltaMs| up to this is "조금" (a little) early or late

/** Attack result banner: short says how far ("조금 멀어!" within 30 cm, else "멀어!"). */
export function attackBanner(judgment) {
  if (judgment.result === 'short' && judgment.missCm > SHORT_SLIGHT_CM) return FAR_BANNER;
  return BANNERS[judgment.result];
}
const COACH_HEIGHT = 180;

/** Player and coach rigs from settings; bad stored data falls back to DEFAULTS. */
function buildRigs(settings) {
  const make = (height, distances) => ({
    distances: { ...distances },
    rig: solveRig(scaleBody(height), distances),
    coachRig: solveRig(scaleBody(COACH_HEIGHT), coachDistances(distances, height)),
  });
  try {
    return make(settings.height, settings.distances);
  } catch {
    return make(DEFAULTS.height, DEFAULTS.distances);
  }
}

/** Index of the contact phase: the entry followed by a hold of the same pose. */
function contactIndex(timeline) {
  return timeline.findIndex((e, i) => i + 1 < timeline.length && timeline[i + 1].pose === e.pose);
}

/**
 * Defense result banner: the verdict, plus a signed integer ms when the ideal launch was exact.
 * Late is "조금 늦었어" up to +200 ms, else "늦었어"; early is "조금 일러" down to -200 ms, else
 * "너무 일러". Without a trustworthy ms (non-finite or a sign that contradicts the verdict) the
 * gentle wording is used.
 */
export function defenseBanner({ result, deltaMs }, exact, encroach = false, far = null) {
  if (result === 'coachScores') return encroach ? '코치 점수! 너무 가까웠어' : '코치 점수!';
  if (far) return `멀어서 안 닿았어!\n${far === 'retreated' ? '너무 뒤로 갔어' : '코치가 물러나면 따라가'}`;
  const ms = Math.round(deltaMs);
  // a sign that contradicts the verdict can only come from an approximate ideal: hide it
  const known = Number.isFinite(ms) && (result === 'ontime' || (result === 'early' ? ms < 0 : ms > 0));
  const slight = !known || Math.abs(ms) <= SLIGHT_MS;
  const verdict = result === 'ontime' ? '정확해!'
    : result === 'late' ? (slight ? '조금 늦었어' : '늦었어')
      : (slight ? '조금 일러' : '너무 일러');
  if (!exact || !known) return verdict;
  return `${verdict} ${ms < 0 ? '-' : '+'}${Math.abs(ms)}ms`;
}

function shiftPose(p, dx) {
  const o = {};
  for (const key in p) o[key] = [p[key][0] + dx, p[key][1]];
  return o;
}

/** The defense lunge: arm first, then the legs; contact exactly LUNGE_MS after launch. */
function defenseLungeTimeline(rig) {
  const [ext, lunge, hold, recovery] = actionTimeline(rig, 'lunge');
  const extMs = Math.round(LUNGE_MS * 0.42);
  return [{ ...ext, ms: extMs }, { ...lunge, ms: LUNGE_MS - extMs }, hold, recovery];
}

/** The three advance phases (lift, land, back foot down) of one step: MOVE_MS in total. */
function stepTimeline(rig) {
  return actionTimeline(rig, 'adv1').slice(0, 3);
}

function poseAt(rig, timeline, e) {
  let prev = rig.keyframes.guard;
  let acc = 0;
  for (const step of timeline) {
    const next = rig.keyframes[step.pose];
    if (e < acc + step.ms) return lerpPose(prev, next, ease(Math.max(0, e - acc) / step.ms));
    prev = next;
    acc += step.ms;
  }
  return prev;
}

/**
 * What to draw at time t: {pose, progress, hit, coachShift, red, banner, contactAge}.
 * progress runs 0 -> 1 from the action start to the contact keyframe, holds 1, then eases
 * back to 0 over the final recovery phase. hit is the judgment for touch/jam only; the
 * lamp, banner and flinch start at contact. contactAge = t - contact time (null if none).
 */
/** Measure: 0 -> 1 (arm out), hold, 1 -> 0, at e ms after the press; null when not measuring. */
function measureAt(e) {
  if (!(e >= 0 && e < MEASURE_MS)) return null;
  if (e < MEASURE_OUT_MS) return e / MEASURE_OUT_MS;
  if (e < MEASURE_OUT_MS + MEASURE_HOLD_MS) return 1;
  return (MEASURE_MS - e) / MEASURE_OUT_MS;
}

function progressAt(timeline, contactMs, actMs, e) {
  const recoveryMs = timeline[timeline.length - 1].ms;
  if (e < contactMs) return Math.max(0, e / contactMs);
  if (e < actMs - recoveryMs) return 1;
  return Math.max(0, 1 - (e - (actMs - recoveryMs)) / recoveryMs);
}

/** Drill frame at time t: the engine's pose fields plus the banner (from contact) and contactAge. */
function drillFrameAt(state, t) {
  const s = state.startAt == null ? 0 : t - state.startAt;
  const o = state.drill.outcome;
  return {
    ...drillFrame(state.drill, s),
    banner: o && s >= o.contactS ? state.banner : null,
    contactAge: o ? s - o.contactS : null,
  };
}

export function frameAt(state, t) {
  if (state.cfg && state.cfg.mode === 'drill' && state.drill) return drillFrameAt(state, t);
  if (state.cfg && state.cfg.mode === 'defense' && state.rig) return defenseFrameAt(state, t);
  const guard = state.rig ? state.rig.keyframes.guard : null;
  const idle = { pose: guard, progress: 0, hit: null, coachShift: 0, red: false, banner: null, contactAge: null, measuring: null };
  if (state.phase === 'decide' && state.measureAt != null) {
    const m = measureAt(t - state.measureAt);
    if (m !== null) {
      return { ...idle, pose: lerpPose(guard, state.rig.keyframes.ext, ease(m)), measuring: { holding: m === 1 } };
    }
  }
  if (state.phase !== 'act' && state.phase !== 'result') return idle;
  if (state.timeout) return { ...idle, banner: state.banner };

  const e = t - state.actAt;
  const { timeline, contactMs, actMs } = state;
  const progress = progressAt(timeline, contactMs, actMs, e);

  const { result } = state.judgment;
  const contactAge = e - contactMs;
  const contacted = contactAge >= 0;
  return {
    pose: poseAt(state.rig, timeline, e),
    progress,
    hit: result === 'touch' || result === 'jam' ? state.judgment : null,
    coachShift: result === 'touch' && contacted ? flinchCm(contactAge) : 0,
    red: result === 'touch' && contacted,
    banner: contacted ? state.banner : null,
    contactAge,
  };
}

/**
 * Net completed steps at script time s (a move counts once its MOVE_MS animation is done; a move
 * cut short by the lunge counts as the fraction m.frac it got through).
 */
function netSteps(moves, s) {
  let n = 0;
  for (const m of moves) if (m.end <= s) n += m.dir * (m.frac ?? 1);
  return n;
}

/**
 * Stage 4 hint at time t (live round, before the coach comes in): '따라가! →' while the coach
 * has stepped back more often than the player has followed, '물러나! ←' the other way, else null.
 * Both count a step from its start, so the hint appears as he moves and goes on the press.
 */
export function defenseHint(state, t) {
  if (!state.cfg?.hints || state.phase !== 'decide' || state.startAt == null) return null;
  const s = t - state.startAt;
  if (s >= state.script.t0 || coachClosing(state.script, s)) return null; // he is coming in: no hint, attack
  const coach = state.script.steps.reduce((n, st) => n + (s >= st.s ? st.dir : 0), 0);
  const player = state.moves.reduce((n, m) => n + (s >= m.s ? m.dir : 0), 0);
  return player < coach ? '따라가! →' : player > coach ? '물러나! ←' : null;
}

/** The player's front-toe x (measured cm, start = 0) at script time s. */
export function playerToeAt(state, s) {
  return netSteps(state.moves, s) * (state.distances.adv1 - state.distances.lunge);
}
const toeAt = playerToeAt;

/**
 * Stage 4 floor guide at time t, or null. Shown while the player is deciding (before the coach
 * starts his attack at t0) and, after an encroach loss, through act/result so the child sees
 * the lost gap. d is the judged gap (same freeze rule as defenseFrameAt); zone is 'danger'
 * inside the coach's reach, 'wait' within one more full step (adv1 - lunge) of it, else 'far'.
 */
export function distanceGuide(state, t) {
  if (!state.cfg?.guide || state.startAt == null) return null;
  const s = t - state.startAt;
  const live = state.phase === 'decide' && s < state.script.t0;
  const lost = (state.phase === 'act' || state.phase === 'result') && state.encroach === true;
  if (!live && !lost) return null;
  const contactS = state.launchS !== null ? state.launchS + LUNGE_MS : state.coachLungeS;
  const sc = contactS !== null ? Math.min(s, contactS) : s;
  const d = state.script.coachX(sc) - playerToeAt(state, s);
  const reach = coachReach(state.distances);
  const step = state.distances.adv1 - state.distances.lunge;
  const wait = reach + step;
  return { d, reach, wait, zone: d <= reach ? 'danger' : d <= wait ? 'wait' : 'far' };
}

/**
 * True while a gap the coach closed himself is not attacked: from the start of a forward
 * repositioning step until stepMs + REACT_MS later, so a player who followed him in has time
 * to step back. A launch is still checked (see launch).
 */
function coachClosing(script, s) {
  return script.steps.some((st) => st.dir < 0 && s >= st.s && s < st.s + script.stepMs + REACT_MS);
}

/**
 * Defense frame at time t: attack frameAt's fields plus {d, playerX, coachPose, coachLunge, green}.
 * d = measured gap (coach target surface - completed player toe); playerX = completed steps in
 * rig cm; pose is relative to playerX. The coach is frozen at contact (the player's arrival or
 * his own lunge), then after the player's contact eases back to guard.
 */
function defenseFrameAt(state, t) {
  const { rig, coachRig, script } = state;
  const s = state.startAt === null ? 0 : t - state.startAt;
  const f = {
    pose: rig.keyframes.guard, progress: 0, hit: null, coachShift: 0, red: false, green: false,
    banner: null, contactAge: null, coachPose: coachRig.keyframes.guard, coachLunge: false,
  };

  // player: a move in progress, else the lunge, else guard
  const moving = state.moves.find((m) => s >= m.s && s < m.end);
  if (moving) {
    const step = stepTimeline(rig);
    const e = s - moving.s;
    // retreat = the advance played backwards from one step behind (back foot leads)
    f.pose = moving.dir > 0 ? poseAt(rig, step, e) : shiftPose(poseAt(rig, step, MOVE_MS - e), -rig.step1);
  } else if (state.launchS !== null) {
    const e = s - state.launchS;
    f.pose = poseAt(rig, state.timeline, e);
    f.progress = progressAt(state.timeline, state.contactMs, state.actMs, e);
    f.contactAge = e - state.contactMs;
  }
  f.playerX = netSteps(state.moves, s) * rig.step1;

  const contactS = state.launchS !== null ? state.launchS + LUNGE_MS : state.coachLungeS;
  const sc = contactS !== null ? Math.min(s, contactS) : s;
  f.d = script.coachX(sc) - toeAt(state, s);

  if (state.coachLungeS !== null) {
    const e = s - state.coachLungeS;
    f.coachPose = poseAt(coachRig, state.timeline, e);
    f.coachLunge = true;
    f.contactAge = e - state.contactMs;
    f.green = f.contactAge >= 0;
    f.banner = f.green ? state.banner : null;
    return f;
  }
  f.coachPose = coachStepPose(state, sc);
  if (contactS !== null && s > contactS) {
    f.coachPose = lerpPose(f.coachPose, coachRig.keyframes.guard, ease(Math.min(1, (s - contactS) / COACH_SETTLE_MS)));
  }
  const { judgment } = state;
  if (judgment) {
    const contacted = f.contactAge >= 0;
    const { hit } = judgment;
    f.hit = hit.result === 'touch' || hit.result === 'jam' ? hit : null;
    f.red = judgment.result === 'ontime' && contacted;
    f.coachShift = f.red ? flinchCm(f.contactAge) : 0;
    f.banner = contacted ? state.banner : null;
  }
  return f;
}

/**
 * Coach pose at script time s: guard, or during a step (a repositioning step, or t0..t0+stepMs)
 * the advance phases scaled to stepMs; a step back plays them in reverse. The keyframes are
 * blended toward guard so the feet travel the mapped step (the renderer pins the torso front
 * to the target surface).
 */
function coachStepPose(state, s) {
  const { coachRig, rig, script } = state;
  const guard = coachRig.keyframes.guard;
  const st = [...script.steps, { s: script.t0, dir: -1 }].find((x) => s >= x.s && s < x.s + script.stepMs);
  if (!st) return guard;
  const far = script.coachX(st.s) + (st.dir > 0 ? script.stepLen : 0); // the step's end farther from the player
  const travel = rig.toRig(far) - rig.toRig(far - script.stepLen); // mapped torso travel, rig cm
  const k = script.stepMs / MOVE_MS;
  const scaled = stepTimeline(coachRig).map((x) => ({ pose: x.pose, ms: x.ms * k }));
  const e = s - st.s;
  return lerpPose(guard, poseAt(coachRig, scaled, st.dir < 0 ? e : script.stepMs - e), travel / coachRig.step1);
}

export function createGame({ store, rand, now = Date.now }) {
  let sessionSeq = 0;
  let state = { phase: 'menu' };
  let lastTick = null;
  let hidden = false;
  let hiddenAt = null;

  /** Move every scheduled time forward by gap ms. */
  function rebase(gap) {
    for (const key of SCHEDULED) if (Number.isFinite(state[key])) state[key] += gap;
  }

  function beginRound(at) {
    Object.assign(state, {
      phase: 'ready', readyAt: at, decideAt: null, deadline: Infinity,
      choice: null, judgment: null, timeout: false, banner: null, measureAt: null,
      timeline: null, actAt: null, contactMs: 0, actMs: 0, resultAt: null,
    });
    if (state.cfg.mode === 'defense') newDefenseRound();
    else if (state.cfg.mode === 'drill') newDrillRound();
    else state.d = pickAttackDistance(rand, state.distances);
  }

  function newDefenseRound() {
    Object.assign(state, {
      script: defenseScript(rand, state.distances, state.stage),
      startAt: null, moves: [], launchS: null, coachLungeS: null, encroach: false, pendingLaunchS: null,
    });
  }

  function newDrillRound() {
    Object.assign(state, { drill: createDrillRound(state.drillDef, state.tier, rand), startAt: null });
  }

  function start(stage) {
    const cfg = STAGES[stage];
    if (!cfg) throw new Error(`unknown stage: ${stage}`);
    const settings = store.loadSettings();
    state = { stage, sid: `${now()}.${++sessionSeq}`, cfg, round: 0, correctCount: 0, measuredCount: 0, score: 0, summary: null, nickname: settings.nickname, ...buildRigs(settings) };
    if (cfg.mode === 'drill') {
      state.drillDef = DRILLS.find((d) => d.stage === stage);
      state.tier = tierFor(starsForCount(bestFor(store.results(), stage) ?? 0));
      state.conns = [];
    }
    beginRound(null); // anchored by the first tick
    lastTick = null;
  }

  function resolve(choice, t) {
    const correct = correctAction(state.d, state.distances);
    const record = { t: now(), sid: state.sid, stage: state.stage, mode: 'attack', d: state.d, choice, correct };
    const measured = state.measureAt != null;
    if (measured) { record.measured = true; state.measuredCount++; }
    if (choice === null) {
      Object.assign(state, { phase: 'result', resultAt: t, timeout: true, banner: TIMEOUT_BANNER,
        judgment: { result: 'short', missCm: null, overlapVis: 0 } });
      store.addResult({ ...record, result: 'short', timeout: true });
      return;
    }
    const judgment = judgeAttack(choice, state.d, state.distances);
    const timeline = actionTimeline(state.rig, choice);
    const ci = contactIndex(timeline);
    Object.assign(state, {
      phase: 'act', actAt: t, choice, judgment, timeline, banner: attackBanner(judgment),
      contactMs: timeline.slice(0, ci + 1).reduce((s, x) => s + x.ms, 0),
      actMs: timeline.reduce((s, x) => s + x.ms, 0),
    });
    if (choice === correct) { state.correctCount++; state.score += measured ? 0.5 : 1; }
    store.addResult({ ...record, result: judgment.result });
  }

  // ---- defense ----

  function defenseRecord(result, deltaMs, far = null) {
    const record = { t: now(), sid: state.sid, stage: state.stage, mode: 'defense', result };
    if (deltaMs !== undefined) record.deltaMs = deltaMs;
    if (far) record.far = far;
    store.addResult(record);
  }

  /** The coach scores at script time s: he lunges, and the green lamp lights at his contact. */
  function coachScores(s, encroach) {
    const timeline = actionTimeline(state.coachRig, 'lunge');
    const ci = contactIndex(timeline);
    const judgment = { result: 'coachScores', deltaMs: null };
    Object.assign(state, {
      phase: 'act', coachLungeS: s, actAt: state.startAt + s, judgment, encroach, timeline,
      banner: defenseBanner(judgment, false, encroach),
      contactMs: timeline.slice(0, ci + 1).reduce((a, x) => a + x.ms, 0),
      actMs: timeline.reduce((a, x) => a + x.ms, 0),
    });
    defenseRecord('coachScores');
  }

  /**
   * Live-round checks up to time t. While the coach is idle (before t0), a gap within lunge + tol
   * makes him attack (except while he is closing it himself, see coachClosing); with no launch
   * by t0 + stepMs + 600 he scores. Returns true if the round ended.
   */
  function defenseLive(t) {
    const { script } = state;
    const s = t - state.startAt;
    const idleS = Math.min(s, script.t0 - 1e-3); // a step that landed before t0 still counts
    if (idleS >= 0 && !coachClosing(script, idleS)
      && coachAttacks(script.coachX(idleS) - toeAt(state, idleS), state.distances)) {
      coachScores(idleS, true);
      return true;
    }
    const limit = script.t0 + script.stepMs + NO_LAUNCH_MS;
    if (s >= limit) {
      coachScores(limit, false);
      return true;
    }
    return false;
  }

  function launch(s) {
    const { script, distances, rig } = state;
    // a step cut short by the lunge counts for the part it got through
    for (const m of state.moves) {
      if (m.end > s) { m.frac = Math.max(0, s - m.s) / MOVE_MS; m.end = s; }
    }
    // Any step the coach takes toward the player is "coming in": a lunge into it (or in the
    // react window after it) is judged against that step, like his final entrance at t0.
    const entering = script.steps.find((st) => st.dir < 0 && s >= st.s && s < st.s + script.stepMs + REACT_MS);
    const sc = entering ? { ...script, t0: entering.s } : script;
    // launching from within lunge + tol of an idle coach: he attacks first
    if (!entering && s < script.t0 && coachAttacks(script.coachX(s) - toeAt(state, s), distances)) {
      coachScores(s, true);
      return;
    }
    const playerToeX = (x) => toeAt(state, x);
    const args = { playerToeX, script: sc, distances, lungeMs: LUNGE_MS };
    const j = judgeDefense({ ...args, launchT: s, rig });
    const exact = idealBracketed(args);
    // too far whatever the timing: even after the coach's whole step the gap is beyond reach
    const farGap = sc.coachX(sc.t0 + sc.stepMs) - playerToeX(s) > coachReach(distances);
    // why: the player's own last move was a retreat, or he simply did not follow the coach back
    const lastMove = state.moves[state.moves.length - 1];
    const far = j.result === 'early' && farGap ? (lastMove?.dir < 0 ? 'retreated' : 'didNotFollow') : null;
    // the blade at arrival, shown like an attack-mode lunge at the arrival gap
    const gap = script.coachX(s + LUNGE_MS) - playerToeX(s);
    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    let hit;
    if (j.result === 'ontime') hit = { result: 'touch', missCm: 0, overlapVis: clamp(6 + (distances.lunge - gap) * 0.5, 3, 12) };
    else if (j.result === 'early') hit = { result: 'short', missCm: gap - distances.lunge, overlapVis: distances.lunge - gap };
    else hit = { result: 'jam', missCm: 0, overlapVis: clamp(distances.lunge - gap, 15, 30) }; // the coach took the distance
    const timeline = defenseLungeTimeline(rig);
    Object.assign(state, {
      phase: 'act', launchS: s, actAt: state.startAt + s, timeline,
      judgment: { ...j, exact, hit }, banner: defenseBanner(j, exact, false, far),
      contactMs: LUNGE_MS, actMs: timeline.reduce((a, x) => a + x.ms, 0),
    });
    if (j.result === 'ontime') { state.correctCount++; state.score++; }
    defenseRecord(j.result, exact && !far ? j.deltaMs : undefined, far);
  }

  function handleDefense(ev) {
    if (state.phase !== 'decide' || state.startAt === null || ev.t < state.startAt) return;
    if (defenseLive(ev.t)) return;
    const s = ev.t - state.startAt;
    if (state.pendingLaunchS !== null) return; // the lunge is already queued
    const last = state.moves[state.moves.length - 1];
    if (ev.action === 'attack') {
      // a press during a step lunges as the step lands (step-lunge): the step counts in full
      if (last && s < last.end) state.pendingLaunchS = last.end;
      else launch(s);
      return;
    }
    const dir = MOVE_KEYS[ev.action];
    if (!dir) return;
    if (last && s < last.end) return; // lockout
    const net = state.moves.reduce((n, m) => n + m.dir, 0) + dir;
    if (Math.abs(net) > MAX_STEPS) return;
    state.moves.push({ s, dir, end: s + MOVE_MS });
  }

  // ---- drill ----

  /** A drill round ended with outcome o: record it and play the contact (or the failed hit). */
  function drillDone(o) {
    const record = { t: now(), sid: state.sid, stage: state.stage, mode: 'drill', ok: o.ok, lines: state.drill.lines, conn: o.conn };
    if (!o.ok) { record.fail = o.fail; record.step = o.step; }
    store.addResult(record);
    state.conns.push(...o.conn);
    if (o.ok) { state.correctCount++; state.score++; }
    Object.assign(state, {
      phase: 'act', actAt: state.startAt + o.s, actMs: o.contactS - o.s + DRILL_HOLD_MS, banner: drillBanner(o),
    });
  }

  function handleDrill(ev) {
    if (state.phase !== 'decide' || state.startAt === null || ev.t < state.startAt) return;
    const act = DRILL_KEYS[ev.action];
    if (!act) return;
    const o = drillPress(state.drill, act, ev.t - state.startAt);
    if (o) drillDone(o);
  }

  function handle(ev) {
    if (hidden) return;
    if (state.cfg && state.cfg.mode === 'drill') {
      handleDrill(ev);
      return;
    }
    if (state.cfg && state.cfg.mode === 'defense') {
      handleDefense(ev);
      return;
    }
    if (state.phase !== 'decide' || ev.t < state.decideAt) return;
    if (ev.action === 'measure') {
      if (state.cfg.view === 'pov' && state.measureAt == null && ev.t < state.deadline) state.measureAt = ev.t;
      return;
    }
    if (!ACTIONS.includes(ev.action)) return;
    if (ev.t >= state.deadline) resolve(null, state.deadline);
    else resolve(ev.action, ev.t);
  }

  /** Void the live defense/drill round: no record, a new script, back to ready (from readyAt). */
  function voidLiveRound(readyAt) {
    Object.assign(state, { phase: 'ready', readyAt, decideAt: null, deadline: Infinity });
    if (state.cfg.mode === 'drill') newDrillRound();
    else newDefenseRound();
  }

  function tick(t) {
    if (hidden) return;
    if (lastTick !== null && t - lastTick > MAX_TICK_GAP_MS) {
      if (state.cfg?.mode && state.cfg.mode !== 'attack' && state.phase === 'decide') voidLiveRound(t);
      else rebase(t - lastTick);
    }
    lastTick = lastTick === null ? t : Math.max(lastTick, t);
    if (state.phase === 'ready' && state.readyAt === null) state.readyAt = t;
    for (;;) {
      if (state.phase === 'ready' && t >= state.readyAt + READY_MS) {
        state.phase = 'decide';
        state.decideAt = state.readyAt + READY_MS;
        state.deadline = state.cfg.limitMs ? state.decideAt + state.cfg.limitMs : Infinity;
        if (state.cfg.mode !== 'attack') state.startAt = state.decideAt;
      } else if (state.phase === 'decide' && state.cfg.mode === 'drill') {
        const o = drillAdvance(state.drill, t - state.startAt);
        if (!o) return;
        drillDone(o);
      } else if (state.phase === 'decide' && state.cfg.mode === 'defense') {
        const p = state.pendingLaunchS;
        if (p !== null && t >= state.startAt + p) {
          state.pendingLaunchS = null;
          if (!defenseLive(state.startAt + p)) launch(p);
          continue;
        }
        if (!defenseLive(t)) return;
      } else if (state.phase === 'decide' && t >= state.deadline) {
        resolve(null, state.deadline);
      } else if (state.phase === 'act' && t >= state.actAt + state.actMs) {
        state.phase = 'result';
        state.resultAt = state.actAt + state.actMs;
      } else if (state.phase === 'result' && t >= state.resultAt + RESULT_MS) {
        state.round++;
        if (state.round >= ROUNDS) {
          state.phase = 'summary';
          state.summary = { correct: state.correctCount, total: ROUNDS, measured: state.measuredCount, score: state.score };
          if (state.cfg.mode === 'drill') {
            const c = state.conns;
            state.summary.conn = c.length ? { avgMs: Math.round(c.reduce((a, x) => a + x, 0) / c.length), bestMs: Math.min(...c) } : null;
          }
        } else {
          beginRound(state.resultAt + RESULT_MS);
        }
      } else {
        return;
      }
    }
  }

  /** Pause while the page is hidden; on return, rebase. An unanswered decide round restarts at ready (no record). */
  function setHidden(isHidden, t) {
    if (isHidden === hidden) return;
    hidden = isHidden;
    if (hidden) {
      hiddenAt = t;
      if (state.phase === 'decide') {
        if (state.cfg.mode !== 'attack') voidLiveRound(null); // voided: no record, a new script
        else Object.assign(state, { phase: 'ready', readyAt: null, decideAt: null, deadline: Infinity, measureAt: null });
      }
      return;
    }
    if (hiddenAt !== null && lastTick !== null) rebase(t - hiddenAt);
    lastTick = state.phase === 'ready' && state.readyAt === null ? null : t;
    hiddenAt = null;
  }

  function toMenu() {
    state = { phase: 'menu' };
  }

  return { get state() { return state; }, start, handle, tick, setHidden, toMenu };
}
