/**
 * Debug-mode readout for one dock: frame rate while the engine clock runs,
 * and the genie spline overlay. Inactive unless debug mode is on.
 */

import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {createDebugOverlay} from '../../engine/adapters/debugOverlay.js';
import {frameStats} from './debugStats.js';

const FRAME_SAMPLES = 240;

export class DockDebug {
    /**
     * @param {object} opts
     * @param {() => object} opts.getCfg
     * @param {() => object|null} opts.getMonitor
     */
    constructor({getCfg, getMonitor}) {
        this._getCfg = getCfg;
        this._getMonitor = getMonitor;
        this._frameTimes = [];
        this._overlay = null;
        try {
            this._overlay = createDebugOverlay({St, parent: Main.uiGroup});
        } catch (error) {
            console.error('GnomeX Dock: debug overlay failed', error);
        }
    }

    get fpsEnabled() {
        const cfg = this._getCfg();
        return !!(cfg?.debugMode && cfg?.debugFps);
    }

    /** Only engine frames are recorded, so idle time never enters the sample. */
    recordFrame(seconds) {
        if (!this.fpsEnabled)
            return;
        const ms = seconds * 1000;
        if (!(ms > 0))
            return;
        this._frameTimes.push(ms);
        if (this._frameTimes.length > FRAME_SAMPLES)
            this._frameTimes.shift();
    }

    sync(drawing) {
        const overlay = this._overlay;
        if (!overlay)
            return;
        if (!this.fpsEnabled) {
            this._frameTimes = [];
            overlay.hideReadout();
            return;
        }
        const monitor = this._getMonitor();
        const x = (monitor?.x ?? 0) + 16;
        let y = (monitor?.y ?? 0) + 16;
        const panel = Main.layoutManager.panelBox;
        if (panel && monitor && panel.y < monitor.y + monitor.height &&
            panel.y + panel.height > monitor.y &&
            panel.x < monitor.x + monitor.width)
            y = Math.max(y, panel.y + panel.height + 8);
        if (!drawing) {
            this._frameTimes = [];
            overlay.setReadout('Draw not needed', x, y);
            return;
        }
        const stats = frameStats(this._frameTimes);
        const fps = stats ? String(Math.round(stats.fps)) : '—';
        const low = stats ? String(Math.round(stats.low)) : '—';
        overlay.setReadout(`Drawing\n${fps} FPS\n1% low ${low}`, x, y);
    }

    showSpline(paths) {
        const cfg = this._getCfg();
        if (!cfg?.debugMode || !cfg?.debugSpline || !paths?.length) {
            this._overlay?.clearSpline();
            return;
        }
        this._overlay?.setSplines(paths);
    }

    destroy() {
        this._overlay?.destroy();
        this._overlay = null;
    }
}
