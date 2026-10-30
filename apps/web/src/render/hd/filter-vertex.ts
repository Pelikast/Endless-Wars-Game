/**
 * The vertex shader of our HD filters: Pixi's standard filter quad (its `uOutputFrame`,
 * `uOutputTexture` and `uInputSize` uniforms), plus `vViewY`, the height in the filtered area
 * from 0 at its top to 1 at its bottom. Filters that need it cover the whole view (`filterArea`).
 */
export const FILTER_VERTEX = `
in vec2 aPosition;
out vec2 vTextureCoord;
out float vViewY;

uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec4 uOutputTexture;

void main(void)
{
    vec2 position = aPosition * uOutputFrame.zw + uOutputFrame.xy;
    position.x = position.x * (2.0 / uOutputTexture.x) - 1.0;
    position.y = position.y * (2.0 * uOutputTexture.z / uOutputTexture.y) - uOutputTexture.z;
    gl_Position = vec4(position, 0.0, 1.0);
    vTextureCoord = aPosition * (uOutputFrame.zw * uInputSize.zw);
    vViewY = aPosition.y;
}
`;

/**
 * GLSL: `n` points spread evenly over a disc of radius 1 (a golden-angle spiral), point `i` of
 * them; the blur of our filters samples there.
 */
export const SPIRAL = `
vec2 spiral(int i, float n)
{
    float a = float(i) * 2.39996323;
    return vec2(cos(a), sin(a)) * sqrt((float(i) + 0.5) / n);
}
`;
