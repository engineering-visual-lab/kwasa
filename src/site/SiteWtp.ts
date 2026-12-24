import { GRATINGS } from './WtpGratings';
import * as THREE from 'three';
import { Settings } from './SiteSettings';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import { Kit, type BuiltBuilding } from '../buildings/models/BuildingKit';
import { WaterMaterial, type SkyUniforms } from '../water/WaterMaterial';
import { applySiteHoles } from './SiteTerrainMaterial';
import type { Pool, SiteTerrain } from './SiteTerrain';
import { SiteIprPump, shapeIprPumpGround, type IprPumpAt } from './SiteIprPump';
import { buildIprAnchors, buildIprBasin } from './SiteIprBasin';
import { dropModelParts } from './WtpModelParts';

/** wtp.json, written by tools/wtp/make_wtp.py from the general layout drawing. All positions are game-local metres. */
export interface WtpStructure {
  id: string;
  name: string;
  kind: 'building' | 'shed' | 'channel' | 'floc' | 'sed' | 'filter' | 'cwr' | 'chamber' | 'ipr' | 'bank';
  x: number;
  z: number;
  yaw: number;
  /** Size along the model X / Z axes (m). */
  w: number;
  d: number;
  h?: number;
  /** Base level (m) of the model; default the pad level. */
  y0?: number;
  floors?: number;
  color?: number;
}

export interface WtpPlan {
  source: string;
  pad: number;
  iprWater: number;
  iprBottom: number;
  /** Intake civil structures (intake.json only, see SiteIntake). */
  civil?: import('./SiteIntake').IntakeCivil;
  /** Water bodies this plan made (filled by shapeWtpGround). */
  pools?: Pool[];
  /** Ground blend outside the boundary (m), default 14. */
  blend?: number;
  /** IPR section (drawing KWSP2-AWTP-IPR-S-02): [inset from the sheet-pile line (m), level (m)]. */
  iprSection: [number, number][];
  yaw: number;
  boundary: [number, number][];
  gate: { a: [number, number]; b: [number, number]; x: [number, number]; name?: string };
  structures: WtpStructure[];
  /** Structures drawn by their own detailed class (e.g. 'admin' -> SiteAdmin): the simple block is not built. */
  detailed?: string[];
  oht?: { x: number; z: number; r: number; h: number; capacity: string };
  trees: [number, number][];
  roads: { name: string; width: number; pts: [number, number][] }[];
  drains: { name: string; width: number; pts: [number, number][] }[];
  ipr?: { water: WtpStructure; bank: WtpStructure };
  /** IPR pumping station (tower centre, yaw of the IPR), see SiteIprPump. */
  iprPump?: IprPumpAt;
  /** The SketchUp model of the treatment block: its origin (slab top) at x, y, z, turned by yaw; `replaces` = structures it stands in for. */
  model?: { file: string; x: number; z: number; y: number; yaw: number; replaces: string[]; hide?: string[]; cut?: { mat: string; min: [number, number, number]; max: [number, number, number] }[] };
}

const CONCRETE = 0xb9b5ab;
const CONCRETE_DARK = 0x8f8b82;
const WATER_IN_TANK = 0.5; // water surface below the tank top (m)

/** Ground reshaping for the plan: pad + the IPR basin. Call before the terrain mesh / collider are built. */
export function shapeWtpGround(t: SiteTerrain, plan: WtpPlan): void {
  plan.pools = [];
  if (!plan.ipr) {
    t.shapeSite(plan.boundary, plan.pad, plan.blend ?? 14, []);
    return;
  }
  const w = plan.ipr.water;
  t.shapeSite(plan.boundary, plan.pad, plan.blend ?? 14, [
    { x: w.x, z: w.z, yaw: w.yaw, w: w.w, d: w.d, top: plan.pad, depth: plan.pad - plan.iprBottom, slope: 2.5, profile: plan.iprSection },
  ]);
  const add = (p: Pool) => {
    t.pools.push(p);
    plan.pools!.push(p);
  };
  add({ x: w.x, z: w.z, yaw: w.yaw, w: w.w, d: w.d, level: plan.iprWater });
  // inside the sheet pile the drawn ground is cut away: SiteIprBasin draws the exact berm / slope / bottom (section 1-1)
  t.dig({ x: w.x, z: w.z, yaw: w.yaw, w: w.w, d: w.d }, plan.iprSection[0][1]);
  if (plan.iprPump) shapeIprPumpGround(t, plan.iprPump);
  const replaced = new Set(plan.model?.replaces ?? []);
  for (const s of plan.structures) {
    if (replaced.has(s.id)) continue;
    if (s.kind === 'floc' || s.kind === 'sed' || s.kind === 'filter') add({ x: s.x, z: s.z, yaw: s.yaw, w: s.w - 0.6, d: s.d - 0.6, level: plan.pad + (s.h ?? 4.7) - WATER_IN_TANK, floor: plan.pad });
  }
}

/**
 * The Afilgate WTP site built from the general layout: boundary wall and gate, roads and drains painted on the pad,
 * the treatment units, CWR, pump house, OHT, buildings, the IPR with its water, name boards over every unit.
 */
export class SiteWtp {
  iprPump?: SiteIprPump;
  readonly root = new THREE.Group();
  private labels: THREE.Sprite[] = [];
  /** labels hidden whatever the setting (guided tour) */
  static quiet = false;
  private gates: { x: number; z: number; leaves: { pivot: THREE.Group; openAngle: number }[]; f: number; collider: ReturnType<PhysicsWorld['world']['createCollider']> }[] = [];
  private water: WaterMaterial;
  private body;

  constructor(
    private t: SiteTerrain,
    private plan: WtpPlan,
    private physics: PhysicsWorld,
    sky: SkyUniforms,
    model?: THREE.Object3D,
  ) {
    this.root.name = 'wtp';
    const R = physics.RAPIER;
    this.body = physics.world.createRigidBody(R.RigidBodyDesc.fixed());
    this.water = new WaterMaterial(sky);
    this.buildGround();
    this.buildWall();
    const replaced = new Set(plan.model?.replaces ?? []);
    const detailed = new Set(plan.detailed ?? []);
    for (const s of plan.structures) if (!(model && replaced.has(s.id)) && !detailed.has(s.id)) this.buildStructure(s);
    if (plan.ipr) this.buildStructure(plan.ipr.water); // sheet pile, capping beam, railing, basin lining
    if (model && plan.model) this.placeModel(model, plan.model);
    if (plan.oht && !detailed.has('oht')) this.buildOht();
    if (plan.iprPump) {
      this.iprPump = new SiteIprPump(plan.iprPump, physics, this);
      this.root.add(this.iprPump.root);
    }
    for (const p of plan.pools ?? []) this.buildPoolWater(p);
  }

  // ------------------------------------------------------------------ helpers
  /** Put a finished model at (x, z) with the plan's yaw, standing on the pad, with its solid parts as colliders. */
  /** The SketchUp treatment block: flat-shaded (the file carries no normals), shadows, a triangle-mesh collider per material. */
  private placeModel(model: THREE.Object3D, at: NonNullable<WtpPlan['model']>): void {
    model.position.set(at.x, at.y, at.z);
    model.rotation.y = at.yaw;
    // parts of the SketchUp model left out (by material name), e.g. the deck over the basins
    const hide = new Set(at.hide ?? []);
    const drop: THREE.Object3D[] = [];
    model.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && hide.has((m.material as THREE.Material).name)) drop.push(m);
    });
    for (const o of drop) o.removeFromParent();
    dropModelParts(model);
    // flat faces clipped away (model coordinates, a box per material): the part of every triangle that lies in the box (all
    // three corners within its height range) is cut out exactly, the rest kept, e.g. the cover slab over the open basins
    // + the holes for the walkway gratings (WtpGratings): the walkway top face (RL +13.80 .. +14.00) cut out under each one
    const cuts = [...(at.cut ?? []), ...GRATINGS.map(([x0, z0, x1, z1]) => ({ mat: 'cc_color', min: [x0, 7.0, z0] as [number, number, number], max: [x1, 7.2, z1] as [number, number, number] }))];
    for (const c of cuts) {
      model.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || (m.material as THREE.Material).name !== c.mat) return;
        const g = m.geometry;
        const p = g.attributes.position;
        const ix = g.index ? g.index.array : Uint32Array.from({ length: p.count }, (_, i) => i);
        const out: number[] = [];
        const P = (v: number): [number, number, number] => [p.getX(v), p.getY(v), p.getZ(v)];
        for (let i = 0; i < ix.length; i += 3) {
          const tri = [P(ix[i]), P(ix[i + 1]), P(ix[i + 2])];
          const flat = tri.every((q) => q[1] >= c.min[1] && q[1] <= c.max[1]);
          const touches = flat && tri.some((q) => q[0] > c.min[0]) && tri.some((q) => q[0] < c.max[0]) && tri.some((q) => q[2] > c.min[2]) && tri.some((q) => q[2] < c.max[2]);
          if (!touches) { for (const q of tri) out.push(...q); continue; }
          for (const poly of outsideOfRect(tri, c.min[0], c.min[2], c.max[0], c.max[2]))
            for (let k = 1; k + 1 < poly.length; k++) out.push(...poly[0], ...poly[k], ...poly[k + 1]);
        }
        const ng = new THREE.BufferGeometry();
        ng.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
        g.dispose();
        m.geometry = ng;
      });
    }
    model.updateMatrixWorld(true);
    const R = this.physics.RAPIER;
    model.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.castShadow = true;
      m.receiveShadow = true;
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      for (const mat of mats) {
        const sm = mat as THREE.MeshStandardMaterial;
        sm.flatShading = true;
        sm.side = THREE.DoubleSide;
        sm.needsUpdate = true;
      }
      const g = m.geometry;
      const pos = g.attributes.position;
      const verts = new Float32Array(pos.count * 3);
      const v = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
        verts[i * 3] = v.x; verts[i * 3 + 1] = v.y; verts[i * 3 + 2] = v.z;
      }
      const idx = g.index ? new Uint32Array(g.index.array) : Uint32Array.from({ length: pos.count }, (_, i) => i);
      this.physics.world.createCollider(R.ColliderDesc.trimesh(verts, idx), this.body);
    });
    this.root.add(model);
    this.label('Water treatment plant (flocculation, sedimentation, rapid sand filter)', at.x, at.y + 16, at.z);
  }

  place(b: BuiltBuilding, x: number, z: number, yaw: number, y = this.plan.pad): void {
    b.root.position.set(x, y, z);
    b.root.rotation.y = yaw;
    b.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.castShadow = true;
        m.receiveShadow = true;
      }
    });
    this.root.add(b.root);
    const R = this.physics.RAPIER;
    const q = new THREE.Quaternion();
    const v = new THREE.Vector3();
    b.root.updateMatrixWorld(true);
    for (const s of b.info.solids) {
      v.set(s.x, s.y, s.z).applyMatrix4(b.root.matrix);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw + s.yaw);
      this.physics.world.createCollider(R.ColliderDesc.cuboid(s.hx, s.hy, s.hz).setTranslation(v.x, v.y, v.z).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }), this.body);
    }
    for (const c of b.info.cyls) {
      v.set(c.x, c.y, c.z).applyMatrix4(b.root.matrix);
      this.physics.world.createCollider(R.ColliderDesc.cylinder(c.hh, c.r).setTranslation(v.x, v.y, v.z), this.body);
    }
  }

  label(text: string, x: number, y: number, z: number): void {
    const c = document.createElement('canvas');
    const ctx = c.getContext('2d')!;
    ctx.font = '600 44px system-ui, sans-serif';
    const w = Math.ceil(ctx.measureText(text).width) + 40;
    c.width = w;
    c.height = 72;
    ctx.font = '600 44px system-ui, sans-serif';
    ctx.fillStyle = 'rgba(14,32,44,0.82)';
    ctx.beginPath();
    ctx.roundRect(0, 0, w, 72, 16);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 20, 38);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: true, transparent: true, fog: false }));
    const H = 1.1;
    sp.scale.set((H * w) / 72, H, 1);
    sp.position.set(x, y, z);
    sp.renderOrder = 5;
    this.root.add(sp);
    this.labels.push(sp);
  }

  // ------------------------------------------------------------------ ground: pad paint (grass, roads, drains, IPR bank)
  private buildGround(): void {
    const p = this.plan;
    const yaw = p.yaw;
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    // site frame: u along model +X, v along model +Z
    const toUV = (x: number, z: number): [number, number] => [x * c - z * s, x * s + z * c];
    const fromUV = (u: number, v: number): [number, number] => [u * c + v * s, -u * s + v * c];
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const [x, z] of p.boundary) {
      const [u, v] = toUV(x, z);
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    }
    u0 -= 4; u1 += 4; v0 -= 4; v1 += 4;
    const PX = 4; // texture pixels per metre
    const cw = Math.ceil((u1 - u0) * PX);
    const ch = Math.ceil((v1 - v0) * PX);
    const cv = document.createElement('canvas');
    cv.width = cw;
    cv.height = ch;
    const g = cv.getContext('2d')!;
    const P = (x: number, z: number): [number, number] => {
      const [u, v] = toUV(x, z);
      return [(u - u0) * PX, (v - v0) * PX];
    };
    const path = (pts: [number, number][], close: boolean) => {
      g.beginPath();
      pts.forEach(([x, z], i) => (i ? g.lineTo(...P(x, z)) : g.moveTo(...P(x, z))));
      if (close) g.closePath();
    };
    const rectPts = (r: WtpStructure, grow = 0): [number, number][] =>
      [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => {
        const lx = (a * (r.w + grow)) / 2;
        const lz = (b * (r.d + grow)) / 2;
        return [r.x + lx * Math.cos(r.yaw) + lz * Math.sin(r.yaw), r.z - lx * Math.sin(r.yaw) + lz * Math.cos(r.yaw)];
      });
    // turf with a little noise
    g.fillStyle = '#5f7f45';
    path(p.boundary, true);
    g.fill();
    for (let i = 0; i < 9000; i++) {
      g.fillStyle = `rgba(${40 + Math.random() * 50},${70 + Math.random() * 60},${30 + Math.random() * 30},0.35)`;
      g.fillRect(Math.random() * cw, Math.random() * ch, 3, 3);
    }
    // IPR bank (light), then the basin lining (wet concrete / mud)
    if (p.ipr) {
      g.fillStyle = '#86a565';
      path(rectPts(p.ipr.bank), true);
      g.fill();
      g.fillStyle = '#9b988e'; // CC block pitching on the slopes
      path(rectPts(p.ipr.water), true);
      g.fill();
    }
    // concrete aprons round the process units and buildings
    g.fillStyle = '#b8b4aa';
    for (const st of p.structures) {
      if (st.kind === 'ipr' || st.kind === 'bank') continue;
      path(rectPts(st, 2.0), true);
      g.fill();
    }
    // roads (RCC) with edge lines
    for (const r of p.roads) {
      g.lineCap = 'butt';
      g.strokeStyle = r.name.startsWith('Parking') || r.name === 'Yard' ? '#a9a59c' : '#9c9a94';
      g.lineWidth = r.width * PX;
      path(r.pts, false);
      g.stroke();
      if (r.name.includes('RCC')) {
        g.strokeStyle = 'rgba(255,255,255,0.55)';
        g.lineWidth = 2;
        g.setLineDash([10, 10]);
        path(r.pts, false);
        g.stroke();
        g.setLineDash([]);
      }
    }
    // drains: dark channel with concrete lips
    for (const d of p.drains) {
      g.strokeStyle = '#c9c5bb';
      g.lineWidth = (d.width + 0.4) * PX;
      path(d.pts, false);
      g.stroke();
      g.strokeStyle = '#2b2f2c';
      g.lineWidth = d.width * PX;
      path(d.pts, false);
      g.stroke();
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    // a mesh over the pad that follows the ground (2 m grid), only cells inside the boundary (+3 m)
    const STEP = 2;
    const nu = Math.ceil((u1 - u0) / STEP);
    const nv = Math.ceil((v1 - v0) / STEP);
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    for (let j = 0; j <= nv; j++) {
      for (let i = 0; i <= nu; i++) {
        const u = u0 + i * STEP;
        const v = v0 + j * STEP;
        const [x, z] = fromUV(u, v);
        pos.push(x, this.t.visualAt(x, z) + 0.04, z); // level up to the IPR sheet pile / tank walls (cut by the hole shader)
        uv.push((u - u0) / (u1 - u0), 1 - (v - v0) / (v1 - v0));
      }
    }
    for (let j = 0; j < nv; j++) {
      for (let i = 0; i < nu; i++) {
        const [x, z] = fromUV(u0 + (i + 0.5) * STEP, v0 + (j + 0.5) * STEP);
        if (polyDist(p.boundary, x, z) > 1.5) continue;
        const a = j * (nu + 1) + i;
        idx.push(a, a + nu + 1, a + 1, a + 1, a + nu + 1, a + nu + 2);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const padMat = new THREE.MeshLambertMaterial({ map: tex, color: new THREE.Color().setScalar(0.62), polygonOffset: true, polygonOffsetFactor: -2 });
    padMat.onBeforeCompile = (sh) => applySiteHoles(sh);
    padMat.customProgramCacheKey = () => 'wtp-pad-holes';
    padMat.userData.ground = true;
    const mesh = new THREE.Mesh(geo, padMat);
    mesh.receiveShadow = true;
    mesh.name = 'wtp-pad';
    this.root.add(mesh);
  }

  // ------------------------------------------------------------------ boundary wall + gate
  private buildWall(): void {
    const p = this.plan;
    const pts = p.boundary;
    const H = 2.4;
    const T = 0.25;
    const gx = p.gate.x;
    const GATE = Math.hypot(p.gate.b[0] - p.gate.a[0], p.gate.b[1] - p.gate.a[1]);
    const R = this.physics.RAPIER;
    const k = new Kit();
    // the wall is built in world-aligned pieces: one Kit per segment so it can be turned to the segment direction
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const dirx = (b[0] - a[0]) / L;
      const dirz = (b[1] - a[1]) / L;
      const yaw = Math.atan2(-dirz, dirx); // model +X along the segment
      // gate gap on this segment?
      const tg = ((gx[0] - a[0]) * dirx + (gx[1] - a[1]) * dirz);
      const off = Math.abs(-(gx[0] - a[0]) * dirz + (gx[1] - a[1]) * dirx);
      const cuts: [number, number][] = off < 2 && tg > 0 && tg < L ? [[0, tg - GATE / 2], [tg + GATE / 2, L]] : [[0, L]];
      for (const [s0, s1] of cuts) {
        const len = s1 - s0;
        if (len < 0.3) continue;
        const kk = new Kit();
        kk.solidBlock(() => {
          kk.box(0, 0, 0, len, 0.35, T + 0.15, CONCRETE_DARK); // plinth
          kk.box(0, 0.35, 0, len, H - 0.35, T, 0xd6cfc0);
          kk.box(0, H, 0, len + 0.05, 0.08, T + 0.1, 0x9c968a); // coping
          const n = Math.max(1, Math.round(len / 3));
          for (let q = 0; q <= n; q++) kk.box(-len / 2 + (q * len) / n, 0, 0, 0.4, H + 0.2, 0.4, 0xcdc5b4); // pillars every ~3 m
        });
        const mid = s0 + len / 2;
        this.place(kk.finish(len, T, H), a[0] + dirx * mid, a[1] + dirz * mid, yaw, this.t.surfaceAt(a[0] + dirx * mid, a[1] + dirz * mid) - 0.05);
      }
      // the gate: two pillars and two steel leaves on hinges; they swing open (inwards) when the player or the Jeep comes near
      if (cuts.length === 2) {
        const gk = new Kit();
        gk.solidBlock(() => {
          for (const sgn of [-1, 1]) {
            gk.box((sgn * (GATE + 0.6)) / 2, 0, 0, 0.6, 3.0, 0.6, 0xcdc5b4);
            gk.box((sgn * (GATE + 0.6)) / 2, 3.0, 0, 0.8, 0.12, 0.8, 0x9c968a);
          }
        });
        const gpx = a[0] + dirx * tg;
        const gpz = a[1] + dirz * tg;
        const gy = this.t.surfaceAt(gpx, gpz);
        this.place(gk.finish(GATE, 1, 3), gpx, gpz, yaw);
        // which side of the wall is inside (model +Z or -Z)
        const inZ = polyDist(pts, gpx + Math.sin(yaw) * 3, gpz + Math.cos(yaw) * 3) < 0 ? 1 : -1;
        const frame = new THREE.Group();
        frame.position.set(gpx, gy, gpz);
        frame.rotation.y = yaw;
        this.root.add(frame);
        const leafW = GATE / 2 - 0.1;
        const mat = new THREE.MeshLambertMaterial({ color: 0x2e5d7a });
        const leaves: { pivot: THREE.Group; openAngle: number }[] = [];
        for (const sgn of [-1, 1]) {
          const pivot = new THREE.Group();
          pivot.position.set((sgn * GATE) / 2, 0.1, 0);
          // leaf: frame + vertical bars (steel), from the hinge towards the middle
          const g = new THREE.Group();
          const bar = (x: number, y: number, w: number, h: number) => {
            const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.06), mat);
            m.position.set(x, y, 0);
            m.castShadow = true;
            g.add(m);
          };
          const dir = -sgn; // the leaf runs from the hinge towards the centre
          bar((dir * leafW) / 2, 0.05, leafW, 0.1);
          bar((dir * leafW) / 2, 1.95, leafW, 0.1);
          bar((dir * leafW) / 2, 1.0, leafW, 0.06);
          for (let x = 0; x <= leafW + 0.01; x += 0.15) bar(dir * x, 1.0, 0.04, 2.0);
          pivot.add(g);
          frame.add(pivot);
          // left leaf (hinge at -X) points along +X; turning by -inZ*90 deg points it inside; the right leaf the other way
          leaves.push({ pivot, openAngle: sgn < 0 ? -inZ * (Math.PI / 2) : inZ * (Math.PI / 2) });
        }
        const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
        const col = this.physics.world.createCollider(R.ColliderDesc.cuboid(GATE / 2, 1.1, 0.08).setTranslation(gpx, gy + 1.1, gpz).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }), this.body);
        this.gates.push({ x: gpx, z: gpz, leaves, f: 0, collider: col });
        this.label(this.plan.gate.name ?? 'Main gate', gpx, this.plan.pad + 4.2, gpz);
      }
    }
    void k;
    void R;
  }

  // ------------------------------------------------------------------ structures
  private buildStructure(s: WtpStructure): void {
    const pad = this.plan.pad;
    const h = s.h ?? 4;
    const k = new Kit();
    let labelY = h + 1.6;
    switch (s.kind) {
      case 'building': {
        const floors = s.floors ?? 1;
        const fh = h / floors;
        k.box(0, 0, 0, s.w + 0.5, 0.45, s.d + 0.5, CONCRETE_DARK); // plinth
        k.doorStyle({ w: Math.min(2.2, s.w * 0.35), h: Math.min(2.4, fh - 0.4) }, () => k.box(0, 0.45, 0, s.w, h - 0.45, s.d, s.color ?? 0xe3dccb));
        k.parapet(0, h, 0, s.w + 0.1, s.d + 0.1, 0.8, 0.2, 0xf2eee4);
        const cols = Math.max(1, Math.round(s.w / 3.2));
        const rows = Math.max(1, Math.round(s.d / 3.2));
        const g = { y0: 0.45, floors, floorH: fh, ww: 1.2, wh: Math.min(1.4, fh - 1.4), sill: 0.95, glass: 0x355a70, frame: 0xf4efe4 };
        if (s.w > 3.2) {
          k.windowGrid('front', 0, 0, s.w, s.d, { ...g, cols, skip: (f, c) => f === 0 && c === Math.floor(cols / 2) });
          k.windowGrid('back', 0, 0, s.w, s.d, { ...g, cols });
        }
        if (s.d > 3.2) {
          k.windowGrid('left', 0, 0, s.w, s.d, { ...g, cols: rows });
          k.windowGrid('right', 0, 0, s.w, s.d, { ...g, cols: rows });
        }
        for (let f = 1; f < floors; f++) k.box(0, 0.45 + f * fh - 0.1, 0, s.w + 0.16, 0.2, s.d + 0.16, 0xf4efe4);
        labelY = h + 2.4;
        break;
      }
      case 'shed': {
        if (s.id === 'warehouse-shade') {
          // a small cantilever canopy over the warehouse roller shutter: no columns, hung from the warehouse wall (x -w/2)
          const x0 = -s.w / 2;
          const D = 3.0;
          const W = 6.0;
          const y = 3.5;
          k.box(x0 + D / 2, y, 0, D, 0.06, W, 0x8d9aa0); // profiled sheet
          k.box(x0 + D, y - 0.25, 0, 0.08, 0.3, W, 0x6f7a80); // fascia / gutter
          for (const z of [-W / 2 + 0.2, -W / 6, W / 6, W / 2 - 0.2]) k.box(x0 + D / 2, y - 0.2, z, D, 0.2, 0.1, 0x6f7a80); // cantilever ISMC
          for (const z of [-W / 2 + 0.2, W / 2 - 0.2]) {
            // tie rods from the outer end up to the wall, 1.2 m above
            const n = 8;
            for (let i = 0; i < n; i++) k.box(x0 + (D * (i + 0.5)) / n, y + (1.2 * (n - i - 0.5)) / n, z, D / n + 0.02, 0.05, 0.05, 0x6f7a80);
          }
          labelY = y + 2;
          break;
        }
        k.solidBlock(() => {
          for (const x of [-s.w / 2 + 0.2, s.w / 2 - 0.2]) {
            for (const z of [-s.d / 2 + 0.2, 0, s.d / 2 - 0.2]) {
              // the warehouse shade: no middle post on the warehouse side, it would stand in front of the roller shutter
              if (z === 0 && x < 0 && s.id === 'warehouse-shade') continue;
              k.box(x, 0, z, 0.25, h, 0.25, 0x6f7a80);
            }
          }
        });
        k.tinRoof(0, h, 0, s.w + 0.6, s.d + 0.6, 0.8, 0x8d9aa0, 0xb6c0c4);
        break;
      }
      case 'channel': {
        k.solidBlock(() => {
          k.box(0, 0, 0, s.w, h, s.d, CONCRETE);
          k.box(0, h, 0, s.w, 0.05, s.d * 0.6, 0x3b6e7a); // water in the open channel
          // railing
          for (const z of [-s.d / 2 + 0.05, s.d / 2 - 0.05]) k.box(0, h + 1.0, z, s.w, 0.06, 0.06, 0xd8c23a);
        });
        break;
      }
      case 'floc':
      case 'sed':
      case 'filter': {
        const T = 0.3;
        k.solidBlock(() => {
          // outer walls (open tank, top at +h), walkway slab on top of the long walls, railing
          k.box(0, 0, -s.d / 2 + T / 2, s.w, h, T, CONCRETE);
          k.box(0, 0, s.d / 2 - T / 2, s.w, h, T, CONCRETE);
          k.box(-s.w / 2 + T / 2, 0, 0, T, h, s.d - 2 * T, CONCRETE);
          k.box(s.w / 2 - T / 2, 0, 0, T, h, s.d - 2 * T, CONCRETE);
          k.box(0, 0, 0, s.w - 2 * T, 0.3, s.d - 2 * T, CONCRETE_DARK); // floor
          for (const z of [-s.d / 2 + 0.05, s.d / 2 - 0.05]) {
            k.box(0, h + 1.0, z, s.w, 0.06, 0.06, 0xd8c23a);
            for (let x = -s.w / 2; x <= s.w / 2 + 0.01; x += 2) k.box(x, h, z, 0.05, 1.0, 0.05, 0xd8c23a);
          }
          if (s.kind === 'floc') {
            // hydraulic flocculator: baffle walls across the flow, staggered (around-the-end channels)
            const n = 14;
            for (let i = 1; i < n; i++) {
              const x = -s.w / 2 + (i * s.w) / n;
              const gap = 1.2;
              const z0 = i % 2 ? -s.d / 2 + T + gap : -s.d / 2 + T;
              const z1 = i % 2 ? s.d / 2 - T : s.d / 2 - T - gap;
              k.box(x, 0.3, (z0 + z1) / 2, 0.15, h - 0.6, z1 - z0, CONCRETE);
            }
            // centre partition into two trains
            k.box(0, 0.3, 0, s.w - 2 * T, h - 0.3, 0.2, CONCRETE);
          } else if (s.kind === 'sed') {
            // two basins, each with tube / plate settler packs (inclined plates, drawn as dense blue slats) and launders
            k.box(0, 0.3, 0, s.w - 2 * T, h - 0.3, 0.3, CONCRETE);
            for (const side of [-1, 1]) {
              const zc = (side * s.d) / 4;
              for (let x = -s.w / 2 + 3; x < s.w / 2 - 1; x += 0.5) k.box(x, h - 2.3, zc, 0.04, 1.2, s.d / 2 - 1.2, 0x2e6fa8);
              for (let x = -s.w / 2 + 3; x < s.w / 2 - 1; x += 3) k.box(x, h - 0.9, zc, 0.35, 0.4, s.d / 2 - 1.0, 0xd8d8d8); // launders
            }
          } else {
            // rapid sand filter: 2 rows x 4 cells, central piping gallery, sand bed, wash-water troughs
            const gal = 3.0;
            k.box(0, 0.3, -gal / 2, s.w - 2 * T, h - 0.3, 0.3, CONCRETE);
            k.box(0, 0.3, gal / 2, s.w - 2 * T, h - 0.3, 0.3, CONCRETE);
            k.box(0, h - 0.15, 0, s.w - 2 * T, 0.15, gal, CONCRETE_DARK); // gallery roof = walkway
            const cells = 4;
            for (let i = 1; i < cells; i++) {
              const x = -s.w / 2 + (i * s.w) / cells;
              k.box(x, 0.3, -s.d / 4 - gal / 4, 0.3, h - 0.3, s.d / 2 - gal / 2, CONCRETE);
              k.box(x, 0.3, s.d / 4 + gal / 4, 0.3, h - 0.3, s.d / 2 - gal / 2, CONCRETE);
            }
            for (const side of [-1, 1]) {
              const zc = side * (s.d / 4 + gal / 4);
              k.box(0, 0.3, zc, s.w - 2 * T, 1.8, s.d / 2 - gal / 2 - 0.4, 0xcbb98d); // gravel + sand bed
              for (let i = 0; i < cells; i++) k.box(-s.w / 2 + ((i + 0.5) * s.w) / cells, h - 1.4, zc, 0.5, 0.5, s.d / 2 - gal / 2 - 0.6, 0xe2e2e2); // wash troughs
            }
          }
        });
        labelY = h + 3.2;
        break;
      }
      case 'cwr': {
        // clear water reservoir: below ground, the roof slab 1.2 m up, manholes, vents, a ladder hatch
        k.solidBlock(() => {
          k.box(0, 0, 0, s.w, h, s.d, CONCRETE);
          for (let x = -s.w / 2 + 3; x < s.w / 2; x += 6) for (let z = -s.d / 2 + 3; z < s.d / 2; z += 6) k.box(x, h, z, 0.8, 0.12, 0.8, 0x4a4f52);
        });
        for (let x = -s.w / 2 + 6; x < s.w / 2; x += 8) {
          k.cyl(x, h, s.d / 2 - 2, 0.12, 0.12, 1.4, 0x9aa4a8, 8);
          k.cyl(x, h + 1.4, s.d / 2 - 2, 0.25, 0.25, 0.25, 0x9aa4a8, 8);
        }
        labelY = h + 2.5;
        break;
      }
      case 'chamber': {
        k.solidBlock(() => {
          k.box(0, 0, 0, s.w, h, s.d, CONCRETE);
          k.box(0, h, 0, Math.min(1.2, s.w * 0.6), 0.06, Math.min(1.2, s.d * 0.6), 0x3d4245);
        });
        labelY = h + 1.8;
        break;
      }
      case 'ipr': {
        // steel sheet-pile wall on the 140 x 150 m line, 16 m long, its top 150 over the max WL (+6.50) with an RCC capping beam,
        // the GI pipe railing on top (drawing KWSP2-AWTP-IPR-S-02 section 1-1, PDF p63)
        const top = pad + 0.15;
        const pileFoot = top - 16;
        const T = 0.5;
        const ipr = new Kit();
        // the pumping station bridge crosses the west sheet pile: no capping beam / railing there, the pile stops under the bridge (+5.50)
        const gap = this.iprBridgeGap(s);
        const west: [number, number][] = gap ? [[-s.d / 2, gap[0]], [gap[1], s.d / 2]] : [[-s.d / 2, s.d / 2]];
        const walls: [number, number, number, number][] = [[0, -s.d / 2, s.w + T, T], [0, s.d / 2, s.w + T, T], [s.w / 2, 0, T, s.d]];
        for (const [a, b] of west) walls.push([-s.w / 2, (a + b) / 2, T, b - a]);
        ipr.solidBlock(() => {
          for (const [cx, cz, w, d] of walls) {
            ipr.box(cx, pileFoot - pad, cz, w, pad - 0.4 - pileFoot, d, 0x5d6168); // sheet pile
            // capping beam, 1.6 x the pile line thick (only the thin side: the east / west lines run along z, the old code made them
            // 1.6 x as LONG and the beam stuck out 45 m past both corners, through the boundary wall)
            ipr.box(cx, -0.4, cz, w === T ? T * 1.6 : w, top - pad + 0.4, d === T ? T * 1.6 : d, CONCRETE);
          }
          if (gap) ipr.box(-s.w / 2, pileFoot - pad, (gap[0] + gap[1]) / 2, T, 5.5 - pileFoot, gap[1] - gap[0], 0x5d6168);
        });
        {
          const rails: [number, number, number, number][] = [[0, -s.d / 2, s.w, 0], [0, s.d / 2, s.w, 0], [s.w / 2, 0, 0, s.d]];
          for (const [a, b] of west) rails.push([-s.w / 2, (a + b) / 2, 0, b - a]);
          for (const [cx, cz, w, d] of rails) {
            ipr.furn(cx, top - pad + 0.95, cz, Math.max(w, 0.06), 0.06, Math.max(d, 0.06), 0xb7bcc2, false); // top rail
            ipr.furn(cx, top - pad + 0.5, cz, Math.max(w, 0.05), 0.05, Math.max(d, 0.05), 0xb7bcc2, false); // mid rail
          }
          for (let a = -s.w / 2; a <= s.w / 2; a += 3.2) for (const zz of [-s.d / 2, s.d / 2]) ipr.furn(a, top - pad, zz, 0.06, 1.0, 0.06, 0xb7bcc2, false);
          for (let b = -s.d / 2; b <= s.d / 2; b += 3.2) {
            for (const xx of [-s.w / 2, s.w / 2]) {
              if (xx < 0 && gap && b > gap[0] - 0.1 && b < gap[1] + 0.1) continue;
              ipr.furn(xx, top - pad, b, 0.06, 1.0, 0.06, 0xb7bcc2, false);
            }
          }
          if (gap) for (const b of gap) ipr.furn(-s.w / 2, top - pad, b, 0.06, 1.0, 0.06, 0xb7bcc2, false);
        }
        this.place(ipr.finish(s.w, s.d, 2), s.x, s.z, s.yaw);
        this.root.add(buildIprBasin(s, this.plan.iprSection, this.physics));
        this.root.add(buildIprAnchors(s, top, gap));
        this.label(s.name, s.x, pad + 6, s.z);
        return;
      }
      default:
        return;
    }
    const base = s.y0 ?? pad;
    this.place(k.finish(s.w, s.d, h), s.x, s.z, s.yaw, base);
    if (!s.name.startsWith('_')) this.label(s.name, s.x, base + labelY, s.z);
  }

  /** Along the west side of the IPR (model Z of the IPR), the stretch the pumping station bridge (6.4 m) crosses, or null. */
  private iprBridgeGap(s: WtpStructure): [number, number] | null {
    const p = this.plan.iprPump;
    if (!p) return null;
    const lz = (p.x - s.x) * Math.sin(s.yaw) + (p.z - s.z) * Math.cos(s.yaw);
    return [lz - 3.3, lz + 3.3];
  }

  /** Overhead tank (400 m3): RCC shaft + ring of columns with bracing, the tank on top, ladder and railing. */
  private buildOht(): void {
    const o = this.plan.oht!;
    const k = new Kit();
    const H = o.h - 6; // top of the staging
    k.solidBlock(() => {
      k.box(0, 0, 0, 1.2 * o.r * 2, 0.6, 1.2 * o.r * 2, CONCRETE_DARK);
    });
    const nCol = 8;
    const rc = o.r * 0.78;
    for (let i = 0; i < nCol; i++) {
      const a = (i / nCol) * Math.PI * 2;
      k.cyl(Math.cos(a) * rc, 0.6, Math.sin(a) * rc, 0.3, 0.3, H - 0.6, CONCRETE, 10);
    }
    for (let y = 4; y < H; y += 4) {
      for (let i = 0; i < nCol; i++) {
        const a0 = (i / nCol) * Math.PI * 2;
        const a1 = ((i + 1) / nCol) * Math.PI * 2;
        const x0 = Math.cos(a0) * rc, z0 = Math.sin(a0) * rc, x1 = Math.cos(a1) * rc, z1 = Math.sin(a1) * rc;
        k.local((x0 + x1) / 2, 0, (z0 + z1) / 2, -Math.atan2(z1 - z0, x1 - x0), () => k.box(0, y, 0, Math.hypot(x1 - x0, z1 - z0), 0.4, 0.3, CONCRETE));
      }
    }
    k.cyl(0, 0.6, 0, 0.9, 0.9, H - 0.6, CONCRETE, 14); // central shaft (staircase / pipes)
    k.cyl(0, H, 0, o.r * 0.9, o.r, 1.0, CONCRETE, 28); // conical bottom ring
    k.cyl(0, H + 1.0, 0, o.r, o.r, 4.2, 0xe6e1d6, 32); // tank wall
    k.cyl(0, H + 5.2, 0, o.r + 0.1, 0.8, 0.9, 0xd2ccbf, 32); // roof
    k.cyl(0, H + 6.1, 0, 0.5, 0.5, 0.5, 0x9aa4a8, 10);
    k.cyl(0, H + 1.0, 0, o.r + 0.9, o.r + 0.9, 0.15, CONCRETE_DARK, 32); // gallery slab
    this.place(k.finish(o.r * 2, o.r * 2, o.h), o.x, o.z, this.plan.yaw);
    // solid core for the player / Jeep
    const R = this.physics.RAPIER;
    this.physics.world.createCollider(R.ColliderDesc.cylinder(H / 2, 0.9).setTranslation(o.x, this.plan.pad + H / 2, o.z), this.body);
    this.label(`Overhead tank (${o.capacity})`, o.x, this.plan.pad + o.h + 2, o.z);
  }

  // ------------------------------------------------------------------ water in the IPR and the tanks
  buildPoolWater(p: Pool): void {
    const S = 4;
    const nx = Math.max(2, Math.ceil(p.w / S));
    const nz = Math.max(2, Math.ceil(p.d / S));
    const g = p.r !== undefined ? new THREE.CircleGeometry(p.r, 48) : new THREE.PlaneGeometry(p.w, p.d, nx, nz);
    g.rotateX(-Math.PI / 2);
    const n = g.attributes.position.count;
    const depth = new Float32Array(n);
    const flow = new Float32Array(n * 2);
    const step = new Float32Array(n).fill(S);
    const pos = g.attributes.position;
    const c = Math.cos(p.yaw);
    const s = Math.sin(p.yaw);
    for (let i = 0; i < n; i++) {
      const lx = pos.getX(i);
      const lz = pos.getZ(i);
      const x = p.x + lx * c + lz * s;
      const z = p.z - lx * s + lz * c;
      depth[i] = Math.max(0.05, p.level - (p.floor ?? this.t.heightAt(x, z)));
    }
    g.setAttribute('aDepth', new THREE.BufferAttribute(depth, 1));
    g.setAttribute('aFlow', new THREE.BufferAttribute(flow, 2));
    g.setAttribute('aStep', new THREE.BufferAttribute(step, 1));
    const m = new THREE.Mesh(g, this.water.material);
    m.position.set(p.x, p.level, p.z);
    m.rotation.y = p.yaw;
    m.renderOrder = 2;
    this.root.add(m);
  }

  private lp = new THREE.Vector3();
  /** `ox`, `oz` = floating origin (absolute = scene + origin). */
  /**
   * Automatic gates: they open slowly (about 5 s) when the player or the Jeep (absolute positions) is within 12 m, and close
   * again when nobody is near. While a gate is shut its collider blocks the way.
   */
  updateGates(dt: number, near: THREE.Vector3[]): void {
    for (const g of this.gates) {
      const want = near.some((p) => Math.hypot(p.x - g.x, p.z - g.z) < 12) ? 1 : 0;
      const step = dt / 5;
      g.f = want > g.f ? Math.min(1, g.f + step) : Math.max(0, g.f - step);
      const e = g.f * g.f * (3 - 2 * g.f);
      for (const l of g.leaves) l.pivot.rotation.y = l.openAngle * e;
      g.collider.setEnabled(g.f < 0.05);
    }
  }

  update(time: number, camera: THREE.Camera, ox = 0, oz = 0): void {
    this.water.update(time, ox, oz);
    // name boards only near the camera
    const mode = Settings.get().labels;
    for (const l of this.labels) l.visible = SiteWtp.quiet ? false : mode === 'all' ? true : mode === 'off' ? false : l.getWorldPosition(this.lp).distanceTo(camera.position) < 160;
  }
}

type V3 = [number, number, number];
/** Clip a convex polygon to the half-plane where (axis 0 = x, 2 = z) sign * (q[axis] - v) >= 0. */
function clipHalf(poly: V3[], axis: 0 | 2, v: number, sign: 1 | -1): V3[] {
  const res: V3[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const da = sign * (a[axis] - v);
    const db = sign * (b[axis] - v);
    if (da >= 0) res.push(a);
    if ((da >= 0) !== (db >= 0)) {
      const t = da / (da - db);
      res.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
    }
  }
  return res;
}

/** The parts of a triangle outside the rectangle [x0, x1] x [z0, z1] (XZ), as convex polygons. */
function outsideOfRect(tri: V3[], x0: number, z0: number, x1: number, z1: number): V3[][] {
  const left = clipHalf(tri, 0, x0, -1);
  const right = clipHalf(tri, 0, x1, 1);
  const mid = clipHalf(clipHalf(tri, 0, x0, 1), 0, x1, -1);
  const front = clipHalf(mid, 2, z0, -1);
  const back = clipHalf(mid, 2, z1, 1);
  return [left, right, front, back].filter((q) => q.length >= 3);
}

function polyDist(poly: [number, number][], x: number, z: number): number {
  let inside = false;
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, az] = poly[j];
    const [bx, bz] = poly[i];
    if ((bz > z) !== (az > z) && x < ((ax - bx) * (z - bz)) / (az - bz) + bx) inside = !inside;
    const vx = bx - ax;
    const vz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / (vx * vx + vz * vz || 1)));
    best = Math.min(best, Math.hypot(x - ax - t * vx, z - az - t * vz));
  }
  return inside ? -best : best;
}
