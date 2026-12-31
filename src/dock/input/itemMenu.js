/**
 * Context menus for dock items (PopupMenu-based).
 */

import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';
import {gettext as _, ngettext} from 'resource:///org/gnome/shell/extensions/extension.js';

import {ItemKind, resolveApp} from '../../items.js';

/** One consistently placed footer, including on otherwise empty menus. */
export function addDockSettings(menu, dock) {
    if (menu.length)
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
    menu.addAction(_('GnomeX Dock Settings'), () => {
        Main.overview.hide();
        dock.extension.openPreferences();
    }, 'preferences-system-symbolic');
}

/** Shell 51 installs a controller on the source, but PopupMenu.destroy()
 * only disconnects the signals. Don't accumulate actions on reused hits. */
export function destroyDockMenu(menu) {
    const controller = menu._keyController;
    if (menu.sourceActor && controller?.get_actor?.() === menu.sourceActor)
        menu.sourceActor.remove_action(controller);
    menu.destroy();
}

/** A null item is a click on the background, padding or a gap. */
export function openItemMenu({dock, item, actor, onPreview, onQuit, quicklistItems, onDestroy}) {
    const source = actor?._hit ?? dock.captureActor;
    const menu = new PopupMenu.PopupMenu(source, 0.5, St.Side.BOTTOM);
    if (!actor) {
        const [left] = source.get_transformed_position();
        const [width] = source.get_transformed_size();
        menu.setSourceAlignment((global.get_pointer()[0] - left) / Math.max(1, width));
    }
    // Leave the shell's popup-menu-boxpointer and popup-menu-content
    // styles alone. Adding a background or border here paints a second
    // frame around the menu the shell already draws.
    Main.uiGroup.add_child(menu.actor);
    menu.actor.hide();

    const manager = new PopupMenu.PopupMenuManager(source);
    manager.addMenu(menu);

    let cleanupId = 0;
    let disposed = false;
    const dispose = () => {
        if (disposed)
            return;
        disposed = true;
        if (cleanupId)
            GLib.source_remove(cleanupId);
        destroyDockMenu(menu);
        onDestroy();
    };
    // Let Shell complete item activation and release the popup grab first,
    // including when animations are disabled and menu-closed is synchronous.
    menu.connect('menu-closed', () => {
        if (disposed || cleanupId)
            return;
        cleanupId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            cleanupId = 0;
            dispose();
            return GLib.SOURCE_REMOVE;
        });
    });
    Main.overview.connectObject('hiding', () => menu.close(), menu.actor);
    source.connectObject('destroy', dispose, menu.actor);

    if (item?.kind === ItemKind.APP) {
        const app = resolveApp(item.id);
        const name = app?.get_name?.() ?? item.id;
        const title = new PopupMenu.PopupMenuItem(name, {reactive: false});
        title.setSensitive(false);
        menu.addMenuItem(title);
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const windows = app?.get_windows?.() ?? [];
        if (windows.length > 0 && dock.config.showWindowsPreview && onPreview) {
            menu.addAction(_('All Windows'), () => onPreview(app));
        } else if (windows.length > 0) {
            for (const w of windows) {
                const label = w.get_title?.() || _('Window');
                menu.addAction(label, () => Main.activateWindow(w));
            }
        }

        if (app?.can_open_new_window?.())
            menu.addAction(_('New Window'), () => app.open_new_window(-1));

        for (const action of app?.app_info?.list_actions?.() ?? []) {
            const label = app.app_info.get_action_name(action);
            menu.addAction(label, () =>
                app.launch_action(action, global.create_app_launch_context(0, -1)));
        }

        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        if (item._ephemeral) {
            menu.addAction(_('Pin to Dock'), () => dock.model.pinApp(item.id));
        } else {
            menu.addAction(_('Unpin from Dock'), () => {
                dock.model.unpinApp(item.id);
                try {
                    AppFavorites.getAppFavorites().removeFavorite(item.id);
                } catch {
                    // ignore
                }
            });
        }

        if (quicklistItems?.length) {
            menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
            for (const qi of quicklistItems) {
                menu.addMenuItem(qi);
            }
        }

        if (windows.length > 0 && onQuit) {
            menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
            const quitLabel = windows.length === 1
                ? _('Quit')
                : ngettext('Quit %d Window', 'Quit %d Windows', windows.length).replace('%d', String(windows.length));
            menu.addAction(quitLabel, () => onQuit(app));
        }
    } else if (item?.kind === ItemKind.LOCATION) {
        for (const action of item.actions ?? [])
            menu.addAction(action.label, () => action.run?.());
    } else if ([ItemKind.FILE, ItemKind.FOLDER, ItemKind.STACK, ItemKind.APP_FOLDER].includes(item?.kind)) {
        menu.addAction(_('Remove from Dock'), () => {
            const idx = dock.model.items.indexOf(actor._item);
            if (idx >= 0)
                dock.model.removeAt(idx);
        });
    }

    addDockSettings(menu, dock);
    menu.open();
    return dispose;
}

/**
 * Hover title. `rect` is the slot in stage pixels; the label is centered
 * on that slot and sits just above its top edge.
 */
export function placeTooltip(label, rect) {
    if (!label || !rect)
        return;
    let width = label.width;
    let height = label.height;
    try {
        if (!(width > 0))
            width = label.get_preferred_width(-1)[1];
        if (!(height > 0))
            height = label.get_preferred_height(-1)[1];
    } catch {
        // allocation not ready yet
    }
    label.set_position(
        Math.round(rect.x + rect.width / 2 - (width || 0) / 2),
        Math.round(rect.y - (height || 0) - 8),
    );
}

export function showTooltip(text, uiGroup) {
    if (!text)
        return null;
    const label = new St.Label({
        text,
        style_class: 'gnomex-tooltip',
    });
    uiGroup.add_child(label);
    return label;
}
