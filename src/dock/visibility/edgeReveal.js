/**
 * Reveal a hidden dock from the bottom screen edge.
 *
 * Uses a pressure barrier when the backend supports one and the user asked
 * for pressure; otherwise a pointer dwell on the last pixel row. It only
 * calls onReveal(); VisibilityController owns the show/hide state.
 */

import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Layout from 'resource:///org/gnome/shell/ui/layout.js';

const BARRIER_REMOVE_DELAY_MS = 100;
const DWELL_CHECK_INTERVAL_MS = 100;

/**
 * Dwell-to-show pointer samples. Shell 51 removed ui/pointerWatcher.js.
 * CursorTracker reports moves; older shells poll get_pointer().
 */
function watchPointer(intervalMs, callback) {
    const tracker = global.backend?.get_cursor_tracker?.();
    if (tracker?.get_pointer) {
        let last = 0;
        const sample = () => {
            const now = GLib.get_monotonic_time();
            if (now - last < intervalMs * 1000)
                return;
            last = now;
            try {
                const [coords] = tracker.get_pointer();
                callback(coords.x, coords.y);
            } catch {
                // cursor tracker went away
            }
        };
        let id = 0;
        try {
            id = tracker.connect('position-invalidated', sample);
        } catch {
            id = 0;
        }
        if (id) {
            sample();
            return {
                remove() {
                    try {
                        tracker.disconnect(id);
                    } catch {
                        // already disconnected
                    }
                },
            };
        }
    }

    // Not an animation: samples the pointer for the dwell check on shells
    // without CursorTracker.get_pointer().
    const timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, intervalMs, () => {
        try {
            const [x, y] = global.get_pointer();
            callback(x, y);
        } catch {
            // display is gone
        }
        return GLib.SOURCE_CONTINUE;
    });
    return {
        remove() {
            GLib.source_remove(timeoutId);
        },
    };
}

function supportsPressureBarriers() {
    if (typeof global.display?.supports_extended_barriers === 'function')
        return global.display.supports_extended_barriers();
    const caps = global.backend?.get_capabilities?.();
    if (caps != null && Meta.BackendCapabilities?.BARRIERS != null)
        return !!(caps & Meta.BackendCapabilities.BARRIERS);
    return false;
}

export class EdgeReveal {
    /**
     * @param {object} opts
     * @param {() => number} opts.getMonitorIndex
     * @param {() => object} opts.getCfg
     * @param {() => boolean} opts.isHidden
     * @param {() => boolean} opts.isDockHovered
     * @param {() => number | null} [opts.getBottomY] world Y of reveal edge
     * @param {() => void} opts.onReveal
     */
    constructor({getMonitorIndex, getCfg, isHidden, isDockHovered, getBottomY, onReveal}) {
        this._getMonitorIndex = getMonitorIndex;
        this._getCfg = getCfg;
        this._isHidden = isHidden;
        this._isDockHovered = isDockHovered;
        this._getBottomY = getBottomY ?? null;
        this._onReveal = onReveal;

        this._canUsePressure = supportsPressureBarriers();
        this._pressureBarrier = null;
        this._barrier = null;
        this._removeBarrierTimeoutId = 0;

        this._pointerWatch = null;
        this._dwellTimeoutId = 0;
        this._dockDwelling = false;
        this._dockDwellUserTime = 0;
    }

    /** Rebuild the barrier and the dwell watch from the current settings. */
    reconfigure() {
        const cfg = this._cfg();

        this._canUsePressure = supportsPressureBarriers();
        this.disarm();
        this._destroyPressureBarrier();

        if (this._canUsePressure && cfg.autohide && cfg.requirePressureToShow &&
            !cfg.dockFixed && !cfg.manualhide) {
            try {
                this._pressureBarrier = new Layout.PressureBarrier(
                    cfg.pressureThreshold ?? 100,
                    (cfg.showDelay ?? 0.25) * 1000,
                    Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW);
                this._pressureBarrier.connect('trigger', () => {
                    if (!this._fullscreenBlocksAutohide(this._cfg()))
                        this._onReveal();
                });
            } catch (e) {
                console.error('GnomeX Dock: pressure barrier failed', e);
                this._pressureBarrier = null;
            }
        }

        this._setupDwell();
        this.sync();
    }

    /** A barrier exists only while the dock is hidden. */
    sync() {
        if (this._isHidden())
            this.arm();
        else
            this.disarm();
    }

    arm() {
        this.disarm();

        const cfg = this._cfg();
        if (this._fullscreenBlocksAutohide(cfg))
            return;

        // PressureBarrier keeps its trigger latched after one push. It has
        // no public reset, so clear it before the next hide.
        if (this._pressureBarrier) {
            this._pressureBarrier._reset?.();
            this._pressureBarrier._isTriggered = false;
        }

        if (!this._canUsePressure || !cfg.autohide || !cfg.requirePressureToShow ||
            !this._pressureBarrier || !this._isHidden())
            return;

        const monitor = this._monitor();
        if (!monitor)
            return;

        try {
            const workArea = Main.layoutManager.getWorkAreaForMonitor(this._getMonitorIndex());
            const y = this._bottomY(monitor);
            this._barrier = new Meta.Barrier({
                backend: global.backend,
                x1: workArea.x + 1,
                x2: workArea.x + workArea.width - 1,
                y1: y,
                y2: y,
                directions: Meta.BarrierDirection.NEGATIVE_Y,
            });
            this._pressureBarrier.addBarrier(this._barrier);
        } catch (e) {
            console.error('GnomeX Dock: Meta.Barrier failed', e);
            this._barrier = null;
        }
    }

    disarm() {
        this._clearRemoveTimeout();
        if (!this._barrier)
            return;
        try {
            this._pressureBarrier?.removeBarrier(this._barrier);
            this._barrier.destroy();
        } catch (e) {
            console.warn('GnomeX Dock: removing edge barrier failed', e);
        }
        this._barrier = null;
    }

    /** Keep the barrier a moment after showing so the reveal push is not cut off. */
    disarmSoon() {
        this._clearRemoveTimeout();
        this._removeBarrierTimeoutId = GLib.timeout_add(
            GLib.PRIORITY_DEFAULT, BARRIER_REMOVE_DELAY_MS, () => {
                this._removeBarrierTimeoutId = 0;
                this.disarm();
                return GLib.SOURCE_REMOVE;
            });
    }

    destroy() {
        this.disarm();
        this._destroyPressureBarrier();
        this._stopDwell();
        this._onReveal = null;
    }

    _cfg() {
        return this._getCfg?.() ?? {};
    }

    _monitor() {
        return Main.layoutManager.monitors[this._getMonitorIndex()] ??
            Main.layoutManager.primaryMonitor;
    }

    _bottomY(monitor) {
        const custom = this._getBottomY?.();
        if (Number.isFinite(custom))
            return custom;
        return monitor.y + monitor.height;
    }

    _fullscreenBlocksAutohide(cfg) {
        return !cfg.autohideInFullscreen && !!this._monitor()?.inFullscreen;
    }

    _clearRemoveTimeout() {
        if (this._removeBarrierTimeoutId) {
            GLib.source_remove(this._removeBarrierTimeoutId);
            this._removeBarrierTimeoutId = 0;
        }
    }

    _destroyPressureBarrier() {
        this._pressureBarrier?.destroy();
        this._pressureBarrier = null;
    }

    // —— pointer dwell ————————————————————————————————————————

    _stopDwell() {
        this._pointerWatch?.remove();
        this._pointerWatch = null;
        this._cancelDwellTimeout();
        this._dockDwelling = false;
    }

    _setupDwell() {
        this._stopDwell();

        const cfg = this._cfg();
        const needDwell = cfg.autohide && !cfg.dockFixed && !cfg.manualhide &&
            (!this._canUsePressure || !cfg.requirePressureToShow);
        if (!needDwell)
            return;

        try {
            this._pointerWatch = watchPointer(
                DWELL_CHECK_INTERVAL_MS, (x, y) => this._checkDwell(x, y));
        } catch (e) {
            console.error('GnomeX Dock: pointer watch failed', e);
        }
    }

    _checkDwell(x, y) {
        const cfg = this._cfg();
        const monitor = this._monitor();
        if (!monitor)
            return;

        if (this._fullscreenBlocksAutohide(cfg)) {
            this._cancelDwellTimeout();
            this._dockDwelling = false;
            return;
        }

        const workArea = Main.layoutManager.getWorkAreaForMonitor(this._getMonitorIndex());
        const bottom = this._bottomY(monitor);
        const onEdge =
            y === bottom - 1 &&
            x > workArea.x &&
            x < workArea.x + workArea.width;

        if (!onEdge) {
            this._cancelDwellTimeout();
            this._dockDwelling = false;
            return;
        }

        if (!this._dockDwelling && !this._isDockHovered() &&
            this._dwellTimeoutId === 0 && this._isHidden()) {
            const focusWindow = global.display.focus_window;
            this._dockDwellUserTime = focusWindow ? focusWindow.user_time : 0;
            this._dwellTimeoutId = GLib.timeout_add(
                GLib.PRIORITY_DEFAULT,
                (cfg.showDelay ?? 0.25) * 1000,
                () => this._onDwellTimeout());
        }
        this._dockDwelling = true;
    }

    _cancelDwellTimeout() {
        if (this._dwellTimeoutId) {
            GLib.source_remove(this._dwellTimeoutId);
            this._dwellTimeoutId = 0;
        }
    }

    _onDwellTimeout() {
        this._dwellTimeoutId = 0;

        if (this._fullscreenBlocksAutohide(this._cfg()))
            return GLib.SOURCE_REMOVE;
        if (Main.modalCount > (Main.overview.visible ? 1 : 0))
            return GLib.SOURCE_REMOVE;

        // A key press or click since the dwell started means the user was
        // working at the edge, not reaching for the dock.
        const focusWindow = global.display.focus_window;
        const currentUserTime = focusWindow ? focusWindow.user_time : 0;
        if (currentUserTime !== this._dockDwellUserTime)
            return GLib.SOURCE_REMOVE;

        if (Main.overview.visibleTarget)
            return GLib.SOURCE_REMOVE;

        this._onReveal();
        return GLib.SOURCE_REMOVE;
    }
}
