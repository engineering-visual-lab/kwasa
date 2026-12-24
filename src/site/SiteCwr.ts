import * as THREE from 'three';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { SiteTerrain } from './SiteTerrain';
import type { SiteLights } from './SiteLights';
import { Batch } from './SiteIntake';
import { bentPipe } from './pipeGeo';
import type { SiteWtp, WtpPlan } from './SiteWtp';

/**
 * Clear water reservoir 5000 m3 of the Afil Gate WTP (package 7: KWSP2-AFIL-CWR-A-01 plan / roof plan / stair p94, S-01 plan
 * p95, S-04 section 1-1 p96, S-05 section 2-2 p97; site place from the general layout KWSP2-AWTP-G-01 p93, 1:800).
 *
 * 46.5 x 25.0 m outside, partly buried: base 350 (top +1.00), outer walls 450, roof 250 (top GL + 1.25 = +7.75) with a 300
 * parapet, ventilation shafts and manholes; inside 6.5 m, HWL 6.2 m over the floor (+7.20). Two cells (the 450 middle wall at
 * the expansion joint), each with three 250 baffle walls that stop 5.4 m short of the long wall in turn, so the water winds
 * through the cells to the suction sump (1.7 m deeper, 2.5 m wide) in front of the pump room. Pump room 7.8 x 11.4 m inside, on
 * the road side in the middle of the long wall: floor 6.0 m under the ground (+0.50), RCC walls to the reservoir roof, brick
 * walls with columns up to GL + 4.0, roof slab; the entrance door from the road, a landing (1850) and the stair (5800) down.
 * Stair type 1 from the ground to the reservoir roof at the far end.
 *
 * Frame: origin at the centre on the ground plane y = 0, local x across (+x towards the road / IPR), local z along the WTP strip
 * (+z towards the gate). U (x-ray) shows through the roof slab: the cells, the baffles and the water.
 */
const RCC = 0xb7b3a9;
const ROOF = 0xb7b3aa; // own mesh: see-through with U
const BRICK = 0xe0d8c8;
const DARK = 0x4a4f55;
const STEEL = 0xb9bec4;
const GLASS = 0x355a70;

const HX = 12.5; // half outer width (25.0)
const HZ = 23.25; // half outer length (46.5)
const T = 0.45; // outer wall
const BASE = [0.65, 1.0] as const; // base slab bottom / top (reservoir floor)
const ROOF_Y = [7.5, 7.75] as const;
export const CWR_FLOOR = 1.0;
export const CWR_HWL = 7.2;
// pump room (inside): x 4.325 .. 12.125, z -5.7 .. 5.7, floor +0.50
const PX0 = 4.325;
const PX1 = 12.05;
const PZ = 5.7;
const PFLOOR = 0.5;
const PROOF = 10.5; // GL 6.5 + 4.0

// electrical, transformer & generator room (KWSP2-AFIL-ELEC-A-01 p121, door / window schedule p122; lighting p116): 12.3 x 4.1 m
// against the -z end wall of the reservoir (general layout p93), grid 1 (control room) inside, grid 4 (generator) on the road side
const EX0 = -5.2; // outside face at grid 1
const EZ1 = -HZ; // the reservoir wall is the back (A) wall
const EZ0 = -HZ - 4.4; // outside face of the B wall
const ELEC_LEN = 9.85; // electrical control room + transformer room (outside, grid 1 .. 3)
// generator room, its own building beside the electrical one (W-06 p59): 6.4 x 6.9 outside
const GX0 = -12.9;
const GX1 = -6.5;
const GZ1 = -HZ - 0.3;
const GZ0 = GZ1 - 6.9;
const EF = 6.5 + 0.45; // floor
const ER = 6.5 + 3.55; // ceiling (slab soffit)

export interface CwrAt {
  x: number;
  z: number;
  yaw: number;
}

/**
 * Place from the general layout (W-07 p93), moved 4.6 m along the strip to the latest facilities layout (W-06 p59, Nov 2026):
 * from the IPR centre 104.3 m across the strip and 42.95 m along it, the IPR's yaw.
 */
export function cwrPlace(plan: WtpPlan): CwrAt | undefined {
  const w = plan.ipr?.water;
  if (!w) return undefined;
  const lx = -104.3;
  const lz = 42.95;
  const c = Math.cos(w.yaw);
  const s = Math.sin(w.yaw);
  return { x: w.x + lx * c + lz * s, z: w.z - lx * s + lz * c, yaw: w.yaw };
}

/** The ground is cut over the reservoir down to its floor (the walls and the roof slab are the structure). */
export function shapeCwrGround(t: SiteTerrain, at: CwrAt): void {
  t.dig({ x: at.x, z: at.z, yaw: at.yaw, w: 2 * HX - 0.2, d: 2 * HZ - 0.2 }, BASE[0]);
  // the river level is above the reservoir floor and the pump room floor: no river water shows inside
  t.dry.push({ x: at.x, z: at.z, yaw: at.yaw, w: 2 * HX + 1, d: 2 * HZ + 1 });
}

export class SiteCwr {
  readonly root = new THREE.Group();
  private B: Batch;
  private f: THREE.Matrix4;
  private water: THREE.Mesh;
  readonly frame: THREE.Matrix4;
  /** pumps and valves for the plant control (world positions) and their visual hooks */
  readonly parts: { tag: string; name: string; kind: 'pump' | 'valve' | 'breaker' | 'genset'; at: THREE.Vector3; on: boolean; auto: boolean; area?: 'Power' }[] = [];
  readonly hooks: Record<string, (f: number, dt: number) => void> = {};

  constructor(
    readonly at: CwrAt,
    physics: PhysicsWorld,
    site: SiteWtp,
    /** the DN850 outlet of the filter block (site coordinates, pipe centre): the clear water main starts there */
    private wtpOutlet?: THREE.Vector3,
  ) {
    this.root.name = 'cwr';
    this.B = new Batch(physics, physics.world.createRigidBody(physics.RAPIER.RigidBodyDesc.fixed()));
    this.f = new THREE.Matrix4().compose(new THREE.Vector3(at.x, 0, at.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), at.yaw), new THREE.Vector3(1, 1, 1));
    this.frame = this.f;
    this.reservoir();
    this.roof();
    this.pumpRoom();
    this.stair1();
    this.pumps();
    this.yard();
    this.elecRoom();
    this.genRoom();
    this.B.finish(this.root);
    this.root.add(this.smoke);
    // the ROOF mesh is see-through with U
    this.root.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshLambertMaterial | undefined;
      if (m && m.color && m.color.getHex() === ROOF) m.userData.ground = true;
    });
    this.water = this.buildWater();
    this.root.add(this.water);
    const c = new THREE.Vector3(0, 0, 0).applyMatrix4(this.f);
    site.label('Clear water reservoir 5000 m³', c.x, ROOF_Y[1] + 4, c.z);
    const p = new THREE.Vector3((PX0 + PX1) / 2, 0, 0).applyMatrix4(this.f);
    site.label('Distribution pump house', p.x, PROOF + 2.5, p.z);
    const e = new THREE.Vector3(EX0 + 3.5, 0, EZ1 - 2.2).applyMatrix4(this.f);
    site.label('Electrical control room', e.x, ER + 2.0, e.z);
    const t = new THREE.Vector3(EX0 + ELEC_LEN - 1.3, 0, EZ1 - 2.2).applyMatrix4(this.f);
    site.label('Transformer room', t.x, ER + 3.2, t.z);
    const g = new THREE.Vector3((GX0 + GX1) / 2, 0, (GZ0 + GZ1) / 2).applyMatrix4(this.f);
    site.label('Generator room', g.x, ER + 2.6, g.z);
  }

  /** box from (x0, y0, z0) to (x1, y1, z1) in the frame */
  private box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, color: number, solid = true): void {
    this.B.box(this.f, (x0 + x1) / 2, y0, (z0 + z1) / 2, x1 - x0, y1 - y0, z1 - z0, color, solid);
  }

  // ------------------------------------------------------------------ cells, baffles, sump (S-01, S-04, S-05)
  private reservoir(): void {
    const [b0, b1] = BASE;
    const top = ROOF_Y[0];
    const IX = HX - T; // inner faces x
    const IZ = HZ - T;
    // base slab (the pump room area is lower, see pumpRoom) and the suction sump
    this.box(-HX, b0, -HZ, PX0 - 0.3, b1, HZ, RCC);
    this.box(PX0 - 0.3, b0, -HZ, HX, b1, -PZ - 0.25, RCC);
    this.box(PX0 - 0.3, b0, PZ + 0.25, HX, b1, HZ, RCC);
    // sump: x 0.525 .. 4.025 (1000 slope + 2500 flat), 1.7 m deeper, in front of the pump room
    const SD = b1 - 1.7;
    this.box(1.525, SD - 0.35, -PZ, PX0 - 0.3, SD, PZ, RCC);
    this.box(0.525, b0, -PZ, 1.525, b1 - 0.85, PZ, RCC); // the slope as a step
    // carve: the floor over the sump is left out by splitting the base slab there
    // outer walls
    this.box(-HX, b1, -HZ, -IX, top, HZ, RCC);
    this.box(IX, b1, -HZ, HX, top, -PZ - 0.25, RCC);
    this.box(IX, b1, PZ + 0.25, HX, top, HZ, RCC);
    this.box(-IX, b1, -HZ, IX, top, -IZ, RCC);
    this.box(-IX, b1, IZ, IX, top, HZ, RCC);
    // baffles (250): centres +-5.825 (the pump room end walls carry on), +-11.525, +-17.225; the gap of 5.4 m on alternate sides
    const gapLow = -IX + 5.4; // wall from here to the +x side (gap at the -x long wall)
    for (const sg of [-1, 1]) {
      this.box(gapLow, b1, sg * 17.225 - 0.125, IX, top, sg * 17.225 + 0.125, RCC);
      this.box(-IX, b1, sg * 11.525 - 0.125, IX - 5.4, top, sg * 11.525 + 0.125, RCC);
      this.box(gapLow, b1, sg * 5.825 - 0.125, PX0 - 0.3, top, sg * 5.825 + 0.125, RCC);
    }
    // middle wall at the expansion joint (450), from the -x wall to the sump
    this.box(-IX, b1, -0.225, 0.525, top, 0.225, RCC);
    // columns under the roof beams B1 in the long cells (300 x 300 every ~5.5 m along the middle line)
    for (const z of [-20.4, -14.4, -8.7, 8.7, 14.4, 20.4]) this.box(-3.0, b1, z - 0.15, -2.7, top, z + 0.15, RCC);
  }

  // ------------------------------------------------------------------ roof (A-01 roof plan, parapet detail)
  private roof(): void {
    const [r0, r1] = ROOF_Y;
    // slab over all but the pump room
    this.box(-HX, r0, -HZ, PX0 - 0.3, r1, HZ, ROOF);
    this.box(PX0 - 0.3, r0, -HZ, HX, r1, -PZ - 0.3, ROOF);
    this.box(PX0 - 0.3, r0, PZ + 0.3, HX, r1, HZ, ROOF);
    // lime terracing / protecting concrete (a thin darker top) and the parapet 150 x 300 all round
    const P = 0.15;
    this.box(-HX, r1, -HZ, -HX + P, r1 + 0.3, HZ, RCC);
    this.box(HX - P, r1, -HZ, HX, r1 + 0.3, -PZ - 0.3, RCC);
    this.box(HX - P, r1, PZ + 0.3, HX, r1 + 0.3, HZ, RCC);
    this.box(-HX, r1, -HZ, HX, r1 + 0.3, -HZ + P, RCC);
    this.box(-HX, r1, HZ - P, HX, r1 + 0.3, HZ, RCC);
    // ventilation shafts (VS) at the corners and the middle of the -x side; manholes (MH) with covers
    const vs = [
      [-HX + 0.9, -HZ + 0.9],
      [HX - 0.9, -HZ + 0.9],
      [-HX + 0.9, HZ - 0.9],
      [HX - 0.9, HZ - 0.9],
      [-HX + 0.9, -8.5],
      [HX - 0.9, 8.5],
    ];
    for (const [x, z] of vs) {
      this.box(x - 0.35, r1, z - 0.35, x + 0.35, r1 + 0.9, z + 0.35, RCC);
      this.box(x - 0.5, r1 + 0.9, z - 0.5, x + 0.5, r1 + 1.0, z + 0.5, RCC, false); // cap
      this.box(x - 0.36, r1 + 0.6, z - 0.36, x + 0.36, r1 + 0.85, z + 0.36, DARK, false); // mesh opening
    }
    for (const [x, z] of [
      [HX - 1.2, -8.5],
      [-HX + 1.2, 8.5],
    ])
      this.box(x - 0.45, r1, z - 0.45, x + 0.45, r1 + 0.05, z + 0.45, 0x3d4247);
    // roof drains (uPVC Ø150) down the outer wall at the corners
    for (const [x, z] of [
      [-HX - 0.1, -HZ + 0.4],
      [HX + 0.1, HZ - 0.4],
    ]) {
      const g = new THREE.CylinderGeometry(0.075, 0.075, r1 - 6.5, 16);
      g.translate(x, (r1 + 6.5) / 2, z);
      this.B.mesh(g.applyMatrix4(this.f), 0xdedede);
    }
  }

  // ------------------------------------------------------------------ pump room (S-05 section 2-2, p100 / p101)
  private pumpRoom(): void {
    const GL = 6.5;
    // floor slab, RCC walls to the reservoir roof (the partition to the sump, the ends, the road side)
    this.box(PX0 - 0.3, PFLOOR - 0.35, -PZ - 0.25, HX, PFLOOR, PZ + 0.25, RCC);
    this.box(PX0 - 0.3, PFLOOR, -PZ - 0.25, PX0, ROOF_Y[1], PZ + 0.25, RCC); // partition (300)
    for (const sg of [-1, 1]) this.box(PX0, PFLOOR, sg > 0 ? PZ : -PZ - 0.25, HX, ROOF_Y[1], sg > 0 ? PZ + 0.25 : -PZ, RCC);
    // road-side wall with the entrance door (1.2 x 2.1) at GL over the landing
    const DZ0 = 3.0;
    const DZ1 = 4.2;
    this.box(PX1, PFLOOR, -PZ, HX, GL, PZ, RCC);
    this.box(PX1, GL, -PZ, HX, ROOF_Y[1], DZ0, RCC);
    this.box(PX1, GL, DZ1, HX, ROOF_Y[1], PZ, RCC);
    // (the door head is at GL + 2.1, over the reservoir roof level: the lintel is in the brick wall above, see brick())
    this.entrance(GL, DZ0, DZ1);
    // superstructure: columns C1 (300) and brick walls from the reservoir roof up to GL + 4.0, windows, roof slab and parapet
    const r1 = ROOF_Y[1];
    for (const x of [PX0 - 0.3, HX - 0.3]) for (const z of [-PZ - 0.25, -0.15, PZ - 0.05]) this.box(x, r1, z, x + 0.3, PROOF, z + 0.3, RCC);
    const brick = (x0: number, z0: number, x1: number, z1: number, alongZ: boolean, door?: [number, number, number]) => {
      // with two windows 1.2 x 1.0 (sill 1.0 over the reservoir roof); `door` = [u0, u1, head]: an opening from the reservoir
      // roof level up to the door head with an RCC lintel (250) over it, and no window over the door
      const L = alongZ ? z1 - z0 : x1 - x0;
      const a0 = alongZ ? z0 : x0;
      type Gap = { u0: number; u1: number; win: boolean };
      const gaps: Gap[] = [a0 + L * 0.25, a0 + L * 0.75].map((w) => ({ u0: w - 0.6, u1: w + 0.6, win: true }));
      if (door) {
        for (let i = gaps.length - 1; i >= 0; i--) if (gaps[i].u1 > door[0] - 0.4 && gaps[i].u0 < door[1] + 0.4) gaps.splice(i, 1);
        gaps.push({ u0: door[0], u1: door[1], win: false });
        gaps.sort((p, q) => p.u0 - q.u0);
      }
      const p = (u0: number, u1: number, y0: number, y1: number, c = BRICK) =>
        alongZ ? this.box(x0, y0, u0, x1, y1, u1, c) : this.box(u0, y0, z0, u1, y1, z1, c);
      let a = a0;
      for (const gp of gaps) {
        p(a, gp.u0, r1, PROOF);
        if (gp.win) {
          p(gp.u0, gp.u1, r1, r1 + 1.0);
          p(gp.u0, gp.u1, r1 + 2.0, PROOF);
          const g = alongZ ? [x0 + 0.1, r1 + 1.0, gp.u0, x1 - 0.1, r1 + 2.0, gp.u1] : [gp.u0, r1 + 1.0, z0 + 0.1, gp.u1, r1 + 2.0, z1 - 0.1];
          this.box(g[0], g[1], g[2], g[3], g[4], g[5], GLASS, true);
        } else {
          const head = door![2];
          p(gp.u0 - 0.15, gp.u1 + 0.15, head, head + 0.25, RCC); // lintel, 150 bearing each side
          p(gp.u0, gp.u1, head + 0.25, PROOF);
        }
        a = gp.u1;
      }
      p(a, alongZ ? z1 : x1, r1, PROOF);
    };
    brick(PX0 - 0.3, -PZ, PX0 - 0.05, PZ, true);
    // road side: the entrance door goes up through the reservoir roof level (GL + 2.1 = +8.60 > +7.75), so the brick wall is open over it
    brick(HX - 0.25, -PZ, HX, PZ, true, [DZ0, DZ1, GL + 2.1]);
    brick(PX0 - 0.3, -PZ - 0.25, HX, -PZ, false);
    brick(PX0 - 0.3, PZ, HX, PZ + 0.25, false);
    this.box(PX0 - 0.45, PROOF, -PZ - 0.4, HX + 0.15, PROOF + 0.15, PZ + 0.4, ROOF);
    this.box(PX0 - 0.45, PROOF + 0.15, -PZ - 0.4, HX + 0.15, PROOF + 0.75, -PZ - 0.28, RCC);
    this.box(PX0 - 0.45, PROOF + 0.15, PZ + 0.28, HX + 0.15, PROOF + 0.75, PZ + 0.4, RCC);
    this.box(PX0 - 0.45, PROOF + 0.15, -PZ - 0.4, PX0 - 0.33, PROOF + 0.75, PZ + 0.4, RCC);
    this.box(HX + 0.03, PROOF + 0.15, -PZ - 0.4, HX + 0.15, PROOF + 0.75, PZ + 0.4, RCC);
    // landing at GL inside the door (1850), the stair (5800) down to the floor along -x, railings
    const LX0 = PX1 - 1.85;
    this.box(LX0, GL - 0.2, DZ0 - 0.5, PX1, GL, PZ, RCC);
    const n = 24;
    const run = LX0 - (PX0 + 0.2);
    const SZ0 = DZ0 - 0.5 + 0.1;
    const SZ1 = SZ0 + 1.2;
    for (let i = 0; i < n; i++) {
      const y = GL - ((i + 1) * (GL - PFLOOR)) / n;
      const x1 = LX0 - (i * run) / n;
      this.box(x1 - run / n, Math.max(PFLOOR, y - 0.2), SZ0, x1, y, SZ1, RCC);
    }
    // the stair side rail (GI pipe) and the landing rail over the drop
    const rail = (a: THREE.Vector3, b: THREE.Vector3) => {
      const d = b.clone().sub(a);
      const g = new THREE.CylinderGeometry(0.025, 0.025, d.length(), 12);
      g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
      g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
      this.B.mesh(g.applyMatrix4(this.f), STEEL);
    };
    rail(new THREE.Vector3(LX0, GL + 1.0, SZ0 - 0.05), new THREE.Vector3(PX0 + 0.2, PFLOOR + 1.0, SZ0 - 0.05));
    rail(new THREE.Vector3(LX0, GL + 1.0, SZ0 - 0.05), new THREE.Vector3(LX0, GL + 1.0, PZ - 0.05));
    this.B.collider(this.f, LX0 - 0.03, GL, (SZ1 + PZ) / 2, 0.06, 1.0, PZ - SZ1);
    rail(new THREE.Vector3(LX0, GL + 1.0, SZ1 + 0.02), new THREE.Vector3(LX0, GL + 1.0, PZ - 0.05));
    rail(new THREE.Vector3(LX0, GL + 1.0, DZ0 - 0.45), new THREE.Vector3(PX1, GL + 1.0, DZ0 - 0.45));
    this.B.collider(this.f, (LX0 + PX1) / 2, GL, DZ0 - 0.45, PX1 - LX0, 1.0, 0.06);
    // cable trench (chequered plate) along the room
    this.box(PX0 + 2.5, PFLOOR, -PZ + 0.3, PX0 + 3.1, PFLOOR + 0.02, PZ - 0.3, DARK, false);
  }

  /**
   * The pump house entrance from the road (A-01 door schedule D1 1200 x 2100): pressed steel frame, two steel panel leaves
   * standing open outwards on their hinges, an RCC sunshade over the door, the entrance platform with a step down to the road
   * side, a name board and a bulkhead light.
   */
  private entrance(GL: number, DZ0: number, DZ1: number): void {
    const FR = 0x3c4a55;
    const LEAF = 0x5b7d92;
    const fw = 0.06;
    // frame round the opening, at the outer face
    this.box(HX - 0.12, GL, DZ0, HX + 0.03, GL + 2.1 + fw, DZ0 + fw, FR, false);
    this.box(HX - 0.12, GL, DZ1 - fw, HX + 0.03, GL + 2.1 + fw, DZ1, FR, false);
    this.box(HX - 0.12, GL + 2.1, DZ0, HX + 0.03, GL + 2.1 + fw, DZ1, FR, false);
    // reveals (the 450 wall would look hollow otherwise)
    this.box(PX1, GL - 0.02, DZ0, HX, GL + 0.02, DZ1, 0x8d8a84, false); // threshold
    // two leaves of 600, hinged at the jambs and opened 100 deg outwards
    const W = (DZ1 - DZ0) / 2 - fw;
    // d: from the hinge towards the middle of the opening
    for (const [hz, d] of [[DZ0 + fw, 1], [DZ1 - fw, -1]] as const) {
      const a = (100 * Math.PI) / 180;
      const g = new THREE.BoxGeometry(0.045, 2.04, W);
      const panel = new THREE.BoxGeometry(0.06, 0.8, W - 0.16);
      panel.translate(0, -0.45, 0);
      const panel2 = new THREE.BoxGeometry(0.06, 0.8, W - 0.16);
      panel2.translate(0, 0.5, 0);
      const handle = new THREE.CylinderGeometry(0.012, 0.012, 0.25, 16);
      handle.translate(0.05, 0, d * (W / 2 - 0.08));
      // the leaf turns about its hinge from the closed place (along z) out to +x, 10 deg past square
      const rot = new THREE.Matrix4().makeRotationY(d * a);
      const place = new THREE.Matrix4().makeTranslation(HX + 0.03, GL + 0.02 + 1.02, hz).multiply(rot).multiply(new THREE.Matrix4().makeTranslation(0, 0, d * (W / 2)));
      for (const [geo, col] of [[g, LEAF], [panel, 0x4d6c80], [panel2, 0x4d6c80], [handle, STEEL]] as const) {
        geo.applyMatrix4(place);
        this.B.mesh(geo.applyMatrix4(this.f), col);
      }
    }
    // RCC sunshade over the door: 100 thick, 750 out, 300 past the opening both sides
    this.box(HX, GL + 2.35, DZ0 - 0.4, HX + 0.75, GL + 2.45, DZ1 + 0.4, RCC);
    this.box(HX + 0.68, GL + 2.25, DZ0 - 0.4, HX + 0.75, GL + 2.35, DZ1 + 0.4, RCC); // drip edge
    // entrance platform at GL + 0.15 (1500 out) and the step down to the ground
    this.box(HX, GL - 0.3, DZ0 - 0.6, HX + 1.5, GL + 0.15, DZ1 + 0.6, 0xa9a59b);
    this.box(HX + 1.5, GL - 0.3, DZ0 - 0.6, HX + 1.8, GL + 0.03, DZ1 + 0.6, 0xa9a59b);
    this.B.collider(this.f, HX + 0.9, GL - 0.3, (DZ0 + DZ1) / 2, 1.8, 0.4, DZ1 - DZ0 + 1.2);
    // name board over the sunshade and a bulkhead light beside the door
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 96;
    const x = c.getContext('2d')!;
    x.fillStyle = '#1d4e7a';
    x.fillRect(0, 0, 512, 96);
    x.fillStyle = '#ffffff';
    x.font = 'bold 40px sans-serif';
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.fillText('DISTRIBUTION PUMP HOUSE', 256, 50);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 0.41), new THREE.MeshLambertMaterial({ map: tex }));
    sign.matrixAutoUpdate = false;
    sign.matrix.copy(this.f).multiply(new THREE.Matrix4().compose(new THREE.Vector3(HX + 0.02, GL + 1.55, DZ0 - 1.5), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2), new THREE.Vector3(1, 1, 1)));
    this.root.add(sign);
    this.box(HX, GL + 2.0, DZ1 + 0.45, HX + 0.12, GL + 2.2, DZ1 + 0.6, 0xf2f0e6, false);
  }

  // ------------------------------------------------------------------ stair type 1 (A-01): from the ground up to the roof, + z end
  private stair1(): void {
    const GL = 6.5;
    const x0 = HX;
    const x1 = HX + 1.2;
    const z0 = 14.0;
    // 1575 landing at the roof, 5 risers of 250, 1575 at the ground (p94 plan: 1575 | 4 x 250 | 1575)
    this.box(x0, ROOF_Y[1] - 0.15, z0, x1, ROOF_Y[1], z0 + 1.575, RCC);
    for (let i = 0; i < 5; i++) {
      const y = ROOF_Y[1] - (i + 1) * 0.25;
      this.box(x0, GL - 0.1, z0 + 1.575 + i * 0.25, x1, Math.max(GL, y + 0.25), z0 + 1.575 + (i + 1) * 0.25, RCC);
    }
    this.box(x0, GL - 0.1, z0 + 2.825, x1, GL + 0.02, z0 + 4.4, RCC);
  }

  // ------------------------------------------------------------------ distribution pumps (M-02 plan p108, M-03 section A-A p109)
  private v(x: number, y: number, z: number): THREE.Vector3 {
    return new THREE.Vector3(x, y, z);
  }

  /** pipe through local points, radius r, a ball at each bend; flanges every `fl` m when given */
  private pipe(pts: THREE.Vector3[], r: number, color: number, fl = 0): void {
    for (const g of bentPipe(pts, r)) this.B.mesh(g.applyMatrix4(this.f), color);
    if (fl > 0)
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1];
        const d = pts[i].clone().sub(a);
        const L = d.length();
        if (L < 1e-3) continue;
        const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize());
        for (let t = fl; t < L - 0.6; t += fl) {
          const c = a.clone().addScaledVector(d, t / L);
          const fg = new THREE.CylinderGeometry(r * 1.3, r * 1.3, 0.05, 28);
          fg.applyQuaternion(q);
          fg.translate(c.x, c.y, c.z);
          this.B.mesh(fg.applyMatrix4(this.f), color);
        }
      }
  }

  /** in-line valve body (a wider ring) on a pipe running along `ax` at c */
  private valveBody(c: THREE.Vector3, r: number, ax: 'x' | 'z', color: number): void {
    const g = new THREE.CylinderGeometry(r * 1.45, r * 1.45, r * 0.9, 32);
    if (ax === 'x') g.rotateZ(Math.PI / 2);
    else g.rotateX(Math.PI / 2);
    g.translate(c.x, c.y, c.z);
    this.B.mesh(g.applyMatrix4(this.f), color);
  }

  private pumps(): void {
    const RED = 0xc0302a; // the pump house piping is painted (MS, HDG + epoxy): suction red, delivery magenta in the drawing
    const PUMP = 0x2f5d8a;
    const MOTOR = 0x3a7fc0;
    const ACT = 0xc8a020;
    const F = PFLOOR;
    const ys = F + 0.55; // suction header centre
    const yp = F + 0.95; // pump axis
    const XS = 5.0; // suction header (DN400)
    const XP = 7.4; // volute
    const XD = 11.1; // delivery header (DN400)
    const ZP = [-3.5, 0.2, 3.9];
    // two bell mouths DN400 x 750 in the sump, short pieces with puddle flanges through the partition, manual BFV, header
    for (const z of [-4.2, 4.6]) {
      const bm = new THREE.CylinderGeometry(0.375, 0.2, 0.35, 32);
      bm.translate(2.9, CWR_FLOOR - 1.7 + 0.5, z);
      this.B.mesh(bm.applyMatrix4(this.f), RED);
      this.pipe([this.v(2.9, CWR_FLOOR - 1.7 + 0.67, z), this.v(2.9, ys, z), this.v(XS, ys, z)], 0.21, RED);
      this.valveBody(this.v(PX0 + 0.35, ys, z), 0.21, 'x', 0x2b3a4a);
    }
    this.pipe([this.v(XS, ys, -5.3), this.v(XS, ys, 5.3)], 0.21, RED, 1.5); // common suction header (blind flanges at the ends)
    ZP.forEach((z, i) => {
      const n = i + 1;
      // suction DN300: tee off the header, 90 deg bend up, dismantling joint, manual BFV, reducer into the pump
      this.pipe([this.v(XS, ys, z), this.v(XS + 0.9, ys, z), this.v(XS + 0.9, yp, z), this.v(XP - 0.45, yp, z)], 0.16, RED);
      this.valveBody(this.v(XS + 1.4, yp, z), 0.16, 'x', 0x2b3a4a);
      this.B.box(this.f, XS + 1.4, yp + 0.22, z, 0.04, 0.3, 0.04, 0x8c939a, false);
      this.B.box(this.f, XS + 1.4, yp + 0.5, z, 0.35, 0.04, 0.04, 0xc0392b, false); // lever
      this.parts.push({ tag: `SV-${n}`, name: 'Pump suction BFV DN300 (manual)', kind: 'valve', at: this.v(XS + 1.4, yp + 0.3, z).applyMatrix4(this.f), on: true, auto: false });
      // horizontal split-case double-suction pump on its base frame, coupling, motor on the -z side (p108)
      this.B.box(this.f, XP - 0.2, F, z - 2.0, 1.3, 0.25, 2.8, 0x3a3f44, true); // base frame + plinth
      const vol = new THREE.CylinderGeometry(0.55, 0.55, 0.7, 32);
      vol.rotateX(Math.PI / 2);
      vol.translate(XP, yp, z);
      this.B.mesh(vol.applyMatrix4(this.f), PUMP);
      this.B.box(this.f, XP - 0.45, yp - 0.2, z - 0.35, 0.9, 0.4, 0.7, PUMP, false); // split casing flange
      const sh = new THREE.CylinderGeometry(0.06, 0.06, 0.6, 20);
      sh.rotateX(Math.PI / 2);
      sh.translate(XP, yp, z - 0.65);
      this.B.mesh(sh.applyMatrix4(this.f), 0x8c939a);
      const mo = new THREE.CylinderGeometry(0.36, 0.36, 1.3, 32);
      mo.rotateX(Math.PI / 2);
      mo.translate(XP, yp, z - 1.65);
      this.B.mesh(mo.applyMatrix4(this.f), MOTOR);
      this.B.box(this.f, XP - 0.3, F + 0.25, z - 2.2, 0.6, yp - F - 0.6, 1.0, MOTOR, false); // motor feet
      // running: the coupling guard (its own mesh) spins
      const cg = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.25, 16), new THREE.MeshLambertMaterial({ color: 0xe0b020 }));
      const cp = this.v(XP, yp, z - 0.75).applyMatrix4(this.f);
      cg.position.copy(cp);
      cg.quaternion.setFromRotationMatrix(this.f).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2));
      this.root.add(cg);
      this.hooks[`DPU-${n}`] = (f, dt) => cg.rotateY(dt * 40 * f);
      this.parts.push({ tag: `DPU-${n}`, name: 'Distribution pump (split case, 450 m3/h)', kind: 'pump', at: this.v(XP, yp + 0.8, z - 0.9).applyMatrix4(this.f), on: false, auto: true });
      // delivery DN250: enlarger, pressure gauge, check valve, dismantling joint, motorized BFV, tee into the header
      this.pipe([this.v(XP + 0.5, yp, z), this.v(XD, yp, z)], 0.135, 0xb0308a);
      this.valveBody(this.v(XP + 1.6, yp, z), 0.135, 'x', 0x2b3a4a); // check valve
      this.B.box(this.f, XP + 1.1, yp + 0.14, z, 0.03, 0.25, 0.03, 0x8c939a, false);
      const pg = new THREE.CylinderGeometry(0.07, 0.07, 0.04, 24);
      pg.rotateX(Math.PI / 2);
      pg.translate(XP + 1.1, yp + 0.42, z);
      this.B.mesh(pg.applyMatrix4(this.f), 0xeeeeee);
      this.valveBody(this.v(XP + 2.6, yp, z), 0.135, 'x', 0x2b3a4a); // motorized BFV
      this.B.box(this.f, XP + 2.6, yp + 0.2, z, 0.25, 0.2, 0.25, 0x2b3a4a, false);
      this.B.box(this.f, XP + 2.6, yp + 0.4, z, 0.32, 0.3, 0.32, ACT, false);
      this.parts.push({ tag: `MV-${n}`, name: 'Pump delivery motorized BFV DN250', kind: 'valve', at: this.v(XP + 2.6, yp + 0.6, z).applyMatrix4(this.f), on: false, auto: true });
    });
    // common delivery header DN400 along the road-side wall, out through it at the +z end (RL +2.10 top) to the yard
    this.pipe([this.v(XD, yp, -5.3), this.v(XD, yp, 5.0), this.v(XD, 1.9, 5.0), this.v(HX + 1.0, 1.9, 5.0)], 0.21, 0xb0308a, 1.5);
    // monorail with the 2 t electric hoist over the pumps; air supply fans with ducts; exhaust fans in the walls
    this.B.box(this.f, XP, PROOF - 0.45, -PZ + 0.3, 0.16, 0.3, 2 * PZ - 0.6, 0x3a3f44, false);
    this.B.box(this.f, XP, PROOF - 1.1, 0.2, 0.4, 0.5, 0.5, ACT, false);
    this.pipe([this.v(XP, PROOF - 1.1, 0.2), this.v(XP, yp + 1.5, 0.2)], 0.008, 0x222222);
    for (const z of ZP) {
      this.B.box(this.f, XP + 1.6, F, z + 1.0, 0.6, 1.0, 0.6, 0x2f8a4a, false); // air supply fan
      this.B.box(this.f, PX1 - 0.35, F + 1.0, z + 1.0, 0.6, 6.5, 0.6, 0x9aa2a8, false); // duct up the wall to the louvre
      this.B.box(this.f, PX1 - 0.35, F + 1.0, z + 1.0, 1.9, 0.6, 0.6, 0x9aa2a8, false);
      this.B.box(this.f, PX0 - 0.32, ROOF_Y[1] + 2.4, z, 0.36, 0.5, 0.5, 0x6d7378, false); // exhaust fan
    }
  }

  // ------------------------------------------------------------------ yard piping (M-06 p112): buried, U shows it
  private yard(): void {
    const CL = 0x3f6d9a;
    const DEL = 0x7a3a8a;
    // drawing p112 (110 dpi): x along the strip (gate left), y across (road at the bottom): local z = (880 - px) / 14.6,
    // local x = (py - 295) / 14.6; levels are the top of the pipe (RL)
    const P = (px: number, py: number, top: number, r: number) => this.v((py - 295) / 14.6, top - r, (880 - px) / 14.6);
    const r85 = 0.43; // DN850 from the clear water channel
    const r4 = 0.21;
    // treated water from the WTP to both compartments, as KWSP2-AFI-CWR-M-06A (W-07 p113): section C-C, the DN850 leaves
    // the clear water channel of the filters level (TOP 6.125), turns down and runs buried; sections A-A / B-B, at each end
    // of the reservoir a branch rises from the buried main 3.9 m out from the end wall, turns level at GL and enters the
    // end wall 200 under the roof slab (over the HWL), with a gate valve in a small pit 1.8 m out and a dismantling joint.
    // The reservoir sits 4.6 m further to the gate than in p112 (latest layout W-06 p59): the WTP ends are set on the filter block.
    const GLv = 6.5;
    const HC = GLv - 1.9; // buried main, centre (section A-A: 1.9 m under GL)
    const IN = ROOF_Y[0] - 0.2 - r85; // inlet centre: top 200 under the roof slab soffit
    const zA = -HZ - 3.9;
    const zB = HZ + 3.9;
    const xA = (437 - 295) / 14.6;
    const xB = (465 - 295) / 14.6;
    const xM = (520 - 295) / 14.6; // main along the road side
    // one DN850 main from the filter block to the reservoir (the SketchUp block's own copy of it is taken out, SiteWtp
    // MODEL_DROP): it leaves the end wall of the filter block at its outlet (clear water channel, centre RL +7.925), runs
    // level 1.6 m out, turns straight down to the buried level and on along the strip to both reservoir ends.
    // Without the model: the old start beside the clear water channel box (local z -54.0 is the filter block end).
    const inv = new THREE.Matrix4().copy(this.f).invert();
    const o = this.wtpOutlet ? this.wtpOutlet.clone().applyMatrix4(inv) : this.v(3.42, 6.125 - r85, -54.6);
    const o1 = this.v(o.x, o.y, o.z + 1.6);
    const o2 = this.v(o.x, HC, o1.z);
    // a puddle flange where the main comes out of the wall, a dismantling joint and the isolating butterfly valve 1 m out
    this.valveBody(this.v(o.x, o.y, o.z + 0.15), r85 * 0.95, 'z', CL);
    this.valveBody(this.v(o.x, o.y, o.z + 0.75), r85 * 0.85, 'z', 0x5a6670);
    this.valveBody(this.v(o.x, o.y, o.z + 1.05), r85, 'z', 0x2b3a4a);
    this.B.box(this.f, o.x, o.y + r85, o.z + 1.05, 0.35, 0.35, 0.3, 0xc8a020, false); // gear box
    this.pipe([o, o1, o2, this.v(o.x, HC, zA - 2.5), this.v(xM, HC, zA - 2.5), this.v(xM, HC, zB + 1.0), this.v(xB, HC, zB + 1.0), this.v(xB, HC, zB)], r85, CL, 6);
    // branch at the -z end (tee off the main)
    this.pipe([this.v(xA, HC, zA - 2.5), this.v(xA, HC, zA)], r85, CL);
    const inlet = (x: number, zr: number, zw: number) => {
      const sg = Math.sign(zw - zr);
      this.pipe([this.v(x, HC, zr), this.v(x, IN, zr), this.v(x, IN, zw - sg * (T + 0.15))], r85, CL);
      // puddle flange in the wall and the open end inside
      for (const z of [zw - sg * 0.05, zw + sg * T * 0.5]) this.valveBody(this.v(x, IN, z), r85 * 0.92, 'z', CL);
      // gate valve 1.8 m out from the wall: body, bonnet, stem and hand wheel; dismantling joint next to it
      const vz = zw - sg * 1.8;
      this.valveBody(this.v(x, IN, vz), r85, 'z', 0x2b3a4a);
      this.B.box(this.f, x, IN, vz, 0.5, 0.95, 0.4, 0x2b3a4a, false);
      const st = new THREE.CylinderGeometry(0.035, 0.035, 0.5, 12);
      st.translate(x, IN + 1.2, vz);
      this.B.mesh(st.applyMatrix4(this.f), STEEL);
      const hw = new THREE.TorusGeometry(0.28, 0.025, 10, 32);
      hw.rotateX(Math.PI / 2);
      hw.translate(x, IN + 1.45, vz);
      this.B.mesh(hw.applyMatrix4(this.f), 0xc0302a);
      this.valveBody(this.v(x, IN, vz + sg * 0.6), r85 * 0.85, 'z', 0x5a6670);
      this.valveBody(this.v(x, IN, vz + sg * 0.9), r85 * 0.85, 'z', 0x5a6670);
      // valve pit under it (1.6 x 1.6, 0.9 deep) with the pipe support
      const k0 = vz - 0.8;
      const k1 = vz + 0.8;
      this.box(x - 0.8, GLv - 0.9, k0, x + 0.8, GLv - 0.8, k1, RCC);
      for (const [a0, a1, b0, b1] of [[x - 0.8, x - 0.65, k0, k1], [x + 0.65, x + 0.8, k0, k1], [x - 0.8, x + 0.8, k0, k0 + 0.15], [x - 0.8, x + 0.8, k1 - 0.15, k1]])
        this.box(a0, GLv - 0.8, b0, a1, GLv + 0.1, b1, RCC);
      this.box(x - 0.25, GLv - 0.8, vz - 0.2, x + 0.25, IN - r85 * 1.45, vz + 0.2, RCC, false);
      // concrete thrust block at the buried bend
      this.box(x - 0.7, HC - 0.7, zr - 0.7, x + 0.7, HC + 0.2, zr + 0.7, 0x8d8a84, false);
    };
    inlet(xA, zA, -HZ);
    inlet(xB, zB, HZ);
    // distribution main DN400 from the pump house (TOP 2.10) along the road: to the OHT / network (gate end) and to the
    // backwash tank of the WTP (motorized BFV at +5.70, up to TOP 18.37)
    const out = this.v(HX + 1.0, 1.9, 5.0);
    const m0 = P(960, 545, 2.7, r4);
    this.pipe([out, this.v(m0.x, 1.9, 5.0), m0], r4, DEL);
    this.pipe([m0, P(460, 545, 3.7, r4), P(460, 300, 3.7, r4), P(380, 300, 3.7, r4), P(380, 215, 3.7, r4), P(300, 215, 3.7, r4)], r4, DEL, 6);
    this.pipe([P(460, 300, 3.7, r4), P(215, 300, 3.7, r4)], r4, DEL, 6); // to the distribution network (flow meter on the way)
    this.pipe([m0, P(1355, 545, 3.7, r4), P(1355, 400, 3.7, r4), this.v(7.2, 3.7 - r4, -50.4), this.v(7.2, 5.7 - r4, -50.4)], r4, DEL, 6);
    const bw = this.v(7.2, 5.7 - r4, -50.4); // on the face of the clear water channel box
    // section C-C: on from the valve up the filter block to the backwash (overhead) tank, TOP 18.37, and into it
    this.pipe([bw, this.v(bw.x, 18.37 - r4, bw.z), this.v(bw.x, 18.37 - r4, -55.0)], r4, DEL, 3);
    this.valveBody(bw, r4, 'z', 0x2b3a4a);
    this.B.box(this.f, bw.x, bw.y + 0.2, bw.z, 0.35, 0.35, 0.35, 0xc8a020, false);
    this.parts.push({ tag: 'BWV-1', name: 'Motorized BFV to the backwash tank', kind: 'valve', at: bw.clone().setY(bw.y + 0.6).applyMatrix4(this.f), on: true, auto: false });
    // flow meter chamber with by-pass on the network line
    const fm = P(350, 300, 3.7, r4);
    this.B.box(this.f, fm.x - 0.9, fm.y - 0.6, fm.z - 1.6, 1.8, 0.15, 3.2, RCC, false);
    this.valveBody(fm, r4, 'z', 0xdddddd);
  }

  // ------------------------------------------------------------------ electrical control room + transformer room (p121, p116)
  // (the generator room is a building of its own beside them: latest facilities layout W-06 p59, genRoom())
  private smoke = new THREE.Group();
  private puffs: THREE.Mesh[] = [];

  private elecRoom(): void {
    const GL = 6.5;
    const X1 = EX0 + ELEC_LEN; // control room 7050 + transformer room 2300 (the generator bay of p121 is now its own building)
    const t = 0.25;
    const W = 0xe7e1d3;
    const GRILL = 0x6b7378;
    // plinth and floor, walls (the reservoir wall is the A wall), partitions, roof slab with a 450 overhang
    this.box(EX0, GL - 0.2, EZ0, X1, EF, EZ1, 0x9a968c);
    this.box(EX0, EF, EZ0, EX0 + t, ER, EZ1, W); // grid 1 end
    this.box(X1 - t, EF, EZ0, X1, ER, EZ1, W); // grid 4 end
    // B wall with: control room door 1400 (double leaf), window W1, transformer gate, generator gate (collapsible grills)
    const xs = (a: number) => EX0 + a;
    const holes: [number, number, number][] = [
      [xs(1.9), xs(3.3), EF + 2.1], // door D1
      [xs(5.0), xs(6.2), EF + 2.15], // W1 (sill 800)
      [xs(7.55), xs(9.35), EF + 2.4], // transformer room grill gate
    ];
    let x = EX0;
    for (const [a, b, top] of holes) {
      this.box(x, EF, EZ0, a, ER, EZ0 + t, W);
      this.box(a, top, EZ0, b, ER, EZ0 + t, W);
      x = b;
    }
    this.box(x, EF, EZ0, X1, ER, EZ0 + t, W);
    // W1 window: sill wall, glass, louvre over the gates
    this.box(xs(5.0), EF, EZ0, xs(6.2), EF + 0.8, EZ0 + t, W);
    this.box(xs(5.0), EF + 0.8, EZ0 + 0.1, xs(6.2), EF + 2.15, EZ0 + 0.14, GLASS);
    // partition (125 brick) control room | transformer room
    this.box(xs(7.2), EF, EZ0 + t, xs(7.325), ER, EZ1, W);
    this.box(EX0 - 0.45, ER, EZ0 - 0.45, X1 + 0.45, ER + 0.15, EZ1 + 0.25, RCC);
    this.box(EX0, ROOF_Y[1], EZ1, X1, ER, EZ1 + 0.25, W); // the A wall goes on over the reservoir wall up to the slab
    // end windows W1 (grid 1, grid 4)
    for (const [wx, n] of [[EX0, -1], [X1, 1]] as const) this.box(wx - (n > 0 ? 0.02 : -0.02) - 0.02, EF + 0.8, EZ1 - 2.8, wx + 0.02, EF + 2.15, EZ1 - 1.6, GLASS, false);
    // the door leaves stand open, the collapsible grills folded to the sides
    this.box(xs(1.9), EF, EZ0 - 0.72, xs(1.94), EF + 2.1, EZ0, 0x6d5a45, false);
    this.box(xs(3.26), EF, EZ0 - 0.72, xs(3.3), EF + 2.1, EZ0, 0x6d5a45, false);
    for (const [a, b] of [[7.55, 9.35]]) {
      this.box(xs(a), EF, EZ0 + 0.05, xs(a + 0.25), EF + 2.4, EZ0 + 0.2, GRILL, false);
      this.box(xs(b - 0.25), EF, EZ0 + 0.05, xs(b), EF + 2.4, EZ0 + 0.2, GRILL, false);
      for (let k = 0; k < 6; k++) this.box(xs(a + 0.1 + k * ((b - a - 0.2) / 5)) - 0.015, EF + 2.45, EZ0 + 0.06, xs(a + 0.1 + k * ((b - a - 0.2) / 5)) + 0.015, ER - 0.15, EZ0 + 0.2, GRILL, false);
    }
    // lobby with a step (grid 1 side) and the ramp to the transformer / generator gates
    this.box(xs(0.4), GL - 0.2, EZ0 - 1.5, xs(3.4), GL + 0.3, EZ0, 0xa9a59b);
    this.box(xs(0.4), GL - 0.2, EZ0 - 1.8, xs(3.4), GL + 0.15, EZ0 - 1.5, 0xa9a59b);
    for (let k = 0; k < 3; k++) this.box(xs(7.2), GL - 0.2, EZ0 - 1.5 + k * 0.5, X1, GL + 0.15 * (k + 1), EZ0 - 1.0 + k * 0.5, 0xa9a59b);
    // ---- control room: LT panel line on the cable trench (p116), panel names on the fronts
    const PZc = EZ1 - 1.6; // panel back
    const names = ['LT incomer', 'ATS', 'PFI', 'MCC DPU-1', 'MCC DPU-2', 'MCC DPU-3', 'DB-PR / DB-CR', 'PLC / RTU'];
    this.box(xs(0.6), EF - 0.02, PZc - 1.4, xs(6.9), EF + 0.005, PZc + 0.1, DARK, false); // chequered plate over the trench
    names.forEach((_, i) => {
      const x0 = xs(0.6 + i * 0.78);
      this.box(x0, EF, PZc - 0.6, x0 + 0.76, EF + 2.1, PZc, 0xcfd3cf);
      this.box(x0 + 0.05, EF + 0.1, PZc - 0.605, x0 + 0.71, EF + 2.0, PZc - 0.6, 0xbfc4c0, false); // door
      this.box(x0 + 0.2, EF + 1.5, PZc - 0.62, x0 + 0.56, EF + 1.8, PZc - 0.6, 0x202428, false); // meter / display
      for (let k = 0; k < 3; k++) this.box(x0 + 0.18 + k * 0.17, EF + 1.32, PZc - 0.63, x0 + 0.26 + k * 0.17, EF + 1.4, PZc - 0.6, [0xff4030, 0xf0c030, 0x40d060][k], false);
      this.box(x0 + 0.62, EF + 0.9, PZc - 0.64, x0 + 0.66, EF + 1.2, PZc - 0.6, 0x303030, false); // handle
    });
    this.box(xs(0.55), EF + 2.1, PZc - 0.65, xs(6.95), EF + 2.18, PZc, 0x8c9296, false); // panel top
    // ---- transformer room: 11 / 0.415 kV oil type transformer on rails (radiators, HT / LT bushings, conservator)
    const tx = xs(8.45);
    const tz = EZ1 - 2.2;
    const TR = 0x5d7a6a;
    for (const dx of [-0.4, 0.4]) this.box(tx + dx - 0.04, EF, tz - 1.0, tx + dx + 0.04, EF + 0.12, tz + 1.0, DARK);
    this.box(tx - 0.55, EF + 0.12, tz - 0.7, tx + 0.55, EF + 1.6, tz + 0.7, TR);
    for (const sz of [-1, 1]) for (let k = 0; k < 6; k++) this.box(tx - 0.5 + k * 0.2, EF + 0.3, tz + sz * 0.7, tx - 0.46 + k * 0.2, EF + 1.45, tz + sz * 0.98, TR, false);
    for (let k = 0; k < 3; k++) {
      const hb = new THREE.CylinderGeometry(0.05, 0.07, 0.45, 16);
      hb.translate(tx - 0.3 + k * 0.3, EF + 1.6 + 0.225, tz - 0.35);
      this.B.mesh(hb.applyMatrix4(this.f), 0xb9653c);
      const lb = new THREE.CylinderGeometry(0.04, 0.05, 0.25, 16);
      lb.translate(tx - 0.3 + k * 0.3, EF + 1.6 + 0.125, tz + 0.35);
      this.B.mesh(lb.applyMatrix4(this.f), 0xd8d0c0);
    }
    const con = new THREE.CylinderGeometry(0.16, 0.16, 0.9, 24);
    con.rotateZ(Math.PI / 2);
    con.translate(tx, EF + 2.0, tz + 0.1);
    this.B.mesh(con.applyMatrix4(this.f), TR);
    // HT cable box on the wall, LT bus duct up to the partition and through to the control room
    this.box(xs(7.33), EF + 2.4, tz - 0.3, xs(7.33) + 0.06, ER, tz + 0.3, DARK, false);
    // device: the HT vacuum circuit breaker (in the control room, on the incomer)
    this.parts.push({ tag: 'VCB-1', name: '11 kV vacuum circuit breaker (grid incomer)', kind: 'breaker', at: new THREE.Vector3(xs(0.98), EF + 1.0, PZc - 0.9).applyMatrix4(this.f), on: true, auto: false, area: 'Power' });
  }


  // ------------------------------------------------------------------ generator room (own building, W-06 p59)
  /**
   * Beside the electrical building at the admin end of the reservoir: RCC frame, brick walls, a roller shutter towards the
   * admin side, louvres for air, the canopy diesel generator set on its base with the exhaust silencer through the roof, a
   * day tank, and the smoke while GEN-1 runs.
   */
  private genRoom(): void {
    const GL = 6.5;
    const t = 0.25;
    const W = 0xe7e1d3;
    const X0 = GX0;
    const X1 = GX1;
    const Z0 = GZ0;
    const Z1 = GZ1;
    this.box(X0, GL - 0.2, Z0, X1, EF, Z1, 0x9a968c); // plinth / floor
    // walls: shutter opening 2.4 wide in the Z0 wall, louvres high in the long walls
    const sx0 = (X0 + X1) / 2 - 1.2;
    const sx1 = (X0 + X1) / 2 + 1.2;
    this.box(X0, EF, Z0, sx0, ER, Z0 + t, W);
    this.box(sx1, EF, Z0, X1, ER, Z0 + t, W);
    this.box(sx0, EF + 2.6, Z0, sx1, ER, Z0 + t, W);
    this.box(X0, EF, Z1 - t, X1, ER, Z1, W);
    for (const [x, sg] of [[X0, 1], [X1 - t, -1]] as const) {
      this.box(x, EF, Z0 + t, x + t, EF + 2.2, Z1 - t, W);
      this.box(x, EF + 2.9, Z0 + t, x + t, ER, Z1 - t, W);
      // louvre openings (2.2 .. 2.9) with blades
      for (let z = Z0 + t; z < Z1 - t - 0.01; z += 1.6) {
        const z1 = Math.min(Z1 - t, z + 1.2);
        this.box(x, EF + 2.2, z1, x + t, EF + 2.9, Math.min(Z1 - t, z + 1.6), W);
        for (let k = 0; k < 5; k++) this.box(x + (sg > 0 ? 0 : t - 0.03), EF + 2.25 + k * 0.13, z, x + (sg > 0 ? 0.03 : t), EF + 2.3 + k * 0.13, z1, 0x4a5258, false);
      }
    }
    this.box(X0 - 0.45, ER, Z0 - 0.45, X1 + 0.45, ER + 0.15, Z1 + 0.45, RCC); // roof slab
    // roller shutter, half up
    this.box(sx0, EF + 1.3, Z0 + 0.06, sx1, EF + 2.6, Z0 + 0.12, 0x8a9096, false);
    for (let k = 0; k < 10; k++) this.box(sx0, EF + 1.32 + k * 0.13, Z0 + 0.05, sx1, EF + 1.34 + k * 0.13, Z0 + 0.06, 0x6c7278, false);
    this.box(sx0 - 0.1, EF + 2.6, Z0 - 0.25, sx1 + 0.1, EF + 2.95, Z0 + 0.05, 0x8a9096, false); // shutter box
    // apron and ramp at the shutter
    this.box(sx0 - 0.5, GL - 0.2, Z0 - 1.6, sx1 + 0.5, GL + 0.1, Z0, 0xa9a59b);
    this.box(sx0 - 0.5, GL - 0.2, Z0 - 2.2, sx1 + 0.5, GL - 0.02, Z0 - 1.6, 0xa9a59b);
    // ---- the generator set: base, canopy, louvres, control panel window, exhaust and silencer, day tank
    const gx = (X0 + X1) / 2;
    const gz = (Z0 + Z1) / 2 + 0.3;
    this.box(gx - 0.8, EF, gz - 1.9, gx + 0.8, EF + 0.15, gz + 1.9, DARK);
    this.box(gx - 0.65, EF + 0.15, gz - 1.7, gx + 0.65, EF + 1.95, gz + 1.7, 0xd9a521);
    for (let k = 0; k < 8; k++) this.box(gx - 0.66, EF + 0.5 + k * 0.15, gz + 0.9, gx - 0.65, EF + 0.56 + k * 0.15, gz + 1.6, 0x3a3a3a, false);
    this.box(gx + 0.66, EF + 0.9, gz - 1.2, gx + 0.68, EF + 1.5, gz - 0.6, 0x1c2a33, false);
    const ez = gz + 1.2;
    const ex = new THREE.CylinderGeometry(0.09, 0.09, ER + 1.4 - (EF + 1.95), 20);
    ex.translate(gx, (ER + 1.4 + EF + 1.95) / 2, ez);
    this.B.mesh(ex.applyMatrix4(this.f), 0x6e6e6e);
    const sil = new THREE.CylinderGeometry(0.2, 0.2, 0.9, 24);
    sil.translate(gx, ER + 0.8, ez);
    this.B.mesh(sil.applyMatrix4(this.f), 0x6e6e6e);
    this.box(X1 - t - 0.5, EF, Z1 - t - 1.0, X1 - t - 0.1, EF + 1.0, Z1 - t - 0.2, 0x9c4a3a); // day tank
    // power cable trench to the electrical building (chequered plate)
    this.box(X1, GL - 0.02, Z1 - 1.6, EX0, GL + 0.02, Z1 - 1.0, DARK, false);
    // exhaust smoke (shown while GEN-1 runs)
    const top = new THREE.Vector3(gx, ER + 1.45, ez).applyMatrix4(this.f);
    const pm = new THREE.MeshBasicMaterial({ color: 0x4a4a4a, transparent: true, opacity: 0.35, depthWrite: false });
    for (let k = 0; k < 6; k++) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.25, 16, 12), pm);
      m.position.copy(top);
      m.userData.k = k;
      this.puffs.push(m);
      this.smoke.add(m);
    }
    this.smoke.visible = false;
    const puffT = { t: 0 };
    this.hooks['GEN-1'] = (f, dt) => {
      this.smoke.visible = f > 0.3;
      if (!this.smoke.visible) return;
      puffT.t += dt;
      for (const m of this.puffs) {
        const a = (puffT.t * 0.5 + m.userData.k / 6) % 1;
        m.position.set(top.x + a * 1.2, top.y + a * 3.0, top.z + a * 0.6);
        m.scale.setScalar(0.5 + a * 2.0);
      }
    };
    this.parts.push({ tag: 'GEN-1', name: 'Diesel generator set (standby, ATS)', kind: 'genset', at: new THREE.Vector3(gx, EF + 1.0, Z0 + 0.6).applyMatrix4(this.f), on: false, auto: true, area: 'Power' });
  }

  /** Lights, fans and switch boards: pump room and the electrical building (lighting layout p116). */
  wire(net: SiteLights): void {
    const f = this.f;
    const xs = (a: number) => EX0 + a;
    const cr = net.circuit('Electrical control room DB-CR', null);
    net.circuits[cr].pos = net.board(f, xs(3.55), EF + 1.35, EZ0 + 0.25, 0, 1, cr);
    for (const x of [1.5, 3.5, 5.5]) for (const z of [EZ1 - 0.6, EZ0 + 1.0]) net.tube(f, xs(x), ER, z, 'x', cr);
    net.fan(f, xs(2.0), ER, EZ0 + 1.2, cr);
    net.fan(f, xs(5.0), ER, EZ0 + 1.2, cr);
    const tg = net.circuit('Transformer room', null);
    net.circuits[tg].pos = net.board(f, xs(9.55), EF + 1.35, EZ0 + 0.25, 0, 1, tg);
    net.tube(f, xs(8.45), ER, EZ1 - 2.2, 'z', tg);
    for (const x of [2.5, 8.45]) net.bulkhead(f, xs(x), EF + 2.7, EZ0 - 0.02, 0, -1, net.photocell);
    // generator room (own building)
    const gr = net.circuit('Generator room', null);
    net.circuits[gr].pos = net.board(f, GX0 + 0.27, EF + 1.35, GZ0 + 1.0, 1, 0, gr);
    for (const z of [GZ0 + 2.0, GZ1 - 2.0]) net.tube(f, (GX0 + GX1) / 2, ER, z, 'x', gr);
    net.bulkhead(f, (GX0 + GX1) / 2, EF + 2.95, GZ0 - 0.02, 0, -1, net.photocell);
    // pump room (p116: 3 x 2 tubes on the ceiling, bulkheads, exhaust fans)
    const pr = net.circuit('Pump room DB-PR', null);
    net.circuits[pr].pos = net.board(f, PX1 - 0.02, 6.5 + 1.35, 1.5, -1, 0, pr);
    for (const z of [-3.6, 0, 3.6]) for (const x of [PX0 + 2.0, PX0 + 5.2]) net.tube(f, x, PROOF - 0.2, z, 'x', pr);
    net.bulkhead(f, PX1 + 0.02, 6.5 + 3.0, 3.6, 1, 0, net.photocell);
  }

  // ------------------------------------------------------------------ water (level from the plant balance)
  private buildWater(): THREE.Mesh {
    const IX = HX - T;
    const IZ = HZ - T;
    const rects = [
      [-IX, -IZ, IX, -PZ - 0.25],
      [-IX, PZ + 0.25, IX, IZ],
      [-IX, -PZ - 0.25, PX0 - 0.3, PZ + 0.25],
    ];
    const geos = rects.map(([x0, z0, x1, z1]) => {
      const g = new THREE.PlaneGeometry(x1 - x0, z1 - z0);
      g.rotateX(-Math.PI / 2);
      g.translate((x0 + x1) / 2, 0, (z0 + z1) / 2);
      return g;
    });
    const pos: number[] = [];
    for (const g of geos) {
      const n = g.toNonIndexed();
      pos.push(...(n.attributes.position.array as Float32Array));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x2a6f95, roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.85 }));
    m.matrixAutoUpdate = false;
    m.name = 'cwr-water';
    this.setLevel(5.5, m);
    return m;
  }

  /** Water level, m RL (floor +1.00 .. HWL +7.20). */
  setLevel(level: number, m = this.water): void {
    const y = Math.max(CWR_FLOOR + 0.02, Math.min(CWR_HWL + 0.1, level));
    m.matrix.copy(this.f).multiply(new THREE.Matrix4().makeTranslation(0, y, 0));
    m.matrixWorldNeedsUpdate = true;
  }
}
