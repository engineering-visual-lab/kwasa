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
import { Settings } from './SiteSettings';
import { SiteIntakeMech } from './SiteIntakeMech';
import { SiteIntakeHouse } from './SiteIntakeHouse';
import { buildPlanChambers, digPlanChambers } from './ValveChamber';

import { setSitePlayable, setSiteRect } from '../world/WorldGrid';
import { Viewer, type Cctv } from './Viewer';
import { buildKwasa, KWASA_MARK } from './Kwasa';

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
  private satOn = false;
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
    // CCTV cameras: what each one watches (site metres), distance, tilt and compass angle from it
    const cams: Cctv[] = [];
    const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    const at = (tag: string) => this.plant.get(tag)?.pos?.clone();
    const add = (name: string, p: THREE.Vector3 | undefined, dist: number, el: number, az: number, pole = true) => {
      if (!p) return;
      const e = (el * Math.PI) / 180, a = (az * Math.PI) / 180, r = dist * Math.cos(e);
      const pos = V(p.x + r * Math.sin(a), p.y + dist * Math.sin(e), p.z + r * Math.cos(a));
      pos.y = Math.max(pos.y, terrain.heightAt(pos.x, pos.z) + 3);
      cams.push({ name, pos, look: p, pole });
    };
    const unit = (x: number, y: number) => det?.sitePos(x, y, -16.4, root);
    const rake = at('01TR01');
    const bx = plan.boundary.reduce((s, q) => s + q[0], 0) / plan.boundary.length;
    const bz = plan.boundary.reduce((s, q) => s + q[1], 0) / plan.boundary.length;
    add('Whole plant', V(bx, plan.pad + 5, bz), 330, 38, 200, false);
    add('Main gate', V(plan.gate.x[0], plan.pad + 1.5, plan.gate.x[1]), 24, 22, 40);
    add('River intake and screens', rake, 34, 28, 140);
    add('Raw water pumps', at('01RP01') ?? at('01RP02'), 24, 30, 60);
    add('Impounding reservoir', plan.ipr?.water && V(plan.ipr.water.x, plan.pad, plan.ipr.water.z), 120, 30, 210, false);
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
    const k = terrain.utmToLocal(KWASA_MARK.E, KWASA_MARK.N);
    const hq = buildKwasa();
    hq.position.set(k.x, plan.pad, k.z);
    root.add(hq);
    const hqCam: Cctv = { name: 'KWASA Building', pos: V(k.x - 8, plan.pad + 20, k.z + 3), look: V(k.x + 43, plan.pad + 13, k.z - 1), pole: false };
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.18, 19.5, 8), new THREE.MeshLambertMaterial({ color: 0x8b959b }));
    mast.position.set(-8, 9.75, 3);
    hq.add(mast);
    cams.unshift(hqCam);
    this.settle = () => {
      // once the outer terrain is there, put the building on its ground level
      const dy = terrain.heightAt(k.x, k.z) + 0.3 - hq.position.y;
      hq.position.y += dy;
      hqCam.pos.y += dy;
      hqCam.look.y += dy;
      this.viewer.refresh(0);
    };

    this.viewer = new Viewer(container, this.renderer.domElement, this.camera, this.origin, terrain, cams, {
      night: () => this.env.setTimeMode(this.env.timeMode === 'day' ? 'night' : 'day'),
      pipes: () => this.setGroundXray(!this.xray),
      names: () => Settings.set('labels', Settings.get().labels === 'off' ? 'near' : 'off'),
      satellite: () => {
        if (this.sat) this.satOn = !this.satOn;
      },
    });
    this.scene.add(this.viewer.poles);
    Settings.watch((st) => {
      this.audio?.setLevels(st.volume, st.ambience);
      this.audio?.setMuted(!st.sound);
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
    this.viewer.update(dt);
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
    this.lights.update(dt, eye, this.env.lampOn, false);
    this.lights.nightGlow(this.camera.fov, this.renderer.domElement.height);
    this.nightWindows(this.env.lampOn);
    this.plant.update(dt, eye, false);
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
    this.sat?.update(this.satOn ? w : null);
    this.far?.update([w]);
    this.renderer.render(this.scene, this.camera);
  };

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
