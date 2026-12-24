Data scripts for secret/site. Paths inside point to where the files were when the site was first built (/tmp/in/dem/output_hh.tif, the uploaded afilwtp.jpg, /tmp/work/*.npy); change them before running again.
`list-modules.mjs` lists the game modules the build really uses (run from the repo root after `npm ci`).

## WTP site (tools/wtp)

- `extract.py`: reads the AFIL GATE general layout PDF (PyMuPDF, page rotation 270) and writes the drawing paths to `draw.json`.
- `comps.py`: groups the paths into structures.
- `make_wtp.py`: writes `secret/site/wtp.json`. The circled boundary corner of the layout is anchored at UTM 45N 755024.05 E, 2538200.64 N, the layout is rotated by its north arrow (9.96°), and 1 pt = 0.28222 m (1:800). `overlay.png` shows the result over the satellite image.
- The pad level, the building heights and the IPR water level and depth are estimates; the layout gives plan positions only.
- `dae_to_glb.html`: converts the SketchUp COLLADA export (wtp.dae, inches, Z up) to `secret/site/wtp_model.glb` in a browser (three.js ColladaLoader → merge by material → GLTFExporter). Serve it next to `wtp.dae` and a `three` link to node_modules/three. The textures were not exported, so the textured SketchUp materials get plain colours. The model is flat-shaded (no normals in the file). Its slab top (model y = 0) is placed at +6.80 m.
- `make_intake.py`: writes `secret/site/intake.json` from the intake layout (KWSP2-AFIL-INT-G-01, PDF page 11, 1:200). The bottom-right boundary corner (circled by the user) is anchored at 755810.59 E, 2539071.10 N and the layout is turned by its north arrow. Only the boundary wall, gate and roads are taken; the ground inside is levelled to GL +7.00 m. The `civil` block adds the intake civil works from the layout plan-2 (C-02, PDF page 16) and the 1:80 sections: intake channel with screen bays, branch channel, reservoir, sludge pit, pre-settling tank (section of the wall, launder ring, hopper and centre sump), piles, sheet pile and the buildings (pump room, sub station/control room, office, toilet). Mechanical items are not included.

## Whole game area from the river image (afilwtp 1.jpg)

- `rivergeo.py`: georeference of the river image from its two markers (755024.05 E 2538200.64 N and 757941.78 E 2539936.70 N, ring centres), 0.748 m/px.
- `rv_mask.py`: the non-white part of the image (white blocks of 10 px cells) -> `/tmp/rv/play10.npy`.
- `rv_river.py`: the Bhairab traced from the image by colour (opened with a 24 m disk, biggest piece, holes filled) -> `/tmp/rv/river4.npy`.
- `build_world.py secret/site`: the terrain grid over the whole river image on the same 2 m lattice as before (COP90 DEM, river carved as before), height.bin as Int16 centimetres, river.bin, the playable polygon (`play` in terrain.json), the HUD map from the river image. Inside the first site image its finer river trace is kept (the two agree within about 3 m). Needs the old terrain.json / river.bin / site.json copied to /tmp/rv/*_old.* first. The local frame is unchanged, so wtp.json and intake.json still fit.

## The three roads of the user's map (N709, N7, Afil Jute Mill road)

- `mapgeo.py`: the Google map screenshot fitted to the first site image by six landmarks (about 3 m residual).
- `map_roads.py /tmp/rv/roads.json`: centre lines of the three marked roads from the map colours (N7 and N709 10 m wide, the mill road 5 m, dirt).
- `place_roadside.py secret/site`: rewrites site.json: the three roads, shops / houses along them (bazar on the mill road, the bus stand on N7), roadside trees, electric pole runs, banners, speed breakers, and the stretches levelled for the shops. Needs the site.json from before the roads in /tmp/rv/site_old.json.
