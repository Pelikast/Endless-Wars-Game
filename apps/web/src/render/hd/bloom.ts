import { Filter, GlProgram } from 'pixi.js';
import { HD_EFFECTS } from './effects.js';
import { FILTER_VERTEX, SPIRAL } from './filter-vertex.js';

/**
 * HD: a light bloom on what shines on the board (explosions, shots, CO powers): the bright parts
 * of the layer of tile effects, blurred, are added around them. One pass over that layer only
 * (its bounds, padded by the glow's reach), so a board without effects costs nothing. The
 * battle screen (a 2D canvas) gets the same glow from `paintGlow`.
 */

/** Brightness (of the brightest channel) from which a pixel glows, the glow's strength and reach in device pixels. */
const THRESHOLD = 0.55;
const STRENGTH = 0.9;
const TAPS = 16;

const fragment = `
in vec2 vTextureCoord;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform vec4 uInputPixel;
uniform vec4 uInputClamp;
uniform float uThreshold;
uniform float uStrength;
uniform float uRadius;
${SPIRAL}
void main(void)
{
    vec4 here = texture(uTexture, vTextureCoord);
    vec3 glow = vec3(0.0);
    for (int i = 0; i < ${TAPS}; i++) {
        vec2 at = vTextureCoord + spiral(i, ${TAPS}.0) * uRadius * uInputPixel.zw;
        vec4 c = texture(uTexture, clamp(at, uInputClamp.xy, uInputClamp.zw));
        // Premultiplied: back to the colour to judge its brightness.
        vec3 rgb = c.a > 0.0 ? c.rgb / c.a : vec3(0.0);
        float bright = smoothstep(uThreshold, 1.0, max(rgb.r, max(rgb.g, rgb.b)));
        glow += rgb * bright * c.a;
    }
    glow *= uStrength / ${TAPS}.0;
    vec3 rgb = here.rgb + glow * (1.0 - here.a * 0.5);
    float a = max(here.a, clamp(max(glow.r, max(glow.g, glow.b)), 0.0, 1.0));
    finalColor = vec4(min(rgb, vec3(a)), a);
}
`;

/** The filter, its glow reaching `radius` device pixels (padding: the glow is not cut at the layer's edge). */
export function bloomFilter(radius: number): Filter {
  return new Filter({
    glProgram: GlProgram.from({ vertex: FILTER_VERTEX, fragment, name: 'bloom' }),
    resources: { bloomUniforms: { uThreshold: { value: THRESHOLD, type: 'f32' }, uStrength: { value: STRENGTH, type: 'f32' }, uRadius: { value: radius, type: 'f32' } } },
    padding: radius,
  });
}

/** Share of a shining picture added again, blurred, around it on the battle screen. */
const CANVAS_GLOW = 0.5;

/**
 * `draw` paints a shining picture (an explosion, a shot) on the battle screen; in HD (`k`: canvas
 * pixels per game pixel) it is painted a second time, blurred and added, as a glow.
 */
export function paintGlow(ctx: CanvasRenderingContext2D, k: number, draw: () => void): void {
  draw();
  if (k <= 1 || !HD_EFFECTS.bloom || !('filter' in ctx)) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha *= CANVAS_GLOW;
  ctx.filter = `blur(${1.5 * k}px)`;
  draw();
  ctx.restore();
}
