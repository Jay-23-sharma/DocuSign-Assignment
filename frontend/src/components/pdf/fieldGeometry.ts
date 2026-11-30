export type Rect = { x: number; y: number; width: number; height: number };
type Bounds = { left: number; top: number; width: number; height: number };
const clamp = (v: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(v, hi));
// Quantize independently of viewport pixels. PostgreSQL numeric sums decimal fractions exactly.
const units = 1_000_000;
const tick = (v: number) => Math.round(v * units);
export function pagePoint(clientX: number, clientY: number, page: Bounds) {
  return {
    x: (clientX - page.left) / page.width,
    y: (clientY - page.top) / page.height,
  };
}
export function moveBox(box: Rect, x: number, y: number): Rect {
  return {
    ...box,
    x: clamp(tick(x), 0, units - tick(box.width)) / units,
    y: clamp(tick(y), 0, units - tick(box.height)) / units,
  };
}
export function resizeBox(box: Rect, width: number, height: number): Rect {
  return {
    ...box,
    width: clamp(tick(width), 1, units - tick(box.x)) / units,
    height: clamp(tick(height), 1, units - tick(box.y)) / units,
  };
}
export function boxStyle(box: Rect) {
  return {
    left: box.x * 100 + "%",
    top: box.y * 100 + "%",
    width: box.width * 100 + "%",
    height: box.height * 100 + "%",
  };
}

// Coordinates are relative to the displayed (already rotated) PDF page.
export function clauseRect(
  start: { x: number; y: number },
  end: { x: number; y: number },
): Rect {
  const width = Math.abs(start.x - end.x),
    height = Math.abs(start.y - end.y);
  if (width < 0.008 && height < 0.008) {
    return moveBox(
      { x: 0, y: 0, width: 0.12, height: 0.04 },
      start.x - 0.06,
      start.y - 0.02,
    );
  }
  const origin = moveBox(
    { x: 0, y: 0, width: 1 / units, height: 1 / units },
    Math.min(start.x, end.x),
    Math.min(start.y, end.y),
  );
  return resizeBox(origin, width, height);
}

export function nudgeBox(box:Rect,key:string) {
  const step=.001;
  switch(key){
    case "ArrowLeft":return moveBox(box,box.x-step,box.y);
    case "ArrowRight":return moveBox(box,box.x+step,box.y);
    case "ArrowUp":return moveBox(box,box.x,box.y-step);
    case "ArrowDown":return moveBox(box,box.x,box.y+step);
    default:return null;
  }
}
