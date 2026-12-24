import * as THREE from 'three';
import type { WtpPlan } from './SiteWtp';

/**
 * Parts of the SketchUp model taken out (model coordinates, a box per material: every triangle with all three corners in the
 * box goes). The model's own DN850 clear water main (out of the filter block end wall, down and along to the -x side) is
 * dropped: SiteCwr draws the one DN850 from this outlet to the reservoir, so there is a single main, not two.
 * (The filter inlet V-notch plates and the filter outlet pipes share its material: they lie outside the box.)
 */
const MODEL_DROP: { mat: string; min: [number, number, number]; max: [number, number, number] }[] = [
  { mat: 'Metal_Rough_850_0', min: [-24.5, -3.0, -20.6], max: [0.0, 1.6, -15.9] },
  // the same pipe's back faces carry the default material: the straight run and elbows, then the last bend
  { mat: 'cc_color', min: [-24.5, -2.55, -16.86], max: [0.0, 1.6, -15.93] },
  { mat: 'cc_color', min: [-24.5, -2.55, -20.6], max: [-21.5, -1.6, -15.9] },
];
/** Where the DN850 clear water main leaves the filter block end wall (model coordinates: centre of the pipe). */
export const WTP_CW_OUTLET: [number, number, number] = [-0.04, 1.125, -16.395];
/** Pipe centre of the outlet in site coordinates (plan.model placement), or undefined without the model. */
export function wtpCwOutlet(plan: WtpPlan): THREE.Vector3 | undefined {
  const m = plan.model;
  if (!m) return undefined;
  const [x, y, z] = WTP_CW_OUTLET;
  return new THREE.Vector3(x, y, z).applyAxisAngle(new THREE.Vector3(0, 1, 0), m.yaw).add(new THREE.Vector3(m.x, m.y, m.z));
}

/** Take the MODEL_DROP parts out of the SketchUp model (before its colliders are made). */
export function dropModelParts(model: THREE.Object3D): void {
  for (const c of MODEL_DROP) {
    model.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || (m.material as THREE.Material).name !== c.mat) return;
      const g = m.geometry;
      const p = g.attributes.position;
      const ix = g.index ? g.index.array : Uint32Array.from({ length: p.count }, (_, i) => i);
      const inBox = (v: number) =>
        p.getX(v) >= c.min[0] && p.getX(v) <= c.max[0] && p.getY(v) >= c.min[1] && p.getY(v) <= c.max[1] && p.getZ(v) >= c.min[2] && p.getZ(v) <= c.max[2];
      const keep: number[] = [];
      for (let i = 0; i < ix.length; i += 3) if (!(inBox(ix[i]) && inBox(ix[i + 1]) && inBox(ix[i + 2]))) keep.push(ix[i], ix[i + 1], ix[i + 2]);
      g.setIndex(keep);
    });
  }
}
