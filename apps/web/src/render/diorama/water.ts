import { Color, DataTexture, DataUtils, HalfFloatType, LinearFilter, Mesh, NearestFilter, PlaneGeometry, RedFormat, ShaderMaterial, Vector2, Vector3 } from 'three';
import type { Weather } from '@awm/engine';
import { SUBDIVISIONS, TILE_PX, WATER_LEVEL, type Relief } from './relief.js';

/**
 * The water's surface over the sunken sea and rivers, cut to the pixels the ground's picture shows
 * as water (never over land, however narrow the river): see-through where it is shallow (the games'
 * own water shows below), deeper blue further out, a slow swell, the sky's reflection at grazing
 * angles, the sun's glints, and foam that runs onto the shores. Its pattern follows the games'
 * pixel grid (16 per tile), so it stays pixel art up close.
 */
const VERTEX = /* glsl */ `
uniform vec2 uGrid;
varying vec3 vWorld;
varying vec2 vGround;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  // The ground point under it (tiles), wherever its land stands (a battle's plinths are moved apart).
  vGround = vec2(uv.x, 1.0 - uv.y) * (uGrid - 1.0) / ${SUBDIVISIONS.toFixed(1)};
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

const FRAGMENT = /* glsl */ `
uniform float uTime;
uniform sampler2D uHeights;
uniform sampler2D uShore;
uniform vec2 uGrid;
uniform vec3 uShallow;
uniform vec3 uDeep;
uniform vec3 uSky;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
varying vec3 vWorld;
varying vec2 vGround;
#ifdef OPEN_SEA
uniform vec3 uHull;
#endif
void main() {
  // Everything is read at the middle of the games' pixel: the outline and the colours step like the pictures.
  vec2 cell = floor(vGround * ${TILE_PX.toFixed(1)});
  vec2 px = (cell + 0.5) / ${TILE_PX.toFixed(1)};
  // Pixels from the shore, 0 on land.
  float shore = texture2D(uShore, px / ((uGrid - 1.0) / ${SUBDIVISIONS.toFixed(1)})).r * 255.0;
  if (shore < 0.5) discard;
  float depth = ${WATER_LEVEL.toFixed(3)} - texture2D(uHeights, (px * ${SUBDIVISIONS.toFixed(1)} + 0.5) / uGrid).r;
  float swell = sin(px.x * 1.7 + uTime * 0.9) * cos(px.y * 1.3 - uTime * 0.7);
  float ripple = sin((px.x + px.y) * 3.1 - uTime * 1.6);
  vec3 n = normalize(vec3(0.07 * swell + 0.035 * ripple, 1.0, 0.07 * cos(px.x * 1.1 - uTime * 0.8) + 0.035 * ripple));
  vec3 v = normalize(cameraPosition - vWorld);
  float fresnel = pow(1.0 - max(dot(n, v), 0.0), 3.0);
  float deep = smoothstep(0.0, 0.32, depth);
  vec3 col = mix(uShallow, uDeep, deep);
  col = mix(col, uSky, 0.12 + 0.55 * fresnel);
  float glint = pow(max(dot(reflect(-uSunDir, n), v), 0.0), 48.0);
  col += uSunColor * smoothstep(0.35, 0.8, glint) * 0.3;
  // Foam: the pixel against the shore and thin lines rolling in to it, few enough pixels that a
  // river one tile wide keeps its own drawing.
  float edge = step(shore, 1.5) * (0.55 + 0.2 * swell);
  float rings = step(0.8, fract(shore * 0.2 + uTime * 0.25 + 0.1 * swell)) * step(1.5, shore) * step(shore, 4.5);
  float foam = max(edge, rings * 0.45);
#ifdef OPEN_SEA
  // The open sea of a battle: a deep blue, crests of light pixels rolling across in short dashes,
  // and rings spreading from the hull of the ship that floats on it.
  col = mix(col, uDeep * 0.85, 0.35);
  float row = cell.y + floor(sin(cell.y * 0.37) * 3.0);
  float dash = floor((cell.x + uTime * (4.0 + mod(row, 3.0))) / (3.0 + mod(row, 4.0)));
  float crest = step(0.94, fract(sin(dash * 12.9898 + row * 78.233) * 43758.5453)) * step(0.2, swell + 0.5);
  foam = max(foam, crest * 0.45);
  if (uHull.z > 0.0) {
    float e = length(((cell + 0.5) / 16.0 - uHull.xy) / vec2(uHull.z, 0.32));
    float ring = step(0.72, fract(e * 2.4 - uTime * 1.1)) * (1.0 - smoothstep(1.2, 2.6, e)) * step(0.75, e);
    foam = max(foam, ring);
  }
#endif
  col = mix(col, vec3(0.92, 0.95, 1.0), foam * 0.8);
  float alpha = max(mix(0.12, 0.5, deep) + 0.2 * fresnel, foam * 0.8);
#ifdef OPEN_SEA
  // Out at sea the water's own blue shows more than the sea floor's picture through it.
  alpha = max(alpha, 0.55 + 0.25 * deep);
#endif
  gl_FragColor = vec4(col, alpha);
  #include <colorspace_fragment>
}`;

const SKIES: Record<Weather, number> = { clear: 0xb8d0f0, rain: 0x7888a0, snow: 0xe0e8f4, sandstorm: 0xd8b888 };

export class Water {
  readonly mesh: Mesh<PlaneGeometry, ShaderMaterial>;
  private heights: DataTexture | null = null;
  private shore: DataTexture | null = null;

  /** `openSea`: a battle's sea, with crests rolling across and rings around a hull (`hull`). */
  constructor(openSea = false) {
    const material = new ShaderMaterial({
      ...(openSea ? { defines: { OPEN_SEA: '' } } : {}),
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uHeights: { value: null },
        uShore: { value: null },
        uGrid: { value: new Vector2(1, 1) },
        uShallow: { value: new Color(0x3890c8) },
        uDeep: { value: new Color(0x1c4c94) },
        uSky: { value: new Color(SKIES.clear) },
        uSunDir: { value: new Vector3(-0.55, 1, -0.45).normalize() },
        uSunColor: { value: new Color(0xfff1d8) },
        uHull: { value: new Vector3() },
      },
    });
    this.mesh = new Mesh(new PlaneGeometry(1, 1), material);
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.renderOrder = 1;
  }

  /** Lays the water over `relief` (a `width` x `height` board). */
  build(relief: Relief, width: number, height: number): void {
    this.heights?.dispose();
    this.shore?.dispose();
    // Half floats: filtered smoothly on every WebGL 2 device (full floats are not, on many phones).
    const half = new Uint16Array(relief.heights.length);
    for (let i = 0; i < half.length; i++) half[i] = DataUtils.toHalfFloat(relief.heights[i]!);
    const t = new DataTexture(half, relief.cols, relief.rows, RedFormat, HalfFloatType);
    t.magFilter = LinearFilter;
    t.minFilter = LinearFilter;
    t.needsUpdate = true;
    this.heights = t;
    const shore = new DataTexture(relief.shore, width * TILE_PX, height * TILE_PX, RedFormat);
    shore.magFilter = NearestFilter;
    shore.minFilter = NearestFilter;
    shore.needsUpdate = true;
    this.shore = shore;
    const u = this.mesh.material.uniforms;
    u['uHeights']!.value = t;
    u['uShore']!.value = shore;
    (u['uGrid']!.value as Vector2).set(relief.cols, relief.rows);
    this.mesh.scale.set(width, height, 1);
    this.mesh.position.set(width / 2, WATER_LEVEL, height / 2);
  }

  /** A ship's hull at ground point (x, z) tiles, `half` its half length (0: none), for an open sea's rings. */
  hull(x: number, z: number, half: number): void {
    (this.mesh.material.uniforms['uHull']!.value as Vector3).set(x, z, half);
  }

  step(dt: number, weather: Weather): void {
    const u = this.mesh.material.uniforms;
    u['uTime']!.value += dt / 1000;
    (u['uSky']!.value as Color).setHex(SKIES[weather]);
  }

  dispose(): void {
    this.heights?.dispose();
    this.shore?.dispose();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
