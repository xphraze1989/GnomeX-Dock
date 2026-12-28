/**
 * GNOME owns the folder settings, membership, tile and modal. Each dock
 * needs its own FolderIcon: the app grid owns (and destroys) its drag source
 * and one Clutter actor cannot be parented on two monitors.
 */
import GObject from 'gi://GObject';

import * as AppDisplay from 'resource:///org/gnome/shell/ui/appDisplay.js';
import * as Layout from 'resource:///org/gnome/shell/ui/layout.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

// Shell 51 connects changed::name on this tile's private Gio.Settings
// without a lifetime owner. Blur my Shell pre-creates even unopened dialogs,
// so a rename after pin/unpin could otherwise write to their disposed labels.
function releaseNameListenerOnDestroy(dialog) {
    if (!dialog?._folder || !dialog._folderNameLabel)
        return;
    const settings = dialog._folder;
    const id = GObject.signal_handler_find(settings, {signalId: 'changed', detail: 'name'});
    if (id) {
        dialog.connect('destroy', () => {
            if (GObject.signal_handler_is_connected(settings, id))
                settings.disconnect(id);
        });
    }
}

export class LauncherFolders {
    constructor(controls, patches) {
        this._tiles = new Map();
        const display = controls?.appDisplay ?? controls?._appDisplay;
        // Private Shell 47–51 API. Leave the drawer intact on other layouts.
        if (!display?._redisplayWorkId || !display._folderSettings?.path ||
            !(display._items instanceof Map) || !Array.isArray(display._folderIcons) ||
            typeof display._loadApps !== 'function' || typeof display.getAppInfos !== 'function' ||
            typeof AppDisplay.FolderIcon?.prototype.open !== 'function')
            return;

        this._display = display;
        const tiles = this._tiles;
        this._restore = patches.inject(display, '_loadApps', function (original, ...args) {
            // Let Shell exclude the members first (including category-based
            // folders). Removing folder-children would spill them into the grid.
            const items = original.apply(this, args);
            if (!tiles.size)
                return items;
            const hidden = new Set(this._folderIcons.filter(icon => tiles.has(icon.id)));
            this._folderIcons = this._folderIcons.filter(icon => !hidden.has(icon));
            // _folderIcons is also Shell's live folder registry, used by
            // Blur my Shell for discovery. Only the return value is the grid.
            for (const copies of tiles.values())
                this._folderIcons.push(...copies);
            for (const icon of hidden) {
                releaseNameListenerOnDestroy(icon._dialog);
                // _redisplay destroys previously displayed items itself. Only
                // dispose newly constructed tiles that never enter the grid.
                if (this._items.get(icon.id) !== icon)
                    icon.destroy();
            }
            return items.filter(item => !hidden.has(item));
        });
    }

    attach(actor, id, dock) {
        const display = this._display;
        if (!display || !id || id.includes('/'))
            return false;

        // The app grid can still be awaiting its first deferred load at login.
        if (!display.getAppInfos())
            display._redisplay();
        const path = `${display._folderSettings.path}folders/${id}/`;
        const tile = new AppDisplay.FolderIcon(id, path, {
            getAppInfos: () => display.getAppInfos(),
            addFolderDialog: dialog => this._hostDialog(dialog, actor, dock),
            selectApp: appId => {
                if (display.mapped)
                    display.selectApp(appId);
            },
        });
        // The dock already supplies a tooltip, keyboard target and DnD delegate.
        tile.icon.label.hide();
        tile.reactive = false;
        tile.can_focus = false;
        tile.add_style_class_name('gnomex-folder-tile');
        actor.setAppFolder(tile);
        actor.accessible_name = tile.name;
        tile.icon.label.connect('notify::text', label => {
            actor.accessible_name = label.text;
        });

        // FolderIcon normally relies on AppDisplay to refresh its FolderView
        // synchronously on apps-changed, before the tile rebuilds its preview.
        tile.connect('apps-changed', () => {
            tile.view._redisplay();
            Main.queueDeferredWork(display._redisplayWorkId);
        });
        display.connectObject('view-loaded', () => {
            tile.view._redisplay();
            tile.visible = tile.getAppIds().length > 0;
            tile.icon.update();
        }, tile);

        if (!this._tiles.has(id)) {
            this._tiles.set(id, new Set());
            // Defer until the Shell drag has finished using the source actor.
            Main.queueDeferredWork(display._redisplayWorkId);
        }
        const copies = this._tiles.get(id);
        copies.add(tile);
        // A hidden drawer can defer its next load until it is opened. Make
        // desktop clicks discoverable immediately, including after login.
        display._folderIcons.push(tile);
        const blur = global.blur_my_shell?._appfolder_blur;
        if (blur?.enabled)
            blur.queue_blur_appfolders?.();
        tile.connect('destroy', () => {
            const index = display._folderIcons.indexOf(tile);
            if (index >= 0)
                display._folderIcons.splice(index, 1);
            copies.delete(tile);
            if (!copies.size) {
                this._tiles.delete(id);
                Main.queueDeferredWork(display._redisplayWorkId);
            }
        });
        return true;
    }

    _hostDialog(dialog, actor, dock) {
        releaseNameListenerOnDestroy(dialog);
        // The stock overviewGroup is unmapped on the desktop. Keep GNOME's
        // modal grab and zoom; its source width/height must include magnification.
        // The hit actor is already allocated at the live world rect by applyScene.
        dialog._source = actor._hit;
        for (const constraint of dialog.get_constraints()) {
            if (constraint instanceof Layout.MonitorConstraint)
                constraint.index = dock.monitorIndex;
        }
        Main.uiGroup.add_child(dialog);
        dialog.connect('notify::visible', () => dock.visibility?.setFolderOpen(dialog, dialog.visible));
        dialog.connect('destroy', () => dock.visibility?.setFolderOpen(dialog, false));
        Main.overview.connectObject('hiding', () => dialog.popdown(), dialog);

        // Stock app activation hides the overview, which does nothing when
        // launched from the desktop. Release the native grab there as well.
        const view = actor.appFolder.view;
        const wired = new WeakSet();
        const wireApps = () => {
            for (const app of view.getAllItems()) {
                if (!wired.has(app)) {
                    app.connectObject('clicked', () => dialog.popdown(), dialog);
                    wired.add(app);
                }
            }
        };
        view.connectObject('view-loaded', wireApps, dialog);
        wireApps();
    }

    destroy() {
        this._restore?.();
        this._tiles.clear();
    }
}
