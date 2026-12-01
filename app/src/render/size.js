// Layout size in CSS pixels. The backing store may be dpr times larger (main.js sets
// canvas.cssW/cssH and a dpr transform); renderers lay out in CSS pixels, so they ask here.
export function viewSize(ctx) {
  const c = ctx.canvas;
  return { W: c.cssW ?? c.width, H: c.cssH ?? c.height };
}
