import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Weather } from '../weather.js';
import { SegmentSet } from './segments.js';
import { MassArmies } from './mass-armies.js';

test('flat segments reuse corners and retain triangle counts', () => {
  const pools = new SegmentSet(new THREE.Scene(), { box: 1, taper: 1, cyl: 1 });
  for (const [pool, vertices, triangles] of [[pools.box, 8, 12], [pools.taper, 8, 12], [pools.cyl, 18, 32]]) {
    const { geometry, material } = pool.mesh;
    assert.equal(material.flatShading, true);
    assert.equal(geometry.attributes.position.count, vertices);
    assert.equal(geometry.index.count, triangles * 3);
  }
});

test('mass culling accounts for terrain, rotation, spacing and camera changes', () => {
  const r = { id: 0, alive: 2, cx: 30, cz: -10, facing: 0, fs: 2, spX: 1,
    offsets: new Float32Array([0, 0, 0, 0, 0, 15]) };
  const world = { regs: [r], stage: { floorAt: () => 50 }, time: 0 };
  const armies = new MassArmies(new THREE.Scene(), world);
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
  camera.position.y = 50;
  function check(expected) {
    camera.updateMatrixWorld();
    armies.emit(world, camera, new Set(), 800);
    assert.equal(armies.visibleCount, expected);
    assert.equal(armies.units[0].visible, expected > 0);
    if (expected) assert.equal(armies.units[0].geometry.drawRange.count, expected);
  }
  check(0);
  r.facing = -Math.PI / 2;
  check(2);
  r.fs = 1;
  check(0);
  camera.position.x = 30;
  r.alive = 1;
  check(1);
  r.alive = 0;
  check(0);
});

test('rain upload and draw ranges follow intensity in both directions', () => {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color();
  const weather = new Weather({
    scene, camera: new THREE.PerspectiveCamera(), fog: new THREE.Fog(0),
    hemi: new THREE.HemisphereLight(), sun: new THREE.DirectionalLight(),
    skyMat: { uniforms: { top: { value: new THREE.Color() }, bottom: { value: new THREE.Color() } } },
  });
  for (const rain of [1, 0.25, 0.75]) {
    weather.cur.rain = rain;
    weather.stepRain(1 / 60);
    const count = weather.rainAttr.count * rain;
    assert.deepEqual(weather.rain.geometry.drawRange, { start: 0, count });
    assert.deepEqual(weather.rainAttr.updateRanges, [{ start: 0, count: count * 3 }]);
  }
});
