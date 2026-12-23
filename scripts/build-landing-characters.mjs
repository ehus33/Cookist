import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import {
  BufferGeometry, CatmullRomCurve3, Color, DoubleSide, Float32BufferAttribute, Group,
  ExtrudeGeometry, LatheGeometry, Mesh, MeshStandardMaterial, Shape, SphereGeometry,
  Vector2, Vector3,
} from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const output = new URL('../apps/web/public/landing/', import.meta.url);
const palettes = [
  { name: 'neon', skin: '#dca38c', hair: '#282439', streak: '#75609e', coat: '#383346', shirt: '#171c26', pants: '#252936', eye: '#b49150', accent: '#ad83ef', style: 'bob', shades: true, hip: -1 },
  { name: 'sunburst', skin: '#dba081', hair: '#833d25', streak: '#ba6838', coat: '#b45a34', shirt: '#262a30', pants: '#303b4b', eye: '#549c89', accent: '#edaa6c', style: 'waves', shades: false, hip: 1 },
  { name: 'mint', skin: '#824a34', hair: '#285e55', streak: '#78b9a2', coat: '#c4bca4', shirt: '#233f3d', pants: '#2c3435', eye: '#bf9a5c', accent: '#71d4b8', style: 'curls', shades: false, hip: -1 },
  { name: 'orbit', skin: '#dba29e', hair: '#4e4169', streak: '#a295c4', coat: '#263647', shirt: '#252830', pants: '#282c38', eye: '#79699f', accent: '#798de9', style: 'pony', shades: true, hip: 1 },
  { name: 'peach', skin: '#ae7254', hair: '#803f59', streak: '#d28599', coat: '#d0c3ac', shirt: '#292730', pants: '#3c2d40', eye: '#ad8f55', accent: '#e09aa9', style: 'short', shades: true, hip: -1 },
];

const sphere = new SphereGeometry(1, 20, 14);
const up = new Vector3(0, 1, 0);

function character(palette) {
  const root = new Group();
  root.name = palette.name;
  root.userData = { author: 'Roolinx by Machi', description: 'Original procedural 3D mascot. Units: metres. Forward: +Z.' };
  const materials = new Map();
  function material(name, color, roughness = .65, metalness = 0) {
    if (!materials.has(name)) materials.set(name, new MeshStandardMaterial({ name, color, roughness, metalness }));
    return materials.get(name);
  }
  const skin = material('Skin', palette.skin, .62);
  const hair = material('Hair', palette.hair, .38);
  const streak = material('Hair highlights', palette.streak, .36);
  const coat = material('Jacket', palette.coat, .48);
  coat.side = DoubleSide;
  const shirt = material('Top', palette.shirt, .86);
  const pants = material('Trousers', palette.pants, .87);
  const accent = material('Accent', palette.accent, .4);
  const sole = material('Ivory rubber', '#f1e8de', .78);
  const dark = material('Ink', '#201d30', .5);
  const white = material('Eye white', '#fff4e9', .23);
  const iris = material('Iris', palette.eye, .23);
  const metal = material('Brushed silver', '#b6becb', .3, .7);
  const blush = material('Blush', new Color(palette.skin).lerp(new Color('#dc7d88'), .25), .8);
  const mouth = material('Smile', '#8e4c57', .8);
  const lens = material('Smoked lenses', '#182632', .2, .35);

  function mesh(name, geometry, mat, parent = root) {
    const item = new Mesh(geometry, mat);
    item.name = name;
    parent.add(item);
    return item;
  }
  function ellipsoid(name, center, size, mat, parent = root) {
    const item = mesh(name, sphere, mat, parent);
    item.position.set(...center);
    item.scale.set(...size);
    return item;
  }
  function box(name, center, size, mat, radius = .035, parent = root) {
    const item = mesh(name, new RoundedBoxGeometry(...size, 2, radius), mat, parent);
    item.position.set(...center);
    return item;
  }
  function strand(name, points, radii, mat, flatten = 1, parent = root) {
    const path = new CatmullRomCurve3(points.map(point => new Vector3(...point)));
    const steps = 18;
    const sides = 10;
    const frames = path.computeFrenetFrames(steps, false);
    const positions = [], indices = [];
    for (let step = 0; step <= steps; step++) {
      const t = step / steps;
      const position = path.getPointAt(t);
      const at = t * (radii.length - 1);
      const start = Math.min(Math.floor(at), radii.length - 2);
      const radius = radii[start] + (radii[start + 1] - radii[start]) * (at - start);
      for (let side = 0; side <= sides; side++) {
        const angle = side / sides * Math.PI * 2;
        const offset = frames.normals[step].clone().multiplyScalar(Math.cos(angle) * radius)
          .addScaledVector(frames.binormals[step], Math.sin(angle) * radius * flatten);
        positions.push(...position.clone().add(offset).toArray());
        if (step < steps && side < sides) {
          const a = step * (sides + 1) + side;
          const b = a + sides + 1;
          indices.push(a, b, a + 1, b, b + 1, a + 1);
        }
      }
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    return mesh(name, geometry, mat, parent);
  }
  function seam(name, points, mat, radius = .008, parent = root) {
    return strand(name, points, [radius, radius, radius], mat, 1, parent);
  }
  function limb(name, from, to, radius, mat, parent = root) {
    const a = new Vector3(...from), b = new Vector3(...to);
    const part = ellipsoid(name, a.clone().lerp(b, .5).toArray(), [radius, a.distanceTo(b) / 2 + radius * .4, radius], mat, parent);
    part.quaternion.setFromUnitVectors(up, b.sub(a).normalize());
    return part;
  }
  function lathe(name, profile, center, depth, mat, parent = root) {
    const part = mesh(name, new LatheGeometry(profile.map(([r, y]) => new Vector2(r, y)), 24), mat, parent);
    part.scale.z = depth;
    part.position.set(...center);
    return part;
  }

  const body = new Group();
  body.name = 'Body';
  body.scale.set(.9, 1.18, .92);
  root.add(body);
  lathe('Fitted top', [[0, 1.53], [.25, 1.54], [.235, 1.77], [.28, 2.04], [.34, 2.24], [.24, 2.36], [.12, 2.41], [0, 2.41]], [0, 0, 0], .65, shirt, body);
  ellipsoid('Neck', [0, 2.43, 0], [.12, .19, .115], skin, body);
  lathe('Trouser yoke', [[0, 1.36], [.12, 1.38], [.28, 1.42], [.31, 1.5], [.29, 1.6], [0, 1.6]], [0, 0, -.015], .6, pants, body);
  const legWidth = .135;
  for (const side of [-1, 1]) {
    const leg = new Group();
    leg.position.z = side === palette.hip ? -.07 : .06;
    body.add(leg);
    const x = side * .19;
    const ankleX = x + side * .045;
    lathe('Tapered trousers', [[0, 0], [legWidth * .72, .03], [legWidth * .8, .15], [legWidth * .92, .5], [legWidth, .8], [legWidth * 1.22, 1.17], [legWidth * 1.12, 1.29], [0, 1.3]], [x, .22, -.02], .85, pants, leg);
    box('Boot shaft', [x, .38, -.01], [.22, .42, .24], dark, .035, leg);
    box('Boot strap', [x, .51, .01], [.24, .045, .26], coat, .012, leg);
    const pocket = box('Utility pocket', [x + side * .11, 1.11, .1], [.12, .19, .055], pants, .018, leg);
    pocket.rotation.z = side * -.06;
    box('Pocket flap', [x + side * .11, 1.2, .135], [.13, .04, .025], dark, .008, leg);
    seam('Trouser seam', [[x + side * .11, .6, .1], [x + side * .14, .85, .12], [x + side * .13, 1.3, .1]], coat, .004, leg);
    const shoe = new Group();
    shoe.name = 'Ankle boot';
    shoe.position.set(ankleX, 0, .08);
    shoe.rotation.y = side * -.12;
    leg.add(shoe);
    box('Sculpted sole', [0, .07, .04], [.27, .1, .43], dark, .035, shoe);
    ellipsoid('Boot upper', [0, .16, .025], [.13, .12, .18], dark, shoe);
    box('Toe panel', [0, .14, .13], [.23, .08, .2], coat, .035, shoe);
    box('Heel collar', [0, .245, -.1], [.23, .15, .18], dark, .03, shoe);
    for (let i = 0; i < 3; i++) {
      seam('Laces', [[-.065, .25 - i * .013, .01 + i * .035], [0, .265 - i * .013, .015 + i * .035], [.065, .25 - i * .013, .01 + i * .035]], pants, .007, shoe);
    }
    box('Sole stripe', [side * .132, .09, .04], [.012, .018, .22], accent, .004, shoe);
  }
  box('Waistband', [0, 1.57, .005], [.59, .09, .35], dark, .03, body);
  box('Belt buckle', [.02, 1.58, .195], [.11, .075, .025], metal, .009, body);
  box('Belt utility pouch', [-palette.hip * .31, 1.43, .06], [.13, .22, .13], dark, .018, body);
  box('Pouch flap', [-palette.hip * .31, 1.52, .13], [.14, .06, .03], coat, .012, body);
  box('Pouch clasp', [-palette.hip * .31, 1.49, .151], [.035, .04, .015], metal, .006, body);

  if (palette.style === 'short') {
    lathe('Cropped technical hoodie', [[0, 1.86], [.28, 1.86], [.3, 1.98], [.36, 2.18], [.29, 2.34], [.14, 2.39], [0, 2.39]], [0, 0, .005], .65, coat, body);
    ellipsoid('Resting hood', [0, 2.28, -.12], [.28, .18, .12], coat, body);
    for (const side of [-1, 1]) {
      seam('Hood drawstring', [[side * .11, 2.31, .18], [side * .13, 2.16, .25], [side * .1, 2.01, .268]], sole, .009, body);
      box('Drawstring tip', [side * .1, 2.01, .268], [.017, .05, .017], metal, .004, body);
    }
    seam('Cat emblem', [[-.075, 2.02, .271], [-.08, 2.13, .271], [-.025, 2.09, .28], [.025, 2.09, .28], [.08, 2.13, .271], [.075, 2.02, .271], [0, 1.99, .28], [-.075, 2.02, .271]], accent, .009, body);
  } else {
    // An open jacket shell leaves the undershirt visible and has a complete back.
    const profile = [[.28, 1.86], [.3, 1.91], [.33, 2.06], [.38, 2.22], [.31, 2.33], [.15, 2.4]];
    const shell = mesh('Open bomber jacket', new LatheGeometry(profile.map(([r, y]) => new Vector2(r, y)), 28, .38, Math.PI * 2 - .76), coat, body);
    shell.scale.z = .66;
    for (const side of [-1, 1]) {
      seam('Jacket piping', [[side * .11, 1.89, .175], [side * .135, 2.08, .205], [side * .16, 2.28, .215]], accent, .008, body);
      const collar = box('Turned collar', [side * .17, 2.34, .12], [.16, .25, .055], coat, .015, body);
      collar.rotation.z = side * .35;
      collar.rotation.x = -.3;
      box('Welt pocket', [side * .23, 1.98, .166], [.1, .025, .025], dark, .008, body).rotation.z = side * .45;
      box('Jacket hem', [side * .2, 1.87, .04], [.21, .055, .25], dark, .018, body);
      ellipsoid('Shoulder panel', [side * .3, 2.23, -.025], [.14, .115, .165], coat, body);
    }
    if (palette.style === 'curls') {
      const tablet = new Group();
      tablet.name = 'Tablet';
      tablet.position.set(-.42, 1.48, .13);
      tablet.rotation.set(.05, -.15, -.18);
      body.add(tablet);
      box('Tablet frame', [0, 0, 0], [.45, .29, .035], dark, .025, tablet);
      box('Tablet display', [0, 0, .02], [.41, .25, .015], accent, .018, tablet);
      seam('Tablet cloud glyph', [[-.09, -.02, .031], [-.08, .04, .031], [-.03, .04, .031], [0, .09, .031], [.07, .065, .031], [.08, .015, .031], [.1, -.02, .031], [-.09, -.02, .031]], shirt, .01, tablet);
    }
    box('Back yoke', [0, 2.15, -.22], [.46, .035, .025], accent, .008, body);
  }

  for (const side of [-1, 1]) {
    const hip = side === palette.hip && palette.style !== 'curls';
    const shoulder = [side * .36, 2.24, 0];
    const elbow = hip ? [side * .64, 1.97, -.025] : [side * .46, 1.91, .015];
    const wrist = hip ? [side * .34, 1.72, .14] : [side * .48, 1.53, .08];
    const cuff = new Vector3(...shoulder).lerp(new Vector3(...elbow), .88).toArray();
    strand('Tailored sleeve', [shoulder, new Vector3(...shoulder).lerp(new Vector3(...elbow), .5).toArray(), cuff], [.15, .135, .12], coat, .95, body);
    limb('Rolled cuff', cuff, elbow, .123, accent, body);
    strand('Forearm', [elbow, new Vector3(...elbow).lerp(new Vector3(...wrist), .55).toArray(), wrist], [.085, .081, .057], skin, .9, body);
    const hand = new Group();
    hand.name = hip ? 'Hand on hip' : 'Relaxed gloved hand';
    hand.scale.setScalar(.78);
    hand.position.set(...wrist);
    const direction = new Vector3(...wrist).sub(new Vector3(...elbow)).normalize();
    hand.quaternion.setFromUnitVectors(up, direction);
    body.add(hand);
    limb('Glove cuff', [0, -.035, 0], [0, .065, 0], .077, dark, hand);
    ellipsoid('Palm', [0, .13, .005], [.08, .088, .048], dark, hand);
    for (let finger = 0; finger < 4; finger++) {
      const x = (finger - 1.5) * .039;
      const length = [.075, .095, .09, .07][finger];
      strand('Curled finger', [[x, .18, .005], [x, .18 + length, .025], [x, .18 + length * .6, .07]], [.022, .021, .015], skin, 1, hand);
    }
    strand('Thumb', [[.055, .1, .02], [.105, .15, .035], [.09, .2, .065]], [.029, .025, .015], skin, 1, hand);
    seam('Glove panel', [[-.05, .07, -.043], [0, .12, -.046], [.05, .07, -.043]], accent, .006, hand);
  }

  const head = new Group();
  head.name = 'Head';
  head.position.set(0, 3.14, .015);
  head.scale.set(.68, .68, .72);
  head.rotation.set(.025, palette.hip * .1, palette.hip * .035);
  root.add(head);
  const faceGeometry = sphere.clone();
  const positions = faceGeometry.getAttribute('position');
  for (let i = 0; i < positions.count; i++) {
    const y = positions.getY(i);
    positions.setX(i, positions.getX(i) * (y < -.1 ? 1 + (y + .1) * .35 : 1));
    if (y < -.3) positions.setZ(i, positions.getZ(i) + (y + .3) * .055);
  }
  faceGeometry.computeVertexNormals();
  const face = mesh('Sculpted face', faceGeometry, skin, head);
  face.scale.set(.31, .385, .285);
  ellipsoid('Nose bridge', [0, -.045, .267], [.025, .075, .026], skin, head);
  ellipsoid('Nose tip', [0, -.09, .285], [.032, .025, .032], skin, head);
  for (const side of [-1, 1]) {
    ellipsoid('Ear', [side * .295, -.02, -.005], [.055, .09, .045], skin, head);
    if (palette.shades) continue;
    const eye = new Group();
    eye.name = 'Eye';
    eye.position.set(side * .128, .012, .267);
    eye.rotation.y = side * .27;
    eye.rotation.z = side * .08;
    head.add(eye);
    ellipsoid('Eye shape', [0, 0, 0], [.073, .03, .01], white, eye);
    ellipsoid('Iris', [-side * .006, -.002, .01], [.024, .027, .006], iris, eye);
    ellipsoid('Pupil', [-side * .006, -.002, .016], [.011, .02, .003], dark, eye);
    ellipsoid('Catchlight', [-.012, .008, .02], [.006, .007, .002], white, eye);
    seam('Upper eyelid', [[-.074, .002, .002], [-.033, .031, .005], [.023, .029, .005], [.075, .01, .002]], dark, .008, eye);
    seam('Eyebrow', [[-.064, .073, -.005], [0, .091, -.005], [.066, .075, -.012]], hair, .009, eye);
  }
  seam('Lip contour', [[-.045, -.177, .239], [-.015, -.174, .251], [0, -.181, .254], [.018, -.174, .25], [.046, -.173, .238]], mouth, .006, head);
  ellipsoid('Lower lip', [0, -.19, .247], [.035, .009, .008], mouth, head);
  if (palette.shades) {
    for (const side of [-1, 1]) {
      const outline = [[-.105, .043], [.105, .05], [.085, -.028], [-.065, -.038], [-.105, .043]];
      const shape = new Shape(outline.map(([x, y]) => new Vector2(x, y)));
      const glasses = new Group();
      glasses.position.set(side * .133, .016, .286);
      glasses.rotation.y = side * .3;
      head.add(glasses);
      mesh('Angular sunglasses', new ExtrudeGeometry(shape, { depth: .012, bevelEnabled: true, bevelSize: .004, bevelThickness: .004, bevelSegments: 1, steps: 1 }), lens, glasses);
      seam('Lens rim', outline.map(([x, y]) => [x, y, .014]), dark, .008, glasses);
      seam('Glasses arm', [[side * .1, .03, .005], [side * .15, .04, -.11], [side * .16, .005, -.26]], dark, .01, glasses);
    }
    seam('Glasses bridge', [[-.04, .03, .299], [0, .043, .313], [.04, .03, .299]], metal, .009, head);
  }

  const cap = mesh('Hair crown', new SphereGeometry(1, 24, 12, 0, Math.PI * 2, 0, 1.33), hair, head);
  cap.scale.set(.337, .405, .305);
  cap.position.set(0, .025, -.035);
  const long = palette.style === 'pony' || palette.style === 'waves' || palette.style === 'curls';
  for (let i = 0; i < 13; i++) {
    const angle = .76 + i / 12 * (Math.PI * 2 - 1.52);
    const x = Math.sin(angle), z = Math.cos(angle);
    const curl = palette.style === 'curls' ? .05 : .018;
    const length = long ? .77 + (i % 3) * .04 : .4 + (i % 3) * .025;
    strand('Back hair lock', [
      [x * .27, .23, z * .25 - .035],
      [x * .34, -.02, z * .31 - .04],
      [x * (.34 + curl), -length * .6, z * .31 - .06],
      [x * .3, -length + .18, z * .3 - .02],
    ], [.085, .095, .08, .004], hair, .5, head);
    if (i % 3 === 0) seam('Hair groove', [[x * .28, .22, z * .27 - .035], [x * .36, -.02, z * .33 - .04], [x * .32, -length * .7 + .13, z * .32 - .02]], streak, .006, head);
  }
  for (const side of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const x = side * (.28 + i * .025);
      const length = palette.style === 'short' ? .22 : palette.style === 'bob' ? .4 : .56;
      strand('Face framing lock', [[side * .2, .3, .09], [x, .15, .2], [x + side * .02, -.12, .19], [x - side * .035, -length, .13]], [.06, .078, .065, .002], hair, .4, head);
    }
  }
  for (let i = 0; i < 7; i++) {
    const x = (i - 3) * .067;
    strand('Swept fringe', [
      [x - .08, .35, .07],
      [x - .04, .27, .24],
      [x + .015, .18, .297],
      [x + .075, .085 + Math.abs(i - 3) * .024, .277],
    ], [.05, .07, .06, .002], hair, .35, head);
    if (i === 1 || i === 5) seam('Fringe highlight', [[x - .08, .355, .08], [x - .035, .285, .255], [x + .035, .185, .3]], streak, .006, head);
  }
  if (palette.style === 'pony') {
    ellipsoid('Ponytail tie', [.03, .39, -.22], [.1, .08, .09], accent, head);
    for (let i = 0; i < 8; i++) {
      const x = (i - 3.5) * .043;
      strand('Ponytail lock', [[x, .39, -.22], [x + .1, .57, -.42], [x + .2, .04, -.54], [x + .12, -.64, -.32]], [.07, .1, .085, .003], hair, .6, head);
    }
  }
  function catEar(side, inner) {
    const geometry = new BufferGeometry();
    const vertices = inner
      ? [side * .15, .30, .11, side * .305, .57, .015, side * .32, .27, .035]
      : [side * .105, .28, .085, side * .31, .64, -.005, side * .36, .245, .025, side * .19, .3, -.13, side * .31, .57, -.095, side * .35, .26, -.135];
    geometry.setAttribute('position', new Float32BufferAttribute(vertices, 3));
    const earPositions = geometry.getAttribute('position');
    for (let i = 0; i < earPositions.count; i++) earPositions.setY(i, .27 + (earPositions.getY(i) - .27) * .65);
    geometry.setIndex(inner ? side > 0 ? [0, 2, 1] : [0, 1, 2] : side > 0
      ? [0, 2, 1, 3, 4, 5, 0, 1, 4, 0, 4, 3, 1, 2, 5, 1, 5, 4, 0, 3, 5, 0, 5, 2]
      : [0, 1, 2, 3, 5, 4, 0, 4, 1, 0, 3, 4, 1, 5, 2, 1, 4, 5, 0, 5, 3, 0, 2, 5]);
    geometry.computeVertexNormals();
    return mesh(inner ? 'Inner feline ear' : 'Feline ear', geometry, inner ? blush : hair, head);
  }
  for (const side of [-1, 1]) { catEar(side, false); catEar(side, true); }
  const tailPoints = [[0, 1.8, -.16], [.18, 1.62, -.34], [.43, 1.54, -.39], [.61, 1.69, -.35], [.64, 1.88, -.3]];
  strand('Curved tail', tailPoints, [.045, .052, .047, .035, .006], hair);
  strand('Tail tip', tailPoints.slice(2), [.043, .03, .003], streak);

  root.updateMatrixWorld(true);
  // Bake transforms and merge by material to keep the runtime draw-call budget small.
  const batches = new Map();
  root.traverse(object => {
    if (!(object instanceof Mesh)) return;
    const geometry = object.geometry.clone().applyMatrix4(object.matrixWorld);
    geometry.deleteAttribute('uv');
    const key = object.material.name;
    if (!batches.has(key)) batches.set(key, { material: object.material, geometries: [] });
    batches.get(key).geometries.push(geometry.index ? geometry.toNonIndexed() : geometry);
    if (geometry.index) geometry.dispose();
  });
  const result = new Group();
  result.name = root.name;
  result.userData = root.userData;
  for (const [name, batch] of batches) {
    const geometry = mergeGeometries(batch.geometries);
    if (!geometry) throw new Error(`Could not merge ${palette.name}/${name}`);
    const object = new Mesh(mergeVertices(geometry), batch.material);
    geometry.dispose();
    object.name = name;
    result.add(object);
    batch.geometries.forEach(item => item.dispose());
  }
  return result;
}

// GLTFExporter uses FileReader even when exporting texture-free GLB in Node.
globalThis.FileReader = class {
  result;
  onloadend;
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then(buffer => { this.result = buffer; this.onloadend?.(); });
  }
};

await mkdir(output, { recursive: true });
for (const palette of palettes) {
  const model = character(palette);
  const glb = await new GLTFExporter().parseAsync(model, { binary: true, onlyVisible: true });
  if (!(glb instanceof ArrayBuffer)) throw new Error(`Expected binary GLB for ${palette.name}`);
  const file = new URL(`${palette.name}.glb`, output);
  await writeFile(file, Buffer.from(glb));
  let triangles = 0;
  model.traverse(object => { if (object instanceof Mesh) triangles += (object.geometry.index?.count ?? object.geometry.attributes.position.count) / 3; });
  console.log(`${fileURLToPath(file)}: ${(glb.byteLength / 1024).toFixed(0)} KiB, ${triangles} triangles, ${model.children.length} materials`);
}
