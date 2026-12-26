import { GreaterDepth, MeshBasicMaterial, Vector2, type Vector3, type Material, type Texture, type WebGLProgramParametersWithUniforms } from 'three';

/**
 * Drawings that face the camera whole (units, effects, figures), as the games draw them to be
 * seen from the front: a panel turned exactly like the camera (not only about the vertical, which
 * squashed them by the tilt), its bottom-left corner on a whole pixel of the screen so every pixel
 * of the drawing covers the same number of screen pixels, and its whole picture at the depth of
 * its foot raised by `raise` tiles: a drawing then shows in front of the scenery of its own tile
 * and of those behind it, and behind what really stands in front of its foot, like the flat
 * board's painter's order, without cutting into a mountain. Its shadow is cast by the panel
 * standing upright at its place (the shadow pass ignores this).
 *
 * A panel may instead hang from a foot (`Foot`): it is drawn `offset` across and up the screen from
 * that point, which takes the whole pixel and the depth. Panels given the same foot then have the
 * very same depth, to the bit, so their draw order alone says which shows, and they never move a
 * pixel against each other.
 */

/** Where a panel hangs from: a point of the world (tiles), and the panel's bottom middle from it, in tiles across and up the screen. */
export interface Foot {
  foot: { value: Vector3 };
  offset: { value: Vector2 };
}

/** The drawing buffer's size in pixels, shared by every panel (set on resize). */
const viewport = { value: new Vector2(1, 1) };

export function setViewport(width: number, height: number): void {
  viewport.value.set(width, height);
}

/** An ordered dither (4 x 4 Bayer matrix) in screen pixels, 0 to 1: see-through as whole pixels, without sorting. */
export const BAYER = /* glsl */ `
float bayer2(vec2 a) { a = floor(a); return fract(dot(a, vec2(0.5, a.y * 0.75))); }
float bayer4(vec2 a) { return bayer2(0.5 * a) * 0.25 + bayer2(a); }`;

const PANEL = /* glsl */ `
#ifdef USE_INSTANCING
mat4 panelMatrix = modelMatrix * instanceMatrix;
#else
mat4 panelMatrix = modelMatrix;
#endif
vec2 panelSize = vec2(panelMatrix[0][0], panelMatrix[1][1]);
#ifdef PANEL_FOOT
vec4 anchorView = viewMatrix * vec4(uFoot, 1.0);
vec2 panelOffset = uOffset;
vec4 snapView = anchorView;
#else
vec4 anchorView = viewMatrix * panelMatrix * vec4(0.0, 0.0, 0.0, 1.0);
vec2 panelOffset = vec2(0.0);
vec4 snapView = anchorView + vec4(-0.5 * abs(panelSize.x), 0.0, 0.0, 0.0);
#endif
vec4 mvPosition = anchorView + vec4(panelOffset + transformed.xy * panelSize, 0.0, 0.0);
gl_Position = projectionMatrix * mvPosition;
vec4 snapped = projectionMatrix * snapView;
vec2 snappedPx = (snapped.xy / snapped.w * 0.5 + 0.5) * uViewport;
gl_Position.xy += (floor(snappedPx + 0.5) - snappedPx) / uViewport * 2.0 * gl_Position.w;
vec4 raised = projectionMatrix * (anchorView + viewMatrix * vec4(0.0, uRaise, 0.0, 0.0));
gl_Position.z = raised.z / raised.w * gl_Position.w;`;

/** No change to the fragment shader. */
const noFragment = (): void => {};

/**
 * Makes `material` draw its mesh (a 1 x 1 panel standing on its bottom middle, scaled, never
 * turned; or instances of it) as camera-facing panels; `raise` may be a uniform the caller
 * changes (a battle's picture drawn below its foot takes its depth from its foot), or `'each'`:
 * each instance's own, from its `aRaise` attribute. `foot`: the panel hangs from it (`Foot`)
 * instead of standing where its mesh is.
 */
export function billboard<M extends Material>(material: M, raise: number | { value: number } | 'each', fragment: (shader: WebGLProgramParametersWithUniforms) => void = noFragment, foot?: Foot): M {
  material.onBeforeCompile = (shader) => {
    shader.uniforms['uViewport'] = viewport;
    if (raise !== 'each') shader.uniforms['uRaise'] = typeof raise === 'number' ? { value: raise } : raise;
    const declared = raise === 'each' ? 'attribute float aRaise;\n#define uRaise aRaise' : 'uniform float uRaise;';
    if (foot) Object.assign(shader.uniforms, { uFoot: foot.foot, uOffset: foot.offset });
    const hung = foot ? '#define PANEL_FOOT\nuniform vec3 uFoot;\nuniform vec2 uOffset;\n' : '';
    shader.vertexShader = `uniform vec2 uViewport;\n${hung}${declared}\n${shader.vertexShader.replace('#include <project_vertex>', PANEL)}`;
    fragment(shader);
  };
  material.customProgramCacheKey = () => `billboard${material.type}${raise === 'each' ? 'e' : ''}${fragment === noFragment ? '' : 'x'}${foot ? 'f' : ''}`;
  return material;
}

/**
 * The silhouette of a unit where the scenery hides it: its shape in a pale dither, drawn only
 * where something stands in front (the depth test inverted), before the units themselves.
 */
export function silhouetteMaterial(map: Texture | null, raise: number): MeshBasicMaterial {
  const m = new MeshBasicMaterial({ color: 0xe8f0ff, map, alphaTest: 0.5, depthFunc: GreaterDepth, depthWrite: false });
  return billboard(m, raise, (shader) => {
    shader.fragmentShader = `${BAYER}\n${shader.fragmentShader.replace('#include <alphatest_fragment>', '#include <alphatest_fragment>\nif (bayer4(gl_FragCoord.xy) < 0.5) discard;')}`;
  });
}
