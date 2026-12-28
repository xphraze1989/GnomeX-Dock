/**
 * Dock item model and persistence.
 *
 * Descriptor strings:
 *   app:<desktop-id>
 *   file:<uri>
 *   folder:<uri>
 *   stack:<json-array-of-descriptors>
 *   app-folder:<launcher-folder-id>
 */

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Shell from 'gi://Shell';

import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';

import {
    addAppsToFolder,
    appFolderSettings,
    createAppFolder,
    prepareFolderMove,
    readAppFolder,
    removeAppFolder,
    reorderFolderApps,
} from './dock/contents/appFolders.js';

export const ItemKind = {
    APP: 'app',
    FILE: 'file',
    FOLDER: 'folder',
    WINDOW: 'window',
    STACK: 'stack',
    APP_FOLDER: 'app-folder',
    LOCATION: 'location',
    SHOW_APPS: 'show-apps',
};

export function parseDescriptor(desc) {
    if (!desc || typeof desc !== 'string')
        return null;
    const colon = desc.indexOf(':');
    if (colon < 1)
        return null;
    const kind = desc.slice(0, colon);
    const payload = desc.slice(colon + 1);
    if (kind === ItemKind.STACK) {
        try {
            const children = JSON.parse(payload);
            if (!Array.isArray(children))
                return null;
            return {kind, children: children.map(parseDescriptor).filter(Boolean)};
        } catch {
            return null;
        }
    }
    if (kind === ItemKind.APP || kind === ItemKind.FILE || kind === ItemKind.FOLDER ||
        kind === ItemKind.APP_FOLDER)
        return {kind, id: payload};
    return null;
}

export function serializeDescriptor(item) {
    if (!item)
        return null;
    if (item.kind === ItemKind.STACK) {
        const children = (item.children || [])
            .map(serializeDescriptor)
            .filter(Boolean);
        return `stack:${JSON.stringify(children)}`;
    }
    if (item.kind === ItemKind.APP)
        return `app:${item.id}`;
    if (item.kind === ItemKind.FILE)
        return `file:${item.id}`;
    if (item.kind === ItemKind.FOLDER)
        return `folder:${item.id}`;
    if (item.kind === ItemKind.APP_FOLDER)
        return `app-folder:${item.id}`;
    return null;
}

export function makeAppItem(appId) {
    return {kind: ItemKind.APP, id: appId, windows: []};
}

export function makeFileItem(uri, isFolder = false) {
    return {
        kind: isFolder ? ItemKind.FOLDER : ItemKind.FILE,
        id: uri,
    };
}

export function makeAppFolderItem(folderId) {
    return {kind: ItemKind.APP_FOLDER, id: folderId};
}

export function appFolderChildren(folderId) {
    return readAppFolder(folderId).apps.map(id => ({kind: ItemKind.APP, id}));
}

export function makeStackItem(children) {
    return {kind: ItemKind.STACK, children: children.slice()};
}

/**
 * Transient slot for an extra window that cannot share the app icon as its
 * minimize destination (second instance / additional window). Created while
 * the window is open, not only at minimize. Never persisted.
 * `seq` is Meta.Window.get_stable_sequence().
 */
export function makeWindowItem(seq, appId) {
    return {kind: ItemKind.WINDOW, seq, appId};
}

/**
 * Dock location item (trash, mounts). Never persisted.
 * @param {object} opts
 * @param {string} opts.id
 * @param {string} [opts.name]
 * @param {string|null} [opts.uri]
 * @param {string} [opts.iconName]
 * @param {Gio.Icon} [opts.icon]
 * @param {Array<{id: string, label: string, run?: Function}>} [opts.actions]
 */
export function makeLocationItem(opts = {}) {
    return {
        kind: ItemKind.LOCATION,
        id: opts.id,
        name: opts.name ?? opts.id,
        uri: opts.uri ?? null,
        iconName: opts.iconName ?? null,
        icon: opts.icon ?? null,
        empty: opts.empty,
        itemCount: opts.itemCount,
        volume: opts.volume ?? null,
        mount: opts.mount ?? null,
        actions: opts.actions ? opts.actions.slice() : [],
    };
}

/**
 * Show Applications button. Never persisted; placement is dock-side.
 */
export function makeShowAppsItem() {
    return {kind: ItemKind.SHOW_APPS, id: 'show-apps'};
}

/**
 * Resolve a Shell.App from an app id / desktop file id.
 */
export function resolveApp(appId) {
    if (!appId)
        return null;
    const appSystem = Shell.AppSystem.get_default();
    let app = appSystem.lookup_app(appId);
    if (app)
        return app;
    if (!appId.endsWith('.desktop'))
        app = appSystem.lookup_app(`${appId}.desktop`);
    return app;
}

export function iconNameForUri(uri) {
    try {
        const file = Gio.File.new_for_uri(uri);
        const info = file.query_info('standard::icon,standard::content-type',
            Gio.FileQueryInfoFlags.NONE, null);
        const icon = info.get_icon();
        if (icon)
            return icon;
        const ctype = info.get_content_type();
        if (ctype)
            return Gio.content_type_get_icon(ctype);
    } catch {
        // fall through
    }
    return Gio.ThemedIcon.new('text-x-generic');
}

export function displayNameForUri(uri) {
    try {
        const file = Gio.File.new_for_uri(uri);
        const info = file.query_info('standard::display-name',
            Gio.FileQueryInfoFlags.NONE, null);
        return info.get_display_name();
    } catch {
        try {
            return GLib.filename_display_basename(
                Gio.File.new_for_uri(uri).get_path() ?? uri);
        } catch {
            return uri;
        }
    }
}

export function isDirectoryUri(uri) {
    try {
        const file = Gio.File.new_for_uri(uri);
        const info = file.query_info('standard::type',
            Gio.FileQueryInfoFlags.NONE, null);
        return info.get_file_type() === Gio.FileType.DIRECTORY;
    } catch {
        return false;
    }
}

/**
 * Manages the ordered list of dock items and favorites persistence.
 */
export class ItemModel {
    constructor(settings) {
        this._settings = settings;
        this._items = [];
        this._listeners = [];
        this._appSystem = Shell.AppSystem.get_default();
        this._signalIds = [];
        this._favorites = null;
        this._favoritesChangedId = 0;
        this._favoriteIds = new Set();
        this._folderWatches = [];

        this._loadPinned();
        this._syncRunning();
        this._watchFavorites();

        this._signalIds.push(
            this._appSystem.connect('app-state-changed', () => this._syncRunning()));
        this._signalIds.push(
            this._appSystem.connect('installed-changed', () => {
                this._loadPinned();
                this._syncRunning();
            }));
    }

    get items() {
        return this._items;
    }

    onChanged(callback) {
        this._listeners.push(callback);
        return () => {
            this._listeners = this._listeners.filter(cb => cb !== callback);
        };
    }

    _notify() {
        if (this._movingApp)
            return;
        this._rewatchFolders();
        for (const cb of this._listeners)
            cb(this._items);
    }

    _rewatchFolders() {
        for (const [settings, id] of this._folderWatches) {
            try {
                settings.disconnect(id);
            } catch {
                // already disconnected
            }
        }
        this._folderWatches = [];
        for (const item of this._items) {
            if (item.kind !== ItemKind.APP_FOLDER)
                continue;
            try {
                const settings = appFolderSettings(item.id);
                const id = settings.connect('changed', () => this._notify());
                this._folderWatches.push([settings, id]);
            } catch {
                // folder settings unavailable
            }
        }
    }

    _appsOf(item) {
        if (!item)
            return [];
        if (item.kind === ItemKind.APP)
            return [item.id];
        if (item.kind === ItemKind.APP_FOLDER)
            return readAppFolder(item.id).apps;
        return [];
    }

    _isInDockedFolder(appId) {
        return this._items.some(item =>
            item.kind === ItemKind.APP_FOLDER &&
            readAppFolder(item.id).apps.includes(appId));
    }

    _loadPinned() {
        const pinned = this._settings.getStrv('pinned-items');
        const items = [];
        for (const desc of pinned) {
            const parsed = parseDescriptor(desc);
            if (!parsed)
                continue;
            if (parsed.kind === ItemKind.APP) {
                const app = resolveApp(parsed.id);
                if (!app)
                    continue;
                items.push(makeAppItem(app.get_id()));
            } else if (parsed.kind === ItemKind.FILE || parsed.kind === ItemKind.FOLDER) {
                items.push(parsed);
            } else if (parsed.kind === ItemKind.STACK || parsed.kind === ItemKind.APP_FOLDER) {
                items.push(parsed);
            }
        }

        // Seed from shell favorites if we have no pinned list yet.
        if (items.length === 0 && pinned.length === 0) {
            const favorites = global.settings.get_strv('favorite-apps');
            for (const id of favorites) {
                const app = resolveApp(id);
                if (app)
                    items.push(makeAppItem(app.get_id()));
            }
            this._persist(items);
        }

        // Transient slots survive a reload of the pinned list.
        const windows = this._items.filter(i => i.kind === ItemKind.WINDOW);
        const locations = this._items.filter(i => i.kind === ItemKind.LOCATION);
        const showApps = this._items.filter(i => i.kind === ItemKind.SHOW_APPS);
        this._items = items;
        for (const w of windows)
            this._insertWindowItem(w);
        this._items.push(...locations, ...showApps);
    }

    _insertWindowItem(item) {
        let at = this._items.length;
        const anchor = this._items.findIndex(i =>
            i.kind === ItemKind.APP && i.id === item.appId);
        if (anchor >= 0) {
            at = anchor + 1;
            while (at < this._items.length &&
                   this._items[at].kind === ItemKind.WINDOW &&
                   this._items[at].appId === item.appId)
                at++;
        }
        this._items.splice(at, 0, item);
        return at;
    }

    findWindowItemIndex(seq) {
        return this._items.findIndex(i => i.kind === ItemKind.WINDOW && i.seq === seq);
    }

    /** Add a transient slot for window `seq` right after its app. */
    addWindowItem(seq, appId) {
        const existing = this.findWindowItemIndex(seq);
        if (existing >= 0)
            return existing;
        const at = this._insertWindowItem(makeWindowItem(seq, appId));
        this._notify();
        return at;
    }

    removeWindowItem(seq) {
        const idx = this.findWindowItemIndex(seq);
        if (idx < 0)
            return;
        this._items.splice(idx, 1);
        this._notify();
    }

    _persist(items = this._items) {
        const descs = items
            .filter(i =>
                i.kind !== ItemKind.WINDOW &&
                i.kind !== ItemKind.LOCATION &&
                i.kind !== ItemKind.SHOW_APPS)
            .filter(i => {
                // Running-only unpinned apps are not persisted.
                if (i.kind === ItemKind.APP && i._ephemeral)
                    return false;
                return true;
            })
            .map(serializeDescriptor)
            .filter(Boolean);
        this._settings.setStrv('pinned-items', descs);
    }

    /** Notify listeners without mutating the list (e.g. isolation refresh). */
    notify() {
        this._notify();
    }

    /**
     * Replace all LOCATION items, appending `items` at the end of the model.
     * @param {object[]} items
     */
    setLocationItems(items) {
        this._items = this._items.filter(i => i.kind !== ItemKind.LOCATION);
        if (items?.length)
            this._items.push(...items);
        this._notify();
    }

    _isPinnedApp(appId) {
        return this._items.some(i =>
            i.kind === ItemKind.APP && i.id === appId && !i._ephemeral);
    }

    _findAppItem(appId) {
        return this._items.find(i => i.kind === ItemKind.APP && i.id === appId);
    }

    /**
     * Public entry for docks that learn about windows before app-state-changed.
     * @param {Iterable<string>} [keepIds] launching app ids that must not be dropped
     *        before Shell marks them running (startup race / odd WM class apps).
     */
    syncRunning(keepIds = []) {
        this._syncRunning(keepIds);
    }

    /**
     * App ids Shell considers running, plus anything WindowTracker can already
     * attach to a mapped window. Taskbars follow windows; get_running() alone
     * misses apps still STARTING or with a delayed app-id match.
     */
    _collectRunningAppIds() {
        const ids = new Set();
        try {
            for (const app of this._appSystem.get_running() ?? []) {
                const id = app.get_id?.();
                if (id)
                    ids.add(id);
            }
        } catch {
            // AppSystem unavailable
        }
        try {
            const tracker = Shell.WindowTracker.get_default();
            const windows = global.display.list_all_windows?.() ?? [];
            for (const win of windows) {
                if (!win || win.skip_taskbar)
                    continue;
                let app = null;
                try {
                    app = tracker.get_window_app(win);
                } catch {
                    continue;
                }
                const id = app?.get_id?.();
                if (id)
                    ids.add(id);
            }
        } catch {
            // display / tracker unavailable
        }
        return ids;
    }

    _syncRunning(keepIds = []) {
        const runningIds = this._collectRunningAppIds();
        const keep = new Set(keepIds);

        // Drop ephemeral apps that are no longer running. Keep launching ids
        // through the STARTING gap so stack/folder launches stay visible.
        this._items = this._items.filter(i => {
            if (i.kind === ItemKind.APP && i._ephemeral &&
                !runningIds.has(i.id) && !keep.has(i.id) && !i._launching)
                return false;
            return true;
        });

        // Add every discovered running app (including folder members).
        for (const id of runningIds) {
            if (!this._findAppItem(id)) {
                const item = makeAppItem(id);
                item._ephemeral = true;
                this._insertEphemeralApp(item);
            } else {
                const item = this._findAppItem(id);
                if (item?._launching)
                    item._launching = false;
            }
        }

        this._notify();
    }

    _insertEphemeralApp(item) {
        let at = this._items.length;
        while (at > 0 &&
               (this._items[at - 1].kind === ItemKind.LOCATION ||
                this._items[at - 1].kind === ItemKind.SHOW_APPS))
            at--;
        this._items.splice(at, 0, item);
        return at;
    }

    /**
     * The app grid hides favorites. "Pin to Dash" only updates that list,
     * so a new favorite has to land here or the icon vanishes.
     */
    _watchFavorites() {
        try {
            this._favorites = AppFavorites.getAppFavorites();
        } catch {
            return;
        }
        const ids = this._readFavoriteIds();
        for (const id of ids) {
            if (this._isInDockedFolder(id))
                continue;
            if (!this._isPinnedApp(id))
                this.pinApp(id, this._indexBeforeExtras());
        }
        this._favoriteIds = ids;
        try {
            this._favoritesChangedId = this._favorites.connect(
                'changed', () => this._onFavoritesChanged());
        } catch {
            this._favoritesChangedId = 0;
        }
    }

    _readFavoriteIds() {
        const ids = new Set();
        try {
            for (const app of this._favorites?.getFavorites?.() ?? [])
                ids.add(app.get_id());
        } catch {
            // favorites unavailable
        }
        return ids;
    }

    _indexBeforeExtras() {
        let at = this._items.length;
        while (at > 0 &&
               (this._items[at - 1].kind === ItemKind.LOCATION ||
                this._items[at - 1].kind === ItemKind.SHOW_APPS))
            at--;
        return at;
    }

    _onFavoritesChanged() {
        const next = this._readFavoriteIds();
        const prev = this._favoriteIds;
        for (const id of next) {
            if (prev.has(id) || this._isInDockedFolder(id))
                continue;
            this.pinApp(id, this._indexBeforeExtras());
        }
        for (const id of prev) {
            if (!next.has(id))
                this.unpinApp(id);
        }
        this._favoriteIds = next;
    }

    pinApp(appId, index = -1) {
        const app = resolveApp(appId);
        if (!app)
            return;
        const id = app.get_id();
        let item = this._findAppItem(id);
        if (item) {
            item._ephemeral = false;
        } else {
            item = makeAppItem(id);
            if (index < 0 || index >= this._items.length)
                this._items.push(item);
            else
                this._items.splice(index, 0, item);
        }
        this._persist();
        this._notify();
    }

    unpinApp(appId) {
        const idx = this._items.findIndex(i =>
            i.kind === ItemKind.APP && i.id === appId);
        if (idx < 0)
            return;
        const app = resolveApp(appId);
        if (app && app.get_n_windows() > 0) {
            this._items[idx]._ephemeral = true;
        } else {
            this._items.splice(idx, 1);
        }
        this._persist();
        this._notify();
    }

    addUri(uri, index = -1) {
        const folder = isDirectoryUri(uri);
        const item = makeFileItem(uri, folder);
        // Avoid duplicates
        if (this._items.some(i =>
            (i.kind === ItemKind.FILE || i.kind === ItemKind.FOLDER) && i.id === uri))
            return;
        if (index < 0 || index >= this._items.length)
            this._items.push(item);
        else
            this._items.splice(index, 0, item);
        this._persist();
        this._notify();
    }

    removeAt(index) {
        if (index < 0 || index >= this._items.length)
            return;
        this._items.splice(index, 1);
        this._persist();
        this._notify();
    }

    moveItem(from, to) {
        if (from < 0 || from >= this._items.length)
            return;
        if (to < 0)
            to = 0;
        if (to >= this._items.length)
            to = this._items.length - 1;
        if (from === to)
            return;
        const [item] = this._items.splice(from, 1);
        this._items.splice(to, 0, item);
        this._persist();
        this._notify();
    }

    /**
     * Merge item at `from` onto item at `onto`, forming or extending a stack.
     */
    stackOnto(from, onto) {
        if (from === onto || from < 0 || onto < 0)
            return;
        if (from >= this._items.length || onto >= this._items.length)
            return;
        const moving = this._items[from];
        const target = this._items[onto];
        if (moving.kind === ItemKind.WINDOW || target.kind === ItemKind.WINDOW)
            return;
        if (moving.kind === ItemKind.LOCATION || target.kind === ItemKind.LOCATION ||
            moving.kind === ItemKind.SHOW_APPS || target.kind === ItemKind.SHOW_APPS)
            return;

        if (target.kind === ItemKind.STACK) {
            if (moving.kind === ItemKind.STACK)
                target.children.push(...moving.children);
            else
                target.children.push(moving);
            this._items.splice(from, 1);
        } else if (moving.kind === ItemKind.STACK) {
            const stack = makeStackItem([target, ...moving.children]);
            this._items[onto] = stack;
            this._items.splice(from, 1);
        } else {
            const stack = makeStackItem([target, moving]);
            this._items[onto] = stack;
            this._items.splice(from, 1);
        }
        this._persist();
        this._notify();
    }

    reorderAppFolder(folderId, visible, next) {
        if (!this._items.some(item => item.kind === ItemKind.APP_FOLDER && item.id === folderId))
            return false;
        try {
            return reorderFolderApps(folderId, visible, next);
        } catch (e) {
            console.error('GnomeX Dock: could not reorder the launcher folder', e);
            return false;
        }
    }

    /** One app crossing a folder boundary. `index` is in the destination
     * view; `onto` is a dock app to group with instead of inserting a pin. */
    moveFolderApp(appId, {from, to, index, onto}) {
        const pinned = folder => this._items.find(item =>
            item.kind === ItemKind.APP_FOLDER && item.id === folder.id);
        if (this._movingApp || !this._favorites || (!from && !to) || !resolveApp(appId) ||
            (from && !pinned(from)) || (to && !pinned(to)) ||
            (onto && (onto.kind !== ItemKind.APP || onto.id === appId || !this._items.includes(onto))) ||
            !this._settings.settings.is_writable('pinned-items') ||
            !global.settings.is_writable('favorite-apps'))
            return null;

        const group = onto && {id: onto.id, name: resolveApp(onto.id)?.get_name()};
        const edit = prepareFolderMove(appId, from, to, index, group);
        if (!edit)
            return null;
        // Folder and favorite changes can synchronously redisplay Shell views.
        // Publish one complete item list, never a half-moved app.
        this._movingApp = true;
        try {
            const previous = this._findAppItem(appId);
            let target;
            if (to) {
                target = pinned(to);
            } else if (onto) {
                target = makeAppFolderItem(edit.createdId);
                this._items[this._items.indexOf(onto)] = target;
            } else {
                target = makeAppItem(appId);
                this._items.splice(index, 0, target);
            }
            if (previous)
                this._items.splice(this._items.indexOf(previous), 1);
            if (from?.apps.length === 1)
                this._items.splice(this._items.indexOf(pinned(from)), 1);
            edit.apply();
            if (to || onto) {
                this._releaseFavorite(appId);
                if (onto)
                    this._releaseFavorite(onto.id);
            } else if (!this._favorites.isFavorite(appId)) {
                this._favoriteIds.add(appId);
                this._favorites.addFavorite(appId);
            }
            this._persist();
            return target;
        } finally {
            this._movingApp = false;
            this._notify();
        }
    }

    pinAppFolder(folderId, index = -1) {
        if (!folderId)
            return null;
        const existing = this._items.findIndex(item =>
            item.kind === ItemKind.APP_FOLDER && item.id === folderId);
        if (existing >= 0)
            return {kind: ItemKind.APP_FOLDER, id: folderId};
        const item = makeAppFolderItem(folderId);
        const at = index < 0 || index > this._items.length
            ? this._indexBeforeExtras()
            : index;
        this._items.splice(at, 0, item);
        this._persist();
        this._notify();
        return {kind: ItemKind.APP_FOLDER, id: folderId};
    }

    /**
     * Drop `from` onto `onto`. Apps become a launcher folder. Files stay a stack.
     * Returns the item that remains, or null when nothing was grouped.
     */
    groupInto(from, onto) {
        if (from === onto || from < 0 || onto < 0)
            return null;
        if (from >= this._items.length || onto >= this._items.length)
            return null;
        const moving = this._items[from];
        const target = this._items[onto];
        const files = new Set([ItemKind.FILE, ItemKind.FOLDER, ItemKind.STACK]);
        if (files.has(moving.kind) && files.has(target.kind)) {
            this.stackOnto(from, onto);
            const at = from < onto ? onto - 1 : onto;
            return {index: at};
        }
        if (!this._mergeIntoTarget(target, moving))
            return null;
        const kept = this._items[onto];
        this._items.splice(from, 1);
        const result = {index: this._items.indexOf(kept)};
        this._persist();
        this._notify();
        for (const appId of this._appsOf(moving))
            this._releaseFavorite(appId);
        if (target.kind === ItemKind.APP)
            this._releaseFavorite(target.id);
        return result;
    }

    /** An app that is not already a row item, dropped onto `onto`. */
    absorbApp(appId, onto) {
        const existing = this._items.findIndex(item =>
            item.kind === ItemKind.APP && item.id === appId);
        if (existing === onto)
            return {index: onto};
        if (existing >= 0)
            return this.groupInto(existing, onto);
        const target = this._items[onto];
        if (!target || !this._mergeIntoTarget(target, makeAppItem(appId)))
            return null;
        const kept = this._items[onto];
        this._persist();
        this._notify();
        this._releaseFavorite(appId);
        if (target.kind === ItemKind.APP)
            this._releaseFavorite(target.id);
        return {index: this._items.indexOf(kept)};
    }

    /** A launcher folder dropped onto `onto`. */
    absorbAppFolder(folderId, onto) {
        const existing = this._items.findIndex(item =>
            item.kind === ItemKind.APP_FOLDER && item.id === folderId);
        if (existing === onto)
            return {index: onto};
        if (existing >= 0)
            return this.groupInto(existing, onto);
        const target = this._items[onto];
        if (!target || !this._mergeIntoTarget(target, makeAppFolderItem(folderId)))
            return null;
        const kept = this._items[onto];
        this._persist();
        this._notify();
        if (target.kind === ItemKind.APP)
            this._releaseFavorite(target.id);
        return {index: this._items.indexOf(kept)};
    }

    absorbUris(uris, onto) {
        const target = this._items[onto];
        if (!target)
            return null;
        const children = [];
        for (const uri of uris ?? [])
            children.push(makeFileItem(uri, isDirectoryUri(uri)));
        if (!children.length)
            return null;
        if (target.kind === ItemKind.STACK) {
            target.children.push(...children);
        } else if (target.kind === ItemKind.FILE || target.kind === ItemKind.FOLDER) {
            this._items[onto] = makeStackItem([target, ...children]);
        } else {
            return null;
        }
        const kept = this._items[onto];
        this._persist();
        this._notify();
        return {index: this._items.indexOf(kept)};
    }

    _mergeIntoTarget(target, moving) {
        const apps = new Set([ItemKind.APP, ItemKind.APP_FOLDER]);
        if (apps.has(target.kind) && apps.has(moving.kind))
            return this._mergeApps(target, moving);
        return false;
    }

    _mergeApps(target, moving) {
        try {
            const incoming = this._appsOf(moving);
            if (target.kind === ItemKind.APP_FOLDER) {
                addAppsToFolder(target.id, incoming);
                if (moving.kind === ItemKind.APP_FOLDER && moving !== target)
                    removeAppFolder(moving.id);
                return true;
            }
            if (moving.kind === ItemKind.APP_FOLDER) {
                addAppsToFolder(moving.id, this._appsOf(target));
                const at = this._items.indexOf(target);
                if (at >= 0)
                    this._items[at] = moving;
                return true;
            }
            const name = resolveApp(target.id)?.get_name?.() || 'Folder';
            const id = createAppFolder([target.id, ...incoming], name);
            const at = this._items.indexOf(target);
            if (at >= 0)
                this._items[at] = makeAppFolderItem(id);
            return true;
        } catch (e) {
            console.error('GnomeX Dock: could not update the launcher folder', e);
            return false;
        }
    }

    _releaseFavorite(appId) {
        this._favoriteIds?.delete(appId);
        try {
            if (this._favorites?.isFavorite?.(appId))
                this._favorites.removeFavorite(appId);
        } catch {
            // favorites unavailable
        }
    }

    /**
     * Ensure a dock slot for a minimized / launched app.
     * Returns the index of the app item used as the landing slot.
     * @param {string} appId
     * @param {{launching?: boolean}} [opts] launching: show before windows map
     */
    ensureAppSlot(appId, {launching = false} = {}) {
        let item = this._findAppItem(appId);
        if (item) {
            if (launching && !item._launching) {
                item._launching = true;
                this._notify();
            }
            return this._items.indexOf(item);
        }
        const app = resolveApp(appId);
        if (!app)
            return -1;
        item = makeAppItem(app.get_id());
        item._ephemeral = true;
        if (launching)
            item._launching = true;
        const at = this._insertEphemeralApp(item);
        this._notify();
        return at;
    }

    /**
     * Keep dedicated window slots for every seq in `wanted` (seq → appId).
     * Drops window items that are not wanted and not listed in `keep`.
     * @param {Map<number, string|null>|Record<number, string|null>} wanted
     * @param {Iterable<number>} [keep] seqs that must survive (e.g. docked)
     */
    syncWindowItems(wanted, keep = []) {
        const want = wanted instanceof Map ? wanted : new Map(Object.entries(wanted).map(
            ([seq, appId]) => [Number(seq), appId]));
        const retain = new Set(keep);
        let changed = false;

        for (const [seq, appId] of want) {
            if (this.findWindowItemIndex(seq) >= 0)
                continue;
            this._insertWindowItem(makeWindowItem(seq, appId));
            changed = true;
        }

        for (let i = this._items.length - 1; i >= 0; i--) {
            const item = this._items[i];
            if (item.kind !== ItemKind.WINDOW)
                continue;
            if (want.has(item.seq) || retain.has(item.seq))
                continue;
            this._items.splice(i, 1);
            changed = true;
        }

        if (changed)
            this._notify();
        return changed;
    }

    destroy() {
        for (const id of this._signalIds)
            this._appSystem.disconnect(id);
        this._signalIds = [];
        if (this._favorites && this._favoritesChangedId) {
            try {
                this._favorites.disconnect(this._favoritesChangedId);
            } catch {
                // already disconnected
            }
        }
        this._favoritesChangedId = 0;
        this._favorites = null;
        for (const [settings, id] of this._folderWatches ?? []) {
            try {
                settings.disconnect(id);
            } catch {
                // already disconnected
            }
        }
        this._folderWatches = [];
        this._listeners = [];
        this._items = [];
    }
}
