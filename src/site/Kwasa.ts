import * as THREE from 'three';

/** KWASA headquarters footprint (UTM 45N): the red rectangle of the user's Google Earth picture, corners NW, NE, SE, SW. */
export const KWASA_CORNERS: [number, number][] = [[761933.72, 2527212.43], [761972.89, 2527216.05], [761975.28, 2527194.59], [761936.54, 2527189.6]];

/** Built with the footprint centred on the origin: x along the long side (east), z south, y from the ground. */
export function buildKwasa(width: number, depth: number): THREE.Group {
  const g = new THREE.Group();
  const mat = (color: number) => new THREE.MeshLambertMaterial({ color });
  const wall = mat(0xd9d2c3), slab = mat(0xeee9dc), glass = mat(0x355a70), roof = mat(0x8d867c);
  const box = (m: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number) => {
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    b.position.set(x, y, z);
    b.castShadow = b.receiveShadow = true;
    g.add(b);
  };
  // ground, drive and boundary wall
  box(mat(0x6f8250), 220, 1, 180, 40, -0.5, 0);
  box(mat(0xa59d8f), 90, 0.1, 40, 38, 0.05, 0);
  box(slab, 90, 2, 0.3, 38, 1, -21);
  box(slab, 90, 2, 0.3, 38, 1, 21);
  // main block 42 x 22 m, 8 floors of 3.5 m
  const cx = 43.5, W = 42, D = 22, F = 3.5, n = 8, H = F * n;
  box(wall, W, H, D, cx, H / 2, -1);
  for (let i = 0; i < n; i++) {
    const y = i * F + 1.9;
    for (let k = 0; k < 14; k++) {
      const x = cx - W / 2 + 1.5 + k * 3;
      box(glass, 2, 1.8, 0.1, x, y, -1 + D / 2 + 0.05);
      box(glass, 2, 1.8, 0.1, x, y, -1 - D / 2 - 0.05);
    }
    for (let k = 0; k < 6; k++) {
      const z = -10 + k * 3.6;
      box(glass, 0.1, 1.8, 2, cx - W / 2 - 0.05, y, z);
      box(glass, 0.1, 1.8, 2, cx + W / 2 + 0.05, y, z);
    }
    box(slab, W + 0.8, 0.25, D + 0.8, cx, (i + 1) * F, -1);
  }
  for (let k = 0; k <= 5; k++) box(slab, 0.5, H, 0.7, cx - W / 2 + (k * W) / 5, H / 2, -1 + D / 2 + 0.2);
  // roof: parapet, stair rooms, solar panels, tanks
  box(roof, W, 0.1, D, cx, H + 0.2, -1);
  for (const z of [-12, 10]) box(wall, W, 1, 0.3, cx, H + 0.6, z);
  for (const x of [cx - W / 2, cx + W / 2]) box(wall, 0.3, 1, D, x, H + 0.6, -1);
  box(wall, 9, 3, 7, cx - 13, H + 1.5, -7);
  box(wall, 10, 3, 7, cx + 13, H + 1.5, -7);
  for (let k = 0; k < 4; k++) box(mat(0x2c3a52), 12, 0.15, 2.2, cx + 1, H + 0.9, -5 + k * 3);
  for (const x of [cx + 11, cx + 15]) for (const z of [-1, 3]) box(mat(0x2b2f33), 2.4, 2, 2.4, x, H + 1.2, z);
  // entrance porch (west) and name board
  box(slab, 4, 0.4, 8, cx - W / 2 - 2, 3.6, -1);
  for (const z of [-4.5, 2.5]) box(slab, 0.4, 3.6, 0.4, cx - W / 2 - 3.6, 1.8, z);
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 128;
  const x2 = c.getContext('2d')!;
  x2.fillStyle = '#0d4f7c';
  x2.fillRect(0, 0, 1024, 128);
  x2.fillStyle = '#fff';
  x2.font = 'bold 110px system-ui, sans-serif';
  x2.textAlign = 'center';
  x2.textBaseline = 'middle';
  x2.fillText('KHULNA WASA', 512, 68);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const board = new THREE.Mesh(new THREE.PlaneGeometry(16, 2), new THREE.MeshBasicMaterial({ map: tex }));
  board.rotation.y = -Math.PI / 2;
  board.position.set(cx - W / 2 - 0.2, H - 1.8, -1);
  g.add(board);
  // the block was drawn 42 x 22 m with its centre at (43.5, -1): centre it and fit it to the footprint
  g.position.set(-43.5, 0, 1);
  const fit = new THREE.Group();
  fit.scale.set(width / 42, 1, depth / 22);
  fit.add(g);
  return new THREE.Group().add(fit);
}
