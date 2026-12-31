import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GObject from 'gi://GObject';
import {rgb} from '../../appearance.js';

// Work in logical pixels, not normalized distances: a one-pixel glint on
// the long edge must also be one pixel on the bevel of a very wide dock.
const DECLARATIONS = `
uniform float shelf_width;
uniform float back_y;
uniform float mirror_y;
uniform vec4 screen_rect;
uniform float front_y;
uniform float lip_height;
uniform float side_inset;
uniform float end_radius;
uniform vec3 rear_color;
uniform vec3 front_color;
uniform vec3 lip_color;
uniform float screen_fraction;
uniform float perspective_gain;
uniform float softness;
uniform float mirror_gain;
uniform float edge_gain;
uniform float contact_gain;
uniform float density;
`;

const FRAGMENT = `
vec2 uv = cogl_tex_coord_in[0].st;
vec2 size = vec2(shelf_width, front_y + lip_height);
vec2 p = uv * size;
float depth = front_y - back_y;
float t = clamp((p.y - back_y) / depth, 0.0, 1.0);
float side = min(p.x, size.x - p.x);
float slope = side_inset / depth;
float bevel = (side - side_inset * (1.0 - t)) * inversesqrt(1.0 + slope * slope);
float edge = min(p.y - back_y, bevel);
float aa = max(0.25, 0.55 * fwidth(p.y));
float face = smoothstep(-aa, aa, p.y - front_y);
vec2 corner = max(vec2(end_radius - side, p.y - size.y + end_radius), vec2(0.0));
float rim = min(side, end_radius - length(corner));
float mask = smoothstep(-aa, aa, min(edge, rim));
if (mask <= 0.0) {
    cogl_color_out = vec4(0.0);
} else {
    // The rear edge sees the nearest row above the shelf. Towards the
    // front, look progressively further up the same column of the desktop.
    float distanceUp = mix(t, t * t, perspective_gain);
    vec2 screen = vec2(uv.x, 1.0 - distanceUp * screen_fraction);
    vec2 spread = vec2((0.65 + t * 1.35) / size.x, 0.65 * screen_fraction / depth) * softness;
    vec2 rayUV = screen_rect.xy + clamp(screen, spread, 1.0 - spread) * screen_rect.zw;
    vec2 roughness = spread * screen_rect.zw;
    vec3 reflection = texture2D(cogl_sampler1, rayUV).rgb * 0.50;
    reflection += texture2D(cogl_sampler1, rayUV + roughness).rgb * 0.25;
    reflection += texture2D(cogl_sampler1, rayUV - roughness).rgb * 0.25;

    vec3 plate = mix(rear_color, front_color, smoothstep(0.0, 1.14, t));
    plate += 0.12 * (1.0 - smoothstep(0.0, 0.40, t));
    // Opacity controls the silver/smoke coating, not transmission of
    // unrelated pixels underneath the dock. Only the silhouette is masked.
    float coating = screen_rect.z > 0.0 ? density * mix(0.94, 0.65, t) : 1.0;
    vec4 color = vec4(mix(reflection, plate, coating), 1.0);

    float h = p.y - mirror_y;
    float span = front_y - mirror_y;
    // A narrow contact shadow follows the actual silhouette, not the slot.
    float contact = 1.0 - smoothstep(0.0, span * 0.40, abs(h + 0.6));
    if (contact > 0.0) {
        vec2 foot = vec2(uv.x, (mirror_y - span * 0.30) / size.y);
        vec2 spread = vec2(span * 0.22 / size.x, 0.0);
        float coverage = texture2D(cogl_sampler0, foot).a * 0.50
                       + texture2D(cogl_sampler0, foot + spread).a * 0.25
                       + texture2D(cogl_sampler0, foot - spread).a * 0.25;
        color = mix(color, vec4(0.01, 0.015, 0.02, 1.0), contact_gain * coverage * contact);
    }

    // Project a ray back onto the upright icon row. The reflected distance
    // grows faster towards the viewer. Sample premultiplied RGBA so holes
    // stay transparent and the blurred perimeter doesn't acquire a black rim.
    float v = clamp(h / span, 0.0, 1.0);
    if (h > -aa && p.y < front_y + aa) {
        vec2 ray = vec2(uv.x, (mirror_y - h * (1.38 + 0.48 * v)) / size.y);
        vec2 blur = vec2(0.36 + v * v * span * 0.14) * softness / size;
        vec4 reflected = texture2D(cogl_sampler0, ray) * 0.40;
        reflected += texture2D(cogl_sampler0, ray + blur) * 0.15;
        reflected += texture2D(cogl_sampler0, ray - blur) * 0.15;
        reflected += texture2D(cogl_sampler0, ray + vec2(blur.x, -blur.y)) * 0.15;
        reflected += texture2D(cogl_sampler0, ray + vec2(-blur.x, blur.y)) * 0.15;
        float fresnel = mirror_gain * (0.55 + 0.45 * density);
        reflected *= fresnel * smoothstep(-aa, aa, h) * (1.0 - smoothstep(0.06, 1.02, v));
        color = reflected + color * (1.0 - reflected.a);
    }

    // A polished sloping edge, a fine white arris and a darker cut face.
    float glint = 1.0 - smoothstep(0.0, 1.1, abs(edge - 1.15));
    color = mix(color, vec4(0.04, 0.06, 0.09, 1.0), 0.28 * (1.0 - smoothstep(0.0, 0.9, edge)));
    color = mix(color, vec4(0.93, 0.97, 1.0, 1.0), glint * edge_gain);
    float cut = clamp((p.y - front_y) / lip_height, 0.0, 1.0);
    // Keep the cut face shaded at zero, but drive both polished edges
    // with the same highlight control as the sides and rear.
    vec3 lip = lip_color * (1.0 - 0.62 * cut);
    lip += edge_gain * (lip_color * 0.35 * (1.0 - cut) + vec3(0.38 * smoothstep(0.58, 0.96, cut)));
    color = mix(color, vec4(lip, 1.0), face);
    float seam = 1.0 - smoothstep(0.22, 1.15, abs(p.y - front_y + 0.45));
    color = mix(color, vec4(0.94, 0.98, 1.0, 1.0), seam * edge_gain);
    cogl_color_out = color * mask * cogl_color_in;
}
`;

const ShelfShader = GObject.registerClass({
    GTypeName: 'GnomeXShelfShader',
}, class ShelfShader extends Clutter.ShaderEffect {
    vfunc_get_static_snippet() {
        const snippet = Cogl.Snippet.new(Cogl.SnippetHook.FRAGMENT, DECLARATIONS, null);
        snippet.set_replace(FRAGMENT);
        return snippet;
    }

    vfunc_paint_target(node, context) {
        // This runs even when Clutter reuses the cached upright icon texture.
        const pipeline = this.get_pipeline();
        const sample = this.region?.sample(context);
        if (sample)
            pipeline.set_layer_texture(1, sample.texture);
        else
            pipeline.set_layer_null_texture(1);
        if (this._pipeline !== pipeline) {
            this._pipeline = pipeline;
            pipeline.set_layer_wrap_mode(1, Cogl.PipelineWrapMode.CLAMP_TO_EDGE);
            pipeline.set_layer_filters(1, Cogl.PipelineFilter.LINEAR, Cogl.PipelineFilter.LINEAR);
            this._location = pipeline.get_uniform_location('screen_rect');
        }
        pipeline.set_uniform_float(this._location, 4, 1, sample?.uv ?? [0, 0, 0, 0]);
        super.vfunc_paint_target(node, context);
    }
});

export function createShelfGlassEffect() {
    const effect = new ShelfShader();
    const uniforms = new Map();
    function set(name, value) {
        if (uniforms.get(name) === value)
            return;
        if (typeof value === 'string')
            effect.set_uniform_float(name, 3, rgb(value).map(c => c / 255));
        else
            effect.set_uniform_float(name, 1, [value]);
        uniforms.set(name, value);
    }
    return {
        effect,
        setMaterial(appearance, metrics) {
            const {opacity, cornerRadius, rear, front, lipColor, mirror, glint, contact, perspective, softness} = appearance;
            set('back_y', metrics.back);
            set('mirror_y', metrics.mirror);
            set('front_y', metrics.front);
            set('lip_height', metrics.lip);
            set('side_inset', metrics.inset);
            set('end_radius', Math.max(0.5, Math.min(cornerRadius, metrics.lip * 0.55)));
            set('density', opacity);
            set('rear_color', rear);
            set('front_color', front);
            set('lip_color', lipColor);
            set('mirror_gain', mirror / 100);
            set('edge_gain', glint / 100);
            set('contact_gain', contact / 100);
            set('perspective_gain', perspective / 100);
            set('softness', softness);
        },
        setProjection(width, fraction) {
            set('shelf_width', width);
            set('screen_fraction', fraction);
        },
    };
}
