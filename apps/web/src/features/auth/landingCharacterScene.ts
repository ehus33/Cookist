import {
  ACESFilmicToneMapping, AmbientLight, Box3, CircleGeometry, Color, DirectionalLight,
  Group, HemisphereLight, Mesh, MeshStandardMaterial, PerspectiveCamera, Scene,
  TorusGeometry, Vector3, WebGLRenderer,
} from 'three';
import type { BufferGeometry, Material, Object3D } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { landingCharacters } from './landingCharacters';

export type LandingCharacterScene = {
  update: (progress: number) => void;
  dispose: () => void;
};

export function characterPose(index: number, progress: number, radius: number) {
  const angle = (index / landingCharacters.length - progress) * Math.PI * 2;
  return { x: Math.sin(angle) * radius, z: Math.cos(angle) * radius, rotation: angle };
}

export function disposeCharacterObjects(objects: Object3D[]) {
  const geometries = new Set<BufferGeometry>();
  const materials = new Set<Material>();
  objects.forEach(root => root.traverse(object => {
    if (!(object instanceof Mesh)) return;
    geometries.add(object.geometry);
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) materials.add(material);
  }));
  geometries.forEach(geometry => geometry.dispose());
  materials.forEach(material => material.dispose());
}

export async function createLandingCharacterScene(
  canvas: HTMLCanvasElement,
  isCancelled: () => boolean,
): Promise<LandingCharacterScene | null> {
  const loader = new GLTFLoader();
  const loaded = await Promise.allSettled(landingCharacters.map(async ({ name }) => {
    const asset = await loader.loadAsync(`/landing/${name.toLowerCase()}.glb`);
    return asset.scene;
  }));
  const models = loaded.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
  const failed = loaded.find(result => result.status === 'rejected');
  if (failed || isCancelled()) {
    disposeCharacterObjects(models);
    if (failed && !isCancelled()) throw new Error('Could not load the 3D character assets.', { cause: failed.reason });
    return null;
  }

  const scene = new Scene();
  const camera = new PerspectiveCamera(32, 1, .1, 80);
  const target = new Vector3(0, 1.5, 0);
  let renderer: WebGLRenderer | undefined;
  let observer: ResizeObserver | undefined;
  let progress = 0;
  let radius = 3;
  let disposed = false;
  let visible = true;
  let visibility: IntersectionObserver | undefined;
  const size = new Vector3();
  const rings: { mesh: Mesh; factor: number }[] = [];
  const characters = models.map((model, index) => {
    const bounds = new Box3().setFromObject(model);
    bounds.getSize(size);
    const scale = 3.5 / size.y;
    model.scale.setScalar(scale);
    model.position.y = -bounds.min.y * scale;
    const actor = new Group();
    actor.name = landingCharacters[index].name;
    actor.add(model);
    scene.add(actor);
    return actor;
  });
  function dispose() {
    if (disposed) return;
    disposed = true;
    observer?.disconnect();
    visibility?.disconnect();
    document.removeEventListener('visibilitychange', refresh);
    disposeCharacterObjects([scene]);
    renderer?.dispose();
    if (renderer && !renderer.getContext().isContextLost()) renderer.forceContextLoss();
    scene.clear();
  }
  function render() {
    if (!disposed && visible && !document.hidden) renderer?.render(scene, camera);
  }
  function update(value: number) {
    if (disposed) return;
    progress = value;
    characters.forEach((character, index) => {
      const pose = characterPose(index, progress, radius);
      character.position.set(pose.x, 0, pose.z);
      character.rotation.y = pose.rotation;
    });
    render();
  }
  function resize() {
    if (disposed) return;
    const width = Math.max(1, canvas.clientWidth), height = Math.max(1, canvas.clientHeight);
    camera.aspect = width / height;
    radius = Math.min(4.2, Math.max(1.6, camera.aspect * 1.6));
    rings.forEach(({ mesh, factor }) => mesh.scale.setScalar(radius * factor));
    const distance = Math.max(12.5, (radius * 2 + 1.9) / (camera.aspect * 2 * Math.tan(Math.PI * 32 / 360)) + radius * .4);
    camera.position.set(0, 3, distance);
    camera.lookAt(target);
    camera.updateProjectionMatrix();
    renderer?.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer?.setSize(width, height, false);
    update(progress);
  }
  function refresh() { render(); }

  try {
    renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' });
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    scene.add(new HemisphereLight(0xe4ddff, 0x55436b, 2));
    scene.add(new AmbientLight(0xffffff, .4));
    const key = new DirectionalLight(0xffe6d3, 3.5);
    key.position.set(-4, 7, 7);
    scene.add(key);
    const fill = new DirectionalLight(0xa6dfff, 2);
    fill.position.set(6, 3, 3);
    scene.add(fill);
    const rim = new DirectionalLight(0xcba1ff, 4);
    rim.position.set(0, 5, -6);
    scene.add(rim);
    for (const [ringRadius, opacity] of [[1.05, .45], [1.17, .18]]) {
      const ring = new Mesh(new TorusGeometry(1, .003, 5, 96), new MeshStandardMaterial({
        color: 0xb9a3ed, transparent: true, opacity, roughness: .4, metalness: .3,
      }));
      ring.rotation.x = Math.PI / 2;
      ring.position.y = -.02;
      scene.add(ring);
      rings.push({ mesh: ring, factor: ringRadius });
    }
    characters.forEach((character, index) => {
      const disc = new Mesh(new CircleGeometry(.48, 32), new MeshStandardMaterial({
        color: new Color(landingCharacters[index].color), transparent: true, opacity: .14,
        roughness: .5, depthWrite: false,
      }));
      disc.rotation.x = -Math.PI / 2;
      disc.position.y = -.008;
      character.add(disc);
    });
    observer = new ResizeObserver(resize);
    observer.observe(canvas);
    visibility = new IntersectionObserver(entries => {
      visible = entries[0]?.isIntersecting ?? false;
      if (visible) render();
    });
    visibility.observe(canvas);
    document.addEventListener('visibilitychange', refresh);
    resize();
    return { update, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}
