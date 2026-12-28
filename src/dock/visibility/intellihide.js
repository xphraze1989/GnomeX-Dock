/**
 * Intellihide: does a window on this monitor overlap the dock?
 *
 * Owns the window tracking and the debounced overlap check. It reports
 * one boolean; VisibilityController decides what the dock does with it.
 * The mode table is in intellihideRules.js.
 */

import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import {DROPDOWN_TERMINAL, rectsOverlap, windowCountsForIntellihide} from './intellihideRules.js';

const INTELLIHIDE_DEBOUNCE_MS = 100;

const IGNORE_APPS = new Set([
    'com.rastersoft.ding',
    'com.desktop.ding',
]);

const HANDLED_WINDOW_TYPES = new Set([
    Meta.WindowType.NORMAL,
    Meta.WindowType.DOCK,
    Meta.WindowType.DIALOG,
    Meta.WindowType.MODAL_DIALOG,
    Meta.WindowType.TOOLBAR,
    Meta.WindowType.MENU,
    Meta.WindowType.UTILITY,
    Meta.WindowType.SPLASHSCREEN,
    Meta.WindowType.DROPDOWN_MENU,
]);

/** Stage box of the dock without its autohide slide, so a sliding dock overlaps stably. */
function dockBoxOf(actor) {
    if (!actor)
        return null;
    const [x, y] = actor.get_transformed_position();
    const [width, height] = actor.get_transformed_size();
    return {
        x,
        y: y - (actor.translation_y || 0),
        width,
        height: height || actor.height || 0,
    };
}

export class IntellihideMonitor {
    /**
     * @param {object} opts
     * @param {() => number} opts.getMonitorIndex
     * @param {() => object|null} opts.getDockActor
     * @param {() => object} opts.getCfg
     * @param {(overlap: boolean) => void} opts.onChange
     */
    constructor({getMonitorIndex, getDockActor, getCfg, onChange}) {
        this._getMonitorIndex = getMonitorIndex;
        this._getDockActor = getDockActor;
        this._getCfg = getCfg;
        this._onChange = onChange;

        this._overlap = false;
        this._timeoutId = 0;
        this._continue = false;
        this._tracker = Shell.WindowTracker.get_default();
        this._focusApp = null;
        this._topApp = null;
        this._trackedWindows = new Map();
        this._signalIds = [];

        this._connect(global.display, 'window-created', (_d, metaWindow) => {
            this._addWindowSignals(metaWindow?.get_compositor_private?.());
            this.scheduleCheck();
        });
        this._connect(global.display, 'restacked', () => this.scheduleCheck());
        this._connect(this._tracker, 'notify::focus-app', () => this.scheduleCheck());

        for (const wa of global.get_window_actors())
            this._addWindowSignals(wa);
    }

    get overlap() {
        return this._overlap;
    }

    /** Check now, then at most once per debounce interval while changes keep arriving. */
    scheduleCheck() {
        if (this._timeoutId) {
            this._continue = true;
            return;
        }
        this._check();
        this._timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, INTELLIHIDE_DEBOUNCE_MS, () => {
            this._check();
            if (this._continue) {
                this._continue = false;
                return GLib.SOURCE_CONTINUE;
            }
            this._timeoutId = 0;
            return GLib.SOURCE_REMOVE;
        });
    }

    destroy() {
        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
            this._timeoutId = 0;
        }
        for (const wa of [...this._trackedWindows.keys()])
            this._removeWindowSignals(wa);
        for (const [obj, id] of this._signalIds)
            obj.disconnect(id);
        this._signalIds = [];
        this._onChange = null;
    }

    _setOverlap(overlap) {
        if (this._overlap === overlap)
            return;
        this._overlap = overlap;
        this._onChange?.(overlap);
    }

    _check() {
        const cfg = this._getCfg() ?? {};
        if (!cfg.intellihide) {
            this._setOverlap(false);
            return;
        }

        const target = dockBoxOf(this._getDockActor());
        if (!target)
            return;

        let overlaps = false;
        try {
            const monitorIndex = this._getMonitorIndex();
            const windows = global.get_window_actors()
                .filter(wa => this._isHandledWindow(wa));

            let topWindow = null;
            for (let i = windows.length - 1; i >= 0; i--) {
                const metaWin = windows[i].get_meta_window();
                if (metaWin?.get_monitor() === monitorIndex) {
                    topWindow = metaWin;
                    break;
                }
            }

            if (topWindow) {
                this._topApp = this._tracker.get_window_app(topWindow);
                this._focusApp = this._tracker.focus_app || this._topApp;
                const mode = cfg.intellihideMode;
                for (const wa of windows) {
                    const win = wa.get_meta_window();
                    if (!win || !windowCountsForIntellihide(mode, this._windowFacts(win, mode)))
                        continue;
                    const rect = win.get_frame_rect();
                    if (rectsOverlap({x: rect.x, y: rect.y, width: rect.width, height: rect.height}, target)) {
                        overlaps = true;
                        break;
                    }
                }
            }
        } catch (e) {
            console.error('GnomeX Dock: intellihide check failed', e);
        }

        this._setOverlap(overlaps);
    }

    /** Only the facts `mode` reads are looked up. */
    _windowFacts(metaWin, mode) {
        const facts = {
            onActiveWorkspace: (metaWin.get_workspace()?.index() ?? -1) ===
                global.workspace_manager.get_active_workspace_index(),
            showing: !!metaWin.showing_on_its_workspace(),
        };
        if (mode === 'FOCUS_APPLICATION_WINDOWS') {
            const focusWindow = global.display.get_focus_window();
            facts.focusApp = this._focusApp;
            facts.topApp = this._topApp;
            facts.wmClass = metaWin.get_wm_class();
            facts.app = this._tracker.get_window_app(metaWin);
            facts.above = !!metaWin.is_above();
            facts.sideBySide = !!focusWindow &&
                focusWindow.maximized_vertically &&
                !focusWindow.maximized_horizontally &&
                metaWin.maximized_vertically &&
                !metaWin.maximized_horizontally &&
                metaWin.get_monitor() === focusWindow.get_monitor();
        } else if (mode === 'MAXIMIZED_WINDOWS') {
            facts.maximizedVertically = metaWin.maximized_vertically;
            facts.maximizedHorizontally = metaWin.maximized_horizontally;
            facts.fullscreen = metaWin.fullscreen;
        } else if (mode === 'ALWAYS_ON_TOP') {
            const focusWindow = global.display.focus_window;
            facts.focusFullscreen = !!focusWindow?.fullscreen;
            facts.isFocusWindow = metaWin === focusWindow;
        }
        return facts;
    }

    _isHandledWindow(wa) {
        try {
            const metaWindow = wa?.get_meta_window?.();
            if (!metaWindow)
                return false;
            const wmApp = metaWindow.get_gtk_application_id?.();
            if (wmApp && IGNORE_APPS.has(wmApp) && metaWindow.is_skip_taskbar?.())
                return false;
            if (metaWindow.get_wm_class?.() === DROPDOWN_TERMINAL)
                return true;
            return HANDLED_WINDOW_TYPES.has(metaWindow.get_window_type());
        } catch {
            // the window was unmanaged mid-check
            return false;
        }
    }

    _addWindowSignals(wa) {
        if (!wa || this._trackedWindows.has(wa) || !this._isHandledWindow(wa))
            return;
        this._trackedWindows.set(wa, [
            wa.connect('notify::allocation', () => this.scheduleCheck()),
            wa.connect('destroy', () => this._removeWindowSignals(wa)),
        ]);
    }

    _removeWindowSignals(wa) {
        const ids = this._trackedWindows.get(wa);
        if (!ids)
            return;
        this._trackedWindows.delete(wa);
        for (const id of ids)
            wa.disconnect(id);
    }

    _connect(obj, signal, callback) {
        this._signalIds.push([obj, obj.connect(signal, callback)]);
    }
}
