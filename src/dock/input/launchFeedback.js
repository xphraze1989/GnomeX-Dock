/**
 * Launch feedback: hop a dock slot until the launched app maps a window.
 *
 * The hop itself is the engine's slot bounce (dockLayout.startSlotBounce).
 * This module only decides when it ends.
 */

import GLib from 'gi://GLib';
import Shell from 'gi://Shell';

// Some launches never map a window (D-Bus activation, single-instance apps).
const LAUNCH_BOUNCE_CAP_MS = 8000;

export class LaunchFeedback {
    /**
     * @param {object} opts
     * @param {() => object|null} opts.getLayout the dock's engine layout
     * @param {() => void} opts.ensureClock
     */
    constructor({getLayout, ensureClock}) {
        this._getLayout = getLayout;
        this._ensureClock = ensureClock;
        this._watches = [];
    }

    /**
     * Shell.App `windows-changed` and `window-created` are the signals GNOME
     * actually emits for a new window.
     */
    bounce(app, key) {
        if (!this._getLayout()?.startSlotBounce(key))
            return;
        this._ensureClock();
        const before = new Set();
        try {
            for (const win of app.get_windows?.() ?? [])
                before.add(win.get_stable_sequence());
        } catch {
            // app has no window list yet
        }
        const watch = {winId: 0, createdId: 0, timeout: 0, stopped: false};
        watch.stop = () => {
            if (watch.stopped)
                return;
            watch.stopped = true;
            try {
                if (watch.winId)
                    app.disconnect(watch.winId);
            } catch {
                // already gone
            }
            try {
                if (watch.createdId)
                    global.display.disconnect(watch.createdId);
            } catch {
                // already gone
            }
            if (watch.timeout) {
                GLib.source_remove(watch.timeout);
                watch.timeout = 0;
            }
            this._watches = this._watches.filter(item => item !== watch);
            this._getLayout()?.stopSlotBounce(key);
        };
        const isNewWindow = win => {
            if (!win)
                return false;
            let seq = null;
            try {
                seq = win.get_stable_sequence();
            } catch {
                return false;
            }
            if (before.has(seq))
                return false;
            try {
                return Shell.WindowTracker.get_default().get_window_app(win) === app;
            } catch {
                return false;
            }
        };
        try {
            watch.winId = app.connect('windows-changed', () => {
                let windows = [];
                try {
                    windows = app.get_windows();
                } catch {
                    return;
                }
                if (windows.some(win => !before.has(win.get_stable_sequence())))
                    watch.stop();
            });
        } catch {
            // signal missing
        }
        try {
            watch.createdId = global.display.connect('window-created', (_display, win) => {
                if (isNewWindow(win))
                    watch.stop();
            });
        } catch {
            // display signal missing
        }
        watch.timeout = GLib.timeout_add(GLib.PRIORITY_DEFAULT, LAUNCH_BOUNCE_CAP_MS, () => {
            watch.timeout = 0;
            watch.stop();
            return GLib.SOURCE_REMOVE;
        });
        this._watches.push(watch);
    }

    destroy() {
        for (const watch of [...this._watches])
            watch.stop();
        this._watches = [];
    }
}
