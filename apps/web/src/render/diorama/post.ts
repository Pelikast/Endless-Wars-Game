import { DepthTexture, HalfFloatType, Mesh, OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial, Vector2, WebGLRenderTarget, type Camera, type Texture, type WebGLRenderer } from 'three';

/**
 * The diorama's post-processing, in our own passes (no extra library): a depth of field that
 * keeps a wide band around the middle of the view exactly sharp and blurs softly the far and near
 * edges (a miniature's photograph; none in the tactical view),
 * a light bloom on what glows (explosions, shots, sparks), a vignette, a slightly warm grade, and
 * the games' white flash. The blur is computed at a fraction of the screen's resolution.
 */
const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

/** The scene at a lower resolution, with its blur radius (circle of confusion) in alpha. */
const DOWNSAMPLE = /* glsl */ `
#include <packing>
uniform sampler2D tColour;
uniform sampler2D tDepth;
uniform float uNear;
uniform float uFar;
uniform float uFocus;
uniform float uRange;
uniform float uSpan;
uniform float uStrength;
varying vec2 vUv;
float coc(vec2 uv) {
  float z = -orthographicDepthToViewZ(texture2D(tDepth, uv).x, uNear, uFar);
  return uStrength * clamp((abs(z - uFocus) - uRange) / uSpan, 0.0, 1.0);
}
void main() {
  gl_FragColor = vec4(texture2D(tColour, vUv).rgb, coc(vUv));
}`;

/** A 9-tap blur along `uStep`, weighted by each sample's blur radius (a sharp sprite does not bleed into the blur). */
const BLUR = /* glsl */ `
uniform sampler2D tColour;
uniform vec2 uStep;
uniform float uWeighted;
varying vec2 vUv;
void main() {
  vec4 sum = vec4(0.0);
  float total = 0.0;
  for (int i = -4; i <= 4; i++) {
    vec4 s = texture2D(tColour, vUv + uStep * float(i));
    float w = exp(-float(i * i) / 8.0) * mix(1.0, s.a + 0.02, uWeighted);
    sum += vec4(s.rgb * w, s.a * exp(-float(i * i) / 8.0));
    total += w;
  }
  gl_FragColor = vec4(sum.rgb / total, sum.a / 4.0);
}`;

/** What shines brighter than white (the effects' glow), for the bloom. */
const BRIGHT = /* glsl */ `
uniform sampler2D tColour;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(tColour, vUv).rgb;
  float l = max(c.r, max(c.g, c.b));
  gl_FragColor = vec4(c * smoothstep(1.02, 1.5, l), 1.0);
}`;

const COMPOSITE = /* glsl */ `
#include <packing>
uniform sampler2D tSharp;
uniform sampler2D tBlur;
uniform sampler2D tBloom;
uniform sampler2D tDepth;
uniform float uNear;
uniform float uFar;
uniform float uFocus;
uniform float uRange;
uniform float uSpan;
uniform float uFlash;
uniform float uAspect;
uniform float uStrength;
varying vec2 vUv;
void main() {
  vec3 sharp = texture2D(tSharp, vUv).rgb;
  float z = -orthographicDepthToViewZ(texture2D(tDepth, vUv).x, uNear, uFar);
  float coc = uStrength * clamp((abs(z - uFocus) - uRange) / uSpan, 0.0, 1.0);
  vec3 c = mix(sharp, texture2D(tBlur, vUv).rgb, smoothstep(0.0, 1.0, coc));
  c += texture2D(tBloom, vUv).rgb * 0.9;
  c *= vec3(1.05, 1.0, 0.93);
  vec2 d = (vUv - 0.5) * vec2(uAspect, 1.0);
  c *= mix(0.6, 1.0, smoothstep(0.95, 0.35, length(d)));
  c = mix(c, vec3(1.0), uFlash);
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`;

/** Where the view is sharp: depth (tiles from the camera) of the focus, the sharp band either side, the depth over which the blur grows, its strength (0: none). */
export interface Focus {
  depth: number;
  range: number;
  span: number;
  strength: number;
}

const target = (w: number, h: number, depth = false) =>
  new WebGLRenderTarget(Math.max(1, w), Math.max(1, h), { type: HalfFloatType, ...(depth ? { depthTexture: new DepthTexture(w, h) } : {}) });

export class Post {
  private readonly quad = new Mesh(new PlaneGeometry(2, 2));
  private readonly quadScene = new Scene();
  private readonly quadCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly materials = {
    downsample: pass(DOWNSAMPLE, ['tColour', 'tDepth', 'uNear', 'uFar', 'uFocus', 'uRange', 'uSpan', 'uStrength']),
    blur: pass(BLUR, ['tColour', 'uStep', 'uWeighted']),
    bright: pass(BRIGHT, ['tColour']),
    composite: pass(COMPOSITE, ['tSharp', 'tBlur', 'tBloom', 'tDepth', 'uNear', 'uFar', 'uFocus', 'uRange', 'uSpan', 'uFlash', 'uAspect', 'uStrength']),
  };
  /** The passes that read the depth (to know how blurred each pixel is). */
  private readonly lensed = [this.materials.downsample, this.materials.composite];
  private scene = target(1, 1, true);
  private blur: [WebGLRenderTarget, WebGLRenderTarget] = [target(1, 1), target(1, 1)];
  private bloom: [WebGLRenderTarget, WebGLRenderTarget] = [target(1, 1), target(1, 1)];

  constructor(private readonly blurScale: number) {
    this.materials.blur.uniforms['uStep']!.value = new Vector2();
    this.quadScene.add(this.quad);
    this.quad.frustumCulled = false;
  }

  /** Sizes the targets for a drawing buffer of `w` x `h` pixels. */
  resize(w: number, h: number): void {
    if (this.scene.width === w && this.scene.height === h) return;
    this.scene.dispose();
    this.scene.depthTexture?.dispose();
    this.scene = target(w, h, true);
    const bw = Math.round(w * this.blurScale);
    const bh = Math.round(h * this.blurScale);
    for (const t of [...this.blur, ...this.bloom]) t.dispose();
    this.blur = [target(bw, bh), target(bw, bh)];
    this.bloom = [target(w >> 2, h >> 2), target(w >> 2, h >> 2)];
  }

  /** Draws `scene` through the passes, sharp around `focus`; `flash`: 0 to 1. */
  render(renderer: WebGLRenderer, scene: Scene, camera: Camera & { near: number; far: number }, focus: Focus, flash: number): void {
    const { downsample, blur, bright, composite } = this.materials;
    const [b0, b1] = this.blur;
    const [g0, g1] = this.bloom;
    renderer.setRenderTarget(this.scene);
    renderer.render(scene, camera);
    for (const m of this.lensed) {
      set(m, 'tDepth', this.scene.depthTexture);
      set(m, 'uNear', camera.near);
      set(m, 'uFar', camera.far);
      set(m, 'uFocus', focus.depth);
      set(m, 'uRange', focus.range);
      set(m, 'uSpan', focus.span);
      set(m, 'uStrength', focus.strength);
    }
    set(downsample, 'tColour', this.scene.texture);
    this.draw(renderer, downsample, b0);
    this.blurTwice(renderer, blur, b0, b1, 1.6, 1);
    set(bright, 'tColour', this.scene.texture);
    this.draw(renderer, bright, g0);
    this.blurTwice(renderer, blur, g0, g1, 1.5, 0);
    set(composite, 'tSharp', this.scene.texture);
    set(composite, 'tBlur', b0.texture);
    set(composite, 'tBloom', g0.texture);
    set(composite, 'uFlash', flash);
    set(composite, 'uAspect', this.scene.width / this.scene.height);
    this.draw(renderer, composite, null);
  }

  /** Blurs `a` across then down (through `b`), back into `a`; `weighted`: by each sample's blur radius. */
  private blurTwice(renderer: WebGLRenderer, blur: ShaderMaterial, a: WebGLRenderTarget, b: WebGLRenderTarget, reach: number, weighted: number): void {
    const step = blur.uniforms['uStep']!.value as Vector2;
    set(blur, 'uWeighted', weighted);
    set(blur, 'tColour', a.texture);
    step.set(reach / a.width, 0);
    this.draw(renderer, blur, b);
    set(blur, 'tColour', b.texture);
    step.set(0, reach / a.height);
    this.draw(renderer, blur, a);
  }

  private draw(renderer: WebGLRenderer, material: ShaderMaterial, out: WebGLRenderTarget | null): void {
    this.quad.material = material;
    renderer.setRenderTarget(out);
    renderer.render(this.quadScene, this.quadCamera);
  }

  dispose(): void {
    for (const t of [this.scene, ...this.blur, ...this.bloom]) t.dispose();
    this.scene.depthTexture?.dispose();
    for (const m of Object.values(this.materials)) m.dispose();
    this.quad.geometry.dispose();
  }
}

function set(m: ShaderMaterial, name: string, value: number | Texture | null): void {
  m.uniforms[name]!.value = value;
}

function pass(fragmentShader: string, names: string[]): ShaderMaterial {
  return new ShaderMaterial({ vertexShader: VERTEX, fragmentShader, uniforms: Object.fromEntries(names.map((n) => [n, { value: null }])), depthTest: false, depthWrite: false });
}
