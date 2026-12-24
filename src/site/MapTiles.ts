/** OpenStreetMap or satellite tiles drawn under the 2D network. The game's ground frame is a scaled, rotated UTM 45N. */
export interface Georef { G1: [number, number]; P1: [number, number]; scale: number; rotRad: number; imgW: number; imgH: number }

const A = 6378137, F = 1 / 298.257223563, E2 = F * (2 - F), EP = E2 / (1 - E2), K0 = 0.9996, LON0 = 87, D = Math.PI / 180;

export function toUtm(lon: number, lat: number): [number, number] {
  const p = lat * D, s = Math.sin(p), c = Math.cos(p), t = Math.tan(p) ** 2, n = A / Math.sqrt(1 - E2 * s * s), q = EP * c * c, a = (lon - LON0) * D * c;
  const m = A * ((1 - E2 / 4 - (3 * E2 ** 2) / 64 - (5 * E2 ** 3) / 256) * p - ((3 * E2) / 8 + (3 * E2 ** 2) / 32 + (45 * E2 ** 3) / 1024) * Math.sin(2 * p)
    + ((15 * E2 ** 2) / 256 + (45 * E2 ** 3) / 1024) * Math.sin(4 * p) - ((35 * E2 ** 3) / 3072) * Math.sin(6 * p));
  return [
    500000 + K0 * n * (a + ((1 - t + q) * a ** 3) / 6 + ((5 - 18 * t + t * t + 72 * q - 58 * EP) * a ** 5) / 120),
    K0 * (m + n * Math.tan(p) * (a * a / 2 + ((5 - t + 9 * q + 4 * q * q) * a ** 4) / 24 + ((61 - 58 * t + t * t + 600 * q - 330 * EP) * a ** 6) / 720)),
  ];
}

export function toLonLat(e: number, north: number): [number, number] {
  let lon = 89.5, lat = 22.85; // Newton steps from the middle of the map
  for (let i = 0; i < 4; i++) {
    const [x, y] = toUtm(lon, lat), [xa, ya] = toUtm(lon + 1e-4, lat), [xb, yb] = toUtm(lon, lat + 1e-4);
    const a = (xa - x) / 1e-4, b = (xb - x) / 1e-4, c = (ya - y) / 1e-4, d = (yb - y) / 1e-4, det = a * d - b * c;
    lon += (d * (e - x) - b * (north - y)) / det;
    lat += (a * (north - y) - c * (e - x)) / det;
  }
  return [lon, lat];
}

export function utmToLocal(g: Georef, e: number, n: number): [number, number] {
  const c = Math.cos(g.rotRad), s = Math.sin(g.rotRad), de = e - g.G1[0], dn = n - g.G1[1];
  const px = (c * de + s * dn) / g.scale + g.P1[0], py = g.P1[1] - (-s * de + c * dn) / g.scale;
  return [(px - g.imgW / 2) * g.scale, (py - g.imgH / 2) * g.scale];
}

export function localToUtm(g: Georef, x: number, z: number): [number, number] {
  const c = Math.cos(g.rotRad), s = Math.sin(g.rotRad);
  const ux = x / g.scale + g.imgW / 2 - g.P1[0], uy = -(z / g.scale + g.imgH / 2 - g.P1[1]);
  return [g.G1[0] + g.scale * (c * ux - s * uy), g.G1[1] + g.scale * (s * ux + c * uy)];
}

export type TileSource = 'street' | 'satellite';

/** Satellite: Esri World Imagery, free to use with the credit below, no key. Tile URL order is z/y/x. */
const SOURCE: Record<TileSource, { url: (z: number, x: number, y: number) => string; maxZoom: number }> = {
  street: { url: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`, maxZoom: 19 },
  satellite: { url: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`, maxZoom: 18 },
};
export const TILE_CREDIT: Record<TileSource, { text: string; href: string }> = {
  street: { text: '© OpenStreetMap contributors', href: 'https://www.openstreetmap.org/copyright' },
  satellite: { text: 'Esri, Maxar, Earthstar Geographics, and the GIS User Community', href: 'https://www.esri.com/en-us/legal/terms/full-master-agreement' },
};

/** Tile image URL of a source (used by the 3D satellite ground too). */
export const tileUrl = (src: TileSource, z: number, x: number, y: number): string => SOURCE[src].url(z, x, y);

export class MapTiles {
  private cache = new Map<string, HTMLImageElement>();

  constructor(private georef: Georef, private loaded: () => void) {}

  private image(src: TileSource, z: number, x: number, y: number): HTMLImageElement {
    const key = `${src}/${z}/${x}/${y}`;
    let img = this.cache.get(key);
    if (!img) {
      img = new Image();
      img.onload = () => this.loaded();
      img.src = SOURCE[src].url(z, x, y);
      this.cache.set(key, img);
      if (this.cache.size > 400) this.cache.delete(this.cache.keys().next().value!);
    }
    return img;
  }

  /** `cx`, `cz`: local point at the screen centre; `k`: screen px per metre. */
  draw(g: CanvasRenderingContext2D, cx: number, cz: number, k: number, ratio: number, src: TileSource = 'street'): void {
    const zoom = Math.max(5, Math.min(SOURCE[src].maxZoom, Math.round(Math.log2(156543 * Math.cos(22.85 * D) * k))));
    const count = 2 ** zoom;
    const tx = (lon: number) => ((lon + 180) / 360) * count;
    const ty = (lat: number) => ((1 - Math.asinh(Math.tan(lat * D)) / Math.PI) / 2) * count;
    const xs: number[] = [], ys: number[] = [];
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const [lon, lat] = toLonLat(...localToUtm(this.georef, cx + (sx * innerWidth) / 2 / k, cz + (sz * innerHeight) / 2 / k));
      xs.push(tx(lon));
      ys.push(ty(lat));
    }
    const screen = (i: number, j: number): [number, number] => {
      const lon = (i / count) * 360 - 180, lat = Math.atan(Math.sinh(Math.PI * (1 - (2 * j) / count))) / D;
      const [x, z] = utmToLocal(this.georef, ...toUtm(lon, lat));
      return [(x - cx) * k + innerWidth / 2, (z - cz) * k + innerHeight / 2];
    };
    for (let i = Math.floor(Math.min(...xs)); i <= Math.max(...xs); i++) {
      for (let j = Math.floor(Math.min(...ys)); j <= Math.max(...ys); j++) {
        const img = this.image(src, zoom, i, j);
        if (!img.complete || !img.naturalWidth) continue;
        const [x0, y0] = screen(i, j), [x1, y1] = screen(i + 1, j), [x2, y2] = screen(i, j + 1);
        g.setTransform(((x1 - x0) / 256) * ratio, ((y1 - y0) / 256) * ratio, ((x2 - x0) / 256) * ratio, ((y2 - y0) / 256) * ratio, x0 * ratio, y0 * ratio);
        g.drawImage(img, 0, 0, 256.6, 256.6); // a hair larger: no seams
      }
    }
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
  }
}
