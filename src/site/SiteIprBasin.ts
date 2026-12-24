import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { WtpStructure } from './SiteWtp';

/**
 * The IPR basin exactly as section 1-1 of KWSP2-AWTP-IPR-S-02 (PDF p63): inside the sheet pile a 3.0 m flat berm at (-)0.50,
 * then the 1:2.5 slope over 16.25 m (444 x 315 x 200 CC blocks on 150 sand + geotextile) down to the bottom at (-)7.00
 * (brick flat soling). The site terrain is cut away inside the sheet-pile line (SiteTerrain.dig in shapeWtpGround) and this mesh
 * (with its own collider) takes its place, so the wall drops straight down to the berm instead of a 2 m terrain ramp.
 * Behind the wall: Ø45 tie rods at 3.2 m c/c, 10 m back to the deadman anchors (buried, see them with U).
 */
export function buildIprBasin(s: WtpStructure, section: [number, number][], physics: PhysicsWorld): THREE.Group {
  const root = new THREE.Group();
  root.name = 'ipr-basin';
  const hw = s.w / 2;
  const hd = s.d / 2;
  const [, berm] = section[0];
  const bermW = section[1][0];
  const [toe, bottom] = section[section.length - 1];
  // rings of the profile: inset -> level (the sheet-pile line, berm edge, toe)
  const ring = (inset: number): [number, number][] => [
    [-hw + inset, -hd + inset],
    [hw - inset, -hd + inset],
    [hw - inset, hd - inset],
    [-hw + inset, hd - inset],
  ];
  const c = Math.cos(s.yaw);
  const sn = Math.sin(s.yaw);
  const world = (x: number, y: number, z: number) => new THREE.Vector3(s.x + x * c + z * sn, y, s.z - x * sn + z * c);
  const quadsBlock: THREE.BufferGeometry[] = [];
  const quadsBrick: THREE.BufferGeometry[] = [];
  const collide: THREE.BufferGeometry[] = [];
  /** Quad a-b-c-d (model x, z with levels), UVs in metres along the edge a->b and down the slope. */
  const quad = (a: [number, number, number], b: [number, number, number], cc: [number, number, number], d: [number, number, number], into: THREE.BufferGeometry[]) => {
    const P = [a, b, cc, d].map(([x, y, z]) => world(x, y, z));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P.flatMap((p) => [p.x, p.y, p.z]), 3));
    const along = P[0].distanceTo(P[1]);
    const down = P[0].distanceTo(P[3]);
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, along, 0, along, down, 0, down], 2));
    g.setIndex([0, 2, 1, 0, 3, 2]);
    g.computeVertexNormals();
    into.push(g);
    collide.push(g);
  };
  const r0 = ring(0);
  const r1 = ring(bermW);
  const r2 = ring(toe);
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    // berm (flat, CC blocks), slope (CC blocks)
    quad([r0[i][0], berm, r0[i][1]], [r0[j][0], berm, r0[j][1]], [r1[j][0], berm, r1[j][1]], [r1[i][0], berm, r1[i][1]], quadsBlock);
    quad([r1[i][0], berm, r1[i][1]], [r1[j][0], berm, r1[j][1]], [r2[j][0], bottom, r2[j][1]], [r2[i][0], bottom, r2[i][1]], quadsBlock);
  }
  // bottom (brick flat soling)
  quad([r2[0][0], bottom, r2[0][1]], [r2[1][0], bottom, r2[1][1]], [r2[2][0], bottom, r2[2][1]], [r2[3][0], bottom, r2[3][1]], quadsBrick);
  const mat = (draw: (g: CanvasRenderingContext2D, W: number, H: number) => void, size: [number, number], tint: number) => {
    const cv = document.createElement('canvas');
    cv.width = 256;
    cv.height = 256;
    draw(cv.getContext('2d')!, 256, 256);
    const t = new THREE.CanvasTexture(cv);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.repeat.set(1 / size[0], 1 / size[1]);
    return new THREE.MeshLambertMaterial({ map: t, color: tint, side: THREE.DoubleSide });
  };
  // 444 x 315 CC blocks, 4 x 4 per tile (1.776 x 1.26 m), courses staggered
  const blocks = mat((g, W, H) => {
    g.fillStyle = '#6f6c66';
    g.fillRect(0, 0, W, H);
    const bw = W / 4;
    const bh = H / 4;
    for (let r = 0; r < 4; r++) {
      for (let k = -1; k < 5; k++) {
        const x = k * bw + (r % 2 ? bw / 2 : 0);
        const v = 150 + ((r * 7 + k * 13) % 5) * 8;
        g.fillStyle = `rgb(${v},${v - 4},${v - 10})`;
        g.fillRect(x + 3, r * bh + 3, bw - 6, bh - 6);
      }
    }
  }, [1.776, 1.26], 0xffffff);
  // brick flat soling
  const bricks = mat((g, W, H) => {
    g.fillStyle = '#5a3a2c';
    g.fillRect(0, 0, W, H);
    for (let r = 0; r < 8; r++) {
      for (let k = -1; k < 5; k++) {
        const x = k * (W / 4) + (r % 2 ? W / 8 : 0);
        const v = 120 + ((r * 5 + k * 11) % 6) * 9;
        g.fillStyle = `rgb(${v},${Math.round(v * 0.55)},${Math.round(v * 0.42)})`;
        g.fillRect(x + 2, r * (H / 8) + 2, W / 4 - 4, H / 8 - 4);
      }
    }
  }, [0.96, 0.6], 0xffffff);
  for (const [list, m] of [[quadsBlock, blocks], [quadsBrick, bricks]] as const) {
    const mesh = new THREE.Mesh(mergeGeometries(list, false)!, m);
    mesh.receiveShadow = true;
    root.add(mesh);
  }
  // collider: the same surfaces
  const R = physics.RAPIER;
  const body = physics.world.createRigidBody(R.RigidBodyDesc.fixed());
  const all = mergeGeometries(
    collide.map((g) => {
      const n = g.clone();
      n.deleteAttribute('uv');
      n.deleteAttribute('normal');
      return n;
    }),
    false,
  )!;
  const pos = all.attributes.position;
  const idx = all.index ? new Uint32Array(all.index.array) : Uint32Array.from({ length: pos.count }, (_, i) => i);
  physics.world.createCollider(R.ColliderDesc.trimesh(new Float32Array(pos.array as ArrayLike<number>), idx), body);
  return root;
}

/** Tie rods (Ø45 @ 3200 c/c) from the sheet pile back 10 m to the deadman anchor walls, as section 1-1 (buried in the bank). */
export function buildIprAnchors(s: WtpStructure, pileTop: number, gap: [number, number] | null): THREE.Group {
  const root = new THREE.Group();
  root.name = 'ipr-anchors';
  const hw = s.w / 2;
  const hd = s.d / 2;
  const c = Math.cos(s.yaw);
  const sn = Math.sin(s.yaw);
  const world = (x: number, y: number, z: number) => new THREE.Vector3(s.x + x * c + z * sn, y, s.z - x * sn + z * c);
  const rods: THREE.BufferGeometry[] = [];
  const dead: THREE.BufferGeometry[] = [];
  const rod = (a: THREE.Vector3, b: THREE.Vector3) => {
    const d = new THREE.Vector3().subVectors(b, a);
    const g = new THREE.CylinderGeometry(0.0225, 0.0225, d.length(), 6);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
    g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    rods.push(g);
  };
  const BACK = 10;
  const yUp = pileTop - 1.0; // upper rod at the pile, down to the anchor top
  const yLow = pileTop - 5.0; // lower rod, level
  const yA0 = pileTop - 6.4;
  const yA1 = pileTop - 3.1;
  // each side: along-wall axis a from -L/2..L/2; out = unit away from the basin
  const sides: { L: number; at: (a: number, out: number) => [number, number]; west: boolean }[] = [
    { L: s.w, at: (a, o) => [a, -hd - o], west: false },
    { L: s.w, at: (a, o) => [a, hd + o], west: false },
    { L: s.d, at: (a, o) => [-hw - o, a], west: true },
    { L: s.d, at: (a, o) => [hw + o, a], west: false },
  ];
  for (const sd of sides) {
    for (let a = -sd.L / 2 + 1.6; a < sd.L / 2; a += 3.2) {
      if (sd.west && gap && a > gap[0] && a < gap[1]) continue;
      const [x0, z0] = sd.at(a, 0.3);
      const [x1, z1] = sd.at(a, BACK);
      rod(world(x0, yUp, z0), world(x1, yA1 - 0.9, z1));
      rod(world(x0, yLow, z0), world(x1, yLow, z1));
    }
    // continuous deadman wall 0.6 thick
    const [ax, az] = sd.at(-sd.L / 2 - BACK, BACK + 0.3);
    const [bx, bz] = sd.at(sd.L / 2 + BACK, BACK + 0.3);
    const A = world(ax, 0, az);
    const B = world(bx, 0, bz);
    const g = new THREE.BoxGeometry(A.distanceTo(B), yA1 - yA0, 0.6);
    g.rotateY(Math.atan2(-(B.z - A.z), B.x - A.x));
    g.translate((A.x + B.x) / 2, (yA0 + yA1) / 2, (A.z + B.z) / 2);
    dead.push(g);
  }
  root.add(new THREE.Mesh(mergeGeometries(rods, false)!, new THREE.MeshLambertMaterial({ color: 0x55595e })));
  root.add(new THREE.Mesh(mergeGeometries(dead, false)!, new THREE.MeshLambertMaterial({ color: 0x8e8a80 })));
  return root;
}
