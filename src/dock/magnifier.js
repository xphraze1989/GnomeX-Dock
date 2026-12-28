/**
 * Publishes pointer and hover into the dock scene.
 * The scene clock integrates the envelope and slot geometry.
 */

import St from 'gi://St';

export class Magnifier {
    /**
     * @param {object} opts
     * @param {import('./dock.js').Dock} opts.dock
     * @param {() => object} opts.getSettings
     */
    constructor({dock, getSettings}) {
        this._dock = dock;
        this._getSettings = getSettings;
        this._hold = 0;
    }

    destroy() {
        this._dock?.setClockHold(0);
        this._dock = null;
    }

    setHovered(hovered) {
        this._dock?.setMagnifyHover(!!hovered);
    }

    /** Stack (and anything else still on its own ease) keeps the clock awake. */
    retain() {
        this._hold++;
        this._dock?.setClockHold(this._hold);
    }

    release() {
        this._hold = Math.max(0, this._hold - 1);
        this._dock?.setClockHold(this._hold);
    }

    setPaused(paused) {
        this._dock?.setMagnifyPaused(!!paused);
    }

    get envelope() {
        return this._dock?.layout?.envelope() ?? 0;
    }

    /** Read the pointer and publish magnification inputs. No actor writes. */
    sample() {
        const dock = this._dock;
        const layout = dock?.layout;
        if (!layout)
            return;
        let pointerX = 0;
        let scale = 1;
        try {
            pointerX = global.get_pointer()[0];
            scale = St.ThemeContext.get_for_stage(global.stage).scaleFactor || 1;
        } catch {
            return;
        }
        const cfg = this._getSettings();
        layout.setPointer(pointerX);
        layout.setEffectWidth((cfg.effectWidth ?? 0) * scale);
        layout.setMaxScale(cfg.maxZoom ?? 1);
        layout.setEnvelopeOmega(cfg.envelopeOmega ?? 18);
    }

    update() {
        this.sample();
        this._dock?.applyScene();
    }
}
