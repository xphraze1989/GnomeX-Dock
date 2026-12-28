/**
 * DockItemActor — one icon slot in the dock.
 *
 * Look and docked-window slot geometry are preserved. Badges / hotkey overlay
 * / urgent wiggle are additive and do not change rest layout.
 */

import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {setDragInhibited} from './drag/dnd.js';
import {dockedRestWidth} from './layout/feel.js';

/** App icon scale when a window thumbnail occupies the slot. */
export const ICON_CORNER_SCALE = 0.5;

function clamp01(t) {
    return Math.min(1, Math.max(0, t));
}

export const DockItemActor = GObject.registerClass({
    GTypeName: 'GnomeXDockItemActor',
    Signals: {
        'clicked': {},
    },
}, class DockItemActor extends St.Widget {
    _init({iconSize, maxZoom}) {
        super._init({
            style_class: 'gnomex-dock-item',
            reactive: true,
            track_hover: true,
            can_focus: true,
            layout_manager: new Clutter.BinLayout(),
            x_expand: false,
            y_expand: false,
        });

        this._iconSize = iconSize;
        this._maxZoom = maxZoom;
        this._dockQ = 0;
        this._dockSlotW = iconSize;
        /** 0 = slot still opening into the row, 1 = full icon width. */
        this._insertQ = 1;
        this._draggable = null;
        this._badgeCount = 0;
        this._progress = -1;
        this._hotkeyLabel = null;

        this._bin = new St.Widget({
            layout_manager: new Clutter.BinLayout(),
            width: iconSize,
            height: iconSize,
            x_expand: false,
            y_expand: false,
        });
        this.add_child(this._bin);

        this._icon = new St.Icon({
            icon_size: Math.round(iconSize * maxZoom),
            style_class: 'gnomex-icon',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._icon.set_size(iconSize, iconSize);
        this._icon.set_pivot_point(1.0, 0.0);
        this._bin.add_child(this._icon);

        this._runningCount = 0;
        this._indicatorStyle = 'dot';
        this._indicator = new St.BoxLayout({
            style_class: 'gnomex-running-indicator',
            height: 5,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.END,
            x_expand: false,
            y_expand: false,
            visible: false,
        });
        this._bin.add_child(this._indicator);

        this.connect('destroy', () => {
            try {
                this._indicator?.destroy();
            } catch {
                // already destroyed with the slot
            }
            try {
                const parent = this._icon?.get_parent?.();
                if (parent && parent !== this._bin)
                    this._icon.destroy();
            } catch {
                // already destroyed with the slot
            }
        });

        this._badge = new St.Label({
            style_class: 'gnomex-badge',
            x_align: Clutter.ActorAlign.END,
            y_align: Clutter.ActorAlign.START,
            visible: false,
        });
        this._bin.add_child(this._badge);

        this._progressBar = new St.Widget({
            style_class: 'gnomex-progress',
            height: 3,
            x_align: Clutter.ActorAlign.START,
            y_align: Clutter.ActorAlign.END,
            visible: false,
        });
        this._bin.add_child(this._progressBar);

        this._hotkeyOverlay = new St.Label({
            style_class: 'gnomex-hotkey-overlay',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
        });
        this._bin.add_child(this._hotkeyOverlay);

        this.connect('button-release-event', (_a, event) => {
            if (event.get_button() === 1) {
                this.emit('clicked');
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
    }

    setIcon(gicon) {
        this._icon.gicon = gicon;
    }

    setAppFolder(tile) {
        this.appFolder = tile;
        this._bin.insert_child_at_index(tile, 0);
        const sync = () => this._icon.visible = !tile.visible;
        tile.connect('notify::visible', sync);
        sync();
        // Shell replaces this grid on membership and icon-theme changes.
        // Raise only the texture requests, not the native grid's cell sizes.
        tile.icon._iconBin?.connect('notify::child', bin => {
            for (const cell of bin.child?.get_children() ?? []) {
                const glyph = cell.child;
                if (glyph instanceof St.Icon && glyph.icon_size > 0)
                    glyph.icon_size = Math.ceil(glyph.icon_size * this._maxZoom);
            }
        });
        this._sizeFolder(true);
        // The native dialog disconnects from the hit actor on destruction.
        // Dispose it before DockInput destroys that actor.
        this.connect('destroy', () => tile.destroy());
    }

    _sizeFolder(refresh) {
        if (!this.appFolder)
            return;
        // BaseIcon requests a texture in theme pixels, not stage units.
        const scale = St.ThemeContext.get_for_stage(global.stage).scaleFactor;
        const size = Math.max(1, Math.floor(this._iconSize / scale));
        const {icon} = this.appFolder;
        if (icon.iconSize !== size)
            icon.setIconSize(size);
        else if (refresh)
            icon.update();
    }

    setRunning(count, style = 'dot') {
        this._runningCount = Math.max(0, count | 0);
        this._indicatorStyle = style || 'dot';
        this._rebuildIndicator();
    }

    _rebuildIndicator() {
        const box = this._indicator;
        box.remove_all_children();
        const style = this._indicatorStyle;
        const count = this._runningCount;
        if (!count || style === 'none') {
            box.visible = false;
            return;
        }
        const kind = style === 'line' ? 'line' : 'dot';
        const n = style === 'dots' ? Math.min(count, 4) : 1;
        for (let i = 0; i < n; i++) {
            box.add_child(new St.Widget({
                style_class: `gnomex-running-mark ${kind}`,
                width: kind === 'line' ? 16 : 5,
                height: kind === 'line' ? 3 : 5,
            }));
        }
        box.visible = true;
        this._syncIndicatorOpacity();
    }

    _syncIndicatorOpacity() {
        this._indicator.opacity = Math.round(255 * (1 - this._dockQ));
    }

    /** Stage size of the running mark, or null when it is hidden. */
    indicatorSize() {
        const box = this._indicator;
        if (!box?.visible)
            return null;
        const n = box.get_n_children?.() ?? 0;
        if (n < 1)
            return null;
        const line = this._indicatorStyle === 'line';
        const markW = line ? 16 : 5;
        const markH = line ? 3 : 5;
        return {
            width: n * markW + Math.max(0, n - 1) * 3,
            height: markH,
        };
    }

    setSizes(iconSize, maxZoom) {
        const zoomChanged = this._maxZoom !== maxZoom;
        this._iconSize = iconSize;
        this._maxZoom = maxZoom;
        this._icon.icon_size = Math.round(iconSize * maxZoom);
        this._sizeFolder(zoomChanged);
        this._relayout();
    }

    /**
     * @param {number} q      0 = icon only, 1 = window thumbnail owns the slot
     * @param {number} slotW  slot width at q = 1
     */
    setDockState(q, slotW) {
        this._dockQ = clamp01(q);
        if (Number.isFinite(slotW) && slotW > 0)
            this._dockSlotW = slotW;

        const docked = this._dockQ > 0;
        this._syncIndicatorOpacity();

        if (docked)
            this.add_style_class_name('docked');
        else
            this.remove_style_class_name('docked');

        setDragInhibited(this._draggable, docked);
        this._relayout();
    }

    /** Grow a newly created slot from width 0 to the icon size. */
    setInsertProgress(q) {
        this._insertQ = clamp01(q);
        this._relayout();
    }

    get insertProgress() {
        return this._insertQ;
    }

    get isDocked() {
        return this._dockQ > 0;
    }

    setBadgeCount(count) {
        this._badgeCount = Math.max(0, count | 0);
        if (this._badgeCount <= 0) {
            this._badge.visible = false;
            return;
        }
        let text = String(this._badgeCount);
        if (this._badgeCount > 9999)
            text = `${Math.floor(this._badgeCount / 1000)}K`;
        this._badge.text = text;
        this._badge.visible = true;
    }

    setProgress(progress) {
        // progress < 0 hides; 0..1 shows a bar
        this._progress = progress;
        if (progress < 0 || progress > 1) {
            this._progressBar.visible = false;
            return;
        }
        this._progressBar.visible = true;
        const w = Math.max(2, Math.round(this._iconSize * progress));
        this._progressBar.width = w;
    }

    setUpdating(updating) {
        this._icon.opacity = updating ? 128 : 255;
    }

    setUrgent(urgent) {
        if (urgent)
            this.add_style_class_name('urgent');
        else
            this.remove_style_class_name('urgent');
    }

    setHotkeyOverlay(label) {
        if (!label) {
            this._hotkeyOverlay.visible = false;
            this._hotkeyOverlay.text = '';
            return;
        }
        this._hotkeyOverlay.text = String(label);
        this._hotkeyOverlay.visible = true;
    }

    get iconActor() {
        return this._icon;
    }

    get iconBin() {
        return this._bin;
    }

    get iconSize() {
        return this._iconSize;
    }

    get maxZoom() {
        return this._maxZoom;
    }

    /** Move the app icon. Returns true when the parent actually changed. */
    reparentIcon(parent) {
        const icon = this._icon;
        if (!icon || !parent || icon.get_parent() === parent)
            return false;
        icon.get_parent()?.remove_child(icon);
        if (parent === this._bin)
            parent.insert_child_at_index(icon, 0);
        else
            parent.add_child(icon);
        return true;
    }

    /** Undocked width after insert growth (0 while opening, icon size when ready). */
    _baseWidth() {
        return dockedRestWidth(0, this._iconSize, this._insertQ);
    }

    _relayout() {
        const width = dockedRestWidth(this._baseWidth(), this._dockSlotW, this._dockQ);

        this._bin.set_size(width, this._iconSize);
        this.set_size(width, this._iconSize);
        this._icon.set_size(this._iconSize, this._iconSize);
        if (this._progress >= 0 && this._progress <= 1)
            this._progressBar.width = Math.max(2, Math.round(this._iconSize * this._progress));
    }

    get magnifyActor() {
        return this._bin;
    }

    get restWidth() {
        return dockedRestWidth(this._baseWidth(), this._dockSlotW, this._dockQ);
    }
});
