/**
 * DockManager — one Dock per monitor, shared ItemModel, WM hooks, subsystems.
 */

import GLib from 'gi://GLib';
import Meta from 'gi://Meta';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {ItemModel} from './items.js';
import {Dock} from './dock/dock.js';
import {MethodInjections, SignalTracker} from './shell/shellPatch.js';
import {OverviewIntegration} from './shell/overview.js';
import {LauncherFolders} from './shell/launcherFolders.js';
import {IsolationManager} from './shell/isolation.js';
import {LocationsManager} from './services/locations.js';
import {LauncherAPI} from './services/launcherAPI.js';
import {NotificationsMonitor} from './services/notificationsMonitor.js';
import {Hotkeys} from './shell/hotkeys.js';
import {AppSpread} from './shell/appSpread.js';
import {captureWindowGeometry} from './dock/windows/windowGeometry.js';
import {isSteamClient, shouldDockMinimized} from './dock/windows/restorePlan.js';
import {loadAnimationLibrary} from './animationLibrary.js';
import {ANIMATION_SETTINGS} from './animationPresets.js';
import {FOLDER_KEYS} from './folderIcons.js';
import {stopPowerProfile, watchPowerProfile} from './powerProfile.js';
import {requestWindowRedraw} from '../engine/adapters/gnomeWindows.js';

function needsRepaintWorkaround(win) {
    return win && !win.skip_taskbar && win.get_client_type() === Meta.WindowClientType.X11 &&
        win.get_window_type() === Meta.WindowType.NORMAL &&
        isSteamClient(win.get_wm_class(), win.get_wm_class_instance());
}

export class DockManager {
    /**
     * @param {object} opts
     * @param {import('./settings.js').Settings} opts.settings
     * @param {import('resource:///org/gnome/shell/extensions/extension.js').Extension} opts.extension
     */
    constructor({settings, extension}) {
        this.settings = settings;
        this.extension = extension;
        this.patches = new MethodInjections();
        this.signals = new SignalTracker();
        this._docks = [];
        this.mainDock = null;
        this.model = new ItemModel(settings);
        this._frozenGeometry = new Map();

        this.notifications = new NotificationsMonitor({settings});
        this.launcherAPI = new LauncherAPI();
        this.appSpread = new AppSpread({patches: this.patches});
        this.locations = new LocationsManager({
            settings,
            model: this.model,
            manager: this,
        });
        this.isolation = new IsolationManager({
            settings,
            model: this.model,
            patches: this.patches,
            manager: this,
        });
        this.overview = new OverviewIntegration({
            manager: this,
            patches: this.patches,
            settings,
        });
        this.launcherFolders = new LauncherFolders(this.overview.overviewControls, this.patches);
        this.hotkeys = new Hotkeys({
            settings,
            manager: this,
        });

        loadAnimationLibrary(extension.path || extension.dir?.get_path?.());
        watchPowerProfile();
        this._createDocks();
        this.overview.enable();
        this.isolation.enable();
        this.locations.enable();
        this.hotkeys.enable();
        this._installMinimizeHooks();
        this._watchExistingWindows();

        this.signals.connect(Main.layoutManager, 'monitors-changed', () => this._recreateDocks());
        this.signals.connect(global.display, 'workareas-changed', () => {
            for (const d of this._docks)
                d.positionDock();
        });
        settings.connectAny((_s, key) => {
            // Each dock already listens for local appearance changes. Don't
            // rebind hotkeys or rebuild location rows on each editor step.
            if (ANIMATION_SETTINGS.includes(key) || FOLDER_KEYS.includes(key) ||
                key === 'genie-hardware-status' || key === 'custom-themes' ||
                key === 'active-custom-theme' || key === 'theme')
                return;
            this._onSettingsChanged();
        });
    }

    get docks() {
        return this._docks;
    }

    get cfg() {
        return this.settings.snapshot();
    }

    dockForMonitor(monitorIndex) {
        return this._docks.find(d => d.monitorIndex === monitorIndex) ?? this.mainDock;
    }

    _resolvePreferredMonitorIndex() {
        const cfg = this.cfg;
        const lm = Main.layoutManager;
        const n = lm.monitors.length;
        if (n === 0)
            return 0;

        if (cfg.preferredMonitor === -2) {
            const connector = cfg.preferredMonitorByConnector;
            if (connector && connector !== 'primary') {
                try {
                    const mm = global.backend.get_monitor_manager?.() ??
                        Meta.MonitorManager.get?.();
                    const idx = mm?.get_monitor_for_connector?.(connector) ?? -1;
                    if (idx >= 0 && idx < n)
                        return idx;
                } catch {
                    // fall through
                }
            }
            return lm.primaryIndex;
        }
        if (cfg.preferredMonitor < 0)
            return lm.primaryIndex;
        return (lm.primaryIndex + cfg.preferredMonitor) % n;
    }

    _createDocks() {
        this._destroyDocks();
        const lm = Main.layoutManager;
        if (!lm.monitors.length)
            return;

        const preferred = this._resolvePreferredMonitorIndex();
        const cfg = this.cfg;
        const main = new Dock({
            settings: this.settings,
            extension: this.extension,
            manager: this,
            model: this.model,
            monitorIndex: preferred,
            isMain: true,
        });
        this.mainDock = main;
        this._docks.push(main);

        if (cfg.multiMonitor) {
            for (let i = 0; i < lm.monitors.length; i++) {
                if (i === preferred)
                    continue;
                this._docks.push(new Dock({
                    settings: this.settings,
                    extension: this.extension,
                    manager: this,
                    model: this.model,
                    monitorIndex: i,
                    isMain: false,
                }));
            }
        }

        this.overview?.bindMainDock?.(main);
        this._dockExistingMinimized();
    }

    /** Thumbnails for windows that were minimized before this dock existed. */
    _dockExistingMinimized() {
        let actors = [];
        try {
            actors = global.get_window_actors?.() ?? [];
        } catch {
            actors = [];
        }
        for (const actor of actors) {
            const meta = actor?.meta_window;
            if (!shouldDockMinimized(meta))
                continue;
            const mon = meta.get_monitor?.() ?? -1;
            this.dockForMonitor(mon)?.dockedWindows?.dockSettled(actor);
        }
        // The dock actor is not on the stage yet. A sync now places the
        // clones against a zero origin, so they miss the slots. Place them
        // again once layout has a real position.
        this._resyncDockedWindows();
        for (const dock of this._docks)
            dock?.nudgeDockedClones?.();
    }

    _resyncDockedWindows() {
        const sync = () => {
            for (const dock of this._docks)
                this._syncDockWhenAllocated(dock);
        };
        this._clearResyncLater();
        this._resyncLaterId = global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            this._resyncLaterId = 0;
            sync();
            return GLib.SOURCE_REMOVE;
        });
    }

    _clearResyncLater() {
        if (this._resyncLaterId) {
            global.compositor.get_laters().remove(this._resyncLaterId);
            this._resyncLaterId = 0;
        }
    }

    _syncDockWhenAllocated(dock) {
        const actor = dock?.actor;
        if (!actor)
            return;
        if (actor.width > 0 && actor.height > 0) {
            dock.applyScene();
            return;
        }
        const id = actor.connect('notify::allocation', () => {
            if (!(actor.width > 0) || !(actor.height > 0))
                return;
            try {
                actor.disconnect(id);
            } catch {
                // already gone
            }
            dock.applyScene();
        });
    }

    _destroyDocks() {
        for (const d of this._docks) {
            try {
                d.destroy();
            } catch {
                // ignore
            }
        }
        this._docks = [];
        this.mainDock = null;
    }

    _recreateDocks() {
        this._createDocks();
    }

    _onSettingsChanged() {
        const cfg = this.cfg;
        // Multi-monitor / preferred monitor may need a recreate.
        const wantCount = cfg.multiMonitor ? Main.layoutManager.monitors.length : 1;
        const preferred = this._resolvePreferredMonitorIndex();
        if (this._docks.length !== wantCount ||
            this.mainDock?.monitorIndex !== preferred) {
            this._recreateDocks();
            return;
        }
        for (const d of this._docks)
            d.onSettingsChanged?.();
        this.isolation?.update?.();
        this.locations?.update?.();
        this.hotkeys?.update?.();
    }

    _installMinimizeHooks() {
        const wm = Main.wm;
        if (!wm._gnomexOriginalShouldAnimateActor && wm._shouldAnimateActor) {
            wm._gnomexOriginalShouldAnimateActor = wm._shouldAnimateActor.bind(wm);
            wm._shouldAnimateActor = (actor, types) => {
                const stack = new Error().stack;
                if (stack &&
                    (stack.includes('_minimizeWindow') ||
                     stack.includes('_unminimizeWindow')))
                    return false;
                return wm._gnomexOriginalShouldAnimateActor(actor, types);
            };
        }

        // A monitor can change while minimized. Only the original owner
        // has the live flight and can finish it and release its source.
        const owner = win => this._docks.find(dock => dock.dockedWindows?.isDocked(win));
        this.signals.connect(global.display, 'notify::focus-window', () => {
            const win = global.display.focus_window;
            if (!win || win.minimized || !needsRepaintWorkaround(win))
                return;
            const actor = win.get_compositor_private();
            // Shell can skip the unminimize effect on a workspace change.
            // The regular restore path ignores an already returning window.
            owner(win)?.dockedWindows.onUnminimize(actor);
            requestWindowRedraw(actor);
        });
        this._minimizeId = global.window_manager.connect('minimize', (_w, actor) => {
            if (Main.overview.visible)
                return;
            try {
                const meta = actor.meta_window;
                if (!meta)
                    return;
                const dock = owner(meta) ?? this.dockForMonitor(meta.get_monitor());
                dock?.dockedWindows?.minimize(actor, {holdFrame: needsRepaintWorkaround(meta)});
            } catch (e) {
                console.error('GnomeX Dock: minimize handler error', e);
            }
        });
        this._unminimizeId = global.window_manager.connect('unminimize', (_w, actor) => {
            try {
                const meta = actor.meta_window;
                if (meta)
                    owner(meta)?.dockedWindows.onUnminimize(actor);
            } catch (e) {
                console.error('GnomeX Dock: unminimize handler error', e);
            }
        });
    }

    _removeMinimizeHooks() {
        if (this._minimizeId) {
            global.window_manager.disconnect(this._minimizeId);
            this._minimizeId = 0;
        }
        if (this._unminimizeId) {
            global.window_manager.disconnect(this._unminimizeId);
            this._unminimizeId = 0;
        }
        const wm = Main.wm;
        if (wm._gnomexOriginalShouldAnimateActor) {
            wm._shouldAnimateActor = wm._gnomexOriginalShouldAnimateActor;
            delete wm._gnomexOriginalShouldAnimateActor;
        }
    }

    /** Activate dock item at index (0-based) on the main dock. */
    activateAppAtIndex(index) {
        this.mainDock?.activateItemAt(index);
    }

    takeWindowGeometry(seq) {
        const geometry = this._frozenGeometry.get(seq) ?? null;
        this._frozenGeometry.delete(seq);
        return geometry;
    }

    _watchExistingWindows() {
        let windows = [];
        try {
            windows = global.display.list_all_windows?.() ?? [];
        } catch {
            windows = [];
        }
        for (const win of windows)
            this._watchWindow(win);
        this.signals.connect(global.display, 'window-created', (_display, win) => {
            this._watchWindow(win);
        });
    }

    _watchWindow(win) {
        if (!win)
            return;
        this.signals.connect(win, 'notify::minimized', () => {
            this._rememberWindowGeometry(win);
        });
        if (win.minimized)
            this._rememberWindowGeometry(win);
    }

    _rememberWindowGeometry(win) {
        const seq = win.get_stable_sequence?.();
        if (seq == null)
            return;
        if (!win.minimized) {
            this._frozenGeometry.delete(seq);
            return;
        }
        const geometry = captureWindowGeometry(win);
        if (geometry)
            this._frozenGeometry.set(seq, geometry);
    }

    showOverlay() {
        const cfg = this.cfg;
        for (const dock of this._docks) {
            if (cfg.hotkeysOverlay)
                dock.showHotkeyOverlay?.(true);
            if (cfg.hotkeysShowDock)
                dock.visibility?.requestShow?.();
        }
        if (this._overlayTimeout) {
            try {
                GLib.source_remove(this._overlayTimeout);
            } catch {
                // ignore
            }
        }
        this._overlayTimeout = GLib.timeout_add(
            GLib.PRIORITY_DEFAULT,
            Math.round(cfg.shortcutTimeout * 1000),
            () => {
                this._overlayTimeout = 0;
                for (const dock of this._docks)
                    dock.showHotkeyOverlay?.(false);
                for (const dock of this._docks)
                    dock.visibility?.update?.();
                return GLib.SOURCE_REMOVE;
            });
    }

    destroy() {
        this._clearResyncLater();
        this._removeMinimizeHooks();
        this.hotkeys?.destroy();
        this.overview?.destroy();
        this.isolation?.destroy();
        this.locations?.destroy();
        this.appSpread?.destroy();
        this.launcherAPI?.destroy();
        this.notifications?.destroy();
        this._destroyDocks();
        this.launcherFolders?.destroy();
        this.model?.destroy();
        this.model = null;
        this.signals.destroy();
        this.patches.destroy();
        stopPowerProfile();
        if (this._overlayTimeout) {
            try {
                GLib.source_remove(this._overlayTimeout);
            } catch {
                // ignore
            }
            this._overlayTimeout = 0;
        }
    }
}
