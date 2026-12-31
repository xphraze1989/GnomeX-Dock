/**
 * Shell 51: copy a small region of the current view before the consumer
 * paints. Never read pixels back to JS or render the stage a second time.
 */
import Cogl from 'gi://Cogl';
import Mtk from 'gi://Mtk';

function bounds(rect) {
    const x = Math.floor(rect.x);
    const y = Math.floor(rect.y);
    return new Mtk.Rectangle({
        x, y,
        width: Math.ceil(rect.x + rect.width) - x,
        height: Math.ceil(rect.y + rect.height) - y,
    });
}

function overlaps(a, b) {
    return a.x < b.x + b.width && a.x + a.width > b.x &&
        a.y < b.y + b.height && a.y + a.height > b.y;
}

export class PaintedRegion {
    constructor(actor, stageRoot) {
        this._actor = actor;
        this._stageRoot = stageRoot;
        this._paintId = global.stage.connect('paint-view', (_stage, view, clip) =>
            this._beginPaint(view, clip));
        this._endId = global.stage.connect_after('paint-view', () => {
            this._view = null;
        });
        this._grabId = global.display.connect('grab-op-begin', (_display, win) => this._track(win));
        this._releaseId = global.display.connect('grab-op-end', () => this._track(null));
    }

    setRegion(source, destination) {
        const old = this._source;
        if (old && source.x === old.x && source.y === old.y &&
            source.width === old.width && source.height === old.height &&
            this._destination.height === destination.height && this._destination.y === destination.y &&
            this._destination.x === destination.x && this._destination.width === destination.width)
            return;
        this._source = source;
        this._destination = destination;
        this._requested = bounds(source);
        this._output = bounds(destination);
        this._invalidate();
    }

    _invalidate() {
        if (!this._actor.mapped || !this._source)
            return;
        this._stageRoot.queue_redraw_with_clip(this._requested.union(this._output));
    }

    // Include both rectangles in the *same* frame as an interactive move,
    // even when Mutter would otherwise damage only the moving window.
    _track(win) {
        if (this._window) {
            for (const id of this._windowIds)
                this._window.disconnect(id);
        }
        this._window = win;
        if (!win)
            return;
        let last = win.get_frame_rect();
        const moved = () => {
            const next = win.get_frame_rect();
            if (this._source && (overlaps(last, this._source) || overlaps(next, this._source)))
                this._invalidate();
            last = next;
        };
        this._windowIds = [
            win.connect('position-changed', moved),
            win.connect('size-changed', moved),
            win.connect('unmanaged', () => this._track(null)),
        ];
    }

    _beginPaint(view, clip) {
        this._view = null;
        if (!this._source || !this._actor.mapped)
            return;
        const layout = view.layout;
        if (!overlaps(layout, this._output))
            return;
        const [hasInput, input] = layout.intersect(this._requested);
        const [, output] = layout.intersect(this._output);
        if (!hasInput)
            return;
        if (clip) {
            const coverage = clip.contains_rectangle(input);
            if (coverage === Mtk.RegionOverlap.OUT)
                return;
            // A back buffer outside this paint's clip can contain an old
            // frame (including our own pixels). Request the missing area
            // once; a complete repaint never queues another one.
            if (coverage !== Mtk.RegionOverlap.IN || clip.contains_rectangle(output) !== Mtk.RegionOverlap.IN) {
                this._invalidate();
                return;
            }
        }
        this._view = view;
    }

    /** Called from OffscreenEffect.paint_target, before drawing its quad.
     * The last complete texture also serves offscreen paints and screenshots. */
    sample(paintContext) {
        const view = this._view;
        if (!view || this._failed)
            return this._sample;
        const fb = paintContext.get_framebuffer();
        if (fb !== view.get_framebuffer())
            return this._sample;
        try {
            const layout = view.layout;
            const scale = view.get_scale();
            const rect = this._source;
            const x = (rect.x - layout.x) * scale;
            const y = (rect.y - layout.y) * scale;
            const w = rect.width * scale;
            const h = rect.height * scale;
            const left = Math.max(0, Math.floor(x));
            const top = Math.max(0, Math.floor(y));
            const width = Math.min(fb.get_width(), Math.ceil(x + w)) - left;
            const height = Math.min(fb.get_height(), Math.ceil(y + h)) - top;
            if (width < 1 || height < 1)
                return null;
            // Keep capacity across fractional movements and changes in width.
            const context = fb.get_context();
            if (!this._buffer || this._buffer.context !== context ||
                this._buffer.width < width || this._buffer.height < height) {
                const tw = Math.ceil(width / 256) * 256;
                const th = Math.ceil(h) + 1;
                const texture = Cogl.Texture2D.new_with_size(context, tw, th);
                texture.allocate();
                const target = Cogl.Offscreen.new_with_texture(texture);
                target.allocate();
                this._buffer = {context, width: tw, height: th, target, texture};
            }
            const buffer = this._buffer;
            fb.blit(buffer.target, left, top, 0, 0, width, height);
            this._sample = {
                texture: buffer.texture,
                uv: [(x - left) / buffer.width, (y - top) / buffer.height,
                    w / buffer.width, h / buffer.height],
            };
        } catch (error) {
            this._sample = null;
            this._failed = true;
            console.warn('Could not sample the current stage view', error);
        }
        return this._sample;
    }

    destroy() {
        this._track(null);
        global.display.disconnect(this._grabId);
        global.display.disconnect(this._releaseId);
        global.stage.disconnect(this._paintId);
        global.stage.disconnect(this._endId);
        this._actor = this._stageRoot = this._view = this._buffer = this._sample = null;
    }
}
