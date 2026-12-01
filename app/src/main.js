// Browser entry: canvas, rAF loop, audio, DOM wiring. Game logic lives in game.js.
// URL params: ?stage=N starts a stage directly; ?parent=1 opens the parent screen.
// Dev-only (localhost): ?set=lunge:180,height:130 edits settings, ?demo=1 seeds sample progress,
// ?try=lunge:100 types into the parent form and presses save.
// Headless smoke check: ?autoplay=1&stage=N&seed=S&at=MS simulates the session with scripted
// inputs on a virtual clock up to MS and draws that one frame (no rAF, no real time).
// Defense stages (4-5) follow the coach's repositioning, then cycle: launch at the ideal time, 300 ms
// early, late, a step in (coach scores).

import { createGame, playerToeAt, ROUNDS, DRILL_KEYS } from './game.js';
import { createInput } from './input.js';
import { createStore } from './store.js';
import { rng } from './coach.js';
import { knownParries } from './drills.js';
import { ACTIONS, correctAction, idealLaunchT } from './judge.js';
import { BAND_COLORS } from './render/side.js';
import { drawScene } from './render/scene.js';
import { nextUnlocks, sessionRecords, bestFor, starsFor } from './progress.js';
import { createMenu, starText } from './ui/menu.js';
import { createParent } from './ui/parent.js';

const q = new URLSearchParams(location.search);
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const $ = (id) => document.getElementById(id);
const bar = $('bar'), menu = $('menu'), summary = $('summary'), parentRoot = $('parent'), rotate = $('rotate'), quit = $('quit');
// a portrait touch device (iPad) pauses; a narrow laptop window does not
const portrait = window.matchMedia('(orientation: portrait) and (pointer: coarse)');

const seed = q.has('seed') ? Number(q.get('seed')) : (Date.now() >>> 0);
const store = createStore();
if (location.hostname === 'localhost') applyDevParams();
const game = createGame({ store, rand: rng(seed), now: Date.now });

// ---- canvas size: the backing store is dpr x CSS size for sharp lines on retina iPads, but the
// renderers lay out in CSS pixels (fixed-px HUD fonts): the dpr transform and canvas.cssW/cssH
// (read through render/size.js) keep that contract.
function fitCanvas() {
  const dpr = window.devicePixelRatio || 1;
  const w = Math.round(canvas.clientWidth), h = Math.round(canvas.clientHeight);
  const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
  if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
  canvas.cssW = w; canvas.cssH = h;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

// ---- audio: created/resumed on the first user gesture. iPad Safari does not count a touch
// pointerdown as activation, so pointerup and click unlock too.
let audio = null;
let beeped = -1; // round whose touch already beeped
let clashSeen = 0; // clashes already clicked in the current drill round
function unlockAudio() {
  try {
    if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume().catch(() => {});
  } catch { audio = null; }
}
for (const type of ['pointerdown', 'pointerup', 'click', 'keydown']) window.addEventListener(type, unlockAudio, true);

/** "탁": a short quiet noise burst for each blade clash in a drill. */
function clack() {
  if (!audio) return;
  const n = Math.round(audio.sampleRate * 0.04);
  const buf = audio.createBuffer(1, n, audio.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 2;
  const src = audio.createBufferSource(), gain = audio.createGain();
  src.buffer = buf; gain.gain.value = 0.08;
  src.connect(gain).connect(audio.destination);
  src.start();
}

function beep() {
  if (!audio) return;
  const t0 = audio.currentTime;
  const osc = audio.createOscillator(), gain = audio.createGain();
  osc.type = 'square'; osc.frequency.value = 880;
  gain.gain.setValueAtTime(0, t0);
  gain.gain.linearRampToValueAtTime(0.12, t0 + 0.01);
  gain.gain.setValueAtTime(0.12, t0 + 0.48);
  gain.gain.linearRampToValueAtTime(0, t0 + 0.5);
  osc.connect(gain).connect(audio.destination);
  osc.start(t0); osc.stop(t0 + 0.5);
}

// ---- screens
ACTIONS.forEach((a, i) => { bar.querySelector(`[data-action=${a}]`).style.background = BAND_COLORS[i]; });
let lastStage = 1;
function startStage(stage) {
  try {
    game.start(stage);
  } catch {
    game.toMenu(); // e.g. ?stage=9
    return;
  }
  lastStage = stage;
  beeped = -1;
  clashSeen = 0;
  // the menu / "다시" button that started the stage is hidden now but may keep focus, and Enter
  // (the attack key) would click it again and restart the session
  document.activeElement?.blur?.();
  const mode = game.state.cfg.mode;
  const pov = game.state.cfg.view === 'pov';
  const drill = game.state.drillDef;
  const shown = drill ? knownParries(drill) : null; // every parry the engine accepts in this stage
  for (const b of bar.querySelectorAll('button')) {
    const c = b.classList;
    if (mode === 'drill') {
      const act = DRILL_KEYS[b.dataset.action];
      b.hidden = !c.contains('drl') || (act !== 'riposte' && !shown.has(act));
      c.toggle('hot', !b.hidden && !!drill.focus && act === drill.focus);
    } else if (c.contains('drl')) b.hidden = true;
    else b.hidden = c.contains('pov') ? mode === 'defense' || !pov : c.contains('def') !== (mode === 'defense');
  }
}
const menuUi = createMenu({ root: menu, onStart: startStage, onParent: openParent });
const parentUi = createParent({ root: parentRoot, store, onClose: () => { parentUi.close(); showMenu(); } });
function openParent() { parentUi.open(); }
function showMenu() { menuUi.render({ settings: store.loadSettings(), results: store.results() }); menuUi.focus(); }
$('again').addEventListener('click', () => startStage(lastStage));
$('to-menu').addEventListener('click', () => game.toMenu());
// "그만": leave a session early. Records already written stay; the unfinished session gets no
// summary, so no stars, unlock or best score come from it.
quit.addEventListener('click', () => { quit.blur(); game.toMenu(); });

let shownPhase = null;
function syncScreens() {
  const phase = game.state.phase;
  if (phase === shownPhase) return;
  shownPhase = phase;
  menu.hidden = phase !== 'menu';
  summary.hidden = phase !== 'summary';
  bar.hidden = phase === 'menu' || phase === 'summary';
  quit.hidden = bar.hidden;
  if (phase === 'summary') {
    const { correct, total, measured, score, conn } = game.state.summary;
    $('summary-title').textContent = score >= 8 ? '잘했어!' : score >= 5 ? '좋아, 한 번 더!' : '다시 해보자!';
    const sec = (ms) => (ms / 1000).toFixed(2);
    $('summary-text').textContent = game.state.cfg.mode === 'drill'
      ? `${total}번 중 ${correct}번 성공!${conn ? `\n탁-쿡 평균 ${sec(conn.avgMs)}초 · 최고 ${sec(conn.bestMs)}초` : ''}`
      : measured
      ? `${total}번 중 ${correct}번 맞았어! (재보기 ${measured}번 · ${score}점)`
      : `${total}번 중 ${correct}번 맞았어!`;
    $('summary-note').textContent = recordSession();
    $('again').focus();
  } else if (phase === 'menu') {
    showMenu();
  }
}

/** Stars, unlock and best score for the session that just ended. Returns the note line. */
function recordSession() {
  const { sid, stage } = game.state;
  const all = store.results();
  const mine = sessionRecords(all, sid);
  $('summary-stars').textContent = starText(starsFor(mine));
  const settings = store.loadSettings();
  const next = nextUnlocks(settings, mine);
  const opened = next.unlocked.length > settings.unlocked.length && store.saveSettings(next).ok;
  const prev = bestFor(all.filter((r) => r.sid !== sid), stage);
  const notes = [];
  if (opened) notes.push('새 단계 열림!');
  if (prev != null && game.state.summary.score > prev) notes.push(`신기록! (지난 기록 ${prev}점)`);
  else if (prev != null) notes.push(`지난 기록 ${prev}점 — 깨 볼까?`);
  return notes.join('  ');
}

// ---- frame
function frame(t) {
  syncScreens();
  fitCanvas();
  const f = drawScene(ctx, game.state, t);
  if (f && f.clashes !== undefined) {
    if (f.clashes > clashSeen) clack();
    clashSeen = f.clashes;
  }
  if (f && f.red && beeped !== game.state.round) { beeped = game.state.round; beep(); }
  return f;
}

if (q.get('autoplay') === '1') {
  autoplay(Number(q.get('stage') || 1), Number(q.get('at') || 4000));
} else {
  const input = createInput(window, { isBlocked: () => !parentRoot.hidden || portrait.matches, isPlaying: () => menu.hidden });
  if (q.has('stage')) startStage(Number(q.get('stage')));
  if (location.hostname === 'localhost' && q.get('parent') === '1') {
    openParent();
    if (q.has('try')) devTryParent();
  }
  // One pause path: a hidden tab and a portrait iPad both pause via setHidden, and turning back
  // (or returning to the tab) resumes through the same call.
  const syncPause = () => {
    rotate.hidden = !portrait.matches;
    game.setHidden(document.hidden || portrait.matches, performance.now());
  };
  document.addEventListener('visibilitychange', syncPause);
  portrait.addEventListener('change', syncPause);
  syncPause();
  const loop = () => {
    for (const ev of input.poll()) {
      game.tick(ev.t); // bring phases up to the press, so one just after decideAt counts
      game.handle(ev); // inputs before the frame tick: their t decides vs. the deadline
    }
    const t = performance.now(); // >= every handled event's timeStamp
    game.tick(t);
    frame(t);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

// ---- offline: cache-first service worker. On localhost it only registers with ?sw=1 (a cache-first
// worker would serve stale code while developing); anywhere else it registers unless ?nosw=1.
const swWanted = location.hostname === 'localhost' || location.hostname === '127.0.0.1' ? q.get('sw') === '1' : q.get('nosw') !== '1';
if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol) && swWanted && q.get('autoplay') !== '1') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// ---- dev helpers (localhost only)
function applyDevParams() {
  const st = store.loadSettings();
  if (q.has('set')) {
    for (const pair of q.get('set').split(',')) {
      const [k, v] = pair.split(':');
      if (k === 'height' || k === 'nickname') st[k] = k === 'height' ? Number(v) : v;
      else st.distances[k] = Number(v);
    }
    store.saveSettings(st);
  }
  if (q.get('demo') === '1') {
    // Sample progress: stage 1 best 9/10, stage 2 best 10/10; stages 1-3 open.
    const mk = (sid, stage, n) => Array.from({ length: 10 }, (_, i) => ({
      t: 1, sid, stage, mode: 'attack', d: 150, choice: i < n ? 'lunge' : 'ext', correct: 'lunge', result: 'touch' }));
    for (const r of [...mk('d1', 1, 6), ...mk('d2', 1, 9), ...mk('d3', 2, 10)]) store.addResult(r);
    store.saveSettings({ ...st, unlocked: [1, 2, 3] });
  }
}

function devTryParent() {
  for (const pair of q.get('try').split(',')) {
    const [k, v] = pair.split(':');
    $(`p-${k}`).value = v;
  }
  $('parent-save').click();
}

/** Scripted session: round i picks correct / too short / too long in turn; round 4 times out on stages 2-3. */
function autoplay(stage, at) {
  startStage(stage);
  if (game.state.cfg?.mode === 'defense') { autoplayDefense(at); return; }
  if (game.state.cfg?.mode === 'drill') { autoplayDrill(at); return; }
  const order = ACTIONS;
  let pressed = -1;
  for (let t = 0; t <= at; t += 16) {
    const s = game.state;
    if (s.phase === 'decide' && pressed !== s.round && t >= s.decideAt + 500) {
      pressed = s.round;
      const ci = order.indexOf(correctAction(s.d, s.distances));
      const kind = s.round % 3;
      const pick = kind === 0 ? ci : kind === 1 ? (ci > 0 ? ci - 1 : ci + 1) : (ci < 3 ? ci + 1 : ci - 1);
      if (!(stage > 1 && s.round === 3)) game.handle({ action: order[pick], t });
    }
    game.tick(t);
  }
  const s = game.state;
  showStill(at, `d=${s.d?.toFixed(1)} choice=${s.choice} result=${s.judgment?.result ?? '-'}`);
}

/**
 * Defense autoplay: follow the coach's repositioning 150 ms after each of his steps, then by
 * round % 4 launch at idealT, idealT - 300, late, or step in once (the coach attacks).
 */
function autoplayDefense(at) {
  let done = -1;
  for (let t = 0; t <= at; t += 16) {
    const s = game.state;
    if (s.phase === 'decide' && s.startAt !== null && done !== s.round) {
      const kind = s.round % 4;
      const follow = kind === 3 ? [] : s.script.steps;
      const next = follow[s.moves.length];
      if (next) {
        const ft = s.startAt + next.s + 150;
        if (t >= ft) game.handle({ action: next.dir > 0 ? 'right' : 'left', t: ft });
        game.tick(t);
        continue;
      }
      const ideal = s.startAt + idealLaunchT({ playerToeX: (x) => playerToeAt(s, x), script: s.script, distances: s.distances });
      if (kind === 3) {
        const a = s.startAt + 200;
        if (t >= a) { game.handle({ action: 'right', t: a }); done = s.round; }
      } else {
        const target = kind === 0 ? ideal : kind === 1 ? ideal - 300 : s.startAt + s.script.t0 + s.script.stepMs + 200;
        if (t >= target) { game.handle({ action: 'attack', t: target }); done = s.round; }
      }
    }
    game.tick(t);
  }
  const s = game.state, j = s.judgment;
  const sNow = s.startAt === null ? '-' : Math.round(at - s.startAt);
  showStill(at, `s=${sNow} t0=${Math.round(s.script.t0)} result=${j?.result ?? '-'} delta=${j?.deltaMs == null ? '-' : Math.round(j.deltaMs)}`);
}

/**
 * Drill autoplay by round % 3: 0 = right parry 60 ms into the window, Enter 250 ms later;
 * 1 = the other side's parry; 2 = the right parry 100 ms before the window. Stage 8 plays both exchanges.
 */
function autoplayDrill(at) {
  const keyOf = (act) => Object.keys(DRILL_KEYS).find((k) => DRILL_KEYS[k] === act);
  let done = '';
  for (let t = 0; t <= at; t += 16) {
    const s = game.state;
    if (s.phase === 'decide' && s.startAt !== null && !s.drill.outcome) {
      const R = s.drill, A = R.attack, kind = s.round % 3;
      const id = `${s.round}:${R.attackIdx}:${R.phase}`;
      if (done !== id) {
        if (R.phase === 'parry') {
          const ans = R.drill.steps[R.stepIdx].answer;
          const act = kind === 1 ? ans[A.line === 'inside' ? 'outside' : 'inside'] : ans[A.line];
          const when = s.startAt + (kind === 2 ? A.windowS - 100 : A.windowS + 60);
          if (t >= when) { game.handle({ action: keyOf(act), t: when }); done = id; }
        } else {
          const when = s.startAt + R.parryS + 250;
          if (t >= when) { game.handle({ action: 'attack', t: when }); done = id; }
        }
      }
    }
    game.tick(t);
  }
  const s = game.state, R = s.drill, o = R?.outcome;
  const sNow = s.startAt === null ? '-' : Math.round(at - s.startAt);
  showStill(at, `s=${sNow} window=${R ? Math.round(R.attack.windowS) : '-'} arrive=${R ? Math.round(R.attack.arriveS) : '-'} outcome=${o ? (o.ok ? 'ok' : o.fail) : '-'}`);
}

function showStill(at, info) {
  // redraw the frozen frame every animation frame so it tracks late layout/resizes
  const s = game.state;
  const label = `autoplay seed=${seed} t=${at} phase=${s.phase} round=${(s.round ?? 0) + 1}/${ROUNDS} ${info}`;
  const still = () => {
    frame(at);
    ctx.save();
    ctx.fillStyle = '#8f8'; ctx.font = '12px monospace'; ctx.textAlign = 'right';
    ctx.fillText(label, canvas.cssW - 10, 16);
    ctx.restore();
    requestAnimationFrame(still);
  };
  still();
}
