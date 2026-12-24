# HANDOFF: map backgrounds (2D satellite, 3D satellite / terrain), real 3D pipes

## State (v1.0)
- 2D MAP (src/site/View2D.ts) has three backgrounds: Satellite, Plain, Street map (radio buttons, top-left panel).
- Satellite = Esri World Imagery tiles (free, no key). Game terrain is NOT rendered in this mode (the three.js render call is skipped and the overlay has a solid dark background). Only the imagery plus pipes, valves, boundaries and structures are shown.
- Roads / Water bodies checkboxes are game terrain: disabled while Satellite is on.
- Zoom, pan, click-to-see attribute table and the 3D VIEW button are unchanged. The 3D view is untouched.

## Files
- src/site/MapTiles.ts: tile sources (`street`, `satellite`), `TILE_CREDIT`, source-aware cache and `draw(..., src)`. Satellite max tile zoom is 18 (tiles are stretched when zoomed in further).
- src/site/View2D.ts: `bg` state replaces the old `street` flag; credit text switches with the background.

## Credit (must stay visible)
- Satellite: "Esri, Maxar, Earthstar Geographics, and the GIS User Community"
- Street map: "© OpenStreetMap contributors"

## Notes
- Tile URL: https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x} (order is z/y/x).
- Esri's terms cover free use with attribution; for a commercial or public production site, check Esri's terms or get a free ArcGIS developer account and key.


# v1.1: 3D ground modes, real pipes, chambers

## 3D ground: Terrain / Satellite (button bottom right, key N; default Terrain)
- Terrain: FarTerrain (whole DEM area) now uses the SAME ground material as the Afil Gate site (siteTerrainMaterial: grass / soil / sand / rock + detail textures). Roads of the DEM area (LandLayer, land.bin) use the site's road textures (roadTexture, now exported from SiteRoads.ts): wide = paved with centre dashes, medium = paved with edge lines, narrow = lane. The 2D map still draws them flat and light.
- Satellite: src/site/SatelliteGround.ts. Esri World Imagery tiles (free, no key) draped over the ground as a quadtree (zoom 12..17, finer near the camera, range 6.8 km). Nothing is downloaded until Satellite is switched on. In this mode the game ground (every mesh using the shared site ground material, LOD parents included), road strips ('road-*', 'land-roads') and 'land-water' are hidden; the Bhairab water, trees, houses and structures stay. U (see-through ground) and buried-structure holes work on satellite tiles too.
- Credit "Imagery: Esri, Maxar, Earthstar Geographics, and the GIS User Community" shows bottom left while Satellite is on. `?sat` in the URL starts in Satellite.
- Tiles are placed through the same georef as the 2D map (MapTiles.ts: toUtm / utmToLocal). Ground height: SiteTerrain.visualAt inside the site rectangle, heightAt outside. Grid is 40 x 40 per tile at zoom 16+, so it is smoother than the 2 m site mesh.
- Textures need CORS (img.crossOrigin = 'anonymous'): Esri tiles allow it. If the tiles stay dark / missing, check the browser console for CORS or network errors.

## Pipes and chambers (src/site/Pipes3D.ts)
- Pipes are solid lit tubes with the REAL diameter (attribute D, mm), joints at every vertex, laid with cover to the crown 1.0 m (up to DN200), 1.2 m (up to DN400), 1.5 m (larger): `coverFor()`.
- Ground is opaque, so a faint thick "ghost" copy is drawn through it to find the pipes (J hides all). With U (see-through ground) the ghost is hidden and only the real pipes / chambers show (Pipes3D.setXray, called from SiteEngine.setGroundXray).
- Chambers (real RCC: walls 0.2 m, raft, roof slab flush with the ground, dark cover, valve body + spindle) at every valve (1.2 m), washout (1.0 m), WIP chamber (2.0 m), inter-DMA point (1.2 m); size / direction / depth taken from the nearest pipe. Not enterable (no digging of the ground there, unlike the WTP chambers in ValveChamber.ts).

## Files changed in v1.1
SatelliteGround.ts (new), Pipes3D.ts, FarTerrain.ts, LandLayer.ts, SiteRoads.ts (export only), MapTiles.ts (tileUrl), SiteEngine.ts (sat hooks, net3d.setXray).

## Not tested in a browser
Type-checked only (the uploaded zip lacks some files, so a full build was not possible). First things to look at: tile seams / texture colour in Satellite, pipe look at 500 m, frame rate with Satellite on.

## v1.2
- Pipes / chambers are built only 100 - 200 m round the viewer (Pipes3D CELL = 100, REACH = 1) instead of about 500 m: lighter for walking. Raise REACH for a wider view (free camera).

# v2.0: infrastructure viewer only
- Removed: player, Jeep, AI people / traffic, trees, village houses and shops, banners, HUD / map / tour / SCADA screens, unused code. Plant structures stay.
- Camera: free camera + CCTV views (src/site/Viewer.ts). CCTV positions: `add(name, target, distance, tilt, compass)` in SiteEngine.ts.
- Default volume 0.2 (was 0.85); name boards off.
- Plain (unencrypted) duplicate data files removed from public/site; the app reads the .enc files. They are still in the old zip.


# v2.1: only the requested things stay removed
- Removed (user's list): vehicles, people / AI people, trees, buildings (village houses and shops). Camera: free camera and CCTV positions only, phone and PC. Volume default 0.2.
- CCTV positions are viewpoints only: no pole, camera box or mast is drawn.
- Restored from the pre-v2.0 code (harness.zip): 2D map (View2D), SCADA panel, guided tour, mini map / position box / key help (SiteHud), settings, Go to menu (now jumps to the CCTV views), light switch (L, near a board), plant device (O, near it), day / night / cycle, name labels (default near).
- Phone buttons in the camera panel: Tour, SCADA, Go to. 2D MAP at the top, gear for settings. Satellite: SatelliteGround's own button / N.
- Any change from here: do not remove a feature the user did not name.

# v2.2: cameras by site, HQ building on its real footprint
- Camera panel: site drop-down (HQ Building, Afilgate WTP Site, Afilgate Intake Site) + search box that opens that site's camera list (Viewer.cameraPicker). Each Cctv has `site`; a new site appears in the drop-down once a camera with that site name is added in SiteEngine.ts.
- HQ building: placed, sized and turned to KWASA_CORNERS (Kwasa.ts), taken from the user's Google Earth picture (marked points 761875.57 E 2527178.33 N and 761995.89 E 2527265.17 N). The roof in the picture reaches further north than the red rectangle; only the rectangle is used. Height (8 floors) is still an estimate.
- HQ cameras: front (west), top view.
