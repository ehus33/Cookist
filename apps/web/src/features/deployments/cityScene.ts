import {
  AmbientLight, Box3, BoxGeometry, BufferGeometry, Color, ConeGeometry, CylinderGeometry,
  DirectionalLight, DoubleSide, Float32BufferAttribute, Fog, Group, LineBasicMaterial,
  LineLoop, Mesh, MeshStandardMaterial, MOUSE, PCFShadowMap, PerspectiveCamera, PlaneGeometry, Raycaster,
  Scene, SphereGeometry, Vector2, Vector3, WebGLRenderer,
} from 'three';
import type { Material, Object3D, Texture } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { AlertDeployment } from './DeploymentAlerts';
import { buildingStyles } from './cityBuildings';
import type { BuildingStyle } from './cityBuildings';

type CitySite = Pick<AlertDeployment, 'id' | 'status' | 'lastUpdateError'> & {
  buildingStyle: BuildingStyle;
};
type CityScene = { update: (sites: CitySite[], selectedId?: string | null) => void; refresh: () => void; dispose: () => void };
const columns = [-39, -13, 13, 39];
const colors: Record<AlertDeployment['status'], number> = {
  ready: 0x5df7ba, running: 0x62d9fb, failed: 0xff508b, deleting: 0xffcf67, cleanup_failed: 0xff508b,
};

function position(index: number) {
  return new Vector3(columns[index % columns.length], 0, Math.floor(index / columns.length) * 26);
}

function disposeTree(root: Object3D) {
  const geometries = new Set<BufferGeometry>();
  const materials = new Set<Material>();
  const textures = new Set<Texture>();
  root.traverse(object => {
    if (!(object instanceof Mesh) && !(object instanceof LineLoop)) return;
    geometries.add(object.geometry);
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      materials.add(material);
      for (const value of Object.values(material)) {
        if (value && typeof value === 'object' && 'isTexture' in value && value.isTexture) textures.add(value as Texture);
      }
    }
  });
  textures.forEach(texture => texture.dispose());
  materials.forEach(material => material.dispose());
  geometries.forEach(geometry => geometry.dispose());
}

function palm(x: number, z: number) {
  const tree = new Group();
  const trunk = new Mesh(new CylinderGeometry(.3, .6, 9, 7), new MeshStandardMaterial({ color: 0x76513a }));
  trunk.position.y = 4.5;
  trunk.rotation.z = .1;
  tree.add(trunk);
  const frond = new BufferGeometry();
  frond.setAttribute('position', new Float32BufferAttribute([
    0, 0, 0, -1.15, -.5, -2.7, 0, -1.5, -6.4,
    0, 0, 0, 0, -1.5, -6.4, 1.15, -.5, -2.7,
  ], 3));
  frond.computeVertexNormals();
  const foliage = new MeshStandardMaterial({ color: 0x426e34, side: DoubleSide });
  for (let i = 0; i < 8; i++) {
    const leaf = new Mesh(frond, foliage);
    leaf.position.set(-.4, 9, 0);
    leaf.rotation.y = i * Math.PI / 4;
    leaf.rotation.x = i % 2 ? .18 : -.05;
    tree.add(leaf);
  }
  const crown = new Mesh(new ConeGeometry(.65, 1, 7), foliage);
  crown.position.set(-.4, 9, 0);
  tree.add(crown);
  tree.position.set(x, 0, z);
  return tree;
}

function demolitionCrew() {
  const crew = new Group();
  crew.name = 'Demolition crew';
  crew.position.z = 11;
  const yellow = new MeshStandardMaterial({ color: 0xf3b42b });
  const dark = new MeshStandardMaterial({ color: 0x252935 });
  const glass = new MeshStandardMaterial({ color: 0x477a91 });
  const orange = new MeshStandardMaterial({ color: 0xff6928 });
  const light = new MeshStandardMaterial({ color: 0xffefd1 });

  function box(x: number, y: number, z: number, w: number, h: number, d: number, material: Material, parent = crew) {
    const part = new Mesh(new BoxGeometry(w, h, d), material);
    part.position.set(x, y, z);
    part.castShadow = true;
    parent.add(part);
    return part;
  }

  // Keep the machines in front of the building so the facade doesn't hide them.
  for (const z of [-.85, .85]) box(-4, .42, z, 4, .75, .55, dark);
  box(-4, 1.13, 0, 3.4, .85, 1.65, yellow);
  box(-4.8, 2.12, .1, 1.35, 1.25, 1.42, glass);
  box(-4.8, 2.83, .1, 1.55, .22, 1.6, yellow);
  const boom = new Group();
  boom.position.set(-2.65, 1.7, 0);
  crew.add(boom);
  box(1.1, 1.08, 0, .44, 3.1, .5, yellow, boom).rotation.z = -.82;
  box(2.8, .75, 0, .37, 2.55, .44, yellow, boom).rotation.z = .64;
  box(3.56, -.4, 0, 1.05, .8, 1.1, dark, boom).rotation.z = -.3;

  const dozer = new Group();
  dozer.position.set(6.4, 0, 1);
  dozer.rotation.y = -.3;
  crew.add(dozer);
  for (const x of [-1.3, 1.3]) {
    box(x, .5, 0, .76, .95, 3.8, dark, dozer);
    box(x, .88, -1.65, .28, .32, 1.5, yellow, dozer);
  }
  box(0, 1.25, 0, 2.8, 1.1, 3.3, yellow, dozer);
  box(0, 2.2, .6, 1.7, 1.2, 1.5, glass, dozer);
  box(0, 2.88, .6, 1.95, .24, 1.75, yellow, dozer);
  box(0, .84, -2.45, 3.9, 1.35, .35, yellow, dozer).rotation.x = -.18;
  box(0, .23, -2.54, 3.92, .22, .35, dark, dozer);
  const rubble = box(6.6, .35, -2.7, 1.6, .7, 1.25, dark);
  rubble.rotation.y = .3;

  const tools: Group[] = [];
  for (const x of [-8.1, 1.8]) {
    for (const offset of [-.25, .25]) box(x + offset, .63, .75, .35, 1.18, .44, dark);
    box(x, 1.55, .75, 1.05, .84, .56, orange);
    box(x, 1.46, 1.05, 1.05, .18, .06, light);
    const head = new Mesh(new SphereGeometry(.32, 8, 6), light);
    head.position.set(x, 2.19, .75);
    const helmet = new Mesh(new SphereGeometry(.42, 8, 6, 0, Math.PI * 2, 0, Math.PI / 2), yellow);
    helmet.position.set(x, 2.28, .75);
    crew.add(head, helmet);
    const tool = new Group();
    tool.position.set(x + .53, 1.75, .62);
    crew.add(tool);
    box(.15, -.38, -.12, .29, .84, .29, orange, tool).rotation.z = .35;
    box(.28, -.43, -.42, .14, 1.44, .14, light, tool);
    box(.28, .24, -.42, .64, .29, .32, dark, tool);
    tools.push(tool);
  }
  for (const x of [-9.5, -.1, 9.5]) {
    box(x, .11, 2.3, .8, .14, .8, dark);
    const cone = new Mesh(new ConeGeometry(.32, .86, 10), orange);
    cone.position.set(x, .56, 2.3);
    crew.add(cone);
  }
  return {
    root: crew,
    animate(seconds: number) {
      dozer.position.z = 1 + Math.cos(seconds * 1.65) * 1.1;
      boom.rotation.z = Math.sin(seconds * 2.1) * .29;
      tools.forEach((tool, index) => { tool.rotation.x = -.6 + Math.sin(seconds * 4 + index * 1.9) * .62; });
    },
  };
}

export async function createCityScene(
  canvas: HTMLCanvasElement,
  labels: Map<string, HTMLButtonElement>,
  onSelect: (id: string) => void,
  isCancelled: () => boolean,
): Promise<CityScene> {
  const renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.setClearColor(0x7796a1);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  const scene = new Scene();
  scene.background = new Color(0x7796a1);
  scene.fog = new Fog(0x7796a1, 220, 500);
  const camera = new PerspectiveCamera(40, 1, .5, 800);
  camera.position.set(82, 105, 150);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0, 0, 24);
  controls.minDistance = 35;
  controls.maxDistance = 300;
  controls.maxPolarAngle = Math.PI * .46;
  controls.enableDamping = false;
  controls.mouseButtons.LEFT = MOUSE.PAN;
  controls.mouseButtons.RIGHT = MOUSE.ROTATE;
  controls.update();
  scene.add(new AmbientLight(0xffecd9, 1.5));
  const sun = new DirectionalLight(0xffdebb, 2.4);
  sun.position.set(-80, 110, -60);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -110, right: 110, top: 110, bottom: -110, far: 325 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.normalBias = .08;
  scene.add(sun);

  const ground = new Mesh(new PlaneGeometry(600, 700), new MeshStandardMaterial({ color: 0x75836c }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(0, -.2, 170);
  ground.receiveShadow = true;
  scene.add(ground);
  const beach = new Mesh(new PlaneGeometry(600, 40), new MeshStandardMaterial({ color: 0xc3a17b }));
  beach.rotation.x = -Math.PI / 2;
  beach.position.set(0, -.1, -32);
  beach.receiveShadow = true;
  scene.add(beach);
  const ocean = new Mesh(new PlaneGeometry(600, 200), new MeshStandardMaterial({ color: 0x477f83, roughness: .45, metalness: .15 }));
  ocean.rotation.x = -Math.PI / 2;
  ocean.position.set(0, -.15, -152);
  scene.add(ocean);

  const city = new Group();
  scene.add(city);
  const loader = new GLTFLoader();
  const loaded = await Promise.allSettled(buildingStyles.map(async ({ id, asset }) => {
    const { scene: model } = await loader.loadAsync(`/city-assets/${asset}`);
    model.traverse(object => {
      if (object instanceof Mesh) object.castShadow = object.receiveShadow = true;
    });
    return [id, model] as const;
  }));
  const templates = new Map(loaded.flatMap(result => result.status === 'fulfilled' ? [result.value] : []));
  const tower = templates.get('tower');
  const towerBase = tower?.getObjectByName('TowerBase');
  const towerFloor = tower?.getObjectByName('TowerFloor');
  const towerRoof = tower?.getObjectByName('TowerRoof');
  const failed = loaded.find(result => result.status === 'rejected');
  if (failed || !towerBase || !towerFloor || !towerRoof || isCancelled()) {
    templates.forEach(disposeTree);
    disposeTree(scene);
    controls.dispose();
    renderer.dispose();
    if (isCancelled()) throw new Error('City loading was cancelled.');
    throw new Error('Unable to load the city building models.', failed ? { cause: failed.reason } : undefined);
  }
  const towerModules = { base: towerBase, floor: towerFloor, roof: towerRoof };
  const top = (model: Object3D) => new Box3().setFromObject(model).max.y;
  const towerBaseHeight = top(towerBase);
  const towerFloorHeight = top(towerFloor);
  const towerFloors = 3;
  const roadMaterial = new MeshStandardMaterial({ color: 0x33383a, roughness: 1 });
  const stripeMaterial = new MeshStandardMaterial({ color: 0xe7d3a0 });
  const outlineGeometry = new BufferGeometry().setFromPoints([
    new Vector3(-11, .13, -9), new Vector3(11, .13, -9), new Vector3(11, .13, 9), new Vector3(-11, .13, 9),
  ]);
  const buildings: { root: Group; model: Group; outline: LineLoop<BufferGeometry, LineBasicMaterial>; crew?: ReturnType<typeof demolitionCrew>; style?: BuildingStyle; height: number }[] = [];
  const raycaster = new Raycaster();
  const pointer = new Vector2();
  let down = { x: 0, y: 0 };
  let sites: CitySite[] = [];
  let rows = 0;
  let frame: number | undefined;
  let lastFrame = 0;
  let renderedWidth = 0;
  let renderedHeight = 0;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  function addRow(row: number) {
    const z = row * 26;
    for (const x of [-52, 0, 52]) {
      const avenue = new Mesh(new PlaneGeometry(7, 26), roadMaterial);
      avenue.rotation.x = -Math.PI / 2;
      avenue.position.set(x, .01, z);
      avenue.receiveShadow = true;
      city.add(avenue);
    }
    const road = new Mesh(new PlaneGeometry(140, 7), roadMaterial);
    road.rotation.x = -Math.PI / 2;
    road.position.set(0, .02, z + 13);
    road.receiveShadow = true;
    city.add(road);
    for (let x = -65; x <= 65; x += 10) {
      const stripe = new Mesh(new BoxGeometry(4, .03, .15), stripeMaterial);
      stripe.position.set(x, .05, z + 13);
      city.add(stripe);
    }
  }
  function addBuilding(index: number) {
    const pos = position(index);
    const root = new Group();
    root.position.copy(pos);
    const model = new Group();
    const outline = new LineLoop(outlineGeometry, new LineBasicMaterial({ color: 0x5df7ba }));
    outline.visible = false;
    const trees = [palm(-11.5, 8.5), palm(11.5, 8.5)];
    trees.forEach(tree => tree.traverse(object => { if (object instanceof Mesh) object.castShadow = true; }));
    root.add(model, outline, ...trees);
    city.add(root);
    buildings.push({ root, model, outline, height: 0 });
  }
  function updateBuilding(building: typeof buildings[number], style: BuildingStyle) {
    if (building.style === style) return;
    const { model } = building;
    model.clear();
    if (style === 'tower') {
      model.add(towerModules.base.clone(true));
      for (let index = 0; index < towerFloors; index++) {
        const floor = towerModules.floor.clone(true);
        floor.position.y = towerBaseHeight + towerFloorHeight * index;
        model.add(floor);
      }
      const roof = towerModules.roof.clone(true);
      roof.position.y = towerBaseHeight + towerFloorHeight * towerFloors;
      model.add(roof);
    } else {
      const template = templates.get(style);
      if (!template) throw new Error(`Missing city model: ${style}`);
      model.add(template.clone(true));
    }
    building.style = style;
    building.height = top(model);
  }
  function updateLabels() {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    sites.forEach((site, index) => {
      const label = labels.get(site.id);
      if (!label) return;
      const point = position(index).add(new Vector3(0, buildings[index].height + 3, 0)).project(camera);
      label.style.left = `${(point.x + 1) * width / 2}px`;
      label.style.top = `${(1 - point.y) * height / 2}px`;
      label.style.visibility = point.z < 1 && Math.abs(point.x) <= 1 && Math.abs(point.y) <= 1 ? 'visible' : 'hidden';
    });
  }
  function render() {
    if (isCancelled()) return;
    const width = Math.max(canvas.clientWidth, 1);
    const height = Math.max(canvas.clientHeight, 1);
    if (width !== renderedWidth || height !== renderedHeight) {
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderedWidth = width;
      renderedHeight = height;
    }
    renderer.render(scene, camera);
    updateLabels();
  }
  function syncAnimation() {
    const active = !isCancelled() && !reducedMotion.matches && buildings.some(({ crew }) => crew?.root.visible);
    if (active && frame === undefined) frame = requestAnimationFrame(animateCrews);
    if (!active && frame !== undefined) {
      cancelAnimationFrame(frame);
      frame = undefined;
    }
  }
  function animateCrews(time: number) {
    frame = undefined;
    if (time - lastFrame >= 32) {
      lastFrame = time;
      for (const { crew } of buildings) {
        if (crew?.root.visible) crew.animate(time / 1000);
      }
      render();
    }
    syncAnimation();
  }
  function update(next: CitySite[], selectedId?: string | null) {
    sites = next;
    const requiredRows = Math.ceil(sites.length / columns.length);
    while (rows < requiredRows) addRow(rows++);
    while (buildings.length < sites.length) addBuilding(buildings.length);
    buildings.forEach((building, index) => {
      const { root, outline } = building;
      const site = sites[index];
      root.visible = !!site;
      outline.visible = !!site;
      const deleting = site?.status === 'deleting';
      if (deleting && !building.crew) {
        building.crew = demolitionCrew();
        root.add(building.crew.root);
      }
      if (building.crew) building.crew.root.visible = deleting;
      if (site) {
        updateBuilding(building, site.buildingStyle);
        outline.material.color.setHex(site.id === selectedId ? 0xffffff : site.lastUpdateError ? 0xff508b : colors[site.status]);
      }
    });
    render();
    syncAnimation();
  }
  function pointerDown(event: PointerEvent) { down = { x: event.clientX, y: event.clientY }; }
  function pointerUp(event: PointerEvent) {
    if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > 5) return;
    const rect = canvas.getBoundingClientRect();
    pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    const targets = buildings.slice(0, sites.length).flatMap(({ root }) => root.children.filter(child => child.visible));
    const hit = raycaster.intersectObjects(targets, true)[0];
    if (!hit) return;
    const index = buildings.findIndex(building => {
      let object: Object3D | null = hit.object;
      while (object && object !== building.root) object = object.parent;
      return object === building.root;
    });
    if (sites[index]) onSelect(sites[index].id);
  }
  const observer = new ResizeObserver(render);
  observer.observe(canvas);
  controls.addEventListener('change', render);
  canvas.addEventListener('pointerdown', pointerDown);
  canvas.addEventListener('pointerup', pointerUp);
  reducedMotion.addEventListener('change', syncAnimation);

  return {
    update,
    refresh: render,
    dispose() {
      observer.disconnect();
      controls.removeEventListener('change', render);
      controls.dispose();
      canvas.removeEventListener('pointerdown', pointerDown);
      canvas.removeEventListener('pointerup', pointerUp);
      reducedMotion.removeEventListener('change', syncAnimation);
      if (frame !== undefined) cancelAnimationFrame(frame);
      disposeTree(scene);
      templates.forEach(disposeTree);
      sun.shadow.dispose();
      renderer.dispose();
    },
  };
}
