/**
 * SS-304L gratings in the walkways of the treatment block (KWSP2-AWTP "GRATING DETAILS OF WALKWAY", Package 6 PDF p140; top plan
 * C-02 p82). Where a channel runs under a walkway, a 500 wide grating every 2.5 .. 3 m lets you see the water from above.
 *
 * Model coordinates (y = 0 at RL +6.80): the drawing's left edge (filter end) is model x -0.35, its top edge model z -30.57; the
 * block is symmetric about z -16.375 (the lower half is the mirror). The walkway slabs are cut out under every grating (SiteWtp,
 * model `cut`), the grating drawn in the hole, and a collider keeps it walkable.
 */
export type Rect = [number, number, number, number]; // x0, z0, x1, z1

const X0 = -0.35;
const Z0 = -30.57;
const MID = -16.375;
const mirror = ([x0, z0, x1, z1]: Rect): Rect => [x0, 2 * MID - z1, x1, 2 * MID - z0];

/** Positions along a dimension string (mm): alternating gap, grating, gap, grating ... -> grating spans (m). */
function along(start: number, chain: number[]): [number, number][] {
  const out: [number, number][] = [];
  let p = start;
  chain.forEach((mm, i) => {
    const a = p;
    p += mm / 1000;
    if (i % 2 === 1) out.push([a, p]);
  });
  return out;
}

function build(): Rect[] {
  const R: Rect[] = [];
  // 1300 walkway along the filters (outer edge): 500 x 1100 gratings
  for (const [a, b] of along(X0, [2300, 500, 1900, 500, 1900, 500, 1900, 500, 1900, 500, 1657, 500, 1657, 500, 1986, 500])) R.push([a, Z0 + 0.15, b, Z0 + 1.25]);
  // 600 deep gratings in the outer walkway of the sedimentation basins: 500 | 2150 | 500 | 2400 | 500 | 2400 | 500 | 2150 | 500
  const sedX = along(X0 + 20.8, [0, 500, 2150, 500, 2400, 500, 2400, 500, 2150, 500]);
  for (const [a, b] of sedX) R.push([a, Z0 + 0.3, b, Z0 + 0.9]);
  // the middle strip between the two sedimentation basins (over the common channel): same x, 1.3 m across the strip
  const mid: Rect[] = sedX.map(([a, b]) => [a, MID - 0.65, b, MID + 0.65]);
  // the 1600 walkway between the filters and the sedimentation basins (filter inlet channel): 1100 x 500 every 3 m
  const zs = along(Z0, [2275, 500, 2500, 500, 2500, 500, 2500, 500]);
  for (const [a, b] of zs) R.push([X0 + 19.45, a, X0 + 20.55, b]);
  // the 1735 walkway between the sedimentation basins and the flocculators: 1235 x 500 at the same z
  for (const [a, b] of zs) R.push([X0 + 32.6, a, X0 + 33.835, b]);
  return [...R, ...R.map(mirror), ...mid];
}

export const GRATINGS: Rect[] = build();

/** Water in the channels under the gratings (model x0, z0, x1, z1, level), so the gratings show moving water, not a void. */
export const UNDER_WATER: [number, number, number, number, number][] = (() => {
  const w: [number, number, number, number, number][] = [
    [X0 + 0.2, Z0 + 0.1, X0 + 19.0, Z0 + 1.3, 6.55], // distribution channel under the filter walkway: over the inlet V-notches (bottom +6.34)
    [20.5, Z0 + 0.1, 32.0, Z0 + 0.95, 6.72], // end channel under the sedimentation outer walkway (the launders run out into it)
    [32.1, -29.5, 33.75, -3.25, 6.8], // floc -> sedimentation channel
  ];
  const m = w.map(([x0, z0, x1, z1, y]) => [x0, 2 * MID - z1, x1, 2 * MID - z0, y] as [number, number, number, number, number]);
  return [...w, ...m.slice(0, 2), [20.5, MID - 0.95, 32.0, MID + 0.95, 6.99]] // the 2000 inlet channel from the flocculators;
})();
