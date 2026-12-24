import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { vNotchHead, type Notch } from './WtpWeirs';

/**
 * Plate settlers and V-notch launders of the sedimentation basins (KWSP2-AWTP-SED-C-01 plan p91, SED-C-02 section 1-1 p92,
 * top plan C-02 p82).
 *
 * Model coordinates (y = 0 at RL +6.80). Across each basin (x 20.47 .. 32.07) the plan reads, from the wall:
 *   175 half launder | 150 wall | 1200 plates | 200 wall | 350 launder | 200 wall | 1200 plates | ... | 150 wall | 175 half launder
 * so six plate packs 1200 wide (plates 1200 x 1500 x 3 mm, 60 deg, 75 c/c along z), five full RCC launders (350 channel between
 * two 200 walls; the middle one sits over the 300 middle wall) and a half launder against each basin wall (175 channel, one
 * 150 wall). The launders run the length of the basin (z). The SS V-notch plates (90 deg notches at 150 c/c) are fixed on the
 * INNER face of the launder walls: the basin water stands over the wall tops and pours through the notches into the channel.
 * The launders are closed at the inlet end (the middle of the block) and run out at the outer end into the end channel under
 * the outer walkway, which takes the settled water to the filter inlet channel (arrows on p91).
 */
export const PACKS: [number, number][] = [
  [20.79, 21.99], [22.74, 23.94], [24.69, 25.89],
  [26.64, 27.84], [28.59, 29.79], [30.54, 31.74],
];
/** A launder: channel centre x and inner width, wall thickness on its -x / +x side (0: the basin wall is that side). */
export interface Launder {
  c: number;
  w: number;
  wl: number;
  wr: number;
}
export const LAUNDERS: Launder[] = [
  { c: 20.5575, w: 0.175, wl: 0, wr: 0.15 },
  ...[22.365, 24.315, 26.265, 28.215, 30.165].map((c) => ({ c, w: 0.35, wl: 0.2, wr: 0.2 })),
  { c: 31.98, w: 0.18, wl: 0.15, wr: 0 },
];
export const PLATE_TOP = 6.37; // 754 under the wall top
export const NOTCH_BOTTOM = 6.95;
export const NOTCH_TOP = 7.03;
/** RCC launder wall top: under the notch bottoms, so the basin water runs over it to the notch plate on its inner face */
export const LAUNDER_WALL_TOP = 6.9;
export const LAUNDER_WATER = 6.8;
export const LAUNDER_FLOOR = 6.45;
/** the notch plate (5 mm SS) from here up to the notch tops, bolted to the inner face of the wall */
const PLATE_BOTTOM = 6.76;
/** end channel under the outer walkway (z beyond the basin's outer end): the launders run out into it */
export const END_CHANNEL_WATER = 6.72;

/** Basin z ranges and which end is the collection channel (the side towards z -16.4). */
export interface SedBasin {
  z0: number;
  z1: number;
}

const PITCH = 0.15;

export function buildSettlers(basins: SedBasin[]): THREE.Group {
  const g = new THREE.Group();
  g.name = 'plate-settlers';
  // ---- plates: one instanced mesh
  const plate = new THREE.BoxGeometry(1.2, 1.5, 0.003);
  const per = basins.map((b) => Math.floor((b.z1 - b.z0 - 0.3) / 0.075));
  const count = per.reduce((a, n) => a + n * PACKS.length, 0);
  const pm = new THREE.InstancedMesh(plate, new THREE.MeshStandardMaterial({ color: 0xdfe4e6, roughness: 0.6, metalness: 0.1 }), count);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 6); // 60 deg from the horizontal
  const yc = PLATE_TOP - 0.75 * Math.sin(Math.PI / 3);
  let k = 0;
  basins.forEach((b, bi) => {
    for (const [a, c] of PACKS) {
      for (let i = 0; i < per[bi]; i++) {
        const z = b.z0 + 0.15 + 0.375 + i * 0.075;
        m.compose(new THREE.Vector3((a + c) / 2, yc, Math.min(z, b.z1 - 0.53)), q, new THREE.Vector3(1, 1, 1));
        pm.setMatrixAt(k++, m);
      }
    }
  });
  pm.count = k;
  pm.instanceMatrix.needsUpdate = true;
  g.add(pm);

  // ---- launders: RCC floor and walls, the SS V-notch plates on the inner faces of the walls, closed at the inlet end
  const steel: THREE.BufferGeometry[] = [];
  const rcc: THREE.BufferGeometry[] = [];
  const box = (into: THREE.BufferGeometry[], x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => {
    const b = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).toNonIndexed();
    b.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    b.deleteAttribute('uv');
    into.push(b);
  };
  const notch: number[] = [];
  for (const b of basins) {
    const za = b.z0 + 0.05;
    const zb = b.z1 - 0.05;
    // the inlet end is the one towards the middle of the block (z -16.4)
    const inner = Math.abs(za + 16.4) < Math.abs(zb + 16.4) ? za : zb;
    for (const l of LAUNDERS) {
      const x0 = l.c - l.w / 2;
      const x1 = l.c + l.w / 2;
      box(rcc, x0 - l.wl, LAUNDER_FLOOR - 0.15, za, x1 + l.wr, LAUNDER_FLOOR, zb); // floor slab
      if (l.wl > 0) box(rcc, x0 - l.wl, LAUNDER_FLOOR, za, x0, LAUNDER_WALL_TOP, zb);
      if (l.wr > 0) box(rcc, x1, LAUNDER_FLOOR, za, x1 + l.wr, LAUNDER_WALL_TOP, zb);
      for (const [has, face, s] of [[l.wl > 0, x0, 1], [l.wr > 0, x1, -1]] as const) {
        if (!has) continue;
        const x = face + s * 0.003; // the plate on the inner face
        box(steel, Math.min(x, x + s * 0.005), PLATE_BOTTOM, za, Math.max(x, x + s * 0.005), NOTCH_BOTTOM, zb);
        for (let z = za; z + PITCH <= zb + 1e-6; z += PITCH) {
          const zm = z + PITCH / 2;
          notch.push(x, NOTCH_BOTTOM, z, x, NOTCH_TOP, z, x, NOTCH_BOTTOM, zm);
          notch.push(x, NOTCH_BOTTOM, zm, x, NOTCH_TOP, z + PITCH, x, NOTCH_BOTTOM, z + PITCH);
        }
      }
      // closed at the inlet end; the outer end is open to the end channel
      box(rcc, x0, LAUNDER_FLOOR, inner - 0.1, x1, NOTCH_TOP, inner + 0.1);
    }
  }
  const ng = new THREE.BufferGeometry();
  ng.setAttribute('position', new THREE.Float32BufferAttribute(notch, 3));
  ng.computeVertexNormals();
  const clean = (s: THREE.BufferGeometry) => {
    for (const a of Object.keys(s.attributes)) if (a !== 'position' && a !== 'normal') s.deleteAttribute(a);
    return s;
  };
  const sm = mergeGeometries(steel.map(clean), false)!;
  const lm = new THREE.MeshStandardMaterial({ color: 0xb9bec4, metalness: 0.6, roughness: 0.45, side: THREE.DoubleSide });
  const cm = new THREE.Mesh(mergeGeometries(rcc.map(clean), false)!, new THREE.MeshLambertMaterial({ color: 0xb7b2a6 }));
  cm.receiveShadow = true;
  g.add(new THREE.Mesh(sm, lm), new THREE.Mesh(ng, lm), cm);
  // (the water pouring through the notches is drawn by WtpFlow, launderNotches + WtpWeirs, so it follows the plant flow)
  return g;
}

/**
 * Every V-notch with water pouring through it: along the inner face of every launder wall (both walls of a full launder, the
 * one wall of a half launder), the water leaving into the launder channel. `h` is the head at the design flow 1560 m3/h,
 * the flow shared evenly over all the notches of both basins.
 */
export function launderNotches(basins: SedBasin[], q = 1560 / 3600): Notch[] {
  const out: Notch[] = [];
  for (const b of basins) {
    const za = b.z0 + 0.05;
    const zb = b.z1 - 0.05;
    for (const l of LAUNDERS) {
      for (const [has, face, s] of [[l.wl > 0, l.c - l.w / 2, 1], [l.wr > 0, l.c + l.w / 2, -1]] as const) {
        if (!has) continue;
        for (let z = za; z + PITCH <= zb + 1e-6; z += PITCH) out.push({ x: face + s * 0.006, y: NOTCH_BOTTOM, z: z + PITCH / 2, nx: s, nz: 0, h: 0 });
      }
    }
  }
  const h = vNotchHead(q / Math.max(1, out.length));
  for (const n of out) n.h = h;
  return out;
}
