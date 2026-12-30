import * as THREE from 'three';
import { WORLD_HALF } from '../terrain.js';
import { K_INF } from '../sim/defs.js';

// One vertex per living soldier. Local rank positions stay on the GPU;
// marching, turning, formation spacing and losses change only per-unit data.
const vertexShader = `
  uniform sampler2D heights;
  uniform float pixels, height, time, motion;
  varying float shade, sizePx, stride;
  void main() {
    vec4 p = modelMatrix * vec4(position, 1.);
    vec2 uv = (p.xz + ${WORLD_HALF}.0) / ${2 * WORLD_HALF}.0;
    float phase = dot(position.xz, vec2(41.7, 37.9));
    shade = .72 + .28 * sin(phase);
    stride = motion * sin(time * 10. + phase);
    p.y = texture2D(heights, (uv * 512. + .5) / 513.).r + height * (.55 + .045 * abs(stride));
    vec4 eye = viewMatrix * p;
    sizePx = clamp(height * pixels / max(0.1, -eye.z), 1., 72.);
    gl_PointSize = sizePx;
    gl_Position = projectionMatrix * eye;
  }`;
const fragmentShader = `
  uniform vec3 cloth;
  varying float shade, sizePx, stride;
  void main() {
    vec2 p = gl_PointCoord - .5;
    vec3 c = cloth;
    if (sizePx > 3.) {
      // Helmet, tunic, shield, spear and marching legs.
      float x = abs(p.x);
      if (length(p - vec2(.09,.02)) < .165) c *= 1.24 - p.x;
      else if (length(p + vec2(0.,.35)) < .13) c = vec3(.52,.41,.25) - .55*p.x;
      else if (abs(p.x + .21) < .024 && p.y < .28) c = vec3(.27,.17,.08);
      else if (p.y > .16 && abs(x - .08) < .05 && p.y < .42 + sign(p.x)*stride*.07) c = vec3(.065,.041,.025);
      else if (x > .16 || p.y < -.24 || p.y > .19) discard;
    }
    gl_FragColor = vec4(c * shade, 1.);
    #include <colorspace_fragment>
  }`;

export class MassArmies {
  constructor(scene, world) {
    // Encode height as half floats so bilinear filtering works in WebGL2.
    const data = new Uint16Array(513 * 513);
    let low = Infinity, high = -Infinity;
    for (let z = 0; z <= 512; z++) for (let x = 0; x <= 512; x++) {
      const h = world.stage.floorAt((x / 256 - 1) * WORLD_HALF, (z / 256 - 1) * WORLD_HALF);
      data[z * 513 + x] = THREE.DataUtils.toHalfFloat(h);
      low = Math.min(low, h);
      high = Math.max(high, h);
    }
    const heights = new THREE.DataTexture(data, 513, 513, THREE.RedFormat, THREE.HalfFloatType);
    heights.minFilter = heights.magFilter = THREE.LinearFilter;
    heights.needsUpdate = true;
    this.frustum = new THREE.Frustum();
    this.viewProjection = new THREE.Matrix4();
    this.bounds = new THREE.Box3();
    // The shader replaces world Y after rotation and scaling. Include terrain,
    // the full soldier height and a margin for half-float rounding.
    this.minY = low - 1;
    this.maxY = high + 2.4 + 1;
    this.units = world.regs.map(r => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(r.offsets, 3));
      geo.computeBoundingBox();
      const height = Math.min(2.4, r.spX * (r.kind === K_INF ? 1.55 : 1.12));
      const mat = new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms: {
        heights: { value: heights }, height: { value: height }, pixels: { value: 1 },
        cloth: { value: new THREE.Color() }, time: { value: 0 }, motion: { value: 0 },
      } });
      const points = new THREE.Points(geo, mat);
      points.matrixAutoUpdate = false;
      points.frustumCulled = false;
      scene.add(points);
      return points;
    });
  }

  emit(world, camera, selection, pixelHeight) {
    const pixels = pixelHeight * camera.projectionMatrix.elements[5] / 2;
    this.frustum.setFromProjectionMatrix(this.viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    this.visibleCount = 0;
    for (const r of world.regs) {
      const points = this.units[r.id], u = points.material.uniforms;
      if (!r.alive) { points.visible = false; continue; }
      points.position.set(r.cx, 0, r.cz);
      points.rotation.y = r.facing;
      points.scale.setScalar(r.fs);
      points.updateMatrix();
      const bounds = this.bounds.copy(points.geometry.boundingBox).applyMatrix4(points.matrix);
      bounds.min.y = this.minY;
      bounds.max.y = this.maxY;
      points.visible = this.frustum.intersectsBox(bounds);
      if (!points.visible) continue;
      points.geometry.setDrawRange(0, r.alive);
      u.cloth.value.setHex(selection.has(r) ? 0xffca43 : r.team ? 0x345eb8 : 0xc03827);
      u.pixels.value = pixels;
      u.time.value = world.time;
      u.motion.value = r.avx || r.avz || r.engaged ? 1 : 0;
      this.visibleCount += r.alive;
    }
  }
}
