/**
 * Mavericks-style angled glass shelf (GPU).
 * Shell 51: Clutter.ShaderEffect.new_with_snippet + Cogl.Snippet (FRAGMENT).
 * Trapezoid floor with 45° sides + thin front lip. Samples cogl_sampler0.
 */

import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';

/** @param {'light'|'dark'} variant */
export function shelfParams(variant, opacity = 0.72, cornerRadius = 18) {
    const light = variant === 'light';
    return {
        opacity: Math.min(1, Math.max(0.35, opacity)),
        cornerRadius: Math.max(0, cornerRadius),
        tint: light
            ? [0.88, 0.90, 0.94]
            : [0.16, 0.17, 0.20],
        tintStrength: light ? 0.48 : 0.62,
        specular: light ? 0.62 : 0.38,
        refraction: light ? 0.022 : 0.016,
        lipBright: light ? 0.28 : 0.20,
        edge: light
            ? [1.0, 1.0, 1.0, 0.65]
            : [0.95, 0.97, 1.0, 0.35],
    };
}

const SHELF_DECL = `
uniform float opacity;
uniform float corner_radius;
uniform float width;
uniform float height;
uniform float tint_r;
uniform float tint_g;
uniform float tint_b;
uniform float tint_strength;
uniform float specular;
uniform float refraction;
uniform float inset_back;
uniform float lip_frac;
uniform float lip_bright;
uniform float icon_bottom;
uniform float edge_r;
uniform float edge_g;
uniform float edge_b;
uniform float edge_a;

float sdTrapezoidFloor(vec2 uv, float y0, float y1, float inset0) {
  // y0 = back (near icons), y1 = front (near lip). 45°: inset shrinks linearly.
  float t = clamp((uv.y - y0) / max(y1 - y0, 1e-4), 0.0, 1.0);
  float inset = mix(inset0, 0.0, t);
  float left = inset;
  float right = 1.0 - inset;
  float dx = max(left - uv.x, uv.x - right);
  float dy = max(y0 - uv.y, uv.y - y1);
  return length(max(vec2(dx, dy), 0.0)) + min(max(dx, dy), 0.0);
}
`;

const SHELF_BODY = `
vec2 uv = cogl_tex_coord_in[0].st;
float lipTop = 1.0 - clamp(lip_frac, 0.02, 0.35);
float yBack = clamp(icon_bottom, 0.02, lipTop - 0.01);
float inset0 = clamp(inset_back, 0.0, 0.45);

float floorD = sdTrapezoidFloor(uv, yBack, lipTop, inset0);
float lipRad = min(corner_radius, min(width, height * lip_frac)) / max(width, 1.0);
// Lip follows the front of the floor (full width, slight end round).
vec2 lipHalf = vec2(0.5 - lipRad * 0.1, (1.0 - lipTop) * 0.5);
vec2 lipC = vec2(0.5, (lipTop + 1.0) * 0.5);
vec2 lipQ = abs(uv - lipC) - lipHalf + vec2(lipRad);
float lipD = min(max(lipQ.x, lipQ.y), 0.0) + length(max(lipQ, 0.0)) - lipRad;

float d = min(floorD, lipD);
float aa = max(fwidth(d), 0.75 / max(height, 1.0));
float mask = 1.0 - smoothstep(-aa, aa, d);
if (mask <= 0.001) {
  cogl_color_out = vec4(0.0);
} else {
  float onLip = 1.0 - smoothstep(-aa, aa, lipD);
  float onFloor = (1.0 - smoothstep(-aa, aa, floorD)) * (1.0 - onLip);

  float floorT = clamp((uv.y - yBack) / max(lipTop - yBack, 1e-4), 0.0, 1.0);
  float bend = (1.0 - floorT) * (1.0 - floorT);
  vec2 offset = vec2(
    (uv.x - 0.5) * refraction * bend * 2.5,
    -refraction * (0.25 + bend * 0.9)
  );
  vec2 sampleUv = clamp(uv + offset * onFloor, vec2(0.001), vec2(0.999));
  vec4 back = texture2D(cogl_sampler0, sampleUv);

  vec3 tint = vec3(tint_r, tint_g, tint_b);
  vec3 floorCol = mix(back.rgb, tint, tint_strength);
  floorCol = mix(tint, floorCol, clamp(back.a + 0.4, 0.0, 1.0));
  floorCol *= mix(0.78, 1.08, floorT);
  float sheen = pow(clamp(1.0 - abs(floorT - 0.35) * 2.2, 0.0, 1.0), 2.0) * specular;
  floorCol += vec3(sheen);

  float lipV = clamp((uv.y - lipTop) / max(1.0 - lipTop, 1e-4), 0.0, 1.0);
  vec3 lipCol = tint * (1.0 + lip_bright * (1.0 - lipV * 0.65));
  lipCol = mix(lipCol, back.rgb, 0.18 * (1.0 - tint_strength));
  lipCol += vec3(specular * 0.35 * (1.0 - lipV));

  vec3 rgb = mix(floorCol, lipCol, onLip);

  float seam = smoothstep(0.02, 0.0, abs(uv.y - lipTop)) * (onFloor + onLip);
  rgb = mix(rgb, vec3(edge_r, edge_g, edge_b), seam * edge_a * 0.55);

  float backEdge = smoothstep(0.025, 0.0, abs(uv.y - yBack)) * onFloor;
  rgb = mix(rgb, vec3(edge_r, edge_g, edge_b), backEdge * edge_a * 0.4);

  float alpha = opacity * mask;
  alpha *= mix(0.88, 1.0, onLip);
  cogl_color_out = vec4(rgb, alpha) * cogl_color_in;
}
`;

/**
 * @returns {{effect: Clutter.ShaderEffect|null, failed: boolean, applyParams: Function}}
 */
export function createShelfGlassEffect() {
    let failed = false;
    let effect = null;
    try {
        const snippet = Cogl.Snippet.new(
            Cogl.SnippetHook.FRAGMENT, SHELF_DECL, null);
        snippet.set_replace(SHELF_BODY);
        effect = Clutter.ShaderEffect.new_with_snippet(snippet);
    } catch (e) {
        failed = true;
        effect = null;
        console.error('GnomeX Dock: shelf glass shader failed to build', e);
    }

    function setFloat(name, value) {
        if (!effect || failed)
            return;
        const v = Number(value);
        if (!Number.isFinite(v))
            return;
        try {
            effect.set_uniform_float(name, 1, [v]);
        } catch {
            try {
                effect.set_uniform_value(name, v);
            } catch {
                // uniform missing on this build
            }
        }
    }

    /**
     * @param {ReturnType<typeof shelfParams>} params
     * @param {{width:number,height:number}} size
     * @param {{iconBottomFrac?: number, lipFrac?: number, insetBack?: number}} [layout]
     */
    function applyParams(params, size, layout = {}) {
        if (!effect || failed)
            return;
        const w = Math.max(1, size.width);
        const h = Math.max(1, size.height);
        const lipFrac = Number.isFinite(layout.lipFrac)
            ? layout.lipFrac
            : Math.min(0.2, Math.max(0.04, 6 / h));
        const iconBottom = Number.isFinite(layout.iconBottomFrac)
            ? layout.iconBottomFrac
            : Math.max(0.15, 1 - lipFrac * 3);
        // 45° sides: horizontal inset at the back equals floor depth in px.
        const floorDepthPx = Math.max(1, (1 - lipFrac - iconBottom) * h);
        const insetBack = Number.isFinite(layout.insetBack)
            ? layout.insetBack
            : Math.min(0.45, floorDepthPx / w);

        setFloat('opacity', params.opacity);
        setFloat('corner_radius', params.cornerRadius);
        setFloat('width', w);
        setFloat('height', h);
        setFloat('tint_r', params.tint[0]);
        setFloat('tint_g', params.tint[1]);
        setFloat('tint_b', params.tint[2]);
        setFloat('tint_strength', params.tintStrength);
        setFloat('specular', params.specular);
        setFloat('refraction', params.refraction);
        setFloat('inset_back', insetBack);
        setFloat('lip_frac', lipFrac);
        setFloat('lip_bright', params.lipBright);
        setFloat('icon_bottom', iconBottom);
        setFloat('edge_r', params.edge[0]);
        setFloat('edge_g', params.edge[1]);
        setFloat('edge_b', params.edge[2]);
        setFloat('edge_a', params.edge[3]);
        try {
            effect.queue_repaint?.();
        } catch {
            // ignore
        }
    }

    return {
        effect,
        get failed() {
            return failed || !effect;
        },
        applyParams,
    };
}
