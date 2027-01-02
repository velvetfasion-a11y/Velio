import test from "node:test";
import assert from "node:assert/strict";
const {
  MIN_ZOOM,
  MAX_ZOOM,
  coverScale,
  centeredTransform,
  clampOffset,
  panBy,
  zoomAround,
  sourceRect,
  displayScale,
} = await import("../src/lib/velio/avatar-crop.ts");

const V = 280;

function covers(t, w, h, viewport = V) {
  const scale = displayScale(w, h, viewport, t.zoom);
  const eps = 1e-6;
  return (
    t.offsetX <= eps &&
    t.offsetY <= eps &&
    t.offsetX + w * scale >= viewport - eps &&
    t.offsetY + h * scale >= viewport - eps
  );
}

function rectInside(r, w, h) {
  const eps = 1e-6;
  return r.sx >= -eps && r.sy >= -eps && r.sx + r.sw <= w + eps && r.sy + r.sh <= h + eps && Math.abs(r.sw - r.sh) < eps && r.sw > 0;
}

const images = [
  [4000, 3000],
  [3000, 4000],
  [1000, 1000],
  [120, 80],
  [80, 1200],
  [5000, 300],
];

test("cover scale makes the shorter side fill the viewport", () => {
  assert.equal(coverScale(1000, 500, 250), 0.5);
  assert.equal(coverScale(500, 1000, 250), 0.5);
  assert.equal(coverScale(400, 400, 200), 0.5);
});

test("centered transform covers the circle at 1x for every aspect ratio", () => {
  for (const [w, h] of images) {
    const t = centeredTransform(w, h, V);
    assert.equal(t.zoom, MIN_ZOOM);
    assert.ok(covers(t, w, h), `centered ${w}x${h}`);
    const r = sourceRect(t, w, h, V);
    assert.ok(rectInside(r, w, h), `rect ${w}x${h}`);
    // The crop square equals the shorter side of the image at 1x.
    assert.ok(Math.abs(r.sw - Math.min(w, h)) < 1e-6, `square side ${w}x${h}: ${r.sw}`);
  }
});

test("panning at 1x is clamped so no gap appears", () => {
  for (const [w, h] of images) {
    const start = centeredTransform(w, h, V);
    for (const [dx, dy] of [[1e5, 0], [-1e5, 0], [0, 1e5], [0, -1e5], [1e5, 1e5], [-1e5, -1e5], [37, -12]]) {
      const t = panBy(start, dx, dy, w, h, V);
      assert.ok(covers(t, w, h), `pan ${w}x${h} by ${dx},${dy}`);
      assert.ok(rectInside(sourceRect(t, w, h, V), w, h));
    }
    // Along the longer side the image can move; along the shorter side it cannot.
    const right = panBy(start, 1e5, 0, w, h, V);
    if (w > h) assert.ok(right.offsetX === 0 && start.offsetX < 0);
    if (w === h) assert.equal(right.offsetX, 0);
  }
});

test("zoomed states stay clamped and the crop shrinks with zoom", () => {
  for (const [w, h] of images) {
    for (const zoom of [1, 1.5, 2, 2.5, 3, 10, 0.2]) {
      let t = zoomAround(centeredTransform(w, h, V), zoom, w, h, V);
      assert.ok(t.zoom >= MIN_ZOOM && t.zoom <= MAX_ZOOM);
      assert.ok(covers(t, w, h), `zoom ${zoom} ${w}x${h}`);
      const base = sourceRect(centeredTransform(w, h, V), w, h, V).sw;
      const r0 = sourceRect(t, w, h, V);
      assert.ok(Math.abs(r0.sw - base / t.zoom) < 1e-6, `crop size scales with zoom ${w}x${h}`);
      for (const [dx, dy] of [[1e5, 1e5], [-1e5, -1e5], [1e5, -1e5], [-1e5, 1e5]]) {
        t = panBy(t, dx, dy, w, h, V);
        assert.ok(covers(t, w, h), `zoomed pan ${w}x${h} z=${zoom}`);
        const r = sourceRect(t, w, h, V);
        assert.ok(rectInside(r, w, h), `rect inside ${w}x${h} z=${zoom}`);
      }
    }
  }
});

test("zooming keeps the anchor point stationary when bounds allow", () => {
  const w = 3000;
  const h = 3000;
  const start = centeredTransform(w, h, V);
  const anchor = { x: 90, y: 200 };
  const s0 = displayScale(w, h, V, start.zoom);
  const before = { x: (anchor.x - start.offsetX) / s0, y: (anchor.y - start.offsetY) / s0 };
  const zoomed = zoomAround(start, 2, w, h, V, anchor.x, anchor.y);
  const s1 = displayScale(w, h, V, zoomed.zoom);
  const after = { x: (anchor.x - zoomed.offsetX) / s1, y: (anchor.y - zoomed.offsetY) / s1 };
  assert.ok(Math.abs(before.x - after.x) < 1e-6);
  assert.ok(Math.abs(before.y - after.y) < 1e-6);
  assert.ok(covers(zoomed, w, h));
});

test("clampOffset fixes out-of-range and non-finite offsets", () => {
  const c = clampOffset(500, -1e9, 2000, 1000, V, 1);
  assert.equal(c.offsetX, 0);
  const scale = displayScale(2000, 1000, V, 1);
  assert.ok(Math.abs(c.offsetY - (V - 1000 * scale)) < 1e-9);
  const n = clampOffset(NaN, Infinity, 2000, 1000, V, 1);
  assert.ok(covers({ zoom: 1, ...n }, 2000, 1000));
});

test("source rect at the extreme pans maps to the image edges", () => {
  const w = 4000;
  const h = 3000;
  let t = zoomAround(centeredTransform(w, h, V), 2, w, h, V);
  t = panBy(t, 1e6, 1e6, w, h, V);
  let r = sourceRect(t, w, h, V);
  assert.ok(Math.abs(r.sx) < 1e-6 && Math.abs(r.sy) < 1e-6);
  t = panBy(t, -1e6, -1e6, w, h, V);
  r = sourceRect(t, w, h, V);
  assert.ok(Math.abs(r.sx + r.sw - w) < 1e-6);
  assert.ok(Math.abs(r.sy + r.sh - h) < 1e-6);
});
