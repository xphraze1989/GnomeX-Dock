/**
 * Popup window-preview menu for a dock app icon.
 *
 * Shows Clutter.Clone thumbnails (capped at 250×150, or previewSizeScale),
 * close buttons, opens from a source actor, and closes when the overview hides.
 */

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as BoxPointer from 'resource:///org/gnome/shell/ui/boxpointer.js';
import * as Config from 'resource:///org/gnome/shell/misc/config.js';

import {destroyDockMenu} from './itemMenu.js';

const PREVIEW_MAX_WIDTH = 250;
const PREVIEW_MAX_HEIGHT = 150;
const MAX_TEXTURE_ATTEMPTS = 15;
const MENU_MARGINS = 10;

/** GNOME 51 takes `{animate}`; 47–50 take a PopupAnimation value. */
function popupOpenArgs(animate = true) {
    const major = parseInt(Config.PACKAGE_VERSION, 10);
    if (major >= 51)
        return {animate};
    return animate ? BoxPointer.PopupAnimation.FULL : BoxPointer.PopupAnimation.NONE;
}

/**
 * @param {Clutter.Actor} sourceActor dock item actor the menu is anchored to
 * @param {object} [opts]
 * @param {number} [opts.previewSizeScale] 0 = fit inside 250×150
 * @param {number} [opts.side] St.Side for the box pointer
 * @param {number} [opts.monitorIndex]
 */
export class WindowPreviewMenu {
    constructor(sourceActor, {
        previewSizeScale = 0,
        side = St.Side.BOTTOM,
        monitorIndex = -1,
    } = {}) {
        this._source = sourceActor;
        this._previewSizeScale = previewSizeScale;
        this._monitorIndex = monitorIndex;
        this._app = null;
        this._windows = [];
        this._items = [];
        this._overviewHidingId = 0;
        this._destroyed = false;

        this._menu = new PopupMenu.PopupMenu(sourceActor, 0.5, side);
        this._menu.blockSourceEvents = true;
        this._menu.actor.add_style_class_name('app-menu');
        this._menu.actor.add_style_class_name('gnomex-window-preview-menu');
        this._menu.actor.hide();

        Main.uiGroup.add_child(this._menu.actor);

        this._manager = new PopupMenu.PopupMenuManager(sourceActor);
        this._manager.addMenu(this._menu);

        this._section = new PopupMenu.PopupMenuSection();
        this._menu.addMenuItem(this._section);

        this._scroll = new St.ScrollView({
            style_class: 'gnomex-window-preview-scroll',
            overlay_scrollbars: true,
            x_expand: true,
            y_expand: true,
            hscrollbar_policy: St.PolicyType.AUTOMATIC,
            vscrollbar_policy: St.PolicyType.NEVER,
        });
        this._box = new St.BoxLayout({
            style_class: 'gnomex-window-preview-list',
            orientation: Clutter.Orientation.HORIZONTAL,
            x_expand: true,
        });
        if ('child' in this._scroll)
            this._scroll.child = this._box;
        else if (typeof this._scroll.set_child === 'function')
            this._scroll.set_child(this._box);
        else
            this._scroll.add_child(this._box);
        this._section.actor.add_child(this._scroll);

        this._mappedId = sourceActor.connect('notify::mapped', () => {
            if (!sourceActor.mapped)
                this.close();
        });
        this._destroyId = sourceActor.connect('destroy', () => this.destroy());

        this._overviewHidingId = Main.overview.connect('hiding', () => this.close());

        this._applyMaxSize();
    }

    get isOpen() {
        return !!this._menu?.isOpen;
    }

    get menu() {
        return this._menu;
    }

    /**
     * @param {object} app Shell.App
     * @param {Meta.Window[]} windows
     */
    open(app, windows) {
        if (this._destroyed)
            return;

        this._app = app;
        this._windows = (windows ?? []).filter(w => w && !w.skip_taskbar);

        if (this._windows.length === 0) {
            this.close();
            return;
        }

        this._rebuild();
        this._applyMaxSize();
        this._menu.open(popupOpenArgs(true));
        this._menu.actor.navigate_focus?.(null, St.DirectionType.TAB_FORWARD, false);
    }

    close() {
        if (this._destroyed || !this._menu)
            return;
        try {
            this._menu.close(popupOpenArgs(true));
        } catch {
            try {
                this._menu.close();
            } catch {
                // ignore
            }
        }
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;

        this.close();
        this._clearItems();

        if (this._overviewHidingId) {
            Main.overview.disconnect(this._overviewHidingId);
            this._overviewHidingId = 0;
        }
        if (this._mappedId && this._source) {
            this._source.disconnect(this._mappedId);
            this._mappedId = 0;
        }
        if (this._destroyId && this._source) {
            this._source.disconnect(this._destroyId);
            this._destroyId = 0;
        }

        try {
            destroyDockMenu(this._menu);
        } catch {
            // ignore
        }
        this._menu = null;
        this._manager = null;
        this._source = null;
        this._app = null;
        this._windows = [];
    }

    _applyMaxSize() {
        if (!this._menu)
            return;
        const index = this._monitorIndex >= 0
            ? this._monitorIndex
            : (Main.layoutManager.primaryIndex ?? 0);
        const workArea = Main.layoutManager.getWorkAreaForMonitor(index);
        const {scaleFactor} = St.ThemeContext.get_for_stage(global.stage);
        const maxW = Math.round(workArea.width / scaleFactor) - MENU_MARGINS;
        const maxH = Math.round(workArea.height / scaleFactor) - MENU_MARGINS;
        this._menu.actor.set_style(
            `max-width: ${maxW}px; max-height: ${maxH}px;`);
    }

    _rebuild() {
        this._clearItems();

        for (const window of this._windows) {
            const item = new WindowPreviewItem(window, {
                previewSizeScale: this._previewSizeScale,
                onActivate: () => {
                    Main.activateWindow(window);
                    this.close();
                },
                onClosed: () => {
                    this._windows = this._windows.filter(w => w !== window);
                    if (this._windows.length === 0)
                        this.close();
                    else
                        this._rebuild();
                },
            });
            this._items.push(item);
            this._box.add_child(item.actor);
        }
    }

    _clearItems() {
        for (const item of this._items)
            item.destroy();
        this._items = [];
        if (this._box) {
            const children = this._box.get_children();
            for (const child of children)
                child.destroy();
        }
    }
}

class WindowPreviewItem {
    constructor(window, {previewSizeScale, onActivate, onClosed}) {
        this._window = window;
        this._previewSizeScale = previewSizeScale ?? 0;
        this._onActivate = onActivate;
        this._onClosed = onClosed;
        this._cloneAttempt = 0;
        this._laterId = 0;
        this._destroyId = 0;
        this._titleId = 0;
        this._mutterWindow = null;

        this.actor = new St.Button({
            style_class: 'gnomex-window-preview-item',
            reactive: true,
            can_focus: true,
            x_expand: false,
            y_expand: false,
        });
        this.actor.connect('clicked', () => this._onActivate?.());

        const layout = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
        });
        this.actor.set_child(layout);

        this._overlay = new St.Widget({
            layout_manager: new Clutter.BinLayout(),
            x_expand: true,
            y_expand: true,
        });
        layout.add_child(this._overlay);

        this._cloneBin = new St.Bin({
            x_expand: true,
            y_expand: true,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._overlay.add_child(this._cloneBin);

        const buttonLayout = Meta.prefs_get_button_layout();
        const closeOnLeft = buttonLayout.left_buttons?.includes?.(Meta.ButtonFunction.CLOSE);

        this._closeButton = new St.Button({
            style_class: 'window-close',
            opacity: 0,
            x_expand: true,
            y_expand: true,
            x_align: closeOnLeft ? Clutter.ActorAlign.START : Clutter.ActorAlign.END,
            y_align: Clutter.ActorAlign.START,
        });
        this._closeButton.set_child(new St.Icon({
            icon_name: 'window-close-symbolic',
            icon_size: 16,
        }));
        this._closeButton.connect('clicked', () => {
            this._window.delete(global.get_current_time());
            this._onClosed?.();
        });
        this._overlay.add_child(this._closeButton);

        this._label = new St.Label({
            text: window.get_title?.() ?? '',
            style_class: 'gnomex-window-preview-title',
            x_align: Clutter.ActorAlign.CENTER,
        });
        this._label.set_style(`max-width: ${PREVIEW_MAX_WIDTH}px`);
        layout.add_child(this._label);

        this._titleId = window.connect('notify::title', () => {
            this._label.set_text(window.get_title?.() ?? '');
        });

        this.actor.connect('enter-event', () => {
            if (this._window.can_close?.())
                this._closeButton.opacity = 255;
            return Clutter.EVENT_PROPAGATE;
        });
        this.actor.connect('leave-event', () => {
            this._closeButton.opacity = 0;
            return Clutter.EVENT_PROPAGATE;
        });

        this._cloneTexture();
    }

    destroy() {
        if (this._laterId) {
            global.compositor.get_laters().remove(this._laterId);
            this._laterId = 0;
        }
        if (this._destroyId && this._mutterWindow) {
            this._mutterWindow.disconnect(this._destroyId);
            this._destroyId = 0;
        }
        if (this._titleId && this._window) {
            this._window.disconnect(this._titleId);
            this._titleId = 0;
        }
        this.actor?.destroy();
        this.actor = null;
        this._window = null;
        this._mutterWindow = null;
    }

    _previewMetrics() {
        const mutterWindow = this._window.get_compositor_private?.();
        if (!mutterWindow?.get_texture?.())
            return null;

        const [width, height] = mutterWindow.get_size();
        if (!width || !height)
            return null;

        let scale = this._previewSizeScale;
        if (!scale) {
            scale = Math.min(
                1.0,
                PREVIEW_MAX_WIDTH / width,
                PREVIEW_MAX_HEIGHT / height);
        }

        scale *= St.ThemeContext.get_for_stage(global.stage).scale_factor;
        return {mutterWindow, width, height, scale};
    }

    _cloneTexture() {
        const metrics = this._previewMetrics();
        if (!metrics) {
            this._cloneAttempt++;
            if (this._cloneAttempt > MAX_TEXTURE_ATTEMPTS)
                return;
            this._laterId = global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
                this._laterId = 0;
                this._cloneTexture();
                return GLib.SOURCE_REMOVE;
            });
            return;
        }

        const {mutterWindow, width, height, scale} = metrics;
        const w = width * scale;
        const h = height * scale;
        this._cloneBin.set_size(w, h);

        const clone = new Clutter.Clone({
            source: mutterWindow,
            reactive: true,
            width: w,
            height: h,
        });

        this._mutterWindow = mutterWindow;
        this._destroyId = mutterWindow.connect('destroy', () => {
            this._destroyId = 0;
            this._onClosed?.();
            this.destroy();
        });

        this._cloneBin.set_child(clone);
    }
}
