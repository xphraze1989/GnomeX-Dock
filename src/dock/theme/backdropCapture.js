/**
 * Capture the stage region behind the dock for shelf glass refraction.
 * Uses stage.paint_to_content (Shell 51). The dock is hidden for the paint
 * so the copy does not include the shelf itself.
 */

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Mtk from 'gi://Mtk';
import St from 'gi://St';

const MIN_INTERVAL_US = 80_000; // ~12.5 Hz while the dock is moving

export class BackdropCapture {
    constructor() {
        this._content = null;
        this._rect = null;
        this._lastUs = 0;
        this._pending = 0;
        this._busy = false;
        this._hideActors = [];
    }

    /** @returns {Clutter.Content|null} */
    get content() {
        return this._content;
    }

    /**
     * @param {{x:number,y:number,width:number,height:number}} stageRect
     * @param {Clutter.Actor[]} hideActors actors to hide during the paint
     * @param {{force?: boolean}} [opts]
     */
    request(stageRect, hideActors = [], {force = false} = {}) {
        if (!stageRect || !(stageRect.width > 1) || !(stageRect.height > 1))
            return;
        this._rect = {
            x: Math.floor(stageRect.x),
            y: Math.floor(stageRect.y),
            width: Math.ceil(stageRect.width),
            height: Math.ceil(stageRect.height),
        };
        this._hideActors = hideActors.filter(Boolean);
        const now = GLib.get_monotonic_time();
        if (!force && now - this._lastUs < MIN_INTERVAL_US)
            return;
        if (this._busy)
            return;
        this._schedule();
    }

    /**
     * Capture immediately (folder cloud open — must be ready before first paint).
     * @param {{x:number,y:number,width:number,height:number}} stageRect
     * @param {Clutter.Actor[]} [hideActors]
     */
    captureNow(stageRect, hideActors = []) {
        if (!stageRect || !(stageRect.width > 1) || !(stageRect.height > 1))
            return;
        this._rect = {
            x: Math.floor(stageRect.x),
            y: Math.floor(stageRect.y),
            width: Math.ceil(stageRect.width),
            height: Math.ceil(stageRect.height),
        };
        this._hideActors = hideActors.filter(Boolean);
        if (this._pending) {
            GLib.source_remove(this._pending);
            this._pending = 0;
        }
        if (!this._busy)
            this._capture();
    }

    _schedule() {
        if (this._pending)
            return;
        this._pending = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._pending = 0;
            this._capture();
            return GLib.SOURCE_REMOVE;
        });
    }

    _capture() {
        const rect = this._rect;
        if (!rect || this._busy)
            return;
        this._busy = true;
        const hidden = [];
        try {
            for (const actor of this._hideActors) {
                if (!actor.visible)
                    continue;
                actor.hide();
                hidden.push(actor);
            }
            const area = new Mtk.Rectangle({
                x: rect.x,
                y: rect.y,
                width: Math.max(1, rect.width),
                height: Math.max(1, rect.height),
            });
            let scale = 1;
            try {
                scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
            } catch {
                scale = 1;
            }
            let content = null;
            try {
                // Shell 51: (rect, scale, color_state, flags)
                content = global.stage.paint_to_content(
                    area, scale, null, Clutter.PaintFlag.NO_CURSORS);
            } catch {
                try {
                    // Older bindings omit color_state.
                    content = global.stage.paint_to_content(
                        area, scale, Clutter.PaintFlag.NO_CURSORS);
                } catch (e) {
                    console.error('GnomeX Dock: shelf backdrop capture failed', e);
                    content = null;
                }
            }
            if (content)
                this._content = content;
            this._lastUs = GLib.get_monotonic_time();
        } finally {
            for (const actor of hidden) {
                try {
                    actor.show();
                } catch {
                    // destroyed mid-capture
                }
            }
            this._busy = false;
        }
    }

    destroy() {
        if (this._pending) {
            GLib.source_remove(this._pending);
            this._pending = 0;
        }
        this._content = null;
        this._rect = null;
        this._hideActors = [];
    }
}
