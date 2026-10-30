import { Filter, GlProgram } from 'pixi.js';
import { FILTER_VERTEX, SPIRAL } from './filter-vertex.js';

/**
 * HD: tilt-shift, the miniature look of a photograph taken with a tilted lens: the band across the
 * middle of the view stays sharp, the blur grows softly toward the top and the bottom. One pass
 * over the board (`filterArea`: the view), sampling a disc whose radius grows with the distance
 * from the band; the middle band only reads its own pixel.
 */

/** Half the height of the sharp band, as a share of the view's height. */
const BAND = 0.2;

const fragment = (taps: number) => `
in vec2 vTextureCoord;
in float vViewY;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform vec4 uInputPixel;
uniform vec4 uInputClamp;
uniform float uBand;
uniform float uRadius;
${SPIRAL}
void main(void)
{
    vec4 here = texture(uTexture, vTextureCoord);
    float edge = clamp((abs(vViewY - 0.5) - uBand) / (0.5 - uBand), 0.0, 1.0);
    float r = edge * edge * uRadius;
    if (r < 0.75) {
        finalColor = here;
        return;
    }
    vec4 sum = here;
    for (int i = 0; i < ${taps}; i++) {
        vec2 at = vTextureCoord + spiral(i, ${taps}.0) * r * uInputPixel.zw;
        sum += texture(uTexture, clamp(at, uInputClamp.xy, uInputClamp.zw));
    }
    finalColor = sum / ${taps + 1}.0;
}
`;

/** True when a board from `top` to `bottom` (shares of the view's height) lies wholly in the sharp band. */
export const tiltShiftIdle = (top: number, bottom: number): boolean => top >= 0.5 - BAND && bottom <= 0.5 + BAND;

/** The filter: `radius` the blur at the very top and bottom in device pixels, `taps` the samples (fewer on small screens). */
export function tiltShiftFilter(radius: number, taps: number): Filter {
  return new Filter({
    glProgram: GlProgram.from({ vertex: FILTER_VERTEX, fragment: fragment(taps), name: `tilt-shift-${taps}` }),
    resources: { tiltUniforms: { uBand: { value: BAND, type: 'f32' }, uRadius: { value: radius, type: 'f32' } } },
  });
}
