import * as THREE from 'three';
import { bentPipe } from './pipeGeo';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { SiteTerrain } from './SiteTerrain';
import type { SiteWtp } from './SiteWtp';
import { Batch } from './SiteIntake';
import { buildChamber, chamberFloor, digChamber, groundRing, type ChamberKind } from './ValveChamber';

/**
 * Raw water pipes and their valves (pipes.json, tools/make_pipes.py): the raw water transmission main from the intake to the WTP
 * (OD 630 HDPE, buried 2.5 m under the road side, HDD) and the DN600 steel yard piping in the WTP to the IPR inlet box, the Parshall
 * flume and from the IPR pumping station. Buried lines follow the ground at their cover depth. Every valve sits in an RCC valve
 * chamber you can climb down into (typical drawings STD-05 / STD-03, see ValveChamber); the ids (BFV-1 .. BFV-4, AV-1, WO-1) are the drawing tags (kept for SCADA later).
 */
export interface PipeLine {
  id: string;
  name: string;
  dn: number;
  od: number;
  material: 'hdpe' | 'steel' | 'di' | 'ss';
  /** buried: points are [x, z, cover to the crown]; otherwise [x, y (centre), z]. */
  buried: boolean;
  pts: number[][];
}

export interface PipeValve {
  id: string;
  name: string;
  kind: 'bfv' | 'av' | 'wo';
  dn: number;
  line: string;
  at: [number, number];
}

export interface PipesData {
  source: string;
  lines: PipeLine[];
  valves: PipeValve[];
}

const COLOUR: Record<PipeLine['material'], number> = { hdpe: 0x1f2124, steel: 0x3f6d9a, di: 0x2f3a46, ss: 0xb9bec4 };
const MAX_SEG = 4; // buried lines are cut into pieces of at most this length so they follow the ground

export class SitePipes {
  readonly root = new THREE.Group();
  /** Centre line (3D) of every pipe, by id: for the water / SCADA steps. */
  readonly paths = new Map<string, THREE.Vector3[]>();
  /** valve chambers (the valve key on the cover slab), world positions, for the plant control */
  readonly valves: { tag: string; name: string; kind: string; at: THREE.Vector3 }[] = [];
  private batch: Batch;

  constructor(
    private data: PipesData,
    private t: SiteTerrain,
    physics: PhysicsWorld,
    private site: SiteWtp,
  ) {
    this.root.name = 'pipes';
    const R = physics.RAPIER;
    this.body = physics.world.createRigidBody(R.RigidBodyDesc.fixed());
    this.physics = physics;
    this.batch = new Batch(physics, this.body);
    for (const l of data.lines) this.buildLine(l);
    for (const v of data.valves) this.buildValve(v);
    this.batch.finish(this.root);
  }

  private body: ReturnType<PhysicsWorld['world']['createRigidBody']>;
  private physics: PhysicsWorld;

  /**
   * Before the ground collider is made: cut the ground for every valve chamber (SiteEngine.create calls this with the other digs).
   * The pipe level is worked out the same way as centre() does it (ground surface - cover - radius at the valve).
   */
  static digChambers(data: PipesData, t: SiteTerrain): void {
    for (const v of data.valves) {
      const l = data.lines.find((q) => q.id === v.line);
      if (!l || !l.buried) continue;
      let best = Infinity;
      let hit: { x: number; z: number; cover: number; yaw: number } | null = null;
      for (let i = 1; i < l.pts.length; i++) {
        const [ax, az, ac] = l.pts[i - 1];
        const [bx, bz, bc] = l.pts[i];
        const dx = bx - ax;
        const dz = bz - az;
        const k = Math.max(0, Math.min(1, ((v.at[0] - ax) * dx + (v.at[1] - az) * dz) / (dx * dx + dz * dz || 1)));
        const x = ax + dx * k;
        const z = az + dz * k;
        const d = Math.hypot(x - v.at[0], z - v.at[1]);
        if (d < best) {
          best = d;
          hit = { x, z, cover: ac + (bc - ac) * k, yaw: Math.atan2(-dz, dx) };
        }
      }
      if (!hit) continue;
      const r = l.od / 2;
      const y = t.surfaceAt(hit.x, hit.z) - hit.cover - r;
      digChamber(t, hit.x, hit.z, hit.yaw, kindOf(v), chamberFloor(kindOf(v), y, r));
    }
  }

  private centre(l: PipeLine): THREE.Vector3[] {
    const out: THREE.Vector3[] = [];
    if (!l.buried) {
      for (const [x, y, z] of l.pts) out.push(new THREE.Vector3(x, y, z));
      return out;
    }
    const r = l.od / 2;
    const at = (x: number, z: number, cover: number) => new THREE.Vector3(x, this.t.surfaceAt(x, z) - cover - r, z);
    for (let i = 0; i < l.pts.length; i++) {
      const [x, z, c] = l.pts[i];
      if (i) {
        const [px, pz, pc] = l.pts[i - 1];
        const n = Math.ceil(Math.hypot(x - px, z - pz) / MAX_SEG);
        for (let k = 1; k < n; k++) {
          const f = k / n;
          out.push(at(px + (x - px) * f, pz + (z - pz) * f, pc + (c - pc) * f));
        }
      }
      out.push(at(x, z, c));
    }
    return out;
  }

  private rod(a: THREE.Vector3, b: THREE.Vector3, r: number, color: number, seg = 14): void {
    const d = new THREE.Vector3().subVectors(b, a);
    const len = d.length();
    if (len < 1e-3) return;
    const g = new THREE.CylinderGeometry(r, r, len, seg);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
    g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    this.batch.mesh(g, color);
  }

  private buildLine(l: PipeLine): void {
    const pts = this.centre(l);
    this.paths.set(l.id, pts);
    const r = l.od / 2;
    const col = COLOUR[l.material];
    // straight lengths and long-radius elbows at the bends
    for (const g of bentPipe(pts, r, 24)) this.batch.mesh(g, col);
  }

  /** Nearest point of a line to (x, z) and the pipe direction there. */
  private onLine(id: string, x: number, z: number): { p: THREE.Vector3; dir: THREE.Vector3; od: number } | null {
    const pts = this.paths.get(id);
    const l = this.data.lines.find((q) => q.id === id);
    if (!pts || !l) return null;
    let best = Infinity;
    const p = new THREE.Vector3();
    const dir = new THREE.Vector3(1, 0, 0);
    const q = new THREE.Vector3();
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      const dx = b.x - a.x, dz = b.z - a.z;
      const L2 = dx * dx + dz * dz || 1;
      const f = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / L2));
      q.lerpVectors(a, b, f);
      const d = Math.hypot(q.x - x, q.z - z);
      if (d < best) {
        best = d;
        p.copy(q);
        dir.set(dx, 0, dz).normalize();
      }
    }
    return { p, dir, od: l.od };
  }

  /** The valve chamber (ValveChamber: STD-05 / STD-03) round the valve on the pipe, with the ground skin round it. */
  private buildValve(v: PipeValve): void {
    const hit = this.onLine(v.line, v.at[0], v.at[1]);
    if (!hit) return;
    const { p, dir, od } = hit;
    const yaw = Math.atan2(-dir.z, dir.x); // chamber model +X along the pipe
    const f = new THREE.Matrix4().compose(new THREE.Vector3(p.x, 0, p.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw), new THREE.Vector3(1, 1, 1));
    const top = this.t.surfaceAt(p.x, p.z) + 0.03; // flush with the road / ground: the chambers sit in the road edge
    const kind = kindOf(v);
    const key = buildChamber(this.batch, f, kind, top, p.y, od / 2);
    groundRing(this.physics, this.body, this.t, f, kind);
    this.valves.push({ tag: v.id, name: v.name, kind: v.kind, at: key });
    this.site.label(`${v.id} ${v.name}`, p.x, top + 1.6, p.z);
  }
}

function kindOf(v: PipeValve): ChamberKind {
  return v.kind === 'bfv' ? 'bfv' : v.kind === 'av' ? 'av' : 'wo';
}
