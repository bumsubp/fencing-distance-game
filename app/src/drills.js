// Parry -> riposte drills for stages 6+. The only place drills are defined.

export const PARRIES = ['quarte', 'sixte', 'circleSixte'];

/** Which line each parry covers. */
export const COVERS = { quarte: 'inside', sixte: 'outside', circleSixte: 'inside' };

const coachLunge = { who: 'coach', act: 'lunge' };
const coachParry = { who: 'coach', act: 'parry' };
const coachRiposte = { who: 'coach', act: 'riposte' };
const playerRiposte = { who: 'player', act: 'riposte' };
const parryStep = (inside, outside) => ({ who: 'player', act: 'parry', answer: { inside, outside } });

export const DRILLS = [
  {
    stage: 6,
    name: '옆으로 쳐내고 찌르기',
    coachLines: { inside: 0.5, outside: 0.5 },
    steps: [coachLunge, parryStep('quarte', 'sixte'), playerRiposte],
  },
  {
    stage: 7,
    name: '돌려 막고 찌르기',
    cue: '안쪽은 돌려 막기!',
    focus: 'circleSixte',
    coachLines: { inside: 0.7, outside: 0.3 },
    steps: [coachLunge, parryStep('circleSixte', 'sixte'), playerRiposte],
  },
  {
    stage: 8,
    name: '막혀도 다시',
    coachLines: { inside: 0.5, outside: 0.5 },
    steps: [
      coachLunge, parryStep('quarte', 'sixte'), playerRiposte,
      coachParry, coachRiposte,
      parryStep('quarte', 'sixte'), playerRiposte,
    ],
  },
];

/** Every parry named in a drill's answers. */
export const drillParries = (drill) => new Set(
  drill.steps.filter((s) => s.answer).flatMap((s) => Object.values(s.answer)),
);

/** Parries that count as presses in a drill: its own, plus any taught by earlier stages (a known parry in the wrong form is a fail, not noise). */
export const knownParries = (drill) => new Set(
  DRILLS.filter((d) => d.stage <= drill.stage).flatMap((d) => [...drillParries(d)]),
);
