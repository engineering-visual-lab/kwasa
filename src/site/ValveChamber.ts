import * as THREE from 'three';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { SiteTerrain } from './SiteTerrain';
import { Batch } from './SiteIntake';

/**
 * Valve chambers you can climb down into, from the typical drawings of the raw water main:
 *  - KWSP2-RWTM-STD-05 (PDF p265) butterfly valve chamber: 200 RCC walls, 300 raft on 75 C20 blinding, 300 roof slab flush with the
 *    road, inside 2500 long (along the pipe); the width is 1500 in table 1, here 2000 so that you can stand beside the pipe.
 *    Inside: motorised butterfly valve (A) with its electrical actuator, dismantling joint (B), flange adapters (D) at both walls with
 *    the puddle flange assemblies in the walls, tappings for pressure measurement with gauges, two RCC pipe supports, the
 *    400 x 400 x 300 drain pit, cable entry sleeve. The SS ladder steps of the drawing (detail Y) run down the end wall under a
 *    900 x 900 access opening (the cover lies open beside it): climb them with Space (see LADDERS / Player climbing).
 *  - KWSP2-RWTM-STD-03 (p266) online air valve chamber (type 1): 900 x 900 inside, 200 walls, on the compacted aggregate over the
 *    main; DN150 flanged riser with a concentric taper, isolating gate valve with bevel gearbox, double orifice air valve; the
 *    ventilated cover is an open grating here, so the valve can be seen from above.
 *  - wash out (on the same STD-05 shell): tee off the bottom of the main, DN200 gate valve with its spindle, out through the wall.
 *  - flow meter / gate valve chambers of the WTP layout (p58): the same shell with an electro-magnetic flow meter between two
 *    butterfly valves, or a sluice (gate) valve with its hand wheel.
 * Frame: origin on the pipe axis in plan (y = 0 is level 0), +X along the pipe.
 */
export type ChamberKind = 'bfv' | 'wo' | 'av' | 'fm' | 'gv';

const RCC = 0xb4b0a6;
const RCC_DARK = 0x8e8a80;
const SS = 0xc3c8ce;
const VALVE = 0x2b4a7a;
const ACTUATOR = 0xc8a020;
const WHEEL = 0xc0392b;
const COVER = 0x3a3f44;
const GRATING = 0x4a4f55;

/** Ladders in the chambers, for the player's climbing (SiteWorld.findTree): axis, foot, height to the top, the climbing side and the way out at the top. */
export interface Ladder {
  x: number;
  z: number;
  y: number;
  r: number;
  top: number;
  kind: number;
  ang: number;
  exit: { x: number; y: number; z: number };
}
export const LADDERS: Ladder[] = [];

/** Inside sizes (along the pipe, across), wall thickness. */
export function chamberSize(kind: ChamberKind): { L: number; W: number; T: number } {
  if (kind === 'av') return { L: 0.9, W: 0.9, T: 0.2 };
  if (kind === 'fm') return { L: 3.4, W: 2.0, T: 0.2 };
  if (kind === 'wo') return { L: 2.2, W: 2.0, T: 0.2 };
  return { L: 2.5, W: 2.0, T: 0.2 };
}

/** Raft top under a pipe of radius r whose axis is at y. */
export function chamberFloor(kind: ChamberKind, y: number, r: number): number {
  return kind === 'av' ? y + r + 0.35 : y - r - 0.55;
}

/**
 * Cut the ground for a chamber: the drawn ground over its outside footprint, the ground collider lowered over a larger one
 * (2.9 m round it, so no 2 m collider triangle crosses its inside). groundRing() then lays a walkable skin back over that ring.
 */
export function digChamber(t: SiteTerrain, x: number, z: number, yaw: number, kind: ChamberKind, floor: number): void {
  const { L, W, T } = chamberSize(kind);
  const Lo = L + 2 * T;
  const Wo = W + 2 * T;
  t.dig({ x, z, yaw, w: Lo, d: Wo }, floor - 0.5, { x, z, yaw, w: Lo + 5.8, d: Wo + 5.8 });
}

/** Walkable skin on the real ground round a chamber (over the ring where the collider was lowered), as a triangle mesh. */
export function groundRing(physics: PhysicsWorld, body: ReturnType<PhysicsWorld['world']['createRigidBody']>, t: SiteTerrain, f: THREE.Matrix4, kind: ChamberKind): void {
  const { L, W, T } = chamberSize(kind);
  const hx = (L + 2 * T) / 2;
  const hz = (W + 2 * T) / 2;
  const M = 5.2; // 2.9 lowered + 2.0 for the sloping triangles + a little
  const step = 0.5;
  const nx = Math.ceil((2 * (hx + M)) / step);
  const nz = Math.ceil((2 * (hz + M)) / step);
  const verts: number[] = [];
  const idx: number[] = [];
  const v = new THREE.Vector3();
  for (let j = 0; j <= nz; j++) {
    for (let i = 0; i <= nx; i++) {
      v.set(-hx - M + (i * 2 * (hx + M)) / nx, 0, -hz - M + (j * 2 * (hz + M)) / nz).applyMatrix4(f);
      verts.push(v.x, t.surfaceAt(v.x, v.z) + 0.01, v.z);
    }
  }
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const cx = -hx - M + ((i + 0.5) * 2 * (hx + M)) / nx;
      const cz = -hz - M + ((j + 0.5) * 2 * (hz + M)) / nz;
      if (Math.abs(cx) < hx - 0.05 && Math.abs(cz) < hz - 0.05) continue; // the roof slab covers the chamber itself
      const a = j * (nx + 1) + i;
      idx.push(a, a + nx + 1, a + 1, a + 1, a + nx + 1, a + nx + 2);
    }
  }
  const R = physics.RAPIER;
  physics.world.createCollider(R.ColliderDesc.trimesh(new Float32Array(verts), new Uint32Array(idx)), body);
}

/**
 * The chamber and everything in it. `top` = roof slab top (road level), `y` = pipe axis level, `r` = pipe radius.
 * Returns the point on the cover / at the valve for the plant control.
 */
export function buildChamber(B: Batch, f: THREE.Matrix4, kind: ChamberKind, top: number, y: number, r: number): THREE.Vector3 {
  const { L, W, T } = chamberSize(kind);
  const floor = chamberFloor(kind, y, r);
  const at = (x: number, yy: number, z: number) => new THREE.Vector3(x, yy, z).applyMatrix4(f);
  const rod = (a: THREE.Vector3, b: THREE.Vector3, rr: number, color: number, seg = 16) => {
    const d = new THREE.Vector3().subVectors(b, a);
    const len = d.length();
    if (len < 1e-3) return;
    const g = new THREE.CylinderGeometry(rr, rr, len, seg);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
    g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    B.mesh(g, color);
  };
  /** a ring (flange / valve body) on the pipe, along X at x, radius rr, width w */
  const ringX = (x: number, rr: number, w: number, color: number) => rod(at(x - w / 2, y, 0), at(x + w / 2, y, 0), rr, color, 16);
  const wheel = (x: number, yy: number, z: number, rr: number, flat = true) => {
    const g = new THREE.TorusGeometry(rr, rr * 0.11, 10, 16);
    if (!flat) g.rotateY(Math.PI / 2);
    else g.rotateX(Math.PI / 2);
    g.translate(x, yy, z).applyMatrix4(f);
    B.mesh(g, WHEEL);
  };
  const hx = L / 2;
  const hz = W / 2;
  const roof = kind === 'av' ? 0.2 : 0.3;
  const under = top - roof;

  // ---- shell: blinding, raft, walls (epoxy inside), roof slab with the access opening
  if (kind === 'av') {
    // type 1: the chamber stands on compacted aggregate over the main (no raft); the DN150 riser comes up through it
    B.box(f, 0, y + r, 0, L + 2 * T + 1.0, floor - (y + r), W + 2 * T + 1.0, 0x8a8170, false);
    B.box(f, 0, floor - 0.2, 0, L + 2 * T, 0.2, W + 2 * T, RCC_DARK);
  } else {
    B.box(f, 0, floor - 0.375, 0, L + 2 * T + 0.4, 0.075, W + 2 * T + 0.4, RCC_DARK, false);
    B.box(f, 0, floor - 0.3, 0, L + 2 * T + 0.4, 0.3, W + 2 * T + 0.4, RCC_DARK);
  }
  for (const s of [-1, 1]) {
    B.box(f, 0, floor, s * (hz + T / 2), L + 2 * T, under - floor, T, RCC);
    B.box(f, s * (hx + T / 2), floor, 0, T, under - floor, W, RCC);
  }
  // roof: around an opening (enterable shells: 0.9 x 0.9 at the -X end over the ladder; air valve: the 600 clear opening, gratings)
  const ox0 = kind === 'av' ? -0.3 : -hx;
  const ox1 = kind === 'av' ? 0.3 : -hx + 0.9;
  const oz0 = kind === 'av' ? -0.3 : -hz;
  const oz1 = kind === 'av' ? 0.3 : -hz + 0.9;
  const RX0 = -hx - T;
  const RX1 = hx + T;
  const RZ0 = -hz - T;
  const RZ1 = hz + T;
  const slab = (x0: number, x1: number, z0: number, z1: number) => {
    if (x1 - x0 > 0.01 && z1 - z0 > 0.01) B.box(f, (x0 + x1) / 2, under, (z0 + z1) / 2, x1 - x0, roof, z1 - z0, RCC);
  };
  slab(RX0, ox0, RZ0, RZ1);
  slab(ox1, RX1, RZ0, RZ1);
  slab(ox0, ox1, RZ0, oz0);
  slab(ox0, ox1, oz1, RZ1);
  // steel frame round the opening (detail X: angle iron in the wall, neoprene seal)
  for (const [x0, x1, z0, z1] of [[ox0, ox1, oz0 - 0.05, oz0], [ox0, ox1, oz1, oz1 + 0.05], [ox0 - 0.05, ox0, oz0, oz1], [ox1, ox1 + 0.05, oz0, oz1]]) {
    B.box(f, (x0 + x1) / 2, top - 0.01, (z0 + z1) / 2, x1 - x0, 0.02, z1 - z0, COVER, false);
  }
  if (kind === 'av') {
    // ventilated DI cover: an open grid you can stand on and look through
    B.collider(f, 0, top - 0.04, 0, 0.6, 0.04, 0.6);
    for (let u = -0.27; u <= 0.27; u += 0.09) {
      B.box(f, u, top - 0.04, 0, 0.02, 0.04, 0.6, COVER, false);
      B.box(f, 0, top - 0.04, u, 0.6, 0.04, 0.02, COVER, false);
    }
  } else {
    // the chequer plate covers lifted off and laid on the slab beside the opening
    B.box(f, (ox0 + ox1) / 2, top, oz1 + 0.15 + 0.45, ox1 - ox0, 0.02, 0.9, COVER, false);
    // SS ladder steps of the drawing (detail Y: U bars 400 wide, 300 apart) on the end wall under the opening, down to the floor.
    // They are climbable: walk up to them and press Space (W / S down and up, at the top W takes you out onto the road).
    const lz = (oz0 + oz1) / 2;
    for (let yy = under - 0.3; yy > floor + 0.2; yy -= 0.3) {
      B.box(f, -hx + 0.08, yy, lz - 0.2, 0.16, 0.025, 0.025, SS, false);
      B.box(f, -hx + 0.08, yy, lz + 0.2, 0.16, 0.025, 0.025, SS, false);
      B.box(f, -hx + 0.155, yy, lz, 0.025, 0.025, 0.425, SS, false);
    }
    // grab bars over the opening edge to hold on when stepping in
    for (const dz of [-0.25, 0.25]) {
      rod(at(-hx - 0.1, top, lz + dz), at(-hx - 0.1, top + 0.9, lz + dz), 0.02, SS, 8);
      rod(at(-hx - 0.1, top + 0.9, lz + dz), at(-hx + 0.12, top + 0.9, lz + dz), 0.02, SS, 8);
      rod(at(-hx + 0.12, top + 0.9, lz + dz), at(-hx + 0.12, under - 0.3, lz + dz), 0.02, SS, 8);
    }
    const axis = at(-hx + 0.2, floor, lz);
    const out = at(-hx + 1, 0, lz).sub(at(-hx, 0, lz));
    const exit = at(-hx - T - 0.55, top, lz);
    LADDERS.push({ x: axis.x, z: axis.z, y: floor, r: 0.05, top: top - floor, kind: -1, ang: Math.atan2(out.x, out.z), exit: { x: exit.x, y: top + 0.02, z: exit.z } });
    // drain pit 400 x 400 x 300 in the far corner, with its grating
    B.box(f, hx - 0.25, floor + 0.005, hz - 0.25, 0.4, 0.01, 0.4, 0x2a2d30, false);
    // cable entry sleeve (to the actuator) high in the +Z wall
    rod(at(0.6, under - 0.25, hz - 0.02), at(0.6, under - 0.25, hz + T + 0.02), 0.06, 0x2f3438, 12);
  }

  // ---- the pipe through the walls: puddle flanges in the walls
  if (kind !== 'av') {
    for (const s of [-1, 1]) {
      ringX(s * (hx + T / 2), r + 0.12, 0.04, VALVE);
      ringX(s * (hx - 0.05), r + 0.06, 0.06, VALVE);
    }
  }
  // the fittings
  const supports = (xs: number[]) => {
    for (const x of xs) B.box(f, x, floor, 0, 0.35, y - r - floor + 0.05, Math.max(0.45, 1.6 * r), RCC);
  };
  let key = at(0, top + 0.2, 0);
  if (kind === 'bfv') {
    // flange adapters (D) at both walls, motorised butterfly valve (A), dismantling joint (B)
    for (const x of [-hx + 0.25, hx - 0.25]) {
      ringX(x, r + 0.07, 0.18, 0x51606e);
      ringX(x - 0.1, r + 0.11, 0.035, VALVE);
    }
    const vx = -0.3;
    ringX(vx, r + 0.1, 0.22, VALVE);
    for (const d of [-0.13, 0.13]) ringX(vx + d, r + 0.14, 0.04, VALVE);
    B.box(f, vx, y + r + 0.05, 0, 0.36, 0.3, 0.3, VALVE, false); // gearbox
    B.box(f, vx, y + r + 0.35, 0, 0.42, 0.36, 0.42, ACTUATOR, false); // electrical actuator
    rod(at(vx, y + r + 0.53, 0.21), at(vx, y + r + 0.53, 0.55), 0.11, ACTUATOR, 16); // its motor
    wheel(vx - 0.21 - 0.04, y + r + 0.53, 0, 0.16, false); // the hand wheel for emergency use
    B.box(f, vx + 0.22, y + r + 0.47, 0, 0.02, 0.14, 0.12, 0x2b3a4a, false); // local position indicator
    const dj = 0.55;
    ringX(dj, r + 0.05, 0.4, 0x51606e);
    for (const d of [-0.2, 0.2]) ringX(dj + d, r + 0.12, 0.04, VALVE);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      rod(at(dj - 0.24, y + Math.sin(a) * (r + 0.09), Math.cos(a) * (r + 0.09)), at(dj + 0.24, y + Math.sin(a) * (r + 0.09), Math.cos(a) * (r + 0.09)), 0.015, SS, 6);
    }
    // tappings for pressure measurement, both sides of the valve, with gauges
    for (const x of [-0.9, 1.05]) {
      rod(at(x, y + r, 0), at(x, y + r + 0.3, 0), 0.015, SS, 6);
      const g = new THREE.CylinderGeometry(0.06, 0.06, 0.03, 12);
      g.rotateZ(Math.PI / 2);
      g.translate(x, y + r + 0.36, 0).applyMatrix4(f);
      B.mesh(g, 0xeeeeee);
    }
    supports([-0.95, 1.1]);
    key = at(vx, top + 0.2, 0);
  } else if (kind === 'wo') {
    // tee down off the main, DN200 branch to the +Z wall with its gate valve, spindle up to under the opening's side
    const by = y - r - 0.25;
    ringX(0.3, r + 0.08, 0.35, VALVE);
    rod(at(0.3, y - r + 0.05, 0), at(0.3, by, 0), 0.11, VALVE, 14);
    rod(at(0.3, by, 0), at(0.3, by, hz + T + 0.3), 0.11, VALVE, 14);
    const gz = hz - 0.55;
    rod(at(0.3, by, gz - 0.12), at(0.3, by, gz + 0.12), 0.17, VALVE, 18);
    B.box(f, 0.3, by, gz, 0.22, 0.55, 0.2, VALVE, false); // bonnet
    rod(at(0.3, by + 0.55, gz), at(0.3, under - 0.3, gz), 0.025, SS, 6);
    wheel(0.3, under - 0.3, gz, 0.18);
    supports([-0.5, 0.95]);
    key = at(0.3, top + 0.2, gz);
  } else if (kind === 'gv') {
    // sluice (gate) valve: body, bonnet, rising stem, hand wheel; dismantling joint
    rod(at(-0.15, y, 0), at(0.15, y, 0), r + 0.12, VALVE, 16);
    B.box(f, 0, y, 0, 0.3, r * 2.6, r * 1.6, VALVE, false);
    rod(at(0, y + r * 2.6, 0), at(0, y + r * 2.6 + 0.5, 0), 0.03, SS, 8);
    wheel(0, y + r * 2.6 + 0.5, 0, 0.25);
    ringX(0.6, r + 0.05, 0.35, 0x51606e);
    supports([-0.8, 0.9]);
  } else if (kind === 'fm') {
    // electro-magnetic flow meter between two butterfly valves, converter on top, dismantling joint
    ringX(0, r + 0.08, 0.6, 0x51606e);
    for (const d of [-0.3, 0.3]) ringX(d, r + 0.13, 0.04, VALVE);
    B.box(f, 0, y + r + 0.08, 0, 0.24, 0.22, 0.2, 0xdddddd, false);
    B.box(f, 0, y + r + 0.17, 0.101, 0.14, 0.08, 0.005, 0x2b3a4a, false); // display
    for (const x of [-1.1, 1.1]) {
      ringX(x, r + 0.1, 0.2, VALVE);
      B.box(f, x, y + r + 0.05, 0, 0.3, 0.25, 0.3, VALVE, false);
      rod(at(x, y + r + 0.3, 0), at(x, y + r + 0.55, 0), 0.02, SS, 6);
      wheel(x, y + r + 0.55, 0, 0.18);
    }
    ringX(0.6, r + 0.05, 0.3, 0x51606e);
    supports([-0.6, 0.65, 1.45]);
  } else {
    // air valve (type 1): DN150 flanged riser off the crown, concentric taper, gate valve with bevel gearbox, double orifice valve
    rod(at(0, y + r - 0.02, 0), at(0, floor + 0.15, 0), 0.085, VALVE, 14);
    rod(at(0, floor + 0.12, 0), at(0, floor + 0.18, 0), 0.14, VALVE, 18);
    rod(at(0, floor + 0.18, 0), at(0, floor + 0.32, 0), 0.07, VALVE, 14); // taper
    rod(at(0, floor + 0.32, 0), at(0, floor + 0.55, 0), 0.1, VALVE, 16); // gate valve body
    B.box(f, 0.12, floor + 0.38, 0, 0.12, 0.12, 0.12, VALVE, false); // bevel gearbox
    rod(at(0.18, floor + 0.44, 0), at(0.3, floor + 0.44, 0), 0.015, SS, 6);
    rod(at(0, floor + 0.55, 0), at(0, floor + 0.62, 0), 0.12, VALVE, 16);
    const g = new THREE.SphereGeometry(0.13, 18, 12);
    g.translate(0, floor + 0.74, 0).applyMatrix4(f);
    B.mesh(g, VALVE);
    rod(at(0, floor + 0.85, 0), at(0, floor + 0.95, 0), 0.05, SS, 10);
    key = at(0, top + 0.2, 0);
  }
  return key;
}

/** Chambers of the WTP layout (wtp.json structures) drawn as walk-in valve chambers on a DN400 main, 1.0 m cover. */
export const PLAN_CHAMBERS: Record<string, ChamberKind> = { 'fm-chamber': 'fm', 'valve-chamber': 'gv' };
const PLAN_R = 0.21;
const planPipeY = (pad: number) => pad - 1.0 - PLAN_R;

interface PlanBox {
  id: string;
  x: number;
  z: number;
  yaw: number;
}

/** In SiteEngine.create (before the ground collider is made): cut the ground for them. Returns their ids (for plan.detailed). */
export function digPlanChambers(structures: PlanBox[], pad: number, t: SiteTerrain): string[] {
  const ids: string[] = [];
  for (const s of structures) {
    const kind = PLAN_CHAMBERS[s.id];
    if (!kind) continue;
    digChamber(t, s.x, s.z, s.yaw, kind, chamberFloor(kind, planPipeY(pad), PLAN_R));
    ids.push(s.id);
  }
  return ids;
}

/** Build them (with the pipe stubs through the walls) and their ground skins. */
export function buildPlanChambers(structures: PlanBox[], pad: number, t: SiteTerrain, physics: PhysicsWorld, root: THREE.Object3D): void {
  const body = physics.world.createRigidBody(physics.RAPIER.RigidBodyDesc.fixed());
  const B = new Batch(physics, body);
  for (const s of structures) {
    const kind = PLAN_CHAMBERS[s.id];
    if (!kind) continue;
    const f = new THREE.Matrix4().compose(new THREE.Vector3(s.x, 0, s.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), s.yaw), new THREE.Vector3(1, 1, 1));
    const y = planPipeY(pad);
    buildChamber(B, f, kind, t.surfaceAt(s.x, s.z) + 0.03, y, PLAN_R);
    const { L, T } = chamberSize(kind);
    const g = new THREE.CylinderGeometry(PLAN_R, PLAN_R, L + 2 * T + 3.0, 24).rotateZ(Math.PI / 2).translate(0, y, 0).applyMatrix4(f);
    B.mesh(g, 0x3f6d9a);
    groundRing(physics, body, t, f, kind);
  }
  B.finish(root);
}
