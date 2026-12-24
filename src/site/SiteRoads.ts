import * as THREE from 'three';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { SiteTerrain } from './SiteTerrain';
import type { SiteLayout } from './SiteWorld';

/** A polyline moved sideways by `off` m (+ = left of the point order, x east / z south). */
export function offsetLine(pts: [number, number][], off: number): [number, number][] {
  return pts.map(([x, z], i) => {
    const [ax, az] = pts[Math.max(0, i - 1)];
    const [bx, bz] = pts[Math.min(pts.length - 1, i + 1)];
    const L = Math.hypot(bx - ax, bz - az) || 1;
    const tx = (bx - ax) / L;
    const tz = (bz - az) / L;
    return [x + tz * off, z - tx * off];
  });
}

/** Road surface textures: asphalt with the markings of the street view (white edge lines, dashed centre line) or a bazar dirt road. */
export function roadTexture(kind: string): THREE.CanvasTexture {
  const W = 128;
  const H = 512; // one repeat = 12 m of road
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  let seed = kind.length * 977;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  if (kind === 'bazar') {
    g.fillStyle = '#9c7a58';
    g.fillRect(0, 0, W, H);
    for (let i = 0; i < 2600; i++) {
      const v = 120 + rnd() * 60;
      g.fillStyle = `rgba(${v + 20},${v - 5},${v - 40},${0.35 + rnd() * 0.3})`;
      g.fillRect(rnd() * W, rnd() * H, 1 + rnd() * 3, 1 + rnd() * 3);
    }
    // wheel tracks
    for (const x of [0.3, 0.42, 0.58, 0.7]) {
      g.fillStyle = 'rgba(80,58,40,0.25)';
      g.fillRect(x * W - 3, 0, 6, H);
    }
  } else {
    g.fillStyle = '#5c5f63';
    g.fillRect(0, 0, W, H);
    for (let i = 0; i < 3000; i++) {
      const v = 70 + rnd() * 50;
      g.fillStyle = `rgba(${v},${v},${v + 4},${0.4 + rnd() * 0.4})`;
      g.fillRect(rnd() * W, rnd() * H, 1 + rnd() * 2, 1 + rnd() * 2);
    }
    // worn edges, white edge lines, dashed centre line (3 m dash, 9 m gap)
    g.fillStyle = 'rgba(150,140,120,0.35)';
    g.fillRect(0, 0, 4, H);
    g.fillRect(W - 4, 0, 4, H);
    g.fillStyle = '#e9e7df';
    g.fillRect(5, 0, 3, H);
    g.fillRect(W - 8, 0, 3, H);
    if (kind !== 'link') g.fillRect(W / 2 - 1.5, 0, 3, H / 4);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/**
 * The three roads of the user's map (N709, N7 Dhaka-Khulna highway, Afil Jute Mill road) with their roadside: road surface
 * ribbons on the ground, concrete electric poles with sagging wires, banners on bamboo frames, speed breakers.
 */
export class SiteRoads {
  readonly root = new THREE.Group();

  constructor(
    private layout: SiteLayout,
    private terrain: SiteTerrain,
    physics: PhysicsWorld,
  ) {
    this.root.name = 'site-roads';
    const R = physics.RAPIER;
    const body = physics.world.createRigidBody(R.RigidBodyDesc.fixed());
    const kinds = layout.roadKinds ?? {};
    // at a joint the main road is drawn on top (its markings run through): N7, then N709, the mill road, the gate links
    const PRIORITY: Record<string, number> = { n7: 3, n709: 2, bazar: 1, link: 0 };
    for (const [name, pts] of Object.entries(layout.roads)) {
      const kind = kinds[name];
      if (!kind) continue;
      this.root.add(this.ribbon(pts, layout.roadWidths?.[name] ?? 6, kind, PRIORITY[kind] ?? 0));
    }
    this.buildPoles(R);
    this.buildSigns(R);
    this.buildBumps(R);
    for (const d of this.colliders) physics.world.createCollider(d, body);
  }

  private colliders: import('@dimforge/rapier3d-compat').ColliderDesc[] = [];

  private ribbon(pts: [number, number][], width: number, kind: string, order: number): THREE.Mesh {
    const t = this.terrain;
    // resample every 2 m so the ribbon follows the ground
    const dense: [number, number][] = [];
    for (let i = 1; i < pts.length; i++) {
      const [ax, az] = pts[i - 1];
      const [bx, bz] = pts[i];
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 2));
      for (let k = i === 1 ? 0 : 1; k <= n; k++) dense.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n]);
    }
    const L = offsetLine(dense, width / 2);
    const Rr = offsetLine(dense, -width / 2);
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    let s = 0;
    for (let i = 0; i < dense.length; i++) {
      if (i) s += Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][1] - dense[i - 1][1]);
      for (const [p, u] of [[L[i], 0], [Rr[i], 1]] as const) {
        pos.push(p[0], t.surfaceAt(p[0], p[1]) + 0.06, p[1]);
        uv.push(u, s / 12);
      }
      if (i) {
        const a = (i - 1) * 2;
        idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    const mat = new THREE.MeshLambertMaterial({ map: roadTexture(kind), polygonOffset: true, polygonOffsetFactor: -3 - order, polygonOffsetUnits: -3 - order, side: THREE.DoubleSide });
    mat.userData.ground = true;
    const m = new THREE.Mesh(g, mat);
    m.receiveShadow = true;
    m.name = 'road-' + kind;
    return m;
  }

  /** Concrete poles (9 m) with a cross-arm and three insulators, wires sagging between them. */
  private buildPoles(R: PhysicsWorld['RAPIER']): void {
    const runs = this.layout.poles ?? [];
    if (!runs.length) return;
    const H = 9;
    const pole = new THREE.CylinderGeometry(0.1, 0.17, H, 8);
    pole.translate(0, H / 2, 0);
    const arm = new THREE.BoxGeometry(1.8, 0.12, 0.12);
    arm.translate(0, H - 0.5, 0);
    const ins = new THREE.CylinderGeometry(0.05, 0.05, 0.25, 6);
    const n = runs.reduce((a, r) => a + r.length, 0);
    const poleM = new THREE.InstancedMesh(pole, new THREE.MeshLambertMaterial({ color: 0xb9b5ab }), n);
    const armM = new THREE.InstancedMesh(arm, new THREE.MeshLambertMaterial({ color: 0x5d5f62 }), n);
    const insM = new THREE.InstancedMesh(ins, new THREE.MeshLambertMaterial({ color: 0xe8e4da }), n * 3);
    const wires: number[] = [];
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    let k = 0;
    const OFF = [-0.75, 0, 0.75];
    for (const run of runs) {
      const tops: THREE.Vector3[][] = [];
      run.forEach(([x, z], i) => {
        const [ax, az] = run[Math.max(0, i - 1)];
        const [bx, bz] = run[Math.min(run.length - 1, i + 1)];
        const yaw = Math.atan2(bx - ax, bz - az) + Math.PI / 2; // cross-arm across the line
        const y = this.terrain.heightAt(x, z) - 0.2;
        q.setFromAxisAngle(up, yaw);
        m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(1, 1, 1));
        poleM.setMatrixAt(k, m);
        armM.setMatrixAt(k, m);
        const ax2 = Math.cos(yaw);
        const az2 = -Math.sin(yaw);
        const pts: THREE.Vector3[] = [];
        OFF.forEach((o, j) => {
          const p = new THREE.Vector3(x + ax2 * o, y + H - 0.3, z + az2 * o);
          m.makeTranslation(p.x, p.y, p.z);
          insM.setMatrixAt(k * 3 + j, m);
          pts.push(p.clone().setY(p.y + 0.13));
        });
        tops.push(pts);
        this.colliders.push(R.ColliderDesc.cylinder(H / 2, 0.16).setTranslation(x, y + H / 2, z));
        k++;
      });
      // wires: 8 pieces per span, 0.6 m sag
      for (let i = 1; i < tops.length; i++) {
        for (let j = 0; j < 3; j++) {
          const a = tops[i - 1][j];
          const b = tops[i][j];
          for (let s = 0; s < 8; s++) {
            const f0 = s / 8;
            const f1 = (s + 1) / 8;
            const sag = (f: number) => -0.6 * 4 * f * (1 - f);
            wires.push(a.x + (b.x - a.x) * f0, a.y + (b.y - a.y) * f0 + sag(f0), a.z + (b.z - a.z) * f0);
            wires.push(a.x + (b.x - a.x) * f1, a.y + (b.y - a.y) * f1 + sag(f1), a.z + (b.z - a.z) * f1);
          }
        }
      }
    }
    for (const im of [poleM, armM, insM]) {
      im.castShadow = true;
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere();
      this.root.add(im);
    }
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.Float32BufferAttribute(wires, 3));
    const wl = new THREE.LineSegments(wg, new THREE.LineBasicMaterial({ color: 0x222426 }));
    wl.name = 'power-wires';
    this.root.add(wl);
  }

  /** Banners (coloured boards) on bamboo frames, like the ones by the bus stand. */
  private buildSigns(R: PhysicsWorld['RAPIER']): void {
    const COL = ['#1f5fb0', '#e2c21e', '#c0392b', '#2e8b57'];
    for (const s of this.layout.signs ?? []) {
      const grp = new THREE.Group();
      const y = this.terrain.heightAt(s.x, s.z);
      grp.position.set(s.x, y, s.z);
      grp.rotation.y = s.yaw;
      const bamboo = new THREE.MeshLambertMaterial({ color: 0xb89a62 });
      for (const px of [-1.9, 1.9]) {
        const p = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 5.2, 6), bamboo);
        p.position.set(px, 2.6, 0);
        p.castShadow = true;
        grp.add(p);
        this.colliders.push(R.ColliderDesc.cylinder(2.6, 0.08).setTranslation(s.x + Math.cos(s.yaw) * px, y + 2.6, s.z - Math.sin(s.yaw) * px));
      }
      for (const py of [2.3, 4.9]) {
        const b = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 4.2, 6), bamboo);
        b.rotation.z = Math.PI / 2;
        b.position.set(0, py, 0.02);
        grp.add(b);
      }
      // the board: a coloured banner with a light text band
      const c = document.createElement('canvas');
      c.width = 256;
      c.height = 128;
      const g = c.getContext('2d')!;
      g.fillStyle = COL[s.seed % COL.length];
      g.fillRect(0, 0, 256, 128);
      g.fillStyle = 'rgba(255,255,255,.9)';
      g.fillRect(16, 20, 224, 26);
      g.fillRect(16, 60, 150, 16);
      g.fillRect(16, 86, 190, 16);
      g.fillStyle = '#d33';
      g.beginPath();
      g.arc(214, 90, 22, 0, Math.PI * 2);
      g.fill();
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      const board = new THREE.Mesh(new THREE.PlaneGeometry(3.8, 1.9), new THREE.MeshLambertMaterial({ map: tex, side: THREE.DoubleSide }));
      board.position.set(0, 3.6, 0.08);
      board.castShadow = true;
      grp.add(board);
      this.root.add(grp);
    }
  }

  /** Speed breakers: a low hump across the road with white stripes. */
  private buildBumps(R: PhysicsWorld['RAPIER']): void {
    const stripeTex = (() => {
      const c = document.createElement('canvas');
      c.width = 64;
      c.height = 8;
      const g = c.getContext('2d')!;
      for (let i = 0; i < 8; i++) {
        g.fillStyle = i % 2 ? '#e9e7df' : '#4d5055';
        g.fillRect(i * 8, 0, 8, 8);
      }
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    })();
    for (const b of this.layout.bumps ?? []) {
      const y = this.terrain.surfaceAt(b.x, b.z);
      const g = new THREE.CylinderGeometry(0.9, 0.9, b.w, 16, 1, false, Math.PI / 2 - 0.33, 0.66);
      g.rotateZ(Math.PI / 2);
      g.translate(0, -0.84, 0);
      const mesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: stripeTex }));
      mesh.position.set(b.x, y + 0.06, b.z);
      mesh.rotation.y = b.yaw;
      mesh.receiveShadow = true;
      this.root.add(mesh);
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), b.yaw);
      this.colliders.push(R.ColliderDesc.cuboid(b.w / 2, 0.05, 0.35).setTranslation(b.x, y + 0.03, b.z).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }));
    }
  }
}
