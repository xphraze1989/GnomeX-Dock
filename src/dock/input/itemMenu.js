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

/**
 * Open a context menu for a dock item above its actor.
 * Returns a close() function.
 */
export function openItemMenu({dock, item, actor, onPreview, onQuit, quicklistItems}) {
    if (item.kind === ItemKind.WINDOW)
        return () => {};

    const menu = new PopupMenu.PopupMenu(actor, 0.5, St.Side.BOTTOM);
    // Leave the shell's popup-menu-boxpointer and popup-menu-content
    // styles alone. Adding a background or border here paints a second
    // frame around the menu the shell already draws.
    Main.uiGroup.add_child(menu.actor);
    menu.actor.hide();

    const manager = new PopupMenu.PopupMenuManager(actor);
    manager.addMenu(menu);

    let placeId = 0;
    const close = () => {
        if (placeId) {
            GLib.source_remove(placeId);
            placeId = 0;
        }
        try {
            menu.close();
        } catch {
            // ignore
        }
        try {
            menu.destroy();
        } catch {
            // ignore
        }
    };

    if (item.kind === ItemKind.APP) {
        const app = resolveApp(item.id);
        const name = app?.get_name?.() ?? item.id;
        const title = new PopupMenu.PopupMenuItem(name, {reactive: false});
        title.setSensitive(false);
        menu.addMenuItem(title);
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const windows = app?.get_windows?.() ?? [];
        if (windows.length > 0 && dock.config.showWindowsPreview && onPreview) {
            const all = new PopupMenu.PopupMenuItem(_('All Windows'));
            all.connect('activate', () => {
                onPreview(app);
                close();
            });
            menu.addMenuItem(all);
        } else if (windows.length > 0) {
            for (const w of windows) {
                const label = w.get_title?.() || _('Window');
                const mi = new PopupMenu.PopupMenuItem(label);
                mi.connect('activate', () => {
                    Main.activateWindow(w);
                    close();
                });
                menu.addMenuItem(mi);
            }
        }

        if (app?.can_open_new_window?.()) {
            const nw = new PopupMenu.PopupMenuItem(_('New Window'));
            nw.connect('activate', () => {
                app.open_new_window(-1);
                close();
            });
            menu.addMenuItem(nw);
        }

        for (const action of app?.app_info?.list_actions?.() ?? []) {
            const label = app.app_info.get_action_name(action);
            const mi = new PopupMenu.PopupMenuItem(label);
            mi.connect('activate', () => {
                app.launch_action(action, global.create_app_launch_context(0, -1));
                close();
            });
            menu.addMenuItem(mi);
        }

        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        if (item._ephemeral) {
            const pin = new PopupMenu.PopupMenuItem(_('Pin to Dock'));
            pin.connect('activate', () => {
                dock.model.pinApp(item.id);
                close();
            });
            menu.addMenuItem(pin);
        } else {
            const unpin = new PopupMenu.PopupMenuItem(_('Unpin from Dock'));
            unpin.connect('activate', () => {
                dock.model.unpinApp(item.id);
                try {
                    AppFavorites.getAppFavorites().removeFavorite(item.id);
                } catch {
                    // ignore
                }
                close();
            });
            menu.addMenuItem(unpin);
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
            const quit = new PopupMenu.PopupMenuItem(quitLabel);
            quit.connect('activate', () => {
                onQuit(app);
                close();
            });
            menu.addMenuItem(quit);
        }
    } else if (item.kind === ItemKind.SHOW_APPS) {
        const prefs = new PopupMenu.PopupMenuItem(_('GnomeX Dock Settings'));
        prefs.connect('activate', () => {
            try {
                dock.extension.openPreferences();
            } catch {
                // ignore
            }
            close();
        });
        menu.addMenuItem(prefs);
    } else if (item.kind === ItemKind.LOCATION) {
        for (const action of item.actions ?? []) {
            const mi = new PopupMenu.PopupMenuItem(action.label);
            mi.connect('activate', () => {
                action.run?.();
                close();
            });
            menu.addMenuItem(mi);
        }
    } else if (item.kind === ItemKind.FILE || item.kind === ItemKind.FOLDER ||
               item.kind === ItemKind.STACK || item.kind === ItemKind.APP_FOLDER) {
        const rem = new PopupMenu.PopupMenuItem(_('Remove from Dock'));
        rem.connect('activate', () => {
            const idx = dock.model.items.indexOf(actor._item);
            if (idx >= 0)
                dock.model.removeAt(idx);
            close();
        });
        menu.addMenuItem(rem);
    }

    menu.open();
    menu.actor.show();

    // Position above the actor
    placeId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
        placeId = 0;
        try {
            const [x, y] = actor.get_transformed_position();
            menu.actor.set_position(x, y - menu.actor.height - 8);
        } catch {
            // ignore
        }
        return GLib.SOURCE_REMOVE;
    });

    const hideId = Main.overview.connect('hiding', close);
    const origDestroy = close;
    return () => {
        try {
            Main.overview.disconnect(hideId);
        } catch {
            // ignore
        }
        origDestroy();
    };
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
