import {
  AmbientLight, BoxGeometry, BufferGeometry, Color, ConeGeometry, CylinderGeometry,
  DirectionalLight, DoubleSide, Float32BufferAttribute, Fog, Group, LineBasicMaterial,
  LineLoop, Mesh, MeshStandardMaterial, MOUSE, PerspectiveCamera, PlaneGeometry, Raycaster,
  Scene, Vector2, Vector3, WebGLRenderer,
} from 'three';
import type { Material, Object3D, Texture } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { AlertDeployment } from './DeploymentAlerts';

type CitySite = Pick<AlertDeployment, 'id' | 'status' | 'lastUpdateError'>;
type CityScene = { update: (sites: CitySite[], selectedId?: string | null) => void; refresh: () => void; dispose: () => void };
const models = ['plot_deco_hotel', 'plot_beach_cafe', 'plot_diner', 'plot_motel_court'];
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

export async function createCityScene(
  canvas: HTMLCanvasElement,
  labels: Map<string, HTMLButtonElement>,
  getSites: () => CitySite[],
  onSelect: (id: string) => void,
  isCancelled: () => boolean,
): Promise<CityScene> {
  const renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.setClearColor(0x7796a1);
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
  scene.add(new AmbientLight(0xffe6c6, 1.8));
  const sun = new DirectionalLight(0xffc28c, 2.4);
  sun.position.set(-80, 110, -60);
  scene.add(sun);

  const ground = new Mesh(new PlaneGeometry(600, 700), new MeshStandardMaterial({ color: 0x75836c }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(0, -.2, 170);
  scene.add(ground);
  const beach = new Mesh(new PlaneGeometry(600, 40), new MeshStandardMaterial({ color: 0xc3a17b }));
  beach.rotation.x = -Math.PI / 2;
  beach.position.set(0, -.1, -32);
  scene.add(beach);
  const ocean = new Mesh(new PlaneGeometry(600, 200), new MeshStandardMaterial({ color: 0x477f83, roughness: .45, metalness: .15 }));
  ocean.rotation.x = -Math.PI / 2;
  ocean.position.set(0, -.15, -152);
  scene.add(ocean);

  const city = new Group();
  scene.add(city);
  const loader = new GLTFLoader();
  const loaded = await Promise.allSettled(models.map(model => loader.loadAsync(`/city-assets/${model}.gltf`)));
  const templates = loaded.flatMap(result => result.status === 'fulfilled' ? [result.value.scene] : []);
  const failed = loaded.find(result => result.status === 'rejected');
  if (failed || isCancelled()) {
    templates.forEach(disposeTree);
    disposeTree(scene);
    controls.dispose();
    renderer.dispose();
    if (failed) throw new Error('Unable to load the city building models.');
    throw new Error('City loading was cancelled.');
  }
  const roadMaterial = new MeshStandardMaterial({ color: 0x33383a, roughness: 1 });
  const stripeMaterial = new MeshStandardMaterial({ color: 0xe7d3a0 });
  const outlineGeometry = new BufferGeometry().setFromPoints([
    new Vector3(-11, .13, -9), new Vector3(11, .13, -9), new Vector3(11, .13, 9), new Vector3(-11, .13, 9),
  ]);
  const buildings: { root: Group; outline: LineLoop<BufferGeometry, LineBasicMaterial> }[] = [];
  const raycaster = new Raycaster();
  const pointer = new Vector2();
  let down = { x: 0, y: 0 };
  let sites: CitySite[] = [];
  let rows = 0;

  function addRow(row: number) {
    const z = row * 26;
    for (const x of [-52, 0, 52]) {
      const avenue = new Mesh(new PlaneGeometry(7, 26), roadMaterial);
      avenue.rotation.x = -Math.PI / 2;
      avenue.position.set(x, .01, z);
      city.add(avenue);
    }
    const road = new Mesh(new PlaneGeometry(140, 7), roadMaterial);
    road.rotation.x = -Math.PI / 2;
    road.position.set(0, .02, z + 13);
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
    root.add(templates[index % templates.length].clone(true));
    const outline = new LineLoop(outlineGeometry, new LineBasicMaterial({ color: 0x5df7ba }));
    outline.visible = false;
    root.add(outline);
    city.add(root);
    buildings.push({ root, outline });
    city.add(palm(pos.x - 11.5, pos.z + 8.5), palm(pos.x + 11.5, pos.z + 8.5));
  }
  function updateLabels() {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    sites.forEach((site, index) => {
      const label = labels.get(site.id);
      if (!label) return;
      const point = position(index).add(new Vector3(0, 14, 0)).project(camera);
      label.style.left = `${(point.x + 1) * width / 2}px`;
      label.style.top = `${(1 - point.y) * height / 2}px`;
      label.style.visibility = point.z < 1 && Math.abs(point.x) <= 1 && Math.abs(point.y) <= 1 ? 'visible' : 'hidden';
    });
  }
  function render() {
    if (isCancelled()) return;
    const width = Math.max(canvas.clientWidth, 1);
    const height = Math.max(canvas.clientHeight, 1);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
    updateLabels();
  }
  function update(next: CitySite[], selectedId?: string | null) {
    sites = next;
    const requiredRows = Math.ceil(sites.length / columns.length);
    while (rows < requiredRows) addRow(rows++);
    while (buildings.length < sites.length) addBuilding(buildings.length);
    buildings.forEach(({ root, outline }, index) => {
      const site = sites[index];
      root.visible = !!site;
      outline.visible = !!site;
      if (site) outline.material.color.setHex(site.id === selectedId ? 0xffffff : site.lastUpdateError ? 0xff508b : colors[site.status]);
    });
    render();
  }
  function pointerDown(event: PointerEvent) { down = { x: event.clientX, y: event.clientY }; }
  function pointerUp(event: PointerEvent) {
    if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > 5) return;
    const rect = canvas.getBoundingClientRect();
    pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObjects(buildings.slice(0, sites.length).map(building => building.root), true)[0];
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
  update(getSites());

  return {
    update,
    refresh: render,
    dispose() {
      observer.disconnect();
      controls.removeEventListener('change', render);
      controls.dispose();
      canvas.removeEventListener('pointerdown', pointerDown);
      canvas.removeEventListener('pointerup', pointerUp);
      disposeTree(scene);
      templates.forEach(disposeTree);
      renderer.dispose();
    },
  };
}
