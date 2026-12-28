/**
 * WindowProxy — the single object that represents a window in the dock.
 *
 * One Clutter.Clone of the Meta.WindowActor. It stays under the dock for
 * stacking (above the bar, below the icons), but that parent slides and
 * recenters. Every sync() rebases the clone from stage coordinates so
 * autohide and sideways reflow do not drag the flight. Visual geometry is
 * a pure function of two stage-space inputs:
 *
 *   progress p   0 = window rect, 1 = slot rect
 *   slotRect     read live (every paint) from the dock slot — includes
 *                magnification, dock reflow, everything
 *
 * The bend itself comes from one animations/*.anim formula. The CPU mesh
 * evaluates that formula in JavaScript. The GPU vertex shader is the same
 * formula, compiled to GLSL. Neither path has a second handwritten shader.
 *
 * Rendering path by p:
 *   p == 0        identity transform (pixel-identical to the real actor)
 *   0 < p < 1     the selected formula, as a bend on top of the clone's
 *                 slide into the slot. CPU evaluates the formula per vertex.
 *                 GPU runs that same formula once per pixel, on one
 *                 rectangle, with no vertex grid.
 *   p == 1        affine scale+translate onto the slot (no FBO, cheap,
 *                 damage-clipped redraws — safe to keep forever)
 */

import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GObject from 'gi://GObject';

import {gpuShaderSource, stageToParent} from '../../../engine/index.js';
import {
    BOTTOM_ARRIVES,
    ROW_LAG,
    frameAffine,
    interpolatedAffine,
    offscreenFboOffset,
} from './deform.js';
import {
    applyCloneIdentity,
    applyClonePose,
    placeClone,
    redrawClone,
} from '../../../engine/adapters/windowClone.js';

function clamp01(t) {
    return Math.min(1, Math.max(0, t));
}

const GPU_UNIFORMS = [
    ['genie_progress', 1],
    ['genie_actor', 2],
    ['genie_slot', 4],
    ['genie_frame', 4],
    ['genie_rigid', 4],
    ['genie_box', 4],
    ['genie_uv', 4],
    ['genie_which', 1],
];

export {BOTTOM_ARRIVES, ROW_LAG};

export const LampEffect = GObject.registerClass({
    GTypeName: 'GnomeXLampEffect',
}, class LampEffect extends Clutter.DeformEffect {
    _init(params = {}) {
        super._init();
        this._getSlotLocal = params.getSlotLocal;
        this._minimize = params.minimize;
        this._unminimize = params.unminimize ?? params.minimize;
        this._phase = 'minimize';
        this._p = 0;
        this._frame = {x: 0, y: 0, w: 1, h: 1};
        this._slotCache = null;
        this._pose = {sx: 1, sy: 1, tx: 0, ty: 0};
        this.failed = false;
        this.set_n_tiles(params.tilesX ?? 1, params.tilesY ?? 8);
    }

    setPhase(phase) {
        this._phase = phase === 'unminimize' ? 'unminimize' : 'minimize';
    }

    setFrameFractions(f) {
        this._frame = f ?? this._frame;
        this.refresh();
    }

    setTiles(x, y) {
        this.set_n_tiles(x, y);
    }

    setProgress(p) {
        this._p = clamp01(p);
        this.refresh();
    }

    setFlight({progress, frame, pose} = {}) {
        if (frame)
            this._frame = frame;
        if (pose)
            this._pose = pose;
        if (progress != null)
            this._p = clamp01(progress);
        this.refresh();
    }

    /** Drop the cached slot rect and request a new mesh. */
    refresh() {
        this._slotCache = null;
        this.invalidate();
    }

    _active() {
        return this._phase === 'unminimize' ? this._unminimize : this._minimize;
    }

    vfunc_deform_vertex(textureW, textureH, v) {
        if (!this._slotCache)
            this._slotCache = this._getSlotLocal?.() ?? null;
        const anim = this._active();
        const slot = this._slotCache;
        if (!anim || !slot) {
            v.x = v.tx * textureW;
            v.y = v.ty * textureH;
            v.z = 0;
            return;
        }
        const actor = this.get_actor?.();
        const actorW = actor?.width > 0 ? actor.width : textureW;
        const actorH = actor?.height > 0 ? actor.height : textureH;
        const frame = this._frame;
        let point = null;
        try {
            point = anim.evaluate({
                tx: v.tx,
                ty: v.ty,
                width: actorW,
                height: actorH,
                progress: this._p,
                slotX: slot.x,
                slotY: slot.y,
                slotWidth: slot.width,
                slotHeight: slot.height,
                frameX: frame.x,
                frameY: frame.y,
                frameW: frame.w,
                frameH: frame.h,
            });
        } catch {
            point = null;
        }
        if (!point) {
            v.x = v.tx * textureW;
            v.y = v.ty * textureH;
            v.z = 0;
            return;
        }
        const pose = this._pose ?? {sx: 1, sy: 1, tx: 0, ty: 0};
        const localX = pose.sx !== 0 ? (point.x - pose.tx) / pose.sx : point.x;
        const localY = pose.sy !== 0 ? (point.y - pose.ty) / pose.sy : point.y;
        v.x = localX * (textureW / actorW);
        v.y = localY * (textureH / actorH);
        v.z = 0;
    }

    // In flight the mesh paints far outside the allocation: report "unknown"
    // so Clutter does full redraws. When disabled (p = 0 or 1) the actor's
    // own transformed allocation is exact, which keeps docked-window
    // repaints clipped to the thumbnail.
    vfunc_modify_paint_volume(_pv) {
        return !this.get_enabled();
    }
});

export const GpuLampEffect = GObject.registerClass({
    GTypeName: 'GnomeXGpuLampEffect',
}, class GpuLampEffect extends Clutter.ShaderEffect {
    _init(params = {}) {
        super._init();
        this._getSlotLocal = params.getSlotLocal;
        this._minimize = params.minimize;
        this._unminimize = params.unminimize ?? params.minimize;
        this._phase = 'minimize';
        this._p = 0;
        this._frame = {x: 0, y: 0, w: 1, h: 1};
        this._slot = {x: 0, y: 0, width: 1, height: 1};
        this._actorW = 1;
        this._actorH = 1;
        this._pose = {sx: 1, sy: 1, tx: 0, ty: 0};
        this._box = {x: 0, y: 0, w: 1, h: 1};
        this._uv = [1, 1, 0, 0];
        this._pipeline = null;
        this._locations = null;
        this._snippet = null;
        this._hasFrame = false;
        this._freeze = !!params.freeze;
        this.failed = false;
        this._buildSnippet();
    }

    _buildSnippet() {
        const minimize = this._minimize;
        const unminimize = this._unminimize;
        if (!minimize?.glsl || !unminimize?.glsl)
            throw new Error('animation has no shader');
        const shader = gpuShaderSource(minimize, unminimize);
        // TEXTURE_LOOKUP is a layer hook. ShaderEffect would reject it.
        const snippet = Cogl.Snippet.new(
            Cogl.SnippetHook.TEXTURE_LOOKUP,
            shader.decl,
            null);
        snippet.set_replace(shader.replace);
        this._snippet = snippet;
    }

    setPhase(phase) {
        this._phase = phase === 'unminimize' ? 'unminimize' : 'minimize';
    }

    setFrameFractions(f) {
        this._frame = f ?? this._frame;
    }

    setTiles(_x, _y) {
    }

    setProgress(p) {
        this.setFlight({progress: p});
    }

    setFlight({progress, frame, pose, slot, actorW, actorH} = {}) {
        if (frame)
            this._frame = frame;
        if (pose)
            this._pose = pose;
        if (slot)
            this._slot = slot;
        if (actorW > 0)
            this._actorW = actorW;
        if (actorH > 0)
            this._actorH = actorH;
        if (progress != null)
            this._p = clamp01(progress);
        this._box = this._coverage();
        if (!this._freeze)
            this.get_actor?.()?.queue_redraw?.();
    }

    recapture() {
        this._hasFrame = false;
    }

    _active() {
        return this._phase === 'unminimize' ? this._unminimize : this._minimize;
    }

    _coverage() {
        const anim = this._active();
        const pose = this._pose ?? {sx: 1, sy: 1, tx: 0, ty: 0};
        const w = this._actorW;
        const h = this._actorH;
        const frame = this._frame;
        const slot = this._slot;
        let minX = 0;
        let minY = 0;
        let maxX = w;
        let maxY = h;
        if (anim && w > 0 && h > 0 && slot) {
            minX = Infinity;
            minY = Infinity;
            maxX = -Infinity;
            maxY = -Infinity;
            for (let iy = 0; iy <= 8; iy++) {
                for (let ix = 0; ix <= 1; ix++) {
                    const bent = anim.evaluate({
                        tx: ix,
                        ty: iy / 8,
                        width: w,
                        height: h,
                        progress: this._p,
                        slotX: slot.x,
                        slotY: slot.y,
                        slotWidth: slot.width,
                        slotHeight: slot.height,
                        frameX: frame.x,
                        frameY: frame.y,
                        frameW: frame.w,
                        frameH: frame.h,
                    });
                    const lx = pose.sx !== 0 ? (bent.x - pose.tx) / pose.sx : bent.x;
                    const ly = pose.sy !== 0 ? (bent.y - pose.ty) / pose.sy : bent.y;
                    minX = Math.min(minX, lx);
                    minY = Math.min(minY, ly);
                    maxX = Math.max(maxX, lx);
                    maxY = Math.max(maxY, ly);
                }
            }
        }
        const pad = 2;
        return {
            x: minX - pad,
            y: minY - pad,
            w: Math.max(1, maxX - minX + pad * 2),
            h: Math.max(1, maxY - minY + pad * 2),
        };
    }

    vfunc_paint(node, paintContext, flags) {
        // A dirty clone makes Clutter copy the window into the offscreen
        // texture again. After the first picture, power saver keeps that copy.
        if (!this._freeze || !this._hasFrame) {
            super.vfunc_paint(node, paintContext, flags);
            if (this._freeze)
                this._hasFrame = true;
            return;
        }
        this.vfunc_post_paint(node, paintContext);
    }

    vfunc_modify_paint_volume(_pv) {
        return !this.get_enabled();
    }

    vfunc_paint_target(node, paintContext) {
        if (this.failed) {
            super.vfunc_paint_target(node, paintContext);
            return;
        }
        try {
            this._armShader();
            this._drawQuad(node);
        } catch (e) {
            this.failed = true;
            this._hardwareError = e?.message || String(e);
            console.error('GnomeX Dock: GPU animation shader failed', e);
            super.vfunc_paint_target(node, paintContext);
        }
    }

    _armShader() {
        let pipeline = null;
        try {
            pipeline = this.get_pipeline?.() ?? null;
        } catch {
            pipeline = null;
        }
        if (!pipeline || !this._snippet)
            throw new Error('shader pipeline is not ready');
        if (pipeline !== this._pipeline) {
            pipeline.add_layer_snippet(0, this._snippet);
            this._pipeline = pipeline;
            this._locations = null;
        }
        const missing = !this._locations
            || GPU_UNIFORMS.some(([name]) => !(this._locations[name] >= 0));
        if (missing) {
            this._locations = {};
            for (const [name] of GPU_UNIFORMS)
                this._locations[name] = pipeline.get_uniform_location(name);
        }
        if (GPU_UNIFORMS.every(([name]) => !(this._locations[name] >= 0)) && !this._uniformWarned) {
            this._uniformWarned = true;
            console.error('GnomeX Dock: GPU shader uniforms were not found');
        }
        const actorW = this._actorW > 0 ? this._actorW : 1;
        const actorH = this._actorH > 0 ? this._actorH : 1;
        let texW = 0;
        let texH = 0;
        try {
            const size = this.get_target_size?.();
            if (Array.isArray(size)) {
                texW = size.length >= 3 ? size[1] : size[0];
                texH = size.length >= 3 ? size[2] : size[1];
            }
        } catch {
            texW = 0;
            texH = 0;
        }
        const resource = this.get_actor?.()?.get_resource_scale?.() || 1;
        const scale = Math.max(1, Math.ceil(resource));
        const off = offscreenFboOffset(actorW, actorH);
        const tw = texW > 0 ? texW : (Math.round(actorW) + 3) * scale;
        const th = texH > 0 ? texH : (Math.round(actorH) + 3) * scale;
        this._uv = [
            actorW * scale / tw,
            actorH * scale / th,
            -off.x * scale / tw,
            -off.y * scale / th,
        ];
        const slot = this._slot;
        const frame = this._frame;
        const pose = this._pose;
        const box = this._box;
        const values = {
            genie_progress: [this._p],
            genie_actor: [actorW, actorH],
            genie_slot: [slot.x, slot.y, slot.width, slot.height],
            genie_frame: [frame.x, frame.y, frame.w, frame.h],
            genie_rigid: [pose.sx, pose.sy, pose.tx, pose.ty],
            genie_box: [box.x, box.y, box.w, box.h],
            genie_uv: this._uv,
            genie_which: [this._phase === 'unminimize' ? 1 : 0],
        };
        for (const [name, components] of GPU_UNIFORMS) {
            const value = values[name];
            try {
                this.set_uniform_float(name, components, value);
            } catch {
                // location path below still applies once the shader is linked
            }
            const loc = this._locations[name];
            if (!(loc >= 0))
                continue;
            pipeline.set_uniform_float(loc, components, 1, value);
        }
    }

    _drawQuad(node) {
        const pipeline = this.get_pipeline();
        const box = this._box;
        // The offscreen is a few pixels larger than the actor, and this
        // node is drawn inside a transform that undoes that padding.
        // Placing the quad in actor pixels, shifted by the padding, puts
        // each window pixel back on itself. Scaling by the whole texture
        // size instead stretches the picture by that padding.
        const resource = this.get_actor?.()?.get_resource_scale?.() || 1;
        const off = offscreenFboOffset(
            this._actorW > 0 ? this._actorW : 1,
            this._actorH > 0 ? this._actorH : 1);
        const pnode = Clutter.PipelineNode.new(pipeline);
        node.add_child(pnode);
        pnode.add_texture_rectangle(
            new Clutter.ActorBox({
                x1: (box.x - off.x) * resource,
                y1: (box.y - off.y) * resource,
                x2: (box.x + box.w - off.x) * resource,
                y2: (box.y + box.h - off.y) * resource,
            }),
            0, 0, 1, 1);
    }
});

export class WindowProxy {
    /**
     * @param {object} opts
     * @param {Meta.WindowActor} opts.windowActor
     * @param {Meta.Window} opts.metaWindow
     * @param {Clutter.Actor} opts.layer  parent (fixed layout), inside the dock
     * @param {() => {x:number,y:number,width:number,height:number}} opts.getSlotRect
     *        thumbnail target in STAGE coordinates, read live
     * @param {number} [opts.tilesX] CPU mesh tiles across
     * @param {number} [opts.tilesY] CPU mesh tiles down
     * @param {boolean} [opts.gpu] run the formula in a vertex shader
     * @param {object} [opts.minimize] compiled minimize animation
     * @param {object} [opts.unminimize] compiled unminimize animation
     */
    constructor({windowActor, metaWindow, layer, getSlotRect, tilesX = 1, tilesY = 8, geometry = null, gpu = false, minimize = null, unminimize = null, onHardware = null, freeze = false}) {
        this._windowActor = windowActor;
        this._metaWindow = metaWindow;
        this._layer = layer;
        this._getSlotRect = getSlotRect;
        this._geometry = geometry;
        this._tilesX = tilesX;
        this._tilesY = tilesY;
        this._minimize = minimize;
        this._unminimize = unminimize ?? minimize;
        this._onHardware = onHardware;
        this._freeze = !!freeze;
        this._phase = 'minimize';
        this._gpu = false;
        this._p = 0;
        this._destroyed = false;

        this.clone = new Clutter.Clone({
            source: windowActor,
            reactive: false,
        });
        this.clone._gnomexProxy = true;
        layer.add_child(this.clone);

        this._frame = {x: 0, y: 0, w: 1, h: 1};
        this.placeAtWindow();

        this._effect = this._createEffect(gpu);
        this._effect.setFrameFractions(this._frame);
        this.clone.add_effect_with_name('gnomex-lamp', this._effect);
        this._effect.enabled = false;

        this.sync();
    }

    setPhase(phase) {
        this._phase = phase === 'unminimize' ? 'unminimize' : 'minimize';
        this._effect?.setPhase(this._phase);
    }

    _note(text) {
        if (!text || this._hardwareNote === text)
            return;
        this._hardwareNote = text;
        try {
            this._onHardware?.(text);
        } catch {
            // the settings object is already gone
        }
    }

    _createEffect(gpu, note = true) {
        const params = {
            tilesX: this._tilesX,
            tilesY: this._tilesY,
            minimize: this._minimize,
            unminimize: this._unminimize,
            getSlotLocal: () => this._slotLocal(),
            freeze: this._freeze,
        };
        if (gpu) {
            try {
                const effect = new GpuLampEffect(params);
                effect.setPhase(this._phase);
                this._gpu = true;
                if (note)
                    this._note(params.freeze ? 'GPU shader · first picture' : 'GPU shader');
                return effect;
            } catch (e) {
                this._gpu = false;
                console.error('GnomeX Dock: GPU animation unavailable, using the CPU mesh', e);
                if (note)
                    this._note(`GPU shader failed. Using the CPU mesh. ${e?.message || e}`);
            }
        } else if (note) {
            this._note('CPU mesh');
        }
        const effect = new LampEffect(params);
        effect.setPhase(this._phase);
        return effect;
    }

    /** Swap a broken GPU bend for the CPU mesh without touching Cogl paint. */
    _fallBackToCpu() {
        const why = this._effect?._hardwareError;
        const old = this._effect;
        this._gpu = false;
        this._effect = this._createEffect(false, false);
        try {
            this.clone.remove_effect(old);
        } catch {
            try {
                this.clone.remove_effect_by_name('gnomex-lamp');
            } catch {
                // the clone is already gone
            }
        }
        this.clone.add_effect_with_name('gnomex-lamp', this._effect);
        this._effect.enabled = false;
        const detail = why ? ` ${why}` : '';
        this._note(`GPU shader failed. Using the CPU mesh.${detail}`);
        console.error('GnomeX Dock: GPU genie failed, using the CPU mesh', why || '');
    }

    get progress() {
        return this._p;
    }

    get destroyed() {
        return this._destroyed;
    }

    /** Ask the minimized window to paint into this clone again. */
    rebind() {
        if (this._destroyed)
            return;
        redrawClone(this.clone, this._windowActor);
        this.sync();
    }

    redraw() {
        this.rebind();
    }

    /**
     * Put the proxy's allocation exactly on the real window actor.
     * At p=1 this is invisible (geometry is fully defined by the slot);
     * at p=0 it is what makes the proxy and the real actor pixel-identical.
     */
    placeAtWindow() {
        const a = this._windowActor;
        if (!a || this._destroyed || !this._layer)
            return;
        // Both origins are stage coordinates. get_position() is parent-local
        // and would disagree with the dock's transformed origin.
        const [lx, ly] = this._layer.get_transformed_position();
        const frozen = this._geometry;
        let ax;
        let ay;
        let aw;
        let ah;
        if (frozen?.width > 0 && frozen?.height > 0) {
            ax = frozen.x;
            ay = frozen.y;
            aw = frozen.width;
            ah = frozen.height;
            this._frame = frozen.frame ?? {x: 0, y: 0, w: 1, h: 1};
        } else {
            if (!a)
                return;
            [ax, ay] = a.get_transformed_position();
            [aw, ah] = a.get_size();
            let frame = null;
            try {
                frame = this._metaWindow.get_frame_rect();
            } catch {
                frame = null;
            }
            if (frame && aw > 0 && ah > 0) {
                this._frame = {
                    x: (frame.x - ax) / aw,
                    y: (frame.y - ay) / ah,
                    w: Math.max(1e-3, frame.width / aw),
                    h: Math.max(1e-3, frame.height / ah),
                };
            } else {
                this._frame = {x: 0, y: 0, w: 1, h: 1};
            }
        }
        const local = stageToParent(lx, ly, ax, ay);
        placeClone(this.clone, local.x, local.y, aw, ah);
        this._effect?.setFrameFractions(this._frame);
    }

    setTiles(x, y) {
        this._tilesX = x;
        this._tilesY = y;
        this._effect?.setTiles(x, y);
    }

    setProgress(p) {
        this._p = clamp01(p);
    }

    /** Re-apply geometry for the current p and the live slot rect. */
    sync() {
        if (this._destroyed)
            return;
        if (this._gpu && this._effect?.failed)
            this._fallBackToCpu();
        // Dock translation and recentering move windowLayer. Rebase before
        // reading the slot so the window end stays on the real window.
        this.placeAtWindow();
        const p = this._p;
        if (p <= 0) {
            this._setEffectEnabled(false);
            this._setIdentity();
        } else if (p >= 1) {
            this._setEffectEnabled(false);
            this._applyAffine();
        } else {
            const slot = this._slotLocal();
            if (!slot) {
                this._setIdentity();
                this._setEffectEnabled(false);
            } else {
                // The clone carries the straight slide into the slot. The
                // formula only adds the bend, in the clone's own pixels, so
                // the last frame sits on the resting thumbnail.
                const pose = interpolatedAffine(
                    frameAffine(this._frame, slot, this.clone.width, this.clone.height),
                    p);
                applyClonePose(this.clone, pose);
                this._setEffectEnabled(true);
                this._effect.setPhase(this._phase);
                this._effect.setFlight({
                    progress: p,
                    frame: this._frame,
                    pose,
                    slot,
                    actorW: this.clone.width,
                    actorH: this.clone.height,
                });
            }
        }
    }

    _setEffectEnabled(enabled) {
        if (this._effect.enabled === enabled)
            return;
        this._effect.enabled = enabled;
        if (enabled)
            this._effect.recapture?.();
        // Paint volume semantics change with the effect state (see LampEffect).
        this.clone.invalidate_paint_volume?.();
    }

    _setIdentity() {
        applyCloneIdentity(this.clone);
    }

    /** Clone origin in stage coordinates (ignores our own transform). */
    _originStage() {
        const [lx, ly] = this._layer.get_transformed_position();
        return [lx + this.clone.x, ly + this.clone.y];
    }

    /** Slot rect converted to clone-local coordinates. Null if the slot is absent. */
    _slotLocal() {
        const S = this._getSlotRect?.();
        if (!S || !(S.width > 0) || !(S.height > 0))
            return null;
        const [ox, oy] = this._originStage();
        const local = stageToParent(ox, oy, S.x, S.y);
        return {
            x: local.x,
            y: local.y,
            width: S.width,
            height: S.height,
        };
    }

    /** p == 1: map frame rect onto the slot with a plain transform. */
    _applyAffine() {
        const S = this._slotLocal();
        if (!S)
            return;
        const f = this._frame;
        applyClonePose(this.clone, frameAffine(f, S, this.clone.width, this.clone.height));
    }

    /**
     * Stage paths of the minimize formula for the frame corners, the top
     * center, and the bottom center. Each row of the formula moves on its
     * own schedule, so these are not the same curve.
     */
    debugSpline(samples = 48) {
        const anim = this._minimize;
        if (!anim || this._destroyed || !this.clone)
            return null;
        const slot = this._slotLocal();
        const width = this.clone.width;
        const height = this.clone.height;
        if (!slot || !(width > 0) || !(height > 0))
            return null;
        const frame = this._frame ?? {x: 0, y: 0, w: 1, h: 1};
        const left = frame.x ?? 0;
        const top = frame.y ?? 0;
        const right = left + (frame.w > 0 ? frame.w : 1);
        const bottom = top + (frame.h > 0 ? frame.h : 1);
        const midX = (left + right) / 2;
        const tracks = [
            {tx: left, ty: top, rgba: [1, 1, 1, 0.9], width: 1.5},
            {tx: right, ty: top, rgba: [1, 1, 1, 0.9], width: 1.5},
            {tx: left, ty: bottom, rgba: [1, 1, 1, 0.9], width: 1.5},
            {tx: right, ty: bottom, rgba: [1, 1, 1, 0.9], width: 1.5},
            {tx: midX, ty: top, rgba: [0.35, 0.8, 1, 0.95], width: 3},
            {tx: midX, ty: bottom, rgba: [1, 0.55, 0.15, 0.95], width: 3},
        ];
        const [ox, oy] = this._originStage();
        const at = (progress, tx, ty) => {
            try {
                return anim.evaluate({
                    tx,
                    ty,
                    width,
                    height,
                    progress,
                    slotX: slot.x,
                    slotY: slot.y,
                    slotWidth: slot.width,
                    slotHeight: slot.height,
                    frameX: frame.x,
                    frameY: frame.y,
                    frameW: frame.w,
                    frameH: frame.h,
                });
            } catch {
                return null;
            }
        };
        const count = Math.max(2, samples | 0);
        const paths = [];
        for (const track of tracks) {
            const points = [];
            let complete = true;
            for (let i = 0; i <= count; i++) {
                const bent = at(i / count, track.tx, track.ty);
                if (!bent) {
                    complete = false;
                    break;
                }
                points.push({x: ox + bent.x, y: oy + bent.y});
            }
            if (!complete)
                continue;
            const now = at(this._p, track.tx, track.ty);
            paths.push({
                points,
                current: now ? {x: ox + now.x, y: oy + now.y} : null,
                rgba: track.rgba,
                width: track.width,
            });
        }
        return paths.length ? paths : null;
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;
        try {
            this.clone.remove_effect(this._effect);
        } catch {
            // ignore
        }
        this._effect = null;
        try {
            this.clone.destroy();
        } catch {
            // ignore
        }
        this.clone = null;
        this._windowActor = null;
        this._metaWindow = null;
        this._layer = null;
    }
}
