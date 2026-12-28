/**
 * Cloud silhouette mask for a composited offscreen (BMS glass + tint).
 * Multiplies the child FBO by a metaball cloud alpha so one blur surface
 * reads as a single cloud, not a rectangle or stacked discs.
 * Shell 51: ShaderEffect.new_with_snippet; samples cogl_sampler0.
 */

import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';

export const CLOUD_ICON_SLOTS = 12;

const CLOUD_DECL = `
uniform float width;
uniform float height;
uniform float cu0;
uniform float cv0;
uniform float cdu;
uniform float cdv;
uniform float seed;
uniform float opacity;
uniform float icon_r;
uniform float n_icons;
uniform float iu0; uniform float iv0;
uniform float iu1; uniform float iv1;
uniform float iu2; uniform float iv2;
uniform float iu3; uniform float iv3;
uniform float iu4; uniform float iv4;
uniform float iu5; uniform float iv5;
uniform float iu6; uniform float iv6;
uniform float iu7; uniform float iv7;
uniform float iu8; uniform float iv8;
uniform float iu9; uniform float iv9;
uniform float iu10; uniform float iv10;
uniform float iu11; uniform float iv11;

float sdCircle(vec2 p, vec2 c, float r) {
  return length(p - c) - r;
}

float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

float iconBlob(vec2 p, float u, float v, float r, float on) {
  vec2 c = mix(vec2(12.0, 12.0), vec2(u, v), on);
  return sdCircle(p, c, r);
}

float baseCloud(vec2 p, float s) {
  float k = 0.11;
  float d = sdCircle(p, vec2(0.50 + s * 0.008, 0.60), 0.32);
  d = smin(d, sdCircle(p, vec2(0.27 - s * 0.01, 0.58), 0.26), k);
  d = smin(d, sdCircle(p, vec2(0.73 + s * 0.01, 0.58), 0.26), k);
  d = smin(d, sdCircle(p, vec2(0.38, 0.42), 0.23), k);
  d = smin(d, sdCircle(p, vec2(0.62, 0.40), 0.25), k);
  d = smin(d, sdCircle(p, vec2(0.50, 0.32), 0.19), 0.09);
  d = smin(d, sdCircle(p, vec2(0.50, 0.70), 0.28), k);
  return d;
}
`;

const CLOUD_BODY = `
vec2 paintUv = cogl_tex_coord_in[0].st;
vec2 uv = (paintUv - vec2(cu0, cv0)) / max(vec2(cdu, cdv), vec2(1e-4));

float s = fract(seed * 0.0013) * 2.0 - 1.0;
float d = baseCloud(uv, s);

float r = max(icon_r, 0.08);
float ni = floor(n_icons + 0.5);
d = smin(d, iconBlob(uv, iu0,  iv0,  r, step(0.5, ni)), 0.10);
d = smin(d, iconBlob(uv, iu1,  iv1,  r, step(1.5, ni)), 0.10);
d = smin(d, iconBlob(uv, iu2,  iv2,  r, step(2.5, ni)), 0.10);
d = smin(d, iconBlob(uv, iu3,  iv3,  r, step(3.5, ni)), 0.10);
d = smin(d, iconBlob(uv, iu4,  iv4,  r, step(4.5, ni)), 0.10);
d = smin(d, iconBlob(uv, iu5,  iv5,  r, step(5.5, ni)), 0.10);
d = smin(d, iconBlob(uv, iu6,  iv6,  r, step(6.5, ni)), 0.10);
d = smin(d, iconBlob(uv, iu7,  iv7,  r, step(7.5, ni)), 0.10);
d = smin(d, iconBlob(uv, iu8,  iv8,  r, step(8.5, ni)), 0.10);
d = smin(d, iconBlob(uv, iu9,  iv9,  r, step(9.5, ni)), 0.10);
d = smin(d, iconBlob(uv, iu10, iv10, r, step(10.5, ni)), 0.10);
d = smin(d, iconBlob(uv, iu11, iv11, r, step(11.5, ni)), 0.10);

float contentW = max(width * cdu, 1.0);
float contentH = max(height * cdv, 1.0);
float aa = max(fwidth(d), 1.1 / max(min(contentW, contentH), 1.0));
float fill = 1.0 - smoothstep(-aa, aa, d);
float strokeW = 2.0 / max(min(contentW, contentH), 1.0);
float ring = 1.0 - smoothstep(-aa, aa, d - strokeW);
float stroke = clamp(ring - fill, 0.0, 1.0);
float mask = clamp(fill + stroke, 0.0, 1.0) * opacity;

if (mask <= 0.001) {
  cogl_color_out = vec4(0.0);
} else {
  vec4 tex = texture2D(cogl_sampler0, paintUv);
  // Soft dark edge on top of the (single) BMS glass surface.
  vec3 rgb = mix(tex.rgb, vec3(0.22, 0.22, 0.24), stroke * 0.85);
  float a = tex.a * mask;
  cogl_color_out = vec4(rgb, a) * cogl_color_in;
}
`;

export function createCloudShaderEffect() {
    const state = {failed: false, effect: null};
    try {
        const snippet = Cogl.Snippet.new(
            Cogl.SnippetHook.FRAGMENT, CLOUD_DECL, null);
        snippet.set_replace(CLOUD_BODY);
        state.effect = Clutter.ShaderEffect.new_with_snippet(snippet);
    } catch (e) {
        state.failed = true;
        state.effect = null;
        console.error('GnomeX Dock: folder cloud mask shader failed to build', e);
    }

    function setFloat(name, value) {
        if (!state.effect || state.failed)
            return;
        const v = Number(value);
        if (!Number.isFinite(v))
            return;
        try {
            state.effect.set_uniform_float(name, 1, [v]);
        } catch {
            try {
                state.effect.set_uniform_value(name, v);
            } catch {
                // ignore
            }
        }
    }

    function applyParams(params) {
        if (!state.effect || state.failed)
            return;
        setFloat('width', Math.max(1, params.width));
        setFloat('height', Math.max(1, params.height));
        const content = params.content ?? {u0: 0, v0: 0, du: 1, dv: 1};
        setFloat('cu0', content.u0);
        setFloat('cv0', content.v0);
        setFloat('cdu', Math.max(1e-4, content.du));
        setFloat('cdv', Math.max(1e-4, content.dv));
        setFloat('seed', params.seed ?? 0);
        setFloat('opacity', params.opacity ?? 1.0);
        setFloat('icon_r', params.iconR ?? 0.12);

        const icons = params.icons ?? [];
        const n = Math.min(CLOUD_ICON_SLOTS, icons.length);
        setFloat('n_icons', n);
        for (let i = 0; i < CLOUD_ICON_SLOTS; i++) {
            const icon = i < n ? icons[i] : null;
            setFloat(`iu${i}`, icon?.u ?? 0.5);
            setFloat(`iv${i}`, icon?.v ?? 0.5);
        }
        try {
            state.effect.queue_repaint?.();
        } catch {
            // ignore
        }
    }

    return {
        get effect() {
            return state.effect;
        },
        get failed() {
            return state.failed || !state.effect;
        },
        set failed(v) {
            state.failed = !!v;
        },
        applyParams,
    };
}
