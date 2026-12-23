import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Box3, BoxGeometry, Group, Mesh, MeshStandardMaterial, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { characterPose, createLandingCharacterScene, disposeCharacterObjects } from './landingCharacterScene';
import { landingCharacters } from './landingCharacters';

afterEach(() => vi.restoreAllMocks());

describe('landing 3D geometry', () => {
  it('loads five adult-proportioned, self-contained meshes within the asset and draw-call budgets', async () => {
    let totalBytes = 0;
    for (const { name } of landingCharacters) {
      const file = await readFile(resolve(process.cwd(), 'public', 'landing', `${name.toLowerCase()}.glb`));
      totalBytes += file.byteLength;
      const bytes = new Uint8Array(file).buffer;
      const { scene, parser } = await new GLTFLoader().parseAsync(bytes, '');
      const size = new Box3().setFromObject(scene).getSize(new Vector3());
      expect(size.x, name).toBeGreaterThan(.8);
      expect(size.y, name).toBeGreaterThan(3.3);
      expect(size.z, name).toBeGreaterThan(.6);
      expect(size.y, name).toBeLessThan(4);
      const meshes: Mesh[] = [];
      scene.traverse(object => { if (object instanceof Mesh) meshes.push(object); });
      expect(meshes.length, name).toBeLessThanOrEqual(16);
      const faceBounds = new Box3();
      let triangles = 0;
      meshes.forEach(mesh => {
        expect(mesh.geometry.index, name).not.toBeNull();
        for (const attribute of ['position', 'normal']) {
          expect([...mesh.geometry.getAttribute(attribute).array].every(Number.isFinite), name).toBe(true);
        }
        if (!Array.isArray(mesh.material) && mesh.material.name === 'Skin') {
          const positions = mesh.geometry.getAttribute('position');
          const point = new Vector3();
          for (let i = 0; i < positions.count; i++) {
            point.fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld);
            if (point.y > size.y * .82) faceBounds.expandByPoint(point);
          }
        }
        if (!Array.isArray(mesh.material) && mesh.material.name === 'Eye white') {
          expect(new Box3().setFromObject(mesh).getSize(new Vector3()).y, name).toBeLessThan(size.y * .022);
        }
        triangles += (mesh.geometry.index?.count ?? 0) / 3;
      });
      expect(faceBounds.isEmpty(), name).toBe(false);
      expect(faceBounds.getSize(new Vector3()).x, name).toBeLessThan(size.y * .14);
      expect(triangles, name).toBeGreaterThan(10000);
      expect(triangles, name).toBeLessThan(60000);
      expect(parser.json.images, name).toBeUndefined();
      expect(parser.json.buffers.every((buffer: { uri?: string }) => !buffer.uri), name).toBe(true);
      expect(file.byteLength, name).toBeLessThan(1_100_000);
      disposeCharacterObjects([scene]);
    }
    expect(totalBytes).toBeLessThan(5_000_000);
  });

  it('moves and turns each model around a true circular orbit, returning to the same pose after a full turn', () => {
    for (let index = 0; index < 5; index++) {
      const start = characterPose(index, 0, 3);
      const front = characterPose(index, index / 5, 3);
      expect(front.x).toBeCloseTo(0);
      expect(front.z).toBeCloseTo(3);
      expect(front.rotation).toBeCloseTo(0);
      const back = characterPose(index, index / 5 + .5, 3);
      expect(back.z).toBeCloseTo(-3);
      const facing = new Vector3(0, 0, 1).applyAxisAngle(new Vector3(0, 1, 0), back.rotation);
      expect(facing.z).toBeCloseTo(-1);
      const end = characterPose(index, 1, 3);
      expect(end.x).toBeCloseTo(start.x);
      expect(end.z).toBeCloseTo(start.z);
      expect(Math.hypot(start.x, start.z)).toBeCloseTo(3);
    }
  });

  it('releases shared GPU resources once and cleans up partially loaded models when one asset fails', async () => {
    const geometry = new BoxGeometry();
    const material = new MeshStandardMaterial();
    const model = new Group();
    model.add(new Mesh(geometry, material), new Mesh(geometry, material));
    const releaseGeometry = vi.spyOn(geometry, 'dispose');
    const releaseMaterial = vi.spyOn(material, 'dispose');
    const bytes = await readFile(resolve(process.cwd(), 'public', 'landing', 'neon.glb'));
    const asset = await new GLTFLoader().parseAsync(new Uint8Array(bytes).buffer, '');
    disposeCharacterObjects([asset.scene]);
    vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(async url => {
      if (url.includes('orbit.glb')) throw new Error('HTTP 404');
      return { ...asset, scene: model };
    });
    await expect(createLandingCharacterScene(document.createElement('canvas'), () => false))
      .rejects.toThrow('Could not load the 3D character assets.');
    expect(releaseGeometry).toHaveBeenCalledOnce();
    expect(releaseMaterial).toHaveBeenCalledOnce();
  });
});
