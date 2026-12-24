// Everything you can see: island, sea, sky, tanks, smoke, fire and the camera rig.
import * as THREE from '../vendor/three.module.min.js';
import { N, CELL, HALF, SIZE } from './terrain.js';
import { clamp, lerp, DEG, makeRng, turnBetween } from './util.js';

export const THEMES = {
  highland: { zenith: '#2f6fb5', horizon: '#c3d9e6', sun: '#fff1d8', sunAt: [-0.55, 0.62, 0.42], light: 3.4, cloud: 0.5, a: '#4f6b2a', b: '#7d8a3c', rock: '#77726a', sand: '#c9b48a', soil: ['#6b4a30', '#8d6844'], sea: ['#0b3a4f', '#3f9a94'], tree: '#2f4a25', trees: 230 },
  desert:   { zenith: '#3f7fb8', horizon: '#ecd9b8', sun: '#ffe2b0', sunAt: [-0.7, 0.45, -0.3], light: 3.7, cloud: 0.66, a: '#c29a62', b: '#b57f4b', rock: '#a0643f', sand: '#dfc592', soil: ['#8f4f2e', '#c0804c'], sea: ['#0d4660', '#4bb0a5'], tree: '#6f7a45', trees: 70 },
  winter:   { zenith: '#6d8ba6', horizon: '#d6dee4', sun: '#fff4e6', sunAt: [0.5, 0.42, 0.6], light: 2.5, cloud: 0.42, a: '#e6ebf0', b: '#cfd9e2', rock: '#5f646b', sand: '#a9a79f', soil: ['#4d3f36', '#776557'], sea: ['#12303f', '#4a7783'], tree: '#31493f', trees: 220 },
  sundown:  { zenith: '#34467f', horizon: '#ffb07a', sun: '#ffb070', sunAt: [-0.8, 0.24, -0.45], light: 3.6, cloud: 0.48, a: '#5c6a2f', b: '#8a7a3a', rock: '#7b665a', sand: '#c8a57c', soil: ['#5f3d2b', '#8f5f3e'], sea: ['#142a4a', '#4a7c86'], tree: '#33432a', trees: 180 },
};
export const PAINT = ['#b3392c', '#2f6da8', '#c79a24', '#4f7d38', '#7a4b9a', '#c96a2b', '#2f8f8a', '#8a8f96'];

const GLOW = { mag: '#ffb765', shield: '#6fc8ff', force: '#7dffb0', heavyshield: '#b39bff', supermag: '#ff7d8e' };

const NOISE = `
  float hash(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
    return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
  float fbm(vec2 p){ float s = 0., a = .5; for (int i = 0; i < 4; i++){ s += a * vnoise(p); p = p * 2.03 + 17.; a *= .5; } return s / .94; }`;
const UP = new THREE.Vector3(0, 1, 0);
const colour = () => ({ value: new THREE.Color() });

export class World {
  constructor(canvas) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2('#fff', 0.00085);
    this.camera = new THREE.PerspectiveCamera(48, 1, 0.5, 5000);
    this.view = { x: 0, y: 15, z: 0, yaw: 0, pitch: 0.4, dist: 260 };
    this.goal = { ...this.view };
    this.covered = 0; this.shift = 0;   // pixels of the view hidden by controls, and how far the picture has slid up for them
    this.shake = 0; this.glare = 0; this.time = 0;
    this.tanks = new Map();
    this.shells = []; this.beams = [];

    this.sun = new THREE.DirectionalLight('#fff', 3);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    Object.assign(this.sun.shadow.camera, { left: -135, right: 135, top: 135, bottom: -135, near: 20, far: 520 });
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.5;
    this.flash = new THREE.PointLight('#ffa64d', 0, 260, 1.4);
    this.scene.add(this.sun, this.flash);

    this.makeSky();
    this.makeGround();
    this.makeSea();
    this.makeScenery();
    this.makeSmoke();
    this.makeAim();
    this.makeFuel();
    this.resize();
  }

  resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.fov = w < h ? 66 : 48;
    this.camera.updateProjectionMatrix();
  }

  // ---- sky ----
  makeSky() {
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { zenith: colour(), horizon: colour(), sunCol: colour(), sunDir: { value: new THREE.Vector3() }, cover: { value: 0.5 }, drift: { value: new THREE.Vector2() }, disc: { value: 1 } },
      vertexShader: 'varying vec3 p; void main(){ p = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: `varying vec3 p; uniform vec3 zenith, horizon, sunCol, sunDir; uniform float cover, disc; uniform vec2 drift;
        ${NOISE}
        void main(){
          vec3 d = normalize(p); float h = max(d.y, 0.), s = max(dot(d, sunDir), 0.);
          vec3 c = mix(horizon, zenith, pow(smoothstep(0., .75, h), .65));
          c += sunCol * (pow(s, 6.) * .16 + pow(s, 60.) * .3);
          if (d.y > .01) {
            vec2 q = d.xz / (d.y + .16) * 1.5 + drift;
            float n = fbm(q + fbm(q * 1.7) * .5), m = smoothstep(cover, cover + .28, n) * smoothstep(.01, .16, d.y);
            float lit = smoothstep(-.1, .16, n - fbm(q + sunDir.xz * .12 + fbm(q * 1.7) * .5));
            c = mix(c, mix(horizon * .72, vec3(1.05) * mix(vec3(1.), sunCol, .5), .45 + .55 * lit), m * .92);
          }
          c += sunCol * smoothstep(.99955, .9998, s) * 12. * disc;
          gl_FragColor = vec4(c, 1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(3500, 32, 20), this.skyMat);
    this.scene.add(this.sky);
    this.envScene = new THREE.Scene();
    this.envScene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 20), this.skyMat));
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
  }

  // ---- ground ----
  makeGround() {
    const U = this.groundUniforms = { gA: colour(), gB: colour(), gRock: colour(), gSand: colour(), gSoilA: colour(), gSoilB: colour() };
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.95 });
    // Material is worked out per pixel: grass, rock on slopes, sand by the sea, and layered
    // soil wherever the surface has been dug below (or piled above) where it started.
    mat.onBeforeCompile = s => {
      Object.assign(s.uniforms, U);
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aOrig; attribute float aScorch; varying float vOrig; varying float vScorch; varying vec3 vP; varying vec3 vN;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvOrig = aOrig; vScorch = aScorch; vP = position; vN = normal;');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying float vOrig; varying float vScorch; varying vec3 vP; varying vec3 vN; uniform vec3 gA, gB, gRock, gSand, gSoilA, gSoilB;\n${NOISE}`)
        .replace('#include <color_fragment>', `#include <color_fragment>
          vec2 q = vP.xz + vP.y * vec2(1.25, .95);
          float broad = fbm(q * .045), fine = fbm(q * .9), grit = vnoise(q * 5.);
          float slope = 1. - normalize(vN).y, deep = vOrig - vP.y;
          vec3 g = mix(gA, gB, smoothstep(.3, .7, broad)) * (.62 + .55 * fine + .16 * grit);
          vec3 rock = gRock * (.5 + .7 * fbm(vec2(q.x * .35, vP.y * 1.1))) * (.8 + .35 * grit);
          g = mix(g, rock, smoothstep(.2, .36, slope + (fine - .5) * .22));
          g = mix(gSand * (.82 + .3 * grit), g, smoothstep(1.6, 3.6, vP.y + (fine - .5) * 2.4));
          float seam = vP.y * .75 + (fbm(q * .12) - .5) * 5.;
          vec3 soil = mix(gSoilA, gSoilB, smoothstep(.3, .7, vnoise(vec2(seam, 3.)))) * (.55 + .5 * fine + .28 * grit);
          g = mix(g, soil, smoothstep(.25, .8, abs(deep) + (fine - .5) * .5));
          g = mix(g, vec3(.018, .015, .013), clamp(vScorch * (.75 + .5 * fine), 0., .88));
          g *= mix(.45, 1., smoothstep(-2., .7, vP.y));
          diffuseColor.rgb = g;`)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(.45, roughnessFactor, smoothstep(.3, 1.5, vP.y));')
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          { vec2 r = (vP.xz + vP.y * vec2(1.25, .95)) * 1.5; float e = .22, h0 = fbm(r);
            vec3 t = vec3(h0 - fbm(r + vec2(e, 0.)), 0., h0 - fbm(r + vec2(0., e)));
            normal = normalize(normal + (viewMatrix * vec4(t * 1.9, 0.)).xyz); }`);
    };
    const count = N * N, idx = [];
    for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) { const k = j * N + i; idx.push(k, k + N, k + 1, k + 1, k + N, k + N + 1); }
    const g = new THREE.BufferGeometry(), pos = new Float32Array(count * 3);
    for (let k = 0; k < count; k++) { pos[k * 3] = (k % N) * CELL - HALF; pos[k * 3 + 2] = Math.floor(k / N) * CELL - HALF; }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    g.setAttribute('aOrig', new THREE.BufferAttribute(new Float32Array(count), 1));
    g.setAttribute('aScorch', new THREE.BufferAttribute(new Float32Array(count), 1));
    g.setIndex(idx);
    this.ground = new THREE.Mesh(g, mat);
    this.ground.frustumCulled = false;
    this.ground.castShadow = this.ground.receiveShadow = true;
    this.scene.add(this.ground);
    this.depthTex = new THREE.DataTexture(new Uint8Array(count), N, N, THREE.RedFormat);
    this.depthTex.minFilter = this.depthTex.magFilter = THREE.LinearFilter;
    this.depthTex.unpackAlignment = 1;
  }

  // ---- sea ----
  makeSea() {
    this.seaMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { ...this.skyMat.uniforms, deepCol: colour(), shoalCol: colour(), time: { value: 0 }, depthTex: { value: this.depthTex } },
      vertexShader: 'varying vec3 w; void main(){ w = (modelMatrix * vec4(position, 1.)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.); }',
      fragmentShader: `varying vec3 w; uniform vec3 zenith, horizon, sunCol, sunDir, deepCol, shoalCol; uniform float time; uniform sampler2D depthTex;
        ${NOISE}
        float wave(vec2 p){ return fbm(p * .16 + time * vec2(.12, .07)) + .45 * fbm(p * .55 - time * vec2(.1, .19)); }
        void main(){
          vec3 v = cameraPosition - w; float dist = length(v); v /= dist;
          float e = .35, a = wave(w.xz), k = 1.5 / (1. + dist * .006);
          vec3 n = normalize(vec3((a - wave(w.xz + vec2(e, 0.))) * k, e * 1.4, (a - wave(w.xz + vec2(0., e))) * k));
          vec2 uv = w.xz / ${SIZE.toFixed(1)} + .5;
          float inside = step(0., uv.x) * step(uv.x, 1.) * step(0., uv.y) * step(uv.y, 1.);
          float depth = mix(9., 9. - texture2D(depthTex, uv).r * 12., inside);
          float murk = smoothstep(0., 6.5, depth), fres = .03 + .97 * pow(1. - max(dot(n, v), 0.), 5.);
          vec3 r = reflect(-v, n); r.y = abs(r.y);
          vec3 sky = mix(horizon, zenith, pow(smoothstep(0., .75, r.y), .65));
          vec3 c = mix(shoalCol, deepCol, murk) * (.55 + .5 * a);
          c = mix(c, sky, fres);
          c += sunCol * pow(max(dot(r, sunDir), 0.), 240.) * 5.;
          float lap = depth + sin(time * 1.1 + a * 9.) * .22;
          float foam = smoothstep(.95, .1, lap) * smoothstep(.38, .62, fbm(w.xz * .9 + time * .12));
          c = mix(c, vec3(.92), foam * .85);
          c = mix(c, horizon, 1. - exp(-pow(dist * .00075, 2.)));
          gl_FragColor = vec4(c, clamp(max(mix(.35, 1., murk), max(foam, fres)), 0., 1.));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(7000, 7000).rotateX(-Math.PI / 2), this.seaMat);
    m.renderOrder = -1;
    this.scene.add(m);
    const bed = new THREE.Mesh(new THREE.PlaneGeometry(7000, 7000).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#0a2530' }));
    bed.position.y = -9.5;
    this.scene.add(bed);
  }

  // ---- trees, rocks, far islands ----
  makeScenery() {
    const inst = (geo, mat, n) => {
      const m = new THREE.InstancedMesh(geo, mat, n);
      m.castShadow = m.receiveShadow = true; m.frustumCulled = false; this.scene.add(m); return m;
    };
    const rng = makeRng(3);
    const rough = (geo, amt) => { const p = geo.attributes.position; for (let i = 0; i < p.count; i++) { const s = 1 + (rng() - 0.5) * amt; p.setXYZ(i, p.getX(i) * s, p.getY(i), p.getZ(i) * s); } geo.computeVertexNormals(); return geo; };
    this.leaf = new THREE.MeshStandardMaterial({ roughness: 1 });
    this.trees = [
      inst(new THREE.CylinderGeometry(0.16, 0.26, 2.2, 6).translate(0, 1, 0), new THREE.MeshStandardMaterial({ color: '#4a3626', roughness: 1 }), 240),
      ...[[1.75, 2.8, 2.6], [1.35, 2.5, 4], [0.9, 2.3, 5.4]].map(([r, h, y]) => inst(rough(new THREE.ConeGeometry(r, h, 11, 3).translate(0, y, 0), 0.45), this.leaf, 240)),
    ];
    this.rockMat = new THREE.MeshStandardMaterial({ roughness: 0.95, flatShading: true });
    this.rocks = inst(rough(new THREE.IcosahedronGeometry(1, 1), 0.5), this.rockMat, 90);
    this.farMat = new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true });
    for (let i = 0; i < 7; i++) {
      const g = new THREE.PlaneGeometry(1, 1, 26, 26).rotateX(-Math.PI / 2), p = g.attributes.position;
      for (let k = 0; k < p.count; k++) {
        const d = Math.hypot(p.getX(k), p.getZ(k)) * 2;
        p.setY(k, Math.max(-0.05, (1 - d) * (0.6 + rng() * 0.45) ));
      }
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, this.farMat), a = i * 0.9 + rng() * 0.5, r = 900 + rng() * 700;
      m.position.set(Math.cos(a) * r, -3, Math.sin(a) * r);
      m.scale.set(420 + rng() * 420, 90 + rng() * 120, 260 + rng() * 260);
      m.rotation.y = rng() * 6;
      this.scene.add(m);
    }
  }

  setTheme(name) {
    const t = this.theme = THEMES[name], G = this.groundUniforms, S = this.skyMat.uniforms, W = this.seaMat.uniforms;
    S.zenith.value.set(t.zenith); S.horizon.value.set(t.horizon); S.sunCol.value.set(t.sun);
    S.sunDir.value.set(...t.sunAt).normalize(); S.cover.value = t.cloud;
    G.gA.value.set(t.a); G.gB.value.set(t.b); G.gRock.value.set(t.rock); G.gSand.value.set(t.sand);
    G.gSoilA.value.set(t.soil[0]); G.gSoilB.value.set(t.soil[1]);
    W.deepCol.value.set(t.sea[0]); W.shoalCol.value.set(t.sea[1]);
    this.leaf.color.set(t.tree); this.rockMat.color.set(t.rock); this.farMat.color.set(t.a).lerp(new THREE.Color(t.rock), 0.5);
    this.scene.fog.color.set(t.horizon);
    this.sun.color.set(t.sun); this.sun.intensity = t.light;
    this.sun.position.copy(S.sunDir.value).multiplyScalar(260);
    // Light the scene from this sky, without the sun disc (the lamp above covers that).
    S.disc.value = 0;
    this.envMap?.dispose();
    this.envMap = this.pmrem.fromScene(this.envScene, 0, 0.1, 100);
    S.disc.value = 1;
    this.scene.environment = this.envMap.texture;
    this.scene.environmentIntensity = 1;
  }

  setTerrain(terrain) {
    this.terrain = terrain;
    this.ground.geometry.attributes.aOrig.array.set(terrain.orig);
    this.ground.geometry.attributes.aOrig.needsUpdate = true;
    const rng = makeRng(terrain.seed + 1), spots = n => {
      const out = [];
      for (let t = 0; out.length < n && t < n * 8; t++) {
        const x = (rng() - 0.5) * SIZE * 0.9, z = (rng() - 0.5) * SIZE * 0.9, y = terrain.heightAt(x, z), s = terrain.slopeAt(x, z);
        if (y > 4 && Math.hypot(s.x, s.z) < 0.95) out.push({ x, y: y - 0.15, z, s: 0.65 + rng() * 0.75, r: rng() * 6.28 });
      }
      return out;
    };
    this.treeSpots = spots(this.theme.trees); this.rockSpots = spots(90);
    for (const r of this.rockSpots) r.s *= 0.9;
    this.refreshGround();
  }

  clearScenery(x, z, r) {
    for (const b of [...this.treeSpots, ...this.rockSpots]) if (Math.hypot(b.x - x, b.z - z) < r) b.gone = true;
    this.placeScenery();
  }

  placeScenery() {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    const put = (list, meshes, squash) => {
      let n = 0;
      for (const b of list) {
        if (Math.abs(this.terrain.heightAt(b.x, b.z) - b.y) > 1) b.gone = true;
        if (b.gone || b.near) continue;
        m.compose(p.set(b.x, b.y, b.z), q.setFromAxisAngle(UP, b.r), s.set(b.s, b.s * squash, b.s));
        for (const mesh of meshes) mesh.setMatrixAt(n, m);
        n++;
      }
      for (const mesh of meshes) { mesh.count = n; mesh.instanceMatrix.needsUpdate = true; }
    };
    put(this.treeSpots, this.trees, 1); put(this.rockSpots, [this.rocks], 0.7);
  }

  refreshGround() {
    const t = this.terrain, h = t.h, a = this.ground.geometry.attributes, pos = a.position.array, nor = a.normal.array, dep = this.depthTex.image.data;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const k = j * N + i;
      pos[k * 3 + 1] = h[k];
      const dx = h[i ? k - 1 : k] - h[i < N - 1 ? k + 1 : k], dz = h[j ? k - N : k] - h[j < N - 1 ? k + N : k], l = Math.hypot(dx, 2 * CELL, dz);
      nor[k * 3] = dx / l; nor[k * 3 + 1] = 2 * CELL / l; nor[k * 3 + 2] = dz / l;
      dep[k] = clamp((h[k] + 9) / 12, 0, 1) * 255;
    }
    a.aScorch.array.set(t.scorch);
    a.position.needsUpdate = a.normal.needsUpdate = a.aScorch.needsUpdate = this.depthTex.needsUpdate = true;
    this.placeScenery();
    t.dirty = false;
  }

  // ---- tanks ----
  addTank(k) {
    const paint = new THREE.MeshStandardMaterial({ color: k.colour, roughness: 0.62, metalness: 0.25 });
    const dark = new THREE.MeshStandardMaterial({ color: new THREE.Color(k.colour).multiplyScalar(0.45), roughness: 0.7, metalness: 0.3 });
    const steel = new THREE.MeshStandardMaterial({ color: '#2b2c2d', roughness: 0.55, metalness: 0.75 });
    const rubber = new THREE.MeshStandardMaterial({ color: '#1b1a19', roughness: 0.95 });
    const canvas = new THREE.MeshStandardMaterial({ color: '#7d7252', roughness: 1 });
    const g = new THREE.Group(), hull = new THREE.Group(), turret = new THREE.Group(), gun = new THREE.Group();
    const add = (parent, geo, mat, x = 0, y = 0, z = 0) => {
      const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; parent.add(m); return m;
    };
    const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
    // side profile pulled across the width: a wedge-nosed hull (nose at -z)
    const extrude = (pts, w) => new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(p => new THREE.Vector2(...p))), { depth: w, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 1 })
      .translate(0, 0, -w / 2).rotateY(Math.PI / 2);
    add(hull, extrude([[-2.6, 0.75], [2.1, 0.55], [3, 1.05], [1.75, 1.72], [-2.7, 1.72]], 2.2), paint);
    for (const s of [-1, 1]) {
      const loop = new THREE.Shape();
      loop.moveTo(-2.1, 0.05); loop.lineTo(1.9, 0.05); loop.quadraticCurveTo(2.9, 0.35, 2.85, 0.95); loop.quadraticCurveTo(2.6, 1.35, 2.1, 1.3); loop.lineTo(-2.4, 1.3); loop.quadraticCurveTo(-3.1, 1.1, -2.95, 0.65); loop.quadraticCurveTo(-2.7, 0.15, -2.1, 0.05);
      add(hull, new THREE.ExtrudeGeometry(loop, { depth: 0.75, bevelEnabled: false, curveSegments: 5 }).translate(0, 0, -0.375).rotateY(Math.PI / 2), rubber, s * 1.5);
      for (let i = 0; i < 6; i++) {
        add(hull, new THREE.CylinderGeometry(0.42, 0.42, 0.16, 14).rotateZ(Math.PI / 2), dark, s * 1.92, 0.5, -1.95 + i * 0.78);
        add(hull, new THREE.CylinderGeometry(0.14, 0.14, 0.2, 8).rotateZ(Math.PI / 2), steel, s * 1.95, 0.5, -1.95 + i * 0.78);
      }
      add(hull, box(0.95, 0.08, 5.3), paint, s * 1.5, 1.42, 0.05);
      add(hull, box(0.1, 0.42, 4.6), paint, s * 1.95, 1.2, 0.1);
      add(hull, box(0.55, 0.32, 1.1), dark, s * 1.5, 1.6, 1.2);
      add(hull, new THREE.CylinderGeometry(0.13, 0.13, 0.16, 10).rotateX(Math.PI / 2), canvas, s * 0.85, 1.36, -2.5);
    }
    for (let i = 0; i < 5; i++) add(hull, box(1.7, 0.05, 0.13), steel, 0, 1.78, 1.45 + i * 0.25);
    const track = add(hull, new THREE.CylinderGeometry(0.2, 0.2, 1.5, 8).rotateZ(Math.PI / 2), canvas, 0, 1.35, 2.85); track.receiveShadow = false;

    turret.position.y = 1.72;
    const plan = new THREE.Shape([[-0.75, 1.55], [0.75, 1.55], [1.32, 0.35], [1.2, -1.1], [0.8, -1.65], [-0.8, -1.65], [-1.2, -1.1], [-1.32, 0.35]].map(p => new THREE.Vector2(...p)));
    add(turret, new THREE.ExtrudeGeometry(plan, { depth: 0.62, bevelEnabled: true, bevelSize: 0.13, bevelThickness: 0.13, bevelSegments: 2 }).rotateX(-Math.PI / 2), paint, 0, 0.15, 0);
    add(turret, new THREE.CylinderGeometry(0.42, 0.46, 0.26, 14), dark, 0.5, 1.02, 0.35);
    add(turret, new THREE.CylinderGeometry(0.33, 0.33, 0.06, 14), steel, 0.5, 1.17, 0.35);
    add(turret, box(0.3, 0.24, 0.34), steel, -0.55, 1.02, -0.45);
    add(turret, box(2, 0.42, 0.6), canvas, 0, 0.5, 1.75);
    add(turret, new THREE.CylinderGeometry(0.018, 0.03, 2.8, 5), steel, -0.85, 2.2, 1.2);
    gun.position.set(0, 0.55, -1.25); turret.add(gun);
    add(gun, box(0.95, 0.66, 0.6), dark, 0, 0, -0.15);
    add(gun, new THREE.CylinderGeometry(0.13, 0.19, 3.7, 12).rotateX(-Math.PI / 2), paint, 0, 0, -2.1);
    add(gun, new THREE.CylinderGeometry(0.22, 0.22, 0.6, 12).rotateX(-Math.PI / 2), dark, 0, 0, -2.3);
    add(gun, new THREE.CylinderGeometry(0.21, 0.21, 0.5, 12).rotateX(-Math.PI / 2), steel, 0, 0, -3.95);

    const dome = new THREE.Mesh(new THREE.SphereGeometry(4.6, 32, 18), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { tint: { value: new THREE.Color('#6fc8ff') }, time: this.seaMat.uniforms.time, hot: { value: 0 } },
      vertexShader: 'varying vec3 n, v, p; void main(){ p = position; vec4 m = modelViewMatrix * vec4(position, 1.); n = normalMatrix * normal; v = -m.xyz; gl_Position = projectionMatrix * m; }',
      fragmentShader: `varying vec3 n, v, p; uniform vec3 tint; uniform float time, hot; ${NOISE}
        void main(){ float f = pow(1. - abs(dot(normalize(n), normalize(v))), 2.6); gl_FragColor = vec4(tint, f * .75 + hot * .5 + .1 * vnoise(p.xy * 2.2 + time)); }` }));
    dome.position.y = 1.4;
    const chute = add(g, new THREE.SphereGeometry(4.4, 18, 7, 0, Math.PI * 2, 0, Math.PI * 0.42).scale(1, 0.75, 1), new THREE.MeshStandardMaterial({ color: '#d8d2bd', side: THREE.DoubleSide, roughness: 1 }), 0, 6.6, 0);
    for (let i = 0; i < 6; i++) {
      const a = i * 1.047, line = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 6.6, 4), canvas);
      line.position.set(Math.cos(a) * 2.1, -1.8, Math.sin(a) * 2.1);
      line.quaternion.setFromUnitVectors(UP, new THREE.Vector3(Math.cos(a) * 4.1, 5.2, Math.sin(a) * 4.1).normalize());
      chute.add(line);
    }
    g.add(hull, turret, dome);
    this.scene.add(g);
    this.tanks.set(k, { g, hull, turret, gun, dome, chute, kick: 0, mats: [paint, dark, canvas], tilt: new THREE.Quaternion() });
  }

  wreck(k) {
    const v = this.tanks.get(k);
    for (const m of v.mats) { m.color.set('#17130f'); m.roughness = 1; m.metalness = 0.1; }
    v.dead = true;
    v.turret.position.set(0.5, 1.6, 0.4);
    v.turret.rotation.z = 0.28;
    v.gun.rotation.x = -0.12;
  }

  clearTanks() { for (const v of this.tanks.values()) this.scene.remove(v.g); this.tanks.clear(); }

  // ---- smoke, fire, debris ----
  makeSmoke() {
    const S = 128, c = document.createElement('canvas'); c.width = c.height = S;
    const x = c.getContext('2d'), rng = makeRng(8);
    for (let i = 0; i < 90; i++) {
      const a = rng() * 6.283, d = Math.sqrt(rng()) * S * 0.33, r = S * (0.04 + rng() * 0.1), px = S / 2 + Math.cos(a) * d, py = S / 2 + Math.sin(a) * d;
      const g = x.createRadialGradient(px, py, 0, px, py, r);
      g.addColorStop(0, `rgba(255,255,255,${0.14 + rng() * 0.3})`); g.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = g; x.fillRect(0, 0, S, S);
    }
    const map = new THREE.CanvasTexture(c), make = (n, blending) => {
      const g = new THREE.BufferGeometry(), attr = (name, size) => g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(n * size), size).setUsage(THREE.DynamicDrawUsage));
      attr('position', 3); attr('tone', 4); attr('look', 2);
      const m = new THREE.Points(g, new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending, uniforms: { map: { value: map }, scale: { value: 1 } },
        vertexShader: 'attribute vec4 tone; attribute vec2 look; uniform float scale; varying vec4 c; varying float r; void main(){ c = tone; r = look.y; vec4 m = modelViewMatrix * vec4(position, 1.); gl_Position = projectionMatrix * m; gl_PointSize = min(look.x * scale / max(1., -m.z), 1000.); }',
        fragmentShader: `uniform sampler2D map; varying vec4 c; varying float r; void main(){ vec2 p = gl_PointCoord - .5; float s = sin(r), k = cos(r); float a = texture2D(map, clamp(mat2(k, -s, s, k) * p + .5, 0., 1.)).a * smoothstep(.5, .3, length(p));
          if (r > 50.) { float up = .5 - p.y, w = .3 * smoothstep(0., .22, up) * pow(1. - up, .8), x = p.x + sin(up * 5. + r * 9.) * .13 * up; a = smoothstep(w, w * .15, abs(x)) * (1. - up * .7); } gl_FragColor = vec4(c.rgb, c.a * a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }` }));
      m.frustumCulled = false; this.scene.add(m);
      return { mesh: m, list: [], max: n };
    };
    this.smoke = make(2400, THREE.NormalBlending);
    this.fire = make(1000, THREE.AdditiveBlending);
    this.fire.mesh.renderOrder = 2; this.smoke.mesh.renderOrder = 1;
    this.chips = [];
    this.chipMesh = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0), new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true }), 500);
    this.chipMesh.frustumCulled = false; this.chipMesh.castShadow = true;
    this.scene.add(this.chipMesh);
  }

  /** One soft particle, or a tongue of flame. size and colour run from the first value to the second over its life. */
  soft(sys, x, y, z, o) {
    if (sys.list.length >= sys.max) sys.list.shift();
    const shade = 0.6 + Math.random() * 0.6;      // uneven tones give the clouds some body
    sys.list.push({ x, y, z, vx: o.vx || 0, vy: o.vy || 0, vz: o.vz || 0, drag: o.drag ?? 1.5, rise: o.rise || 0, t: -(o.delay || 0), span: o.span, s0: o.size[0], s1: o.size[1],
      c0: new THREE.Color(o.colour[0]).multiplyScalar(shade), c1: new THREE.Color(o.colour[1] || o.colour[0]).multiplyScalar(shade), glow: o.glow || 1, fade: o.fade ?? 1.2, a: o.alpha ?? 1, r: Math.random() * 6.28 + (o.tongue ? 60 : 0), spin: o.tongue ? 0 : (Math.random() - 0.5) * 0.8 });
  }

  chip(x, y, z, speed, size, colour) {
    if (this.chips.length >= 500) this.chips.shift();
    const a = Math.random() * 6.283, e = 0.5 + Math.random();
    const c = { x, y, z, vx: Math.cos(a) * speed * Math.random(), vy: speed * e, vz: Math.sin(a) * speed * Math.random(), size, t: 0, span: 2 + Math.random() * 1.6, spin: Math.random() * 9, c: new THREE.Color(colour) };
    this.chips.push(c);
    return c;
  }

  explosion(x, y, z, r, tint) {
    const R = Math.random, ball = () => { const a = R() * 6.283, u = R() * 2 - 1, s = Math.sqrt(1 - u * u); return [Math.cos(a) * s, Math.abs(u), Math.sin(a) * s]; };
    const big = r >= 17, soil = this.theme.soil, T = big ? 1.7 : 1;
    this.flash.position.set(x, y + r * 0.5 + 2, z);
    this.flash.color.set(tint || '#ffa64d');
    this.flash.intensity = (tint ? 90 : 380) * r;
    this.shake = Math.min(4.5, this.shake + r * 0.11);
    if (big) this.glare = Math.min(3, this.glare + r / 14);
    this.soft(this.fire, x, y + 1, z, { size: big ? [r * 2.2, r * 3] : [r * 3.4, r * 4.6], span: 0.16 * T, colour: [tint || '#fff3d0'], glow: tint ? 1 : 5 });
    for (let i = 0; i < (big ? 14 : 22 + r * 1.6); i++) {
      const [a, b, c] = ball(), v = r * (1.2 + R() * 2.2) / T;
      this.soft(this.fire, x + a * r * 0.2, y + b * r * 0.2, z + c * r * 0.2, { vx: a * v, vy: b * v * 1.1, vz: c * v, drag: 3.2, rise: 3, size: [r * 0.6, r * (0.8 + R() * 0.5)], span: (0.35 + R() * 0.55) * T, colour: tint ? [tint, tint] : ['#ffd27a', '#d8330a'], glow: tint ? 0.8 : 2.4, alpha: tint ? 0.6 : 0.85 });
    }
    for (let i = 0; i < (big ? 0 : 20 + r * 1.5); i++) {
      const [a, b, c] = ball(), v = r * (0.8 + R() * 1.5) / T;
      this.soft(this.smoke, x + a * r * 0.3, y + b * r * 0.4, z + c * r * 0.3, { delay: 0.12 + R() * 0.2, vx: a * v, vy: b * v, vz: c * v, drag: 2, rise: 2 + R() * 3, size: [r * 0.7, r * (1.3 + R() * 0.9)], span: (1.6 + R() * 2.2) * T, colour: ['#2a211b', '#6f675f'], alpha: 0.62 });
    }
    for (let i = 0; i < 16 + r; i++) {
      const a = R() * 6.283, v = r * (2 + R() * 1.4);
      this.soft(this.smoke, x + Math.cos(a) * r * 0.5, y + 0.6, z + Math.sin(a) * r * 0.5, { vx: Math.cos(a) * v, vy: 1 + R() * 3, vz: Math.sin(a) * v, drag: 2.6, size: [r * 0.35, r * 1.1], span: 1.1 + R() * 1.3, colour: [soil[1], soil[1]], alpha: 0.42 });
    }
    for (let i = 0; i < 18 + r * 3; i++) this.chip(x, y + 1, z, r * 1.5 + 9, 0.12 + R() * 0.03 * r, soil[i % 2]);
    if (!big) return;
    this.mushroom(x, y, z, r);
  }

  /** The tall cloud over a nuke: a cap that rises and rolls over on itself, on a stem, with a skirt of dust. */
  mushroom(x, y, z, r) {
    const R = Math.random, top = r * 2.1, T = 6.5;
    const rise = t => 1 - Math.exp(-t * 1.15), wide = t => r * (0.3 + 0.62 * (1 - Math.exp(-t * 0.95)));
    const puff = (sys, path, o) => {
      this.soft(sys, x, y, z, { fade: 0.55, ...o });
      const p = sys.list[sys.list.length - 1];
      p.path = path; path(p, Math.max(0, p.t));
    };
    // The cap: a fat ring turning inside out, up through the middle and down the outside.
    const cap = (sys, fat, o) => {
      const a = R() * 6.283, p0 = R() * 6.283, d = fat * (0.55 + 0.45 * Math.sqrt(R())), lump = 0.9 + R() * 0.2;
      puff(sys, (p, t) => {
        const w = wide(t) * lump, p1 = p0 - 2.6 * rise(t * 0.8) * 2, tube = w * 0.62 * d, out = Math.max(0, w * 0.62 + Math.cos(p1) * tube);
        p.x = x + Math.cos(a) * out; p.z = z + Math.sin(a) * out;
        p.y = y + top * rise(t) + Math.sin(p1) * tube * 0.72;
      }, o);
    };
    const dome = (sys, o) => {
      const a = R() * 6.283, u = Math.sqrt(R());
      puff(sys, (p, t) => {
        const w = wide(t) * 0.95;
        p.x = x + Math.cos(a) * w * u; p.z = z + Math.sin(a) * w * u;
        p.y = y + top * rise(t) + w * 0.62 * Math.sqrt(1 - u * u * 0.9);
      }, o);
    };
    const stem = (sys, o, lift = 1) => {
      const a = R() * 6.283, s = R(), u = 0.55 + 0.45 * R(), turn = 0.5 + R() * 0.5;
      puff(sys, (p, t) => {
        const H = (s * 0.85 + 0.15 * rise(t)) * top * rise(t) * lift, k = H / top, thick = r * (0.17 + 0.3 * (1 - k) ** 5 + 0.1 * k ** 4) * u;
        p.x = x + Math.cos(a + t * turn) * thick; p.z = z + Math.sin(a + t * turn) * thick; p.y = y + H;
      }, o);
    };
    const S = { span: T, size: [r * 0.3, r * 0.62] };
    for (let i = 0; i < 230; i++) cap(this.smoke, 1, { ...S, span: T * (0.75 + R() * 0.35), colour: i % 3 ? ['#5a3c2a', '#a89a8d'] : ['#33251d', '#7d7269'], alpha: 0.75 });
    for (let i = 0; i < 90; i++) dome(this.smoke, { ...S, span: T * (0.75 + R() * 0.35), colour: ['#6b4932', '#beb2a6'], alpha: 0.7 });
    for (let i = 0; i < 150; i++) stem(this.smoke, { span: T * (0.7 + R() * 0.4), size: [r * 0.2, r * 0.38], colour: ['#4a3425', '#938579'], alpha: 0.75 });
    // The fire has the same shape and burns out from the stem up.
    for (let i = 0; i < 130; i++) cap(this.fire, 0.95, { span: 1.6 + R() * 1.9, size: [r * 0.35, r * 0.5], colour: ['#ffb545', '#8f1f05'], glow: 1.25, alpha: 0.42 });
    for (let i = 0; i < 40; i++) dome(this.fire, { span: 1.2 + R() * 1.3, size: [r * 0.35, r * 0.5], colour: ['#ffc860', '#a02806'], glow: 1.2, alpha: 0.4 });
    for (let i = 0; i < 70; i++) stem(this.fire, { span: 1.1 + R() * 1.3, size: [r * 0.22, r * 0.3], colour: ['#ffb040', '#a02806'], glow: 1.1, alpha: 0.4 });
    for (let i = 0; i < 90; i++) {
      const a = (i / 90) * 6.283, v = r * (3.4 + R() * 1.4);
      this.soft(this.smoke, x + Math.cos(a) * r * 0.3, y + 1.5, z + Math.sin(a) * r * 0.3, { vx: Math.cos(a) * v, vy: 0.8, vz: Math.sin(a) * v, drag: 1.9, size: [r * 0.22, r * 0.6], span: 2.2 + R() * 1.6, colour: [this.theme.soil[1], '#b9ad9b'], alpha: 0.42 });
    }
  }

  /** A ring of radiation running out from a tank. */
  plasma(x, y, z, r) {
    this.flash.position.set(x, y + 4, z); this.flash.intensity = 300 * r;
    this.shake += 1;
    for (let i = 0; i < 220; i++) {
      const a = (i / 220) * 6.283, v = r * (1.6 + Math.random() * 0.8), px = x + Math.cos(a) * 3, pz = z + Math.sin(a) * 3;
      this.soft(this.fire, px, y + 1 + Math.random() * 3, pz, { vx: Math.cos(a) * v, vy: Math.random() * 3, vz: Math.sin(a) * v, drag: 1.8, size: [2, 1 + r * 0.12], span: 0.8 + Math.random() * 0.5, colour: ['#8fe9ff', '#5a3bff'], glow: 2, alpha: 0.7 });
    }
  }

  splash(x, z, r = 5) {
    for (let i = 0; i < 40; i++) {
      const a = Math.random() * 6.283, s = Math.random() * r * 0.8;
      this.soft(this.smoke, x, 0.3, z, { vx: Math.cos(a) * s, vy: r * (1 + Math.random() * 3.2), vz: Math.sin(a) * s, drag: 0.6, rise: -26, size: [0.7, 2.6], span: 0.8 + Math.random() * 0.7, colour: ['#ffffff', '#cfe3ea'], alpha: 0.6 });
    }
  }

  muzzleFlash(x, y, z, d) {
    this.flash.position.set(x, y, z); this.flash.color.set('#ffa64d'); this.flash.intensity = 1500;
    for (let i = 0; i < 26; i++) {
      const v = 6 + Math.random() * 26, j = () => (Math.random() - 0.5) * 7;
      this.soft(this.smoke, x, y, z, { vx: d.x * v + j(), vy: d.y * v + j(), vz: d.z * v + j(), drag: 3.4, rise: 1.2, size: [0.9, 3.6], span: 0.8 + Math.random() * 1.1, colour: ['#b8b0a4', '#dcd8d0'], alpha: 0.4 });
      if (i < 12) this.soft(this.fire, x, y, z, { vx: d.x * v * 1.3, vy: d.y * v * 1.3, vz: d.z * v * 1.3, drag: 5, size: [1.6, 0.6], span: 0.16, colour: ['#ffe2a0', '#ff6a1a'], glow: 3 });
    }
  }

  addShell(size) {
    const m = new THREE.Mesh(new THREE.CapsuleGeometry(size * 0.5, size * 1.5, 4, 10), new THREE.MeshStandardMaterial({ color: '#4a4c42', roughness: 0.45, metalness: 0.7 }));
    m.castShadow = true; this.scene.add(m); this.shells.push(m); return m;
  }
  /** A roller: a steel ball with two raised bands, so you can see it turn. */
  addBall(r) {
    const band = () => new THREE.TorusGeometry(r, r * 0.09, 8, 32);
    const m = new THREE.Mesh(new THREE.SphereGeometry(r, 28, 20), new THREE.MeshStandardMaterial({ color: '#4a4c42', roughness: 0.45, metalness: 0.7 }));
    const trim = new THREE.MeshStandardMaterial({ color: '#d9822b', roughness: 0.6, metalness: 0.3 });
    m.add(new THREE.Mesh(band(), trim), new THREE.Mesh(band().rotateY(Math.PI / 2), trim));
    m.castShadow = true; this.scene.add(m); this.shells.push(m); return m;
  }
  /** Roll a ball along the ground. x and z are how far it turns that way, in radians. */
  spin(mesh, x, z) { const a = Math.hypot(x, z); if (a) mesh.rotateOnWorldAxis(new THREE.Vector3(z / a, 0, -x / a), a); }
  removeShell(m) { this.scene.remove(m); m.traverse(o => { o.geometry.dispose(); o.material.dispose(); }); this.shells = this.shells.filter(s => s !== m); }

  /** Turn a shell nose-first along its velocity. */
  point(mesh, x, y, z) { mesh.quaternion.setFromUnitVectors(UP, new THREE.Vector3(x, y, z).normalize()); }

  beam(a, d, length) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, length, 10, 1, true), new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 0.5, 0.35), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    m.position.set(a.x + d.x * length / 2, a.y + d.y * length / 2, a.z + d.z * length / 2);
    m.quaternion.setFromUnitVectors(UP, new THREE.Vector3(d.x, d.y, d.z));
    this.scene.add(m); this.beams.push({ m, t: 0 });
  }

  /** The spot a Lazy Boy is set to hit: a ring on the ground and a post you can see from afar. */
  setMark(at) {
    if (!this.mark) {
      const mat = o => new THREE.MeshBasicMaterial({ color: '#ff5a2e', transparent: true, opacity: o, toneMapped: false, fog: false, depthTest: false, side: THREE.DoubleSide });
      this.mark = new THREE.Group();
      this.mark.add(new THREE.Mesh(new THREE.RingGeometry(2.6, 3.4, 40).rotateX(-Math.PI / 2), mat(0.95)), new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 26, 8).translate(0, 13, 0), mat(0.6)), new THREE.Mesh(new THREE.CircleGeometry(0.8, 20).rotateX(-Math.PI / 2), mat(0.95)));
      this.mark.renderOrder = 5;
      this.scene.add(this.mark);
    }
    this.mark.visible = !!at;
    if (at) { this.mark.position.set(at.x, this.terrain.heightAt(at.x, at.z) + 0.4, at.z); this.mark.children[0].scale.setScalar(1 + Math.sin(this.time * 5) * 0.12); }
  }

  // ---- burning liquid ----
  makeFuel() {
    const g = new THREE.BufferGeometry(), pos = this.ground.geometry.attributes.position.array.slice();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('deep', new THREE.BufferAttribute(new Float32Array(N * N), 1).setUsage(THREE.DynamicDrawUsage));
    g.setIndex(this.ground.geometry.index);
    this.fuelMesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { time: this.seaMat.uniforms.time },
      vertexShader: 'attribute float deep; varying float d; varying vec3 w; void main(){ d = deep; w = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: `varying float d; varying vec3 w; uniform float time;
        ${NOISE}
        void main(){
          if (d < .015) discard;
          vec2 q = w.xz * .32;
          float swirl = fbm(q + vec2(fbm(q * 1.6 + time * .22), fbm(q * 1.6 - time * .19)) * 1.5);
          float skin = smoothstep(.5, .72, swirl), vein = smoothstep(.09, 0., abs(swirl - .52));
          vec3 c = mix(vec3(1.15, .2, .015), vec3(.2, .025, .01), skin) + vec3(.8, .3, .03) * vein;
          c *= .85 + .3 * sin(time * 9. + swirl * 30.);
          gl_FragColor = vec4(c, smoothstep(.015, .12, d) * .94);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }` }));
    this.fuelMesh.frustumCulled = false; this.fuelMesh.visible = false;
    this.scene.add(this.fuelMesh);
  }

  /** Lay the surface of the liquid over the ground. */
  setFuel(fuel) {
    this.fuelMesh.visible = !!fuel?.box;
    if (!fuel?.box) return;
    const a = this.fuelMesh.geometry.attributes, p = a.position.array, deep = a.deep.array, { d, box: { i0, i1, j0, j1 } } = fuel, h = this.terrain.h;
    deep.fill(0);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const k = j * N + i;
      if (d[k]) { p[k * 3 + 1] = h[k] + d[k] + 0.05; deep[k] = d[k]; continue; }
      // Dry samples carry the level of the liquid beside them, so its edge is where it meets the ground.
      let top = -Infinity;
      for (const o of [-1, 1, -N, N]) if (d[k + o] > 0) top = Math.max(top, h[k + o] + d[k + o]);
      p[k * 3 + 1] = Math.min(top, h[k] - 0.02) > -100 ? Math.min(top, h[k] - 0.02) : h[k] - 1;
    }
    a.position.needsUpdate = a.deep.needsUpdate = true;
  }

  /** Fire and smoke off the liquid, thicker where it is deep. */
  flames(fuel, dt) {
    const wet = fuel.wet, R = Math.random, some = n => Math.floor(n) + (R() < n % 1 ? 1 : 0);
    if (!wet.length) return;
    const pick = () => { const k = wet[Math.floor(R() * wet.length)]; return [(k % N + R() - 0.5) * CELL - HALF, this.terrain.h[k] + fuel.d[k], (Math.floor(k / N) + R() - 0.5) * CELL - HALF, fuel.d[k]]; };
    for (let i = some(Math.min(170, wet.length * 0.5) * dt); i > 0; i--) {
      const [x, y, z, d] = pick(), big = 1 + Math.min(1.5, d);
      this.soft(this.fire, x, y + big, z, { vy: (2 + R() * 3) * big, rise: 3, drag: 0.8, size: [3 * big, 4.2 * big], span: 0.4 + R() ** 2 * 0.6, colour: ['#ff9a30', '#c22a08'], glow: 1, alpha: 0.42, tongue: true });
    }
    for (let i = some(Math.min(40, wet.length * 0.1) * dt); i > 0; i--) {
      const [x, y, z, d] = pick(), big = 1 + Math.min(1, d);
      this.soft(this.smoke, x, y + 4 * big, z, { vy: 7, rise: 2, drag: 0.5, size: [2.5 * big, 9 * big], span: 2.8, colour: ['#1a1512', '#4b443d'], alpha: 0.4 });
    }
    if (R() < dt * 20) { const [x, , z] = pick(); this.clearScenery(x, z, 2.4); }
    const [x, y, z] = pick();
    this.flash.color.set('#ff8a3a'); this.flash.position.lerp(new THREE.Vector3(x, y + 6, z), 0.1); this.flash.intensity = 350 + wet.length * 0.7 + R() * 200;
  }

  /** A riot bomb: earth thrown out in every direction, and no fire. */
  dirtBurst(x, y, z, r) {
    const soil = this.theme.soil, R = Math.random;
    this.shake = Math.min(4.5, this.shake + r * 0.08);
    for (let i = 0; i < 60 + r * 5; i++) {
      const a = R() * 6.283, out = r * (0.5 + R() * 1.5), up = r * (0.8 + R() * 1.8), s = Math.sqrt(R()) * r * 0.6;
      this.soft(this.smoke, x + Math.cos(a) * s, y + R() * 2, z + Math.sin(a) * s, { vx: Math.cos(a) * out, vy: up, vz: Math.sin(a) * out, drag: 1.9, rise: -r * 0.35, size: [r * 0.25, r * (0.6 + R() * 0.4)], span: 1.3 + R() * 1.7, colour: [soil[i % 2], soil[1]], alpha: 0.62 });
    }
    for (let i = 0; i < 50 + r * 5; i++) {
      const a = R() * 6.283, v = r * (0.4 + R() * 1.3), c = this.chip(x + Math.cos(a) * r * 0.4, y + 1, z + Math.sin(a) * r * 0.4, 10, 0.2 + R() ** 3 * r * 0.09, soil[i % 2]);
      c.vx = Math.cos(a) * v; c.vz = Math.sin(a) * v; c.vy = 12 + R() * r * 1.5;
    }
  }

  /** Earth and dust driven out of a turret in a wedge. `R` is how far the front has got. */
  jet(x, y, z, heading, half, R, t) {
    const soil = this.theme.soil, r = Math.random;
    if (t < 0.03) this.muzzleFlash(x, y + 2, z, { x: Math.sin(heading * DEG), y: 0.35, z: -Math.cos(heading * DEG) });
    for (let i = 0; i < 9; i++) {
      const a = (heading + (r() * 2 - 1) * half) * DEG, s = R * (0.5 + r() * 0.5), dx = Math.sin(a), dz = -Math.cos(a), px = x + dx * s, pz = z + dz * s, v = 14 + r() * 16;
      const base = Math.max(y, this.terrain.heightAt(px, pz)) + r() * 3;
      this.soft(this.smoke, px, base + 0.5, pz, { vx: dx * v, vy: 5 + r() * 11, vz: dz * v, drag: 2, rise: -3, size: [2 + R * 0.08, 6 + R * 0.22], span: 1.4 + r() * 1.5, colour: [soil[i % 2], soil[1]], alpha: 0.6 });
      const c = this.chip(px, base + 1, pz, 10, 0.2 + r() ** 3 * 0.8, soil[i % 2]);
      c.vx = dx * v * 1.1; c.vz = dz * v * 1.1; c.vy = 9 + r() * 16;
    }
  }

  // ---- aiming dots and tracer paths ----
  makeAim() {
    const dots = (n, size, opacity) => {
      const m = new THREE.InstancedMesh(new THREE.SphereGeometry(size, 8, 6), new THREE.MeshBasicMaterial({ transparent: true, opacity, toneMapped: false, fog: false }), n);
      m.frustumCulled = false; m.count = 0; this.scene.add(m); return m;
    };
    this.aimDots = dots(220, 0.3, 0.95);
    // A smoke tracer's path: short rods end to end, so it can grow while the shell flies.
    this.trail = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.15, 0.15, 1, 8, 1, true), new THREE.MeshBasicMaterial({ toneMapped: false, fog: false }), 700);
    this.trail.frustumCulled = false; this.trail.count = 0; this.scene.add(this.trail);
  }
  /** Draw a path as a line. `pts` is x, y, z over and over; null takes the line away. */
  setTrail(pts, colour) {
    const t = this.trail, every = 4;
    if (!pts) { t.count = 0; return; }
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), a = new THREE.Vector3(), b = new THREE.Vector3(), s = new THREE.Vector3(1, 1, 1);
    const n = Math.min(700, Math.floor((pts.length / 3 - 1) / every));
    if (n < t.count) t.count = 0;
    if (n <= t.count) return;
    for (let i = Math.max(0, t.count); i < n; i++) {
      a.fromArray(pts, i * every * 3); b.fromArray(pts, (i + 1) * every * 3);
      s.y = a.distanceTo(b) * 1.04;
      m.compose(a.clone().add(b).multiplyScalar(0.5), q.setFromUnitVectors(UP, b.sub(a).normalize()), s);
      t.setMatrixAt(i, m);
    }
    t.count = n; t.instanceMatrix.needsUpdate = true;
    t.material.color.set(colour);
  }
  setDots(mesh, pts, every, colourOf) {
    const m = new THREE.Matrix4();
    let n = 0;
    for (let i = every; i * 3 < pts.length && n < mesh.instanceMatrix.count; i += every) mesh.setMatrixAt(n++, m.makeTranslation(pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2]));
    mesh.count = n; mesh.instanceMatrix.needsUpdate = true;
    mesh.material.color.set(colourOf || '#fff');
  }

  // ---- per frame ----
  update(dt, wind) {
    this.time += dt;
    this.seaMat.uniforms.time.value = this.time;
    this.skyMat.uniforms.drift.value.x += (wind.x * 0.0012 + 0.001) * dt; this.skyMat.uniforms.drift.value.y += wind.z * 0.0012 * dt;
    if (this.terrain?.dirty) this.refreshGround();
    this.poseTanks(dt);
    this.moveSoft(this.smoke, dt, wind, true); this.moveSoft(this.fire, dt, wind, false);
    this.moveChips(dt);
    this.flash.intensity *= Math.exp(-dt * 6);
    this.glare *= Math.exp(-dt * 2.2);
    this.renderer.toneMappingExposure = 0.92 + this.glare;
    this.beams = this.beams.filter(b => {
      b.t += dt * 1.6; b.m.material.opacity = 1 - b.t; b.m.scale.x = b.m.scale.z = 1 + b.t * 1.5;
      if (b.t < 1) return true;
      this.scene.remove(b.m); return false;
    });
    this.updateCamera(dt);
  }

  poseTanks(dt) {
    const n = new THREE.Vector3(), q = new THREE.Quaternion();
    for (const [k, v] of this.tanks) {
      v.g.position.set(k.x, k.y, k.z);
      const s = this.terrain.slopeAt(k.x, k.z);
      q.setFromUnitVectors(UP, n.set(s.x, 1, s.z).normalize());
      v.tilt.slerp(k.buried || k.vy ? new THREE.Quaternion() : q, 1 - Math.exp(-dt * 8));
      v.hull.quaternion.copy(v.tilt).multiply(q.setFromAxisAngle(UP, -k.hull * DEG));
      v.kick = Math.max(0, v.kick - dt * 2.2);
      if (v.dead) {
        v.dome.visible = v.chute.visible = false;
        const h = this.terrain.heightAt(k.x, k.z);      // a wreck drops into the hole it made
        if (k.y > h) k.y = Math.max(h, k.y - (v.fall = (v.fall || 0) + 36 * dt) * dt); else v.fall = 0;
        if (Math.random() < dt * 9) this.soft(this.smoke, k.x, k.y + 2.6, k.z, { vx: wobble(), vy: 3, vz: wobble(), drag: 0.3, rise: 1, size: [1.2, 6], span: 3.4, colour: ['#15110e', '#4d4842'], alpha: 0.5 });
        if (Math.random() < dt * 7) this.soft(this.fire, k.x + wobble() * 0.7, k.y + 2, k.z + wobble() * 0.7, { vy: 3, size: [1.3, 0.4], span: 0.6, colour: ['#ffb44a', '#c02a05'], glow: 1.8, alpha: 0.8 });
        continue;
      }
      v.turret.rotation.y = -k.heading * DEG;
      v.gun.rotation.x = k.elevation * DEG;
      v.gun.position.z = -1.25 + v.kick * 0.75;
      v.dome.visible = k.shield > 0;
      v.dome.material.uniforms.tint.value.set(GLOW[k.shieldType] || '#6fc8ff');
      v.dome.material.uniforms.hot.value = Math.max(0, v.dome.material.uniforms.hot.value - dt * 2);
      v.chute.visible = !!k.floating;
    }
  }

  moveSoft(sys, dt, wind, sort) {
    sys.list = sys.list.filter(o => (o.t += dt) < o.span);
    for (const o of sys.list) {
      if (o.t < 0) continue;
      if (o.path) { o.path(o, o.t); o.r += o.spin * dt; continue; }
      const f = Math.exp(-o.drag * dt);
      o.vx = o.vx * f + wind.x * 0.25 * dt; o.vz = o.vz * f + wind.z * 0.25 * dt; o.vy = o.vy * f + o.rise * dt;
      o.x += o.vx * dt; o.y += o.vy * dt; o.z += o.vz * dt; o.r += o.spin * dt;
    }
    const c = this.camera.position;
    if (sort) { for (const o of sys.list) o.d = (o.x - c.x) ** 2 + (o.y - c.y) ** 2 + (o.z - c.z) ** 2; sys.list.sort((a, b) => b.d - a.d); }
    const g = sys.mesh.geometry, P = g.attributes.position.array, T = g.attributes.tone.array, L = g.attributes.look.array;
    let n = 0;
    for (const o of sys.list) {
      if (o.t < 0) continue;
      const k = o.t / o.span, e = 1 - (1 - k) ** 2, a = o.a * Math.min(1, k * 12) * (1 - k) ** o.fade * (sort ? 1.25 : 1.6), i = n++;
      P[i * 3] = o.x; P[i * 3 + 1] = o.y; P[i * 3 + 2] = o.z;
      T[i * 4] = lerp(o.c0.r, o.c1.r, e) * o.glow; T[i * 4 + 1] = lerp(o.c0.g, o.c1.g, e) * o.glow; T[i * 4 + 2] = lerp(o.c0.b, o.c1.b, e) * o.glow; T[i * 4 + 3] = Math.min(1, a);
      L[i * 2] = lerp(o.s0, o.s1, e) * 1.5; L[i * 2 + 1] = o.r;
    }
    g.setDrawRange(0, n);
    for (const a of ['position', 'tone', 'look']) g.attributes[a].needsUpdate = true;
    sys.mesh.material.uniforms.scale.value = this.renderer.domElement.height / (2 * Math.tan(this.camera.fov * DEG / 2));
  }

  moveChips(dt) {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), s = new THREE.Vector3();
    this.chips = this.chips.filter(o => (o.t += dt) < o.span);
    this.chips.forEach((o, i) => {
      o.vy -= 32 * dt; o.x += o.vx * dt; o.y += o.vy * dt; o.z += o.vz * dt;
      const h = this.terrain.heightAt(o.x, o.z);
      if (o.y < h) { o.y = h; o.vy *= -0.25; o.vx *= 0.5; o.vz *= 0.5; o.spin *= 0.5; }
      m.compose(p.set(o.x, o.y, o.z), q.setFromEuler(e.set(o.t * o.spin, o.t * o.spin * 0.7, 0)), s.setScalar(o.size * Math.min(1, (o.span - o.t) * 2)));
      this.chipMesh.setMatrixAt(i, m); this.chipMesh.setColorAt(i, o.c);
    });
    this.chipMesh.count = this.chips.length;
    this.chipMesh.instanceMatrix.needsUpdate = true;
    if (this.chipMesh.instanceColor) this.chipMesh.instanceColor.needsUpdate = true;
  }

  updateCamera(dt) {
    const v = this.view, g = this.goal, f = 1 - Math.exp(-dt * (g.speed ?? 5));
    for (const k of ['x', 'y', 'z', 'pitch', 'dist']) v[k] = lerp(v[k], g[k], f);
    v.yaw += turnBetween(v.yaw, g.yaw) * f;
    const h = v.yaw * DEG, c = Math.cos(v.pitch) * v.dist;
    let x = v.x - Math.sin(h) * c, y = v.y + Math.sin(v.pitch) * v.dist, z = v.z + Math.cos(h) * c;
    if (this.terrain) y = Math.max(y, 2.5, this.terrain.heightAt(x, z) + 3.5);
    if (this.terrain) {
      // Rise until no hill sits between the camera and what it is looking at.
      for (let i = 2; i < 10; i++) {
        const t = i / 10, need = this.terrain.heightAt(lerp(v.x, x, t), lerp(v.z, z, t)) + 1.5;
        if (lerp(v.y + 3, y, t) < need) y = (need - (v.y + 3) * (1 - t)) / t;
      }
      this.lift = lerp(this.lift ?? y, y, 1 - Math.exp(-dt * 9));
      y = Math.max(this.lift, this.terrain.heightAt(x, z) + 2);
      // Trees right in front of the lens step aside.
      let changed = false;
      for (const b of this.treeSpots) {
        const near = Math.hypot(b.x - x, b.z - z) < 13 && b.y + 8 > y - 4;
        if (near !== !!b.near) { b.near = near; changed = true; }
      }
      if (changed) this.placeScenery();
    }
    this.shake *= Math.exp(-dt * 3.2);
    const j = () => (Math.random() - 0.5) * this.shake;
    this.camera.position.set(x + j(), y + j(), z + j());
    this.camera.lookAt(v.x, v.y, v.z);
    this.sky.position.copy(this.camera.position);
    this.shift = lerp(this.shift, this.covered * 0.3, 1 - Math.exp(-dt * 6));
    if (this.shift > 0.5) this.camera.setViewOffset(innerWidth, innerHeight, 0, this.shift, innerWidth, innerHeight);
    else if (this.camera.view?.enabled) this.camera.clearViewOffset();
  }

  render() { this.renderer.render(this.scene, this.camera); }

  /** Where on the island a screen position points, or null for sea and sky. */
  pick(px, py) {
    const o = this.camera.position, d = new THREE.Vector3(px / innerWidth * 2 - 1, 1 - py / innerHeight * 2, 0.5).unproject(this.camera).sub(o).normalize();
    for (let s = 1; s < 900; s += 0.5) {
      const x = o.x + d.x * s, y = o.y + d.y * s, z = o.z + d.z * s;
      if (this.terrain.inside(x, z) && y <= this.terrain.heightAt(x, z) && y > 0.3) return { x, z };
      if (y <= 0) return null;
    }
    return null;
  }

  /** World position to screen pixels, or null when behind the camera. */
  project(x, y, z) {
    const p = new THREE.Vector3(x, y, z).project(this.camera);
    return p.z > 1 ? null : { x: (p.x + 1) / 2 * innerWidth, y: (1 - p.y) / 2 * innerHeight };
  }
}
const wobble = () => (Math.random() - 0.5) * 1.6;
