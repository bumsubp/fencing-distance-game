// Touch effects: coach flinch and the 8-ray burst at the hit point (ported from pose-spike-v4).

const FLINCH_CM = 3, FLINCH_MS = 220;
const RAY_GROW_MS = 150, RAY_SHOW_MS = 1400;

/** Coach flinch (cm, backward) t ms after the touch: a 3 cm half-sine over 220 ms. */
export function flinchCm(t) {
  if (!(t >= 0 && t < FLINCH_MS)) return 0;
  return Math.sin((t / FLINCH_MS) * Math.PI) * FLINCH_CM;
}

/** 8-ray burst around `at` ([x, y] px), t ms after the touch. */
export function hitFx(ctx, at, t) {
  if (!(t >= 0 && t < RAY_SHOW_MS)) return;
  const k = Math.min(1, t / RAY_GROW_MS);
  ctx.save();
  ctx.strokeStyle = 'rgba(255,235,59,.85)'; ctx.lineWidth = 2;
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    ctx.beginPath();
    ctx.moveTo(at[0] + Math.cos(a) * 8, at[1] + Math.sin(a) * 8);
    ctx.lineTo(at[0] + Math.cos(a) * (8 + 14 * k), at[1] + Math.sin(a) * (8 + 14 * k));
    ctx.stroke();
  }
  ctx.restore();
}
