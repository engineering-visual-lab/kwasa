import * as THREE from 'three';

/**
 * A pipe through points as real pipe pieces: straight lengths and long-radius elbows (bend radius 1.5 D) at every turn, so
 * a run reads like fabricated steel or DI pipe instead of cylinders stuck through balls. Very small turns (a curved path
 * sampled into short pieces) only get a joint ball. Geometry in the points' own space.
 */
export function bentPipe(pts: THREE.Vector3[], r: number, seg = 28): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [];
  const p = pts.filter((v, i) => i === 0 || v.distanceTo(pts[i - 1]) > 1e-3);
  if (p.length < 2) return out;
  // trimmed ends of every straight piece
  const a: THREE.Vector3[] = [];
  const b: THREE.Vector3[] = [];
  for (let i = 0; i + 1 < p.length; i++) {
    a.push(p[i].clone());
    b.push(p[i + 1].clone());
  }
  for (let i = 1; i + 1 < p.length; i++) {
    const u = p[i].clone().sub(p[i - 1]);
    const v = p[i + 1].clone().sub(p[i]);
    const L0 = u.length();
    const L1 = v.length();
    u.normalize();
    v.normalize();
    const th = Math.acos(Math.max(-1, Math.min(1, u.dot(v))));
    if (th < 0.2) {
      out.push(new THREE.SphereGeometry(r, seg, Math.max(8, seg / 2)).translate(p[i].x, p[i].y, p[i].z));
      continue;
    }
    // tangent length of an arc of radius R through the corner, kept inside both pieces
    let R = 3 * r;
    let t = R * Math.tan(th / 2);
    const tMax = 0.45 * Math.min(L0, L1);
    if (t > tMax) {
      t = tMax;
      R = t / Math.tan(th / 2);
    }
    const s = p[i].clone().addScaledVector(u, -t);
    const e = p[i].clone().addScaledVector(v, t);
    b[i - 1].copy(s);
    a[i].copy(e);
    const curve = new THREE.QuadraticBezierCurve3(s, p[i].clone(), e);
    out.push(new THREE.TubeGeometry(curve, Math.max(6, Math.round((th / Math.PI) * 24)), r, seg, false));
  }
  for (let i = 0; i < a.length; i++) {
    const d = b[i].clone().sub(a[i]);
    const L = d.length();
    if (L < 1e-3) continue;
    const g = new THREE.CylinderGeometry(r, r, L, seg, 1, true);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
    g.translate((a[i].x + b[i].x) / 2, (a[i].y + b[i].y) / 2, (a[i].z + b[i].z) / 2);
    out.push(g);
  }
  return out;
}
