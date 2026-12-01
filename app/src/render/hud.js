// Scoring box lamps and result banner (ported from pose-spike-v4).
// Left fencer = red lamp (player), right = green lamp (coach).

import { viewSize } from './size.js';

/** Lamps at the top centre; nickname under red, "코치" under green. */
export function drawLamps(ctx, { red = false, green = false, nickname = '선수' } = {}) {
  const { W } = viewSize(ctx);
  ctx.save();
  ctx.fillStyle = '#0b0f14'; ctx.fillRect(W / 2 - 110, 14, 220, 46);
  const lamp = (x, on, lit, dark) => {
    if (on) { ctx.shadowColor = lit; ctx.shadowBlur = 30; ctx.fillStyle = lit; } else ctx.fillStyle = dark;
    ctx.beginPath(); ctx.arc(x, 37, 16, 0, Math.PI * 2); ctx.fill();
    ctx.shadowBlur = 0;
  };
  lamp(W / 2 - 60, red, '#ff3b30', '#3a1d1d');
  lamp(W / 2 + 60, green, '#34c759', '#1d3a24');
  ctx.fillStyle = '#e8edf2'; ctx.font = '14px system-ui, sans-serif'; ctx.textAlign = 'center';
  ctx.fillText(nickname, W / 2 - 60, 78);
  ctx.fillText('코치', W / 2 + 60, 78);
  ctx.restore();
}

/** Big centred banner under the lamps, e.g. "투셰!" or "너무 가까워!". */
export function drawBanner(ctx, text) {
  if (!text) return;
  const { W } = viewSize(ctx);
  const [main, sub] = String(text).split('\n'); // an optional second line, smaller: the why
  ctx.save();
  ctx.font = 'bold 34px system-ui, sans-serif'; ctx.textAlign = 'center';
  ctx.lineWidth = 6; ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.strokeText(main, W / 2, 124);
  ctx.fillStyle = '#ffeb3b'; ctx.fillText(main, W / 2, 124);
  if (sub) {
    ctx.font = 'bold 24px system-ui, sans-serif'; ctx.lineWidth = 5;
    ctx.strokeText(sub, W / 2, 160); ctx.fillStyle = '#ffffff'; ctx.fillText(sub, W / 2, 160);
  }
  ctx.restore();
}
