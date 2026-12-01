// Parry -> riposte round engine. Pure and DOM-free: judged from input timestamps (s = ms since the round went live).
import { COVERS, knownParries } from './drills.js';

export const TIERS = [
  { allowMs: 900, lungeMs: 900, riposteMs: 720, windowMs: 450 },
  { allowMs: 650, lungeMs: 750, riposteMs: 600, windowMs: 350 },
  { allowMs: 450, lungeMs: 600, riposteMs: 480, windowMs: 250 },
];
export const tierFor = (stars) => (stars <= 0 ? TIERS[0] : stars >= 3 ? TIERS[2] : TIERS[1]);

export const LEAD_MIN_MS = 700;
export const LEAD_MAX_MS = 1300;
export const RIPOSTE_MS = 220;
export const COACH_PARRY_MS = 350;
export const HIT_MS = 250;
export const BOUNCE_MS = 150;

const other = (line) => (line === 'inside' ? 'outside' : 'inside');
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const sec = (ms) => (ms / 1000).toFixed(2);

const makeAttack = (R, startS, act, line) => {
  const arriveS = startS + (act === 'lunge' ? R.tier.lungeMs : R.tier.riposteMs);
  return { startS, arriveS, windowS: arriveS - R.tier.windowMs, line, act };
};

/** Index of the next player step at or after i. */
const nextPlayer = (drill, i) => drill.steps.findIndex((s, j) => j >= i && s.who === 'player');

export function createDrillRound(drill, tier, rand) {
  const lead = LEAD_MIN_MS + rand() * (LEAD_MAX_MS - LEAD_MIN_MS);
  const lines = drill.steps
    .filter((s) => s.who === 'coach' && s.act !== 'parry')
    .map(() => (rand() < drill.coachLines.inside ? 'inside' : 'outside'));
  const R = {
    drill, tier, lines, outcome: null,
    parries: knownParries(drill),
    attack: null, attacks: [], attackIdx: 0,
    stepIdx: nextPlayer(drill, 0), phase: 'parry', parryS: 0,
    lastParry: null, lastParryS: null,
    ripostes: [], clashTimes: [], coachParries: [], conn: [],
  };
  R.attack = makeAttack(R, lead, drill.steps[R.stepIdx - 1].act, lines[0]);
  R.attacks.push(R.attack);
  return R;
}

function fail(R, kind, s, contactS, step, hitLine, extra) {
  R.outcome = { ok: false, fail: kind, step, s, contactS, hitLine, conn: [...R.conn], ...extra };
  return R.outcome;
}

export function drillAdvance(R, s) {
  if (R.outcome) return R.outcome;
  if (R.phase === 'parry' && s > R.attack.arriveS) {
    return fail(R, 'late', R.attack.arriveS, R.attack.arriveS, R.stepIdx, R.attack.line);
  }
  if (R.phase === 'riposte' && s - R.parryS > R.tier.allowMs) {
    const at = R.parryS + R.tier.allowMs;
    return fail(R, 'pause', at, at + HIT_MS, R.stepIdx, R.attack.line);
  }
  return null;
}

export function drillPress(R, act, s) {
  drillAdvance(R, s);
  if (R.outcome) return R.outcome;
  const { attack: A, drill } = R;
  if (R.phase === 'parry') {
    if (act === 'riposte') {
      const last = R.ripostes[R.ripostes.length - 1];
      if (last !== undefined && s - last <= BOUNCE_MS) return null;
      return fail(R, 'enterFirst', s, s + HIT_MS, R.stepIdx, A.line);
    }
    if (!R.parries.has(act)) return null;
    if (s < A.windowS) return fail(R, 'early', s, s + HIT_MS, R.stepIdx, other(A.line));
    if (COVERS[act] !== A.line) return fail(R, 'wrong', s, s + HIT_MS, R.stepIdx, A.line);
    const want = drill.steps[R.stepIdx].answer[A.line];
    if (act !== want) return fail(R, 'form', s, s + HIT_MS, R.stepIdx, A.line, { want });
    A.parryS = s;
    R.parryS = s;
    R.lastParry = act;
    R.lastParryS = s;
    R.clashTimes.push(s);
    R.phase = 'riposte';
    R.stepIdx += 1;
    return null;
  }
  if (act !== 'riposte') return null;
  R.conn.push(s - R.parryS);
  R.ripostes.push(s);
  if (R.stepIdx === drill.steps.length - 1) {
    R.outcome = { ok: true, step: R.stepIdx, s, contactS: s + RIPOSTE_MS, conn: [...R.conn] };
    return R.outcome;
  }
  const clashS = s + RIPOSTE_MS;
  const startS = clashS + COACH_PARRY_MS;
  R.clashTimes.push(clashS);
  R.coachParries.push({ clashS, untilS: startS });
  R.stepIdx = nextPlayer(drill, R.stepIdx + 1);
  R.attackIdx += 1;
  R.attack = makeAttack(R, startS, drill.steps[R.stepIdx - 1].act, R.lines[R.attackIdx]);
  R.attacks.push(R.attack);
  R.phase = 'parry';
  return null;
}

const WANT_BANNER = { circleSixte: '돌려서 막아봐!', quarte: '포로 막아봐!', sixte: '식스로 막아봐!' };
const FAIL_BANNER = { wrong: '반대쪽이야!', early: '너무 일찍 막았어', late: '늦었어', enterFirst: '막기 먼저!', pause: '멈칫했어' };

export function drillBanner(o) {
  const head = o.ok ? '투셰!' : o.fail === 'form' ? WANT_BANNER[o.want] : FAIL_BANNER[o.fail];
  return o.conn.length ? `${head}\n탁-쿡 ${o.conn.map((ms) => `${sec(ms)}초`).join(' · ')}` : head;
}

const progress = (a, s) => clamp01((s - a.startS) / (a.arriveS - a.startS));

export function drillFrame(R, s) {
  const o = R.outcome;
  const failed = o && !o.ok && s >= o.s;
  let a = null;
  for (const x of R.attacks) if (x.startS <= s) a = x;
  let coachLine = null;
  let coachK = 0;
  let deflected = false;
  if (failed) {
    a = R.attack;
    const k0 = progress(a, o.s);
    coachLine = o.hitLine;
    coachK = o.contactS > o.s ? k0 + (1 - k0) * clamp01((s - o.s) / (o.contactS - o.s)) : 1;
  } else if (a) {
    coachLine = a.line;
    deflected = a.parryS !== undefined && s >= a.parryS;
    coachK = progress(a, deflected ? a.parryS : s);
  }
  const cut = failed ? o.s : Infinity; // a failed round shows nothing the coach would have done after the fail
  const clashT = R.clashTimes.filter((t) => t <= s && t <= cut);
  const riposteS = R.ripostes.filter((t) => t <= s).pop();
  const riposteDone = riposteS !== undefined && R.attacks.some((x) => x.startS > riposteS && x.startS <= s);
  const done = o && s >= o.contactS;
  const attacked = R.lastParryS !== null && R.attacks.some((x) => x.startS > R.lastParryS && x.startS <= s);
  const parried = R.lastParryS !== null && s >= R.lastParryS && !attacked;
  return {
    coachLine,
    coachAct: (a || R.attack).act,
    coachK,
    deflected,
    parry: parried ? R.lastParry : null, // back to rest once the coach's next attack has begun
    parryAge: parried ? s - R.lastParryS : null,
    riposteK: riposteS === undefined || riposteDone ? 0 : clamp01((s - riposteS) / RIPOSTE_MS),
    parriedByCoach: !failed && R.coachParries.some((p) => s >= p.clashS && s < p.untilS),
    clashes: clashT.length,
    clashAge: clashT.length ? s - Math.max(...clashT) : null,
    red: !!(done && o.ok),
    green: !!(done && !o.ok),
  };
}
