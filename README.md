# Afilgate WTP: real-world site walkthrough

A browser 3D walkthrough of the Afilgate water treatment plant site on the Bhairab River (Khulna / Jessore, Bangladesh).
It reuses the player, cameras, Jeep, water, trees and houses from the EVCity game, on real ground:

- **Terrain**: Copernicus COP90 DEM (EPSG:4326, EGM2008 heights), resampled bicubic to a 2 m grid and clipped to the satellite image
  (`afilwtp.jpg`, about 1607 m x 962 m). The image is draped on the ground.
- **Georeference**: the two marked points of the image, `755024.05 E 2538200.64 N` and `755935.03 E 2538741.40 N` (UTM zone 45N, WGS84).
  Scale 0.2009 m per image pixel, image north is 0.84 deg from UTM grid north. `SiteTerrain.utmToLocal(E, N)` turns drawing coordinates into game metres.
- **Bhairab River**: water outline traced from the image colour. Water surface 1.0 m, bed slopes about 1:4.5 from the bank to a flat channel
  8 m deep (estimate, no survey yet). Water shader, swimming, diving and Jeep buoyancy come from the game.
- **Roadside trees and houses**: roughly where they are in the image (house roofs found by colour, trees along the main roads where the image is green).

The free camera and the player stay inside the image.

## Keys

| Key | What it does |
| --- | --- |
| Click | capture the mouse (look around) |
| W A S D | walk / drive, Shift run, Space jump / swim up / handbrake, C dive |
| P | eye view: first person on foot, driver's seat in the Jeep |
| V | free camera (Space/E up, Q/C down, mouse wheel = speed); T puts the player where the free camera is |
| F or Enter | get in / out of the Jeep; E / Q gear up / down, G auto / manual, R reset the Jeep |
| M | mini map, H key help, \ day / day-night cycle |

`?cam=x,y,z,yawDeg,pitchDeg` in the URL opens the free camera at that spot (local metres, x east, z south, origin at the image centre).

## Build

```bash
npm ci
npm run dev      # local
npm run build    # dist/ (GitHub Pages workflow in .github/workflows/deploy.yml)
```

## Rebuilding the site data

`public/site/` is made by the Python scripts in `tools/` (numpy, scipy, rasterio, pyproj, pillow):

```bash
python3 tools/build_terrain.py public/site     # DEM -> height.bin, river.bin, terrain.json
python3 tools/make_site_data.py public/site    # satellite tiles, houses, trees, roads -> site.json
```

The scripts expect the DEM (`output_hh.tif` from `rasters_COP90.tar.gz`) and `afilwtp.jpg`; edit the paths at the top.

## Next

WTP structures (intake, transmission main, impounding reservoir, IPR pump station, WTP units, CWR, OHT) will be placed from the drawing coordinates with `utmToLocal`.
