/**
 * Which items a dock shows and how each icon is dressed: slot keys,
 * visible-item filtering, icon/name, running count, badges, and the
 * app/window watches that keep running indicators current.
 *
 * Product policy only; slot geometry stays in the engine layout.
 */

import Gio from 'gi://Gio';
import Shell from 'gi://Shell';

import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {ItemKind, resolveApp, iconNameForUri, displayNameForUri, makeShowAppsItem, serializeDescriptor} from '../items.js';
import {readAppFolder} from './contents/appFolders.js';
import {filterInterestingWindows} from './input/appActions.js';

/** Stable engine slot id for an item; the same item keeps its slot across rebuilds. */
export function slotKeyForItem(item) {
    if (!item)
        return null;
    if (item.kind === ItemKind.APP)
        return `app:${item.id}`;
    if (item.kind === ItemKind.WINDOW)
        return `win:${item.seq}`;
    if (item.kind === ItemKind.LOCATION)
        return `loc:${item.id}`;
    if (item.kind === ItemKind.SHOW_APPS)
        return 'show-apps';
    if (item.kind === ItemKind.FILE || item.kind === ItemKind.FOLDER)
        return `${item.kind}:${item.id}`;
    if (item.kind === ItemKind.STACK)
        return serializeDescriptor(item) ?? null;
    if (item.kind === ItemKind.APP_FOLDER)
        return `app-folder:${item.id}`;
    return null;
}

/** App windows that count for this dock's monitor and workspace settings. */
export function interestingWindows(app, cfg, monitorIndex) {
    const ws = global.workspace_manager.get_active_workspace();
    return filterInterestingWindows(app.get_windows(), {
        activeWorkspaceIndex: ws.index(),
        monitorIndex,
        isolateWorkspaces: cfg.isolateWorkspaces,
        isolateMonitors: cfg.isolateMonitors,
        urgentAgnostic: cfg.workspaceAgnosticUrgentWindows,
        isUrgent: w => w.urgent || w.demandsAttention,
    });
}

/**
 * @param {object[]} modelItems
 * @param {object} cfg settings snapshot
 * @param {(appId: string) => boolean} hasWindows
 * @param {(seq: number, appId: string|null) => boolean} [windowVisible]
 */
export function visibleItems(modelItems, cfg, hasWindows, windowVisible = null) {
    const items = [];
    const showApps = cfg.showShowAppsButton ? makeShowAppsItem() : null;

    if (showApps && cfg.showAppsAtTop)
        items.push(showApps);

    for (const item of modelItems) {
        if (item.kind === ItemKind.SHOW_APPS)
            continue;
        if (item.kind === ItemKind.APP) {
            if (item._ephemeral) {
                if (!cfg.showRunning)
                    continue;
                if (cfg.runningAppsExclusions?.includes(item.id))
                    continue;
                // _launching: shown from activate() until a window is tracked.
                if (!hasWindows(item.id) && !item._launching)
                    continue;
            } else if (!cfg.showFavorites) {
                // Pinned but favorites hidden: still show if running & allowed
                if (!cfg.showRunning ||
                    cfg.runningAppsExclusions?.includes(item.id) ||
                    (!hasWindows(item.id) && !item._launching))
                    continue;
            }
        }
        if (item.kind === ItemKind.WINDOW) {
            if (windowVisible && !windowVisible(item.seq, item.appId ?? null))
                continue;
        }
        if (item.kind === ItemKind.LOCATION && item.id === 'trash' && !cfg.showTrash)
            continue;
        items.push(item);
    }

    if (showApps && !cfg.showAppsAtTop)
        items.push(showApps);

    return items;
}

/**
 * @param {import('./dockItem.js').DockItemActor} actor
 * @param {object} item
 * @param {object} cfg
 * @param {(app: Shell.App) => number} windowCount
 * @param {import('./dock.js').Dock} dock
 */
export function populateIcon(actor, item, cfg, windowCount, dock) {
    const indicator = cfg.runningIndicator;
    if (item.kind === ItemKind.APP) {
        const app = resolveApp(item.id);
        if (app) {
            actor.setIcon(app.app_info.get_icon());
            actor.setRunning(windowCount(app), indicator);
            actor.accessible_name = app.get_name();
        }
    } else if (item.kind === ItemKind.WINDOW) {
        const app = item.appId ? resolveApp(item.appId) : null;
        if (app) {
            actor.setIcon(app.app_info.get_icon());
            actor.accessible_name = app.get_name();
        } else {
            actor.setIcon(Gio.ThemedIcon.new('application-x-executable'));
            actor.accessible_name = _('Window');
        }
        actor.setRunning(0, indicator);
    } else if (item.kind === ItemKind.SHOW_APPS) {
        actor.setIcon(Gio.ThemedIcon.new('view-app-grid-symbolic'));
        actor.accessible_name = _('Show Apps');
        actor.setRunning(0, indicator);
        actor.add_style_class_name('show-apps');
    } else if (item.kind === ItemKind.LOCATION) {
        actor.setIcon(item.icon ?? Gio.ThemedIcon.new(item.iconName ?? 'folder'));
        actor.accessible_name = item.name ?? item.id;
        actor.setRunning(item.running ? 1 : 0, indicator);
    } else if (item.kind === ItemKind.FILE || item.kind === ItemKind.FOLDER) {
        actor.setIcon(iconNameForUri(item.id));
        actor.accessible_name = displayNameForUri(item.id);
        actor.setRunning(0, indicator);
    } else if (item.kind === ItemKind.STACK) {
        const first = item.children?.[0];
        if (first?.kind === ItemKind.APP) {
            const app = resolveApp(first.id);
            if (app)
                actor.setIcon(app.app_info.get_icon());
        } else if (first) {
            actor.setIcon(iconNameForUri(first.id));
        } else {
            actor.setIcon(Gio.ThemedIcon.new('folder'));
        }
        actor.accessible_name = _('Stack');
        actor.setRunning(0, indicator);
        actor.add_style_class_name('gnomex-stack-icon');
    } else if (item.kind === ItemKind.APP_FOLDER) {
        // Empty or unavailable folders must still be removable from the dock.
        actor.setIcon(Gio.ThemedIcon.new('folder'));
        if (!dock.manager?.launcherFolders?.attach(actor, item.id, dock))
            actor.accessible_name = readAppFolder(item.id).name;
        actor.setRunning(0, indicator);
    }
}

/**
 * Unity launcher count/progress and notification count on an app icon.
 * Returns true when the app asks for attention.
 */
export function updateItemBadges(actor, item, cfg, manager) {
    if (item.kind !== ItemKind.APP || !manager || !cfg.showIconsEmblems)
        return false;
    const entry = manager.launcherAPI?.getEntry?.(item.id);
    let count = 0;
    if (entry?.['count-visible'] && entry.count > 0)
        count = entry.count;
    if (cfg.showIconsNotificationsCounter) {
        const n = manager.notifications?.getAppNotificationsCount?.(item.id) ?? 0;
        if (!(cfg.applicationCounterOverridesNotifications && count > 0))
            count += n;
    }
    actor.setBadgeCount(count);
    actor.setProgress(entry?.['progress-visible'] ? entry.progress ?? -1 : -1);
    actor.setUpdating(!!entry?.updating);
    if (!entry?.urgent)
        return false;
    actor.setUrgent(true);
    return true;
}

/**
 * Keeps running indicators current. window-created fires before the window
 * is on the taskbar and often before it belongs to an app, so each window
 * is watched until it is unmanaged.
 */
export class RunningWatch {
    /** @param {() => void} onChange */
    constructor(onChange) {
        this._onChange = onChange;
        this._apps = new Map();
        this._windows = new Set();
        this._signalIds = [];

        this._connect(global.display, 'window-created', (_display, win) => this.watchWindow(win));
        let existing = [];
        try {
            existing = global.display.list_all_windows?.() ?? [];
        } catch {
            existing = [];
        }
        for (const win of existing)
            this.watchWindow(win);
    }

    watchApp(app) {
        if (!app || !this._apps)
            return;
        const id = app.get_id?.();
        if (!id || this._apps.has(id))
            return;
        let sid = 0;
        try {
            sid = app.connect('windows-changed', () => this._onChange?.());
        } catch {
            return;
        }
        this._apps.set(id, {app, sid});
    }

    watchWindow(win) {
        if (!win || !this._windows || this._windows.has(win))
            return;
        this._windows.add(win);
        const refresh = () => {
            try {
                this.watchApp(Shell.WindowTracker.get_default().get_window_app(win));
            } catch {
                // window is not tracked yet
            }
            this._onChange?.();
        };
        this._connect(win, 'notify::skip-taskbar', refresh);
        this._connect(win, 'notify::gtk-application-id', refresh);
        this._connect(win, 'notify::wm-class', refresh);
        // Wayland app-id / class often arrives after window-created.
        this._connect(win, 'notify::wm-class-instance', refresh);
        this._connect(win, 'unmanaged', () => {
            this._windows?.delete(win);
            this._onChange?.();
        });
        refresh();
    }

    destroy() {
        for (const {app, sid} of this._apps.values()) {
            try {
                app.disconnect(sid);
            } catch {
                // already gone
            }
        }
        for (const [obj, id] of this._signalIds) {
            try {
                obj.disconnect(id);
            } catch {
                // already gone
            }
        }
        this._signalIds = [];
        this._apps = null;
        this._windows = null;
        this._onChange = null;
    }

    _connect(obj, signal, callback) {
        try {
            this._signalIds.push([obj, obj.connect(signal, callback)]);
        } catch {
            // property missing on this shell
        }
    }
}
