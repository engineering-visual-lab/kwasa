import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { Config } from '../core/Config';
import { EventBus, type Bus, type EngineEvents } from '../core/EventBus';
import { GameLoop } from '../core/GameLoop';
import { Time } from '../core/Time';
import { SHADOW_SPECS } from '../core/ShadowQuality';
import { PhysicsWorld } from '../physics/PhysicsWorld';
import { Environment } from '../environment/Environment';
import { FloatingOrigin } from '../world/FloatingOrigin';
import { FarTerrain } from './FarTerrain';
import { LandLayer } from './LandLayer';
import { Pipes3D } from './Pipes3D';
import { SatelliteGround } from './SatelliteGround';
import { SiteTerrain, loadSiteData } from './SiteTerrain';
import { SiteWorld, type SiteLayout } from './SiteWorld';
import { SiteRoads } from './SiteRoads';
import { setSiteHoles, setSiteTerrainOrigin } from './SiteTerrainMaterial';
import { SiteWtp, shapeWtpGround, type WtpPlan } from './SiteWtp';
import { wtpCwOutlet } from './WtpModelParts';
import { polyDistance, type Pool } from './SiteTerrain';
import { SiteIntake, shapeIntakeGround } from './SiteIntake';
import { SitePipes, type PipesData } from './SitePipes';
import { SiteWtpDetail, type WtpDetailData } from './SiteWtpDetail';
import { SiteAdmin, type AdminData } from './SiteAdmin';
import { SiteWarehouse } from './SiteWarehouse';
import { SiteChemical } from './SiteChemical';
import { SiteLights } from './SiteLights';
import { siteFetch } from './siteFetch';
import { PlantControl } from './PlantControl';
import { SiteCwr, cwrPlace, shapeCwrGround } from './SiteCwr';
import { SiteOht } from './SiteOht';
import { SiteAudio, type Source } from './SiteAudio';
import { Settings, LABEL_NEXT } from './SiteSettings';
import { SiteIntakeMech } from './SiteIntakeMech';
import { SiteIntakeHouse } from './SiteIntakeHouse';
import { buildPlanChambers, digPlanChambers } from './ValveChamber';

import { setSitePlayable, setSiteRect } from '../world/WorldGrid';
import { Viewer, type Cctv } from './Viewer';
import { View2D } from './View2D';
import { SiteHud, type SiteMapData } from './SiteHud';
import { SiteTour, type TourStop } from './SiteTour';
import { SettingsPanel } from './SettingsPanel';
import { TeleportMenu } from './TeleportMenu';
import { ScadaPanel } from './ScadaPanel';
import { buildKwasa, KWASA_CORNERS } from './Kwasa';

/** Real 3D infrastructure only: no people, vehicles, trees or village houses. Free camera and CCTV cameras. */
export class SiteEngine {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private bus: Bus = new EventBus<EngineEvents>();
  private time = new Time();
  private loop: GameLoop;
  private far?: FarTerrain;
  private land?: LandLayer;
  private net3d?: Pipes3D;
  private sat?: SatelliteGround;
  private env: Environment;
  private world: SiteWorld;
  private origin: FloatingOrigin;
  private wtp: SiteWtp;
  private intake?: SiteWtp;
  private intakeMech?: SiteIntakeMech;
  private wtpDetail?: SiteWtpDetail;
  private admin?: SiteAdmin;
  private warehouse?: SiteWarehouse;
  private chemical?: SiteChemical;
  private lights!: SiteLights;
  private plant!: PlantControl;
  private cwr?: SiteCwr;
  private oht?: SiteOht;
  private audio?: SiteAudio;
  private viewer!: Viewer;
  private map2d!: View2D;
  private hud!: SiteHud;
  private tour!: SiteTour;
  private panel!: ScadaPanel;
  private teleport!: TeleportMenu;
  private pressed = new Set<string>();
  private earW = new THREE.Vector3();
  private settle = (): void => {};

  static async create(container: HTMLElement, progress: (f: number, msg: string) => void): Promise<SiteEngine> {
    const base = import.meta.env.BASE_URL + 'site/';
    progress(0.15, 'Loading physics and DEM…');
    const bus = new EventBus<EngineEvents>();
    const [physics, data, layout, plan, intake, pipes, wtpDetail, admin, street] = await Promise.all([
      PhysicsWorld.create(bus),
      loadSiteData(base),
      siteFetch('site.json').then((r) => r.json() as Promise<SiteLayout>),
      siteFetch('wtp.json').then((r) => r.json() as Promise<WtpPlan>),
      siteFetch('intake.json').then((r) => r.json() as Promise<WtpPlan>),
      siteFetch('pipes.json').then((r) => r.json() as Promise<PipesData>),
      siteFetch('wtp_detail.json').then((r) => r.json() as Promise<WtpDetailData>).catch(() => undefined),
      siteFetch('admin.json').then((r) => r.json() as Promise<AdminData>).catch(() => undefined),
      siteFetch('streetlights.json').then((r) => r.json() as Promise<{ poles: [number, number, number][]; height: number }>).catch(() => undefined),
    ]);
    // without admin.json the simple admin block of the plan is drawn
    if (!admin) plan.detailed = (plan.detailed ?? []).filter((id) => id !== 'admin');
    progress(0.4, 'Loading the WTP model…');
    const model = plan.model
      ? await siteFetch(plan.model.file)
          .then((r) => r.arrayBuffer())
          .then((b) => new GLTFLoader().parseAsync(b, ''))
          .then((g) => g.scene)
          .catch(() => undefined)
      : undefined;
    progress(0.5, 'Building terrain, river and structures…');
    await new Promise((r) => setTimeout(r, 30));
    const terrain = new SiteTerrain(data);
    // roads on a +6.50 m embankment (the WTP pad level), sloping up to the intake level (+7.00) over the last 40 m to the intake
    const ROAD_LEVEL = 6.5;
    const roadLevel = (x: number, z: number): number => {
      const d = polyDistance(intake.boundary, x, z);
      let k = Math.max(0, Math.min(1, 1 - d / 40));
      k = k * k * (3 - 2 * k);
      return ROAD_LEVEL + (intake.pad - ROAD_LEVEL) * k;
    };
    const embank = Object.entries(layout.roads).map(([k, pts]) => ({
      pts,
      width: layout.roadWidths?.[k] ?? 4.5,
      flats: (layout.roadFlats ?? []).filter((f) => f[0] === k).map((f) => [f[1], f[2], f[3]] as [number, number, number]),
    }));
    for (const r of intake.roads) if (polyDistance(intake.boundary, (r.pts[0][0] + r.pts[r.pts.length - 1][0]) / 2, (r.pts[0][1] + r.pts[r.pts.length - 1][1]) / 2) > 0) embank.push({ pts: r.pts, width: r.width, flats: [] });
    terrain.shapeRoads(embank, roadLevel);
    shapeWtpGround(terrain, plan);
    // package 7: the clear water reservoir with the distribution pump house replaces the two plain blocks of the layout
    const cwrAt = cwrPlace(plan);
    if (cwrAt) {
      plan.detailed = [...(plan.detailed ?? []), 'cwr', 'pumphouse', 'oht', 'chlorination', 'electrical', 'generator'];
      shapeCwrGround(terrain, cwrAt);
    }
    shapeWtpGround(terrain, intake);
    const intakePools = intake.civil ? shapeIntakeGround(terrain, intake.civil) : [];
    // valve chambers on the raw water main / yard piping: you can climb down into them (ValveChamber)
    SitePipes.digChambers(pipes, terrain);
    // the flow meter / gate valve chambers of the WTP layout too
    plan.detailed = [...(plan.detailed ?? []), ...digPlanChambers(plan.structures, plan.pad, terrain)];
    setSiteHoles(terrain.holes);
    // no village houses, trees or banners: infrastructure only
    layout.houses = [];
    layout.trees = [];
    layout.signs = [];
    // site roads that run outside a boundary (e.g. the existing BC road by the intake) are painted on the terrain
    layout.roadWidths = { ...(layout.roadWidths ?? {}) };
    for (const r of intake.roads) {
      const [ax, az] = r.pts[0];
      const [bx, bz] = r.pts[r.pts.length - 1];
      if (polyDistance(intake.boundary, (ax + bx) / 2, (az + bz) / 2) > 0) {
        layout.roads['intake:' + r.name] = r.pts;
        layout.roadWidths['intake:' + r.name] = r.width;
      }
    }
    return new SiteEngine(container, bus, physics, terrain, layout, base, plan, model, intake, intakePools, pipes, wtpDetail, admin, street);
  }

  private constructor(
    private container: HTMLElement,
    bus: Bus,
    private physics: PhysicsWorld,
    private terrain: SiteTerrain,
    layout: SiteLayout,
    base: string,
    plan: WtpPlan,
    model?: THREE.Object3D,
    intake?: WtpPlan,
    intakePools: Pool[] = [],
    pipes?: PipesData,
    wtpDetail?: WtpDetailData,
    admin?: AdminData,
    street?: { poles: [number, number, number][]; height: number },
  ) {
    this.bus = bus;
    const t = terrain;
    setSiteRect([t.x0, t.x1, t.z0, t.z1]);
    setSitePlayable(t.meta.play ?? null);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    // at most 1.25 device pixels per CSS pixel: a 2x laptop screen would shade 2.5 times more pixels (heat, fan)
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(Config.camera.fov, container.clientWidth / container.clientHeight, 0.3, 6000);
    this.scene.add(this.camera);
    this.env = new Environment(this.scene);
    // ?night / ?cycle: start in that mode (\ cycles day -> night -> day-night cycle)
    const q0 = new URLSearchParams(location.search);
    this.env.setTimeMode(q0.has('night') ? 'night' : q0.has('cycle') ? 'cycle' : 'day', true);
    // a 280 m shadow box round the camera in a 2048 map: the same sharpness as 600 m in 4096, a quarter of the shadow pixels and far fewer
    // objects in the shadow pass
    this.env.applyShadow('medium', { ...SHADOW_SPECS.medium, size: 2048, extent: 140 });

    const root = new THREE.Group();
    this.scene.add(root);
    this.origin = new FloatingOrigin(root, bus);
    this.world = new SiteWorld(terrain, layout, physics, this.env.skyUniforms, base, this.renderer);
    root.add(this.world.root);
    this.wtp = new SiteWtp(terrain, plan, physics, this.env.skyUniforms, model);
    const cwrAt = cwrPlace(plan);
    if (cwrAt) {
      this.cwr = new SiteCwr(cwrAt, physics, this.wtp, model ? wtpCwOutlet(plan) : undefined);
      root.add(this.cwr.root);
    }
    // overhead tank 400 m3 (p17, p18, pipes p111): staging with the stair inside, platform, gallery, the tank and its water
    if (plan.oht) {
      this.oht = new SiteOht({ x: plan.oht.x, z: plan.oht.z, yaw: plan.yaw, gl: plan.pad }, physics, this.wtp);
      root.add(this.oht.root);
    }
    root.add(this.wtp.root);
    buildPlanChambers(plan.structures, plan.pad, terrain, physics, this.wtp.root);
    // hand rails, water in the basins, the filter beds and their backwash cycle (on the SketchUp block)
    if (model && wtpDetail) {
      this.wtpDetail = new SiteWtpDetail(model, wtpDetail, physics, this.wtp, this.env.skyUniforms);
      this.wtp.root.add(this.wtpDetail.root);
    }
    // chemical / chlorine room equipment (CF-M-01/02, CS-M-01/02) in the SketchUp block, Water ATM (WA-M-01)
    if (model) {
      const atm = plan.detailed?.includes('water-atm') ? plan.structures.find((s) => s.id === 'water-atm') : undefined;
      this.chemical = new SiteChemical(model, physics, this.wtp, atm, plan.pad);
      this.wtp.root.add(this.chemical.root);
    }
    // warehouse (KWSP2-AFI-WTP-WAR-A-01, S-01 .. S-09)
    const whRect = plan.structures.find((s) => s.id === 'warehouse');
    if (whRect && plan.detailed?.includes('warehouse')) {
      this.warehouse = new SiteWarehouse(whRect, physics, this.wtp, plan.pad);
      this.wtp.root.add(this.warehouse.root);
    }
    // admin building with the SCADA room (KWSP2-AFIL-ADM-A-01 .. A-20)
    const adminRect = plan.structures.find((s) => s.id === 'admin');
    if (admin && adminRect) {
      this.admin = new SiteAdmin(admin, adminRect, physics, this.wtp);
      root.add(this.admin.root);
      const det = this.wtpDetail;
      if (det) this.admin.scada.source.filters = () => det.filters.map((f) => f.state);
    }
    const roads = new SiteRoads(layout, terrain, physics);
    root.add(roads.root);
    if (intake) {
      // the pump house block is built from its drawings (SiteIntakeHouse), not as plain boxes
      const house = intake.civil ? intake.structures.find((s) => s.id === 'pumproom') : undefined;
      if (house) intake.detailed = [...(intake.detailed ?? []), 'pumproom', 'control', 'office', 'toilet'];
      this.intake = new SiteWtp(terrain, intake, physics, this.env.skyUniforms);
      root.add(this.intake.root);
      if (intake.civil) {
        this.intake.root.add(new SiteIntake(intake.civil, physics, this.intake, intakePools).root);
        // mechanical: screens, gates, scraper, sludge pump, the four raw water pumps and their valves (M-01 .. M-04)
        this.intakeMech = new SiteIntakeMech(intake.civil, physics, this.intake);
        this.intake.root.add(this.intakeMech.root);
        if (house) this.intake.root.add(new SiteIntakeHouse(house, physics, this.intake).root);
      }
    }
    // raw water main from the intake, WTP yard piping, valve chambers (U: see the buried pipes through the ground)
    // raw water from the IPR pumping station to the Parshall flume (KWSP2-AWTP-YP-M-01; plan of the flume, WTP-M): the four
    // pump mains drop into a buried DN600 header, which runs to the back of the flume box, rises there and splits into the
    // two pipes that come in through the back wall of the inlet chamber
    const iprOut = this.wtp.iprPump?.outlets ?? [];
    if (pipes && this.wtpDetail && iprOut.length) {
      const det = this.wtpDetail;
      const sp = (x: number, y: number, z: number) => det.sitePos(x, y, z, root);
      const foot = sp(52.75, 0, -16.4);
      const bend = sp(58, 0, -16.4);
      const hdr = [...iprOut].sort((a, b) => a.distanceTo(bend) - b.distanceTo(bend)).reverse();
      const cover = 1.2;
      pipes.lines = pipes.lines.filter((l) => !l.id.startsWith('flume-'));
      pipes.lines.push({
        id: 'flume-main', name: 'Raw water main IPR pumping station -> Parshall flume, DN600 steel', dn: 600, od: 0.61, material: 'steel', buried: true,
        pts: [...hdr.map((p) => [p.x, p.z, cover]), [bend.x, bend.z, cover], [foot.x, foot.z, cover]],
      });
      const top = sp(52.75, 6.75, -16.4);
      const gy = terrain.heightAt(foot.x, foot.z) - cover - 0.3;
      pipes.lines.push({ id: 'flume-riser', name: 'Riser to the Parshall flume, DN600 steel', dn: 600, od: 0.61, material: 'steel', buried: false, pts: [[foot.x, gy, foot.z], [top.x, top.y, top.z]] });
      for (const [i, z] of [-17.75, -15.05].entries()) {
        const b = sp(52.75, 6.75, z);
        const m = sp(51.6, 6.75, z);
        pipes.lines.push({ id: `flume-in${i + 1}`, name: `Inlet pipe ${i + 1} to the flume inlet chamber, DN500 steel`, dn: 500, od: 0.51, material: 'steel', buried: false, pts: [[top.x, top.y, top.z], [b.x, b.y, b.z], [m.x, m.y, m.z]] });
      }
    }
    const sitePipes = pipes ? new SitePipes(pipes, terrain, physics, this.wtp) : undefined;
    if (sitePipes) root.add(sitePipes.root);
    // electrical: lights, fans and switch boards of the buildings, street light poles (L at a switch board)
    this.lights = new SiteLights(physics);
    this.lights.ground = (x, z) => terrain.heightAt(x, z);
    this.admin?.wire(this.lights);
    this.chemical?.wire(this.lights);
    this.cwr?.wire(this.lights);
    for (const [x, z, yaw] of street?.poles ?? []) this.lights.pole(x, z, yaw, terrain, street!.height);
    this.lights.finish();
    root.add(this.lights.root);
    // plant control: every pump / valve / gate on site and from the SCADA room, automation and the water balance
    this.plant = new PlantControl();
    const P = this.plant;
    const mech = this.intakeMech;
    for (const pt of mech?.parts ?? []) {
      if (pt.kind === 'meter' || pt.tag === '01EH01' || pt.tag.startsWith('01CV') || pt.tag === '01CS01' || pt.tag === '01FS01') continue;
      const kind = pt.tag === '01TR01' ? 'rake' : pt.kind;
      const on = !['01SG02'].includes(pt.tag) && !pt.tag.startsWith('01RP') && !pt.tag.startsWith('01MV') && pt.tag !== '01SP01';
      P.add({ tag: pt.tag, name: pt.name, area: 'Intake', kind, pos: pt.at, on, auto: !pt.tag.startsWith('01SG') && !pt.tag.startsWith('01BV'), set: mech!.hooks[pt.tag], rate: kind === 'gate' ? 0.05 : undefined });
    }
    for (const v of sitePipes?.valves ?? []) if (v.kind === 'bfv') P.add({ tag: v.tag, name: v.name, area: 'Raw water main', kind: 'valve', pos: v.at, on: true, auto: false });
    for (const pt of this.wtp.iprPump?.parts ?? []) P.add({ tag: pt.tag, name: pt.name, area: 'IPR pumping station', kind: pt.kind, pos: pt.at, on: pt.kind === 'valve', auto: pt.kind === 'pump' });
    const chem = this.chemical;
    for (const pt of chem?.parts ?? []) {
      const i = Number(pt.tag.slice(3)) - 1;
      P.add({
        tag: pt.tag,
        name: pt.name,
        area: 'Chemical / chlorine',
        kind: pt.kind,
        pos: pt.at,
        on: false,
        set: pt.tag.startsWith('MX') ? (f) => (chem!.spinOn[i] = f) : pt.tag.startsWith('DP') ? (f) => (chem!.pulseOn[i] = f) : undefined,
      });
    }
    const cwr = this.cwr;
    for (const pt of cwr?.parts ?? []) P.add({ tag: pt.tag, name: pt.name, area: pt.area ?? 'Distribution', kind: pt.kind, rate: pt.kind === 'breaker' ? 3 : pt.kind === 'genset' ? 0.25 : undefined, pos: pt.at, on: pt.on, auto: pt.auto, set: cwr!.hooks[pt.tag] });
    for (const pt of this.oht?.parts ?? []) P.add({ tag: pt.tag, name: pt.name, area: 'Distribution', kind: pt.kind, pos: pt.at, on: pt.on, auto: pt.auto, set: this.oht!.hooks[pt.tag] });
    P.finish();
    root.add(P.root);
    const det = this.wtpDetail;
    if (det) {
      P.washFilter = (i) => det.backwash(i);
      P.filterStates = () => det.filters.map((f) => f.state);
      P.filterInfo = () => det.filters.map((f) => ({ name: f.name, state: f.state, hl: f.hl, run: f.run, q: f.q, ntu: f.ntu, due: f.due, left: f.state === 'filtering' ? 0 : f.washLeft }));
      P.washAuto = (on) => {
        if (on !== undefined) {
          det.auto = on;
          P.note(`automatic backwash ${on ? 'on' : 'off'} (operator)`);
        }
        return det.auto;
      };
      P.filtrate = () => det.filtrate;
      det.onEvent = (t, a) => P.note(t, a);
      if (this.admin) this.admin.scada.source.filters = () => det.filters.map((f) => f.state);
    }
    if (this.admin) this.admin.scada.source.pumps = () => ['P-1', 'P-2', 'P-3', 'P-4'].map((t) => (P.get(t)?.f ?? 0) > 0.5);
    if (this.admin) this.admin.scada.source.flow = () => P.state.qWtp;
    // sound: machines from the plant devices, water at the flume / flocculators / filters / intake, surroundings
    {
      const src: Source[] = [];
      const q = () => Math.min(1.3, P.state.qWtp / 1560);
      if (det) {
        src.push({ p: det.sitePos(48.0, 7.1, -16.4, root), kind: 'jump', level: q });
        for (const z of [-23, -10]) src.push({ p: det.sitePos(40, 7.1, z, root), kind: 'trickle', level: () => q() * 0.6 });
        for (const z of [-18.3, -14.5]) src.push({ p: det.sitePos(26, 7.0, z, root), kind: 'channel', level: () => q() * 0.35 });
        det.filters.forEach((f) => {
          const p = det.sitePos((f.b.x0 + f.b.x1) / 2, 5.0, (f.b.z0 + f.b.z1) / 2, root);
          src.push({ p, kind: 'scour', level: () => (f.state === 'air scour' ? f.churn * 1.4 : 0) });
          src.push({ p, kind: 'wash', level: () => (f.state === 'water wash' ? 0.9 : f.state === 'refill' ? 0.4 : 0) });
        });
      }
      const rake = P.get('01TR01');
      if (rake?.pos) {
        src.push({ p: rake.pos.clone(), kind: 'river', level: () => 1 });
        src.push({ p: rake.pos.clone(), kind: 'channel', level: () => Math.min(1, P.state.qIntake / 1320) * 0.7 });
      }
      this.audio = new SiteAudio(src);
    }
    this.panel = new ScadaPanel(P, this.lights);
    const q0b = new URLSearchParams(location.search);
    // guided tour (Y): the camera follows the water from the river to the overhead tank, an English voice explains each unit
    {
      const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
      const at = (tag: string, dy = 0) => { const p = P.get(tag)?.pos; return p ? p.clone().setY(p.y + dy) : undefined; };
      const stops: TourStop[] = [];
      const add = (p: THREE.Vector3 | undefined, s: Omit<TourStop, 'at'>) => p && stops.push({ ...s, at: p });
      const rake = at('01TR01');
      const wtpC = det ? det.sitePos(28, 6, -16.4, root) : undefined;
      if (rake && wtpC) add(rake.clone().lerp(wtpC, 0.5).setY(plan.pad + 10), { title: 'Afilgate water supply', text: 'Welcome to the Afilgate water treatment plant. River water is taken at the intake, pumped through the raw water main to the treatment plant, cleaned in four steps, stored, and pumped to the town. Let us follow the water.', dist: 400, el: 34, az: 200 });
      add(at('01TR01'), { title: '1. River intake and screens', text: 'The intake draws water from the river. A trash rake and fine screens stop leaves, plastic and floating debris before the water reaches the pumps. The sluice gates can isolate each channel for maintenance.', dist: 34, el: 28, az: 140, box: [5, 4, 5] });
      add(at('01RP01') ?? at('01RP02'), { title: '2. Raw water pumps', text: 'Four raw water pumps lift the screened water into the raw water main. Normally three run and one stands by. Each pump has its own non return valve and motorized valve.', dist: 26, el: 30, az: 60, box: [4, 3, 4] });
      const bfv = this.plant.devices.find((d) => d.area === 'Raw water main');
      add(bfv?.pos?.clone(), { title: '3. Raw water main', text: 'The raw water main is a buried pipeline from the intake to the plant. Butterfly valves in chambers along the route let the operators isolate sections and drain the line.', dist: 30, el: 35, az: 30, box: [2, 2, 2] });
      const ipr = plan.ipr?.water;
      if (ipr) add(V(ipr.x, plan.pad, ipr.z), { title: '4. Impounding reservoir', text: 'The impounding reservoir stores raw water for several days. Here the water settles, the heavy silt drops to the bottom, and the plant has a reserve when the river is muddy or low.', dist: 190, el: 32, az: 210 });
      add(at('P-1'), { title: '5. IPR pumping station', text: 'Submersible pumps in the IPR pumping station send the stored raw water to the treatment plant at a steady rate. Gate valves on each riser allow a pump to be taken out of service.', dist: 22, el: 28, az: 120, box: [4, 3, 4] });
      if (det) {
        add(det.sitePos(48.5, 7, -16.4, root), { title: '6. Parshall flume and flash mixing', text: 'The raw water enters the Parshall flume, where the flow is measured. Coagulant is dosed here, and the hydraulic jump mixes it into the water within seconds.', dist: 15, el: 42, az: 70, box: [3, 1.5, 2] });
        add(det.sitePos(40, 7, -16.4, root), { title: '7. Flocculation', text: 'In the baffled flocculators the water winds slowly around the walls. The gentle mixing lets the tiny particles join together into larger flocs that can settle.', dist: 34, el: 45, az: 40, box: [6, 2, 9] });
        add(det.sitePos(26, 7, -16.4, root), { title: '8. Settling tanks', text: 'In the tube settlers the water rises slowly and the heavy flocs fall out as sludge. Clear water at the top spills into the launders and flows on to the filters.', dist: 42, el: 42, az: 20, box: [8, 2, 10] });
        add(det.sitePos(9, 5, -16.4, root), {
          title: '9. Rapid sand filters',
          text: 'The rapid sand filters remove the last fine particles. As the sand clogs, the head loss rises. When it is too high, or after the set run time, the filter is backwashed automatically: air scour first, then a water wash, then it refills and returns to service. Watch one filter washing now.',
          dist: 34, el: 40, az: 330, box: [9, 2.5, 10],
          enter: () => { const i = det.filters.findIndex((f) => f.state === 'filtering'); if (i >= 0) det.backwash(i); },
        });
      }
      add(at('BP-1'), { title: '10. Chemical and chlorine building', text: 'This building stores and doses the chemicals: coagulant for the flash mixer and chlorine for disinfection. Dosing pumps are paced to the plant flow.', dist: 26, el: 30, az: 250, box: [4, 3, 4] });
      if (cwrAt) add(V(cwrAt.x, plan.pad + 2, cwrAt.z), { title: '11. Clear water reservoir', text: 'The filtered and chlorinated water is stored in the clear water reservoir. It gives chlorine time to act and balances the steady plant output against the changing town demand.', dist: 60, el: 38, az: 160 });
      add(at('DPU-2'), { title: '12. Distribution pump house', text: 'The distribution pumps take water from the reservoir and push it into the town network and up to the overhead tank. Two pumps run, the third starts when the demand is high.', dist: 18, el: 25, az: 100, box: [5, 3, 4] });
      add(at('GEN-1'), { title: '13. Electrical room and generator', text: 'The plant is fed at eleven kilovolts through a vacuum circuit breaker in the electrical control room and the transformer next to it. The standby diesel generator has a room of its own beside them: when the grid fails, it starts automatically and keeps the pumps running.', dist: 20, el: 25, az: 240, box: [5, 2.5, 3] });
      if (plan.oht) add(V(plan.oht.x, plan.pad + 29.5, plan.oht.z), { title: '14. Overhead tank', text: 'The overhead tank holds four hundred cubic metres on a thirty metre staging. Its height gives steady pressure to the town. A motorized inlet valve closes when the tank is full.', dist: 70, el: 18, az: 200, box: [6, 5, 6] });
      add(at('CL-1'), { title: '15. Chlorination', text: 'A gas chlorinator adds a final dose of chlorine to the water going to the town, so that it stays safe all the way to the consumers taps.', dist: 16, el: 25, az: 60, box: [2.5, 2, 2.5] });
      if (adminRect && this.admin) add(V(adminRect.x, plan.pad + 5, adminRect.z), { title: '16. Administration and SCADA', text: 'Everything you have seen is monitored and controlled from the SCADA room in the administration building. Thank you for joining the tour of the Afilgate water supply.', dist: 55, el: 30, az: 180 });
      const g = (x: number, z: number) => terrain.heightAt(x, z);
      this.tour = new SiteTour(stops, this.camera, container, this.scene, (s, out) => this.origin.toLocal(s, out), g);
      const tq = new URLSearchParams(location.search).get('tour'); // debug: ?tour=N starts the tour at stop N
      if (tq !== null) setTimeout(() => { this.tour.start(Number(tq) || 0); if (q0b.has('hold')) this.tour.togglePause(); }, 4000);
    }
    // CCTV cameras: what each one watches (site metres), distance, tilt and compass angle from it
    const cams: Cctv[] = [];
    const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    const at = (tag: string) => this.plant.get(tag)?.pos?.clone();
    const add = (name: string, p: THREE.Vector3 | undefined, dist: number, el: number, az: number) => {
      if (!p) return;
      const e = (el * Math.PI) / 180, a = (az * Math.PI) / 180, r = dist * Math.cos(e);
      const pos = V(p.x + r * Math.sin(a), p.y + dist * Math.sin(e), p.z + r * Math.cos(a));
      pos.y = Math.max(pos.y, terrain.heightAt(pos.x, pos.z) + 3);
      const intakeCam = name === 'River intake and screens' || name === 'Raw water pumps';
      cams.push({ site: intakeCam ? 'Afilgate Intake Site' : 'Afilgate WTP Site', name, pos, look: p });
    };
    const unit = (x: number, y: number) => det?.sitePos(x, y, -16.4, root);
    const rake = at('01TR01');
    const bx = plan.boundary.reduce((s, q) => s + q[0], 0) / plan.boundary.length;
    const bz = plan.boundary.reduce((s, q) => s + q[1], 0) / plan.boundary.length;
    add('Whole plant', V(bx, plan.pad + 5, bz), 330, 38, 200);
    add('Main gate', V(plan.gate.x[0], plan.pad + 1.5, plan.gate.x[1]), 24, 22, 40);
    add('River intake and screens', rake, 34, 28, 140);
    add('Raw water pumps', at('01RP01') ?? at('01RP02'), 24, 30, 60);
    add('Impounding reservoir', plan.ipr?.water && V(plan.ipr.water.x, plan.pad, plan.ipr.water.z), 120, 30, 210);
    add('IPR pumping station', at('P-1'), 22, 28, 120);
    add('Parshall flume', unit(48.5, 7), 15, 42, 70);
    add('Flocculators', unit(40, 7), 34, 45, 40);
    add('Settling tanks', unit(26, 7), 42, 42, 20);
    add('Sand filters', unit(9, 5), 34, 40, 330);
    add('Chemical building', at('BP-1'), 26, 30, 250);
    add('Clear water reservoir', cwrAt && V(cwrAt.x, plan.pad + 2, cwrAt.z), 60, 38, 160);
    add('Distribution pump house', at('DPU-2'), 38, 34, 130);
    add('Electrical and generator', at('GEN-1'), 40, 42, 240);
    add('Overhead tank', plan.oht && V(plan.oht.x, plan.pad + 20, plan.oht.z), 70, 14, 200);
    const adminRect2 = plan.structures.find((s) => s.id === 'admin');
    add('Admin building', adminRect2 && V(adminRect2.x, plan.pad + 5, adminRect2.z), 55, 30, 180);

    // KWASA headquarters, far from the plant; its camera stands on the marked point and looks east. Opens first.
    const [nw, ne, se, sw] = KWASA_CORNERS.map(([e, n]) => terrain.utmToLocal(e, n));
    const k = { x: (nw.x + ne.x + se.x + sw.x) / 4, z: (nw.z + ne.z + se.z + sw.z) / 4 };
    const yaw = -Math.atan2(ne.z - nw.z + se.z - sw.z, ne.x - nw.x + se.x - sw.x);
    const hq = buildKwasa(Math.hypot(ne.x - nw.x, ne.z - nw.z), Math.hypot(sw.x - nw.x, sw.z - nw.z));
    hq.position.set(k.x, plan.pad, k.z);
    hq.rotation.y = yaw;
    root.add(hq);
    // HQ cameras, given in the building's own frame (x along the long side, z south)
    const hqAt = (x: number, y: number, z: number) => V(x, y, z).applyAxisAngle(V(0, 1, 0), yaw).add(V(k.x, plan.pad, k.z));
    const hqCams: Cctv[] = [
      { site: 'HQ Building', name: 'HQ front (west)', pos: hqAt(-75, 24, 4), look: hqAt(0, 13, 0) },
      { site: 'HQ Building', name: 'HQ top view', pos: hqAt(0, 120, 45), look: hqAt(0, 20, 0) },
    ];
    cams.unshift(...hqCams);
    this.settle = () => {
      // once the outer terrain is there, put the building on its ground level
      const dy = terrain.heightAt(k.x, k.z) + 0.3 - hq.position.y;
      hq.position.y += dy;
      for (const c of hqCams) {
        c.pos.y += dy;
        c.look.y += dy;
      }
      this.viewer.refresh(0);
    };

    this.viewer = new Viewer(container, this.renderer.domElement, this.camera, this.origin, terrain, cams, {
      night: () => this.env.setTimeMode(this.env.timeMode === 'day' ? 'night' : 'day'),
      pipes: () => this.setGroundXray(!this.xray),
      names: () => Settings.set('labels', Settings.get().labels === 'off' ? 'near' : 'off'),
      tour: () => this.toggleTour(),
      scada: () => this.panel.toggle(),
      goto: () => this.teleport.toggle(),
    });
    const mapRoads: SiteMapData['roads'] = Object.entries(layout.roads).map(([k, pts]) => ({ pts, width: layout.roadWidths?.[k] ?? 6, major: (layout.roadKinds ?? {})[k] !== 'bazar' && !k.startsWith('intake:') }));
    for (const r of plan.roads) mapRoads.push({ pts: r.pts, width: r.width });
    if (intake) for (const r of intake.roads) mapRoads.push({ pts: r.pts, width: r.width });
    const sites: SiteMapData['sites'] = [{ name: 'WTP', poly: plan.boundary }];
    if (intake) sites.push({ name: 'Intake', poly: intake.boundary });
    this.hud = new SiteHud(container, terrain, { roads: mapRoads, sites });
    new SettingsPanel(container, {
      time: () => this.env.timeMode,
      setTime: (m) => this.env.setTimeMode(m),
      tour: () => this.tour.start(),
      busy: () => this.panel.isOpen || this.teleport.isOpen,
    });
    // "Go to": the free camera is put near the chosen place
    this.teleport = new TeleportMenu(container, cams.filter((c) => c.site !== 'HQ Building').slice(0, 9).map((c) => ({ name: c.name, note: '', go: () => this.viewer.place(c.pos, c.look) })));
    this.map2d = new View2D(container, {
      renderer: this.renderer,
      scene: this.scene,
      origin: () => this.origin.origin,
      focus: () => this.origin.toWorld(this.camera.position, new THREE.Vector3()),
      goTo: (x, z) => {
        const y = terrain.heightAt(x, z);
        this.viewer.place(new THREE.Vector3(x, y + 45, z + 60), new THREE.Vector3(x, y, z));
      },
    });
    window.addEventListener('keydown', (e) => {
      if (!e.repeat && !(e.target instanceof HTMLInputElement)) this.pressed.add(e.code);
    });
    let shadowWas = '';
    Settings.watch((st) => {
      this.audio?.setLevels(st.volume, st.ambience);
      this.audio?.setMuted(!st.sound);
      if (st.shadows !== shadowWas) {
        shadowWas = st.shadows;
        const spec = { low: { size: 1024, extent: 110 }, medium: { size: 2048, extent: 140 }, high: { size: 4096, extent: 200 }, off: {} }[st.shadows];
        this.env.applyShadow(st.shadows, { ...SHADOW_SPECS[st.shadows], ...spec });
      }
    });
    this.loop = new GameLoop(this.time, () => {}, this.render);
    this.loop.maxFps = 60;
    window.addEventListener('resize', this.onResize);
  }

  start(): void {
    void FarTerrain.load(this.scene, this.physics, this.terrain, this.origin.origin)
      .then(async (f) => {
        this.far = f;
        this.settle();
        this.sat = new SatelliteGround(this.scene, this.terrain, this.origin.origin, () => this.xray);
        this.land = await LandLayer.load(this.scene, this.terrain, this.origin.origin);
      })
      .catch((err) => console.error(err));
    void Pipes3D.load(this.scene, this.camera, this.renderer.domElement, this.terrain, this.origin.origin)
      .then((p) => {
        this.net3d = p;
        p.setXray(this.xray);
      })
      .catch((err) => console.error(err));
    this.loop.start();
  }

  private render = (dt: number): void => {
    this.container.classList.toggle('map-open', this.map2d.active);
    if (this.map2d.active) {
      this.pressed.clear();
      this.sat?.update(null);
      this.land?.update(null);
      this.net3d?.update(null);
      this.map2d.render();
      return;
    }
    this.viewer.update(dt);
    if (this.tour.active) {
      this.tour.update(dt);
      this.viewer.follow();
    }
    SiteWtp.quiet = this.tour.active;
    this.hud.setQuiet(this.tour.active);
    const eye = this.origin.toWorld(this.camera.position, this.earW);
    this.intakeMech?.update(dt);
    if (this.wtpDetail) this.wtpDetail.flow = this.plant.state.qWtp;
    this.wtpDetail?.update(dt, this.time.elapsed);
    const near = [eye];
    this.wtp.updateGates(dt, near);
    this.intake?.updateGates(dt, near);
    this.admin?.update(dt, near, this.time.elapsed);
    this.warehouse?.update(dt, near);
    this.chemical?.update(dt);
    const lm = this.lights.update(dt, eye, this.env.lampOn, this.pressed.has('KeyL'));
    if (lm) this.hud.toast(lm, 2500);
    this.lights.nightGlow(this.camera.fov, this.renderer.domElement.height);
    this.nightWindows(this.env.lampOn);
    const oPress = this.pressed.has('KeyO');
    const atDesk = this.admin?.scadaDesks.some((d) => Math.abs(d.y - eye.y) < 2.5 && Math.hypot(d.x - eye.x, d.z - eye.z) < 3) ?? false;
    if (oPress && (atDesk || this.panel.isOpen)) this.panel.toggle();
    const pm = this.plant.update(dt, eye, oPress && !atDesk && !this.panel.isOpen);
    if (pm) this.hud.toast(pm, 3000);
    this.panel.update(dt);
    this.keys();
    this.hud.update(eye, this.viewer.heading, this.viewer.mode);
    this.cwr?.setLevel(this.plant.state.cwr);
    this.oht?.setLevel(this.plant.state.oht);
    this.audio?.update(dt, eye, this.camera, this.plant.devices, this.env.lampOn, false, false);
    this.env.update(this.camera, dt);
    this.origin.update(this.camera);
    const { x: ox, z: oz } = this.origin.origin;
    this.world.update(this.time.elapsed, ox, oz);
    this.wtp.update(this.time.elapsed, this.camera, ox, oz);
    this.intake?.update(this.time.elapsed, this.camera, ox, oz);
    setSiteTerrainOrigin(this.origin.origin.x, this.origin.origin.z);
    const w = this.origin.toWorld(this.camera.position, new THREE.Vector3());
    this.net3d?.update(w);
    this.land?.update(w);
    this.sat?.update(w);
    this.far?.update([w]);
    this.renderer.render(this.scene, this.camera);
  };

  private toggleTour(): void {
    if (this.tour.active) this.tour.stop();
    else this.tour.start();
  }

  private keys(): void {
    const k = (c: string) => this.pressed.has(c);
    if (k('KeyH')) this.hud.toggleHelp();
    if (k('KeyM')) this.hud.toggleMap();
    if (k('KeyU')) this.setGroundXray(!this.xray);
    if (k('Backslash')) this.env.setTimeMode(this.env.timeMode === 'day' ? 'night' : this.env.timeMode === 'night' ? 'cycle' : 'day');
    if (k('KeyI')) Settings.set('labels', LABEL_NEXT[Settings.get().labels]);
    if (k('KeyK')) Settings.set('sound', !Settings.get().sound);
    if (k('KeyY')) this.toggleTour();
    if (this.tour.active) {
      if (k('Period')) this.tour.next();
      if (k('Comma')) this.tour.prev();
      if (k('KeyB')) this.tour.togglePause();
    }
    if (k('Digit0') || k('Numpad0')) this.teleport.toggle();
    this.pressed.clear();
  }

  private xray = false;
  /** U: the ground (terrain, WTP / intake pads, road surfaces) drawn see-through, to show the buried pipes. */
  private setGroundXray(on: boolean): void {
    this.xray = on;
    this.net3d?.setXray(on);
    this.wtpDetail?.setXray(on);
    const seen = new Set<THREE.Material>();
    this.scene.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (!m) return;
      for (const mat of Array.isArray(m) ? m : [m]) {
        if (!mat.userData.ground || seen.has(mat)) continue;
        seen.add(mat);
        mat.transparent = on;
        mat.opacity = on ? 0.28 : 1;
        mat.depthWrite = !on;
        mat.needsUpdate = true;
      }
    });
  }

  /** Night: the plain glazed windows of the buildings glow warm (rooms lit inside). */
  private winMats?: THREE.MeshLambertMaterial[];
  private winOn = -1;
  private nightWindows(on: number): void {
    if (!this.winMats) {
      const set = new Set<THREE.MeshLambertMaterial>();
      this.scene.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.MeshLambertMaterial | undefined;
        if (m && !Array.isArray(m) && m.color && m.emissive && m.color.getHex() === 0x355a70) set.add(m);
      });
      this.winMats = [...set];
    }
    const k = Math.round(on * 50) / 50;
    if (k === this.winOn) return;
    this.winOn = k;
    for (const m of this.winMats) {
      m.emissive.setHex(0xffc982);
      m.emissiveIntensity = k * 0.85;
    }
  }

  private onResize = (): void => {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };
}
