/**
 * Stack / folder fan-open animation.
 */

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';

import {
    ItemKind,
    resolveApp,
    iconNameForUri,
    displayNameForUri,
    appFolderChildren,
} from '../../items.js';

const FAN_DURATION = 220;
const FAN_SPREAD = 56;

function listFolderEntries(uri) {
    const out = [];
    try {
        const dir = Gio.File.new_for_uri(uri);
        const enumerator = dir.enumerate_children(
            'standard::name,standard::type,standard::display-name',
            Gio.FileQueryInfoFlags.NONE, null);
        let info;
        let count = 0;
        while ((info = enumerator.next_file(null)) !== null && count < 24) {
            const child = dir.get_child(info.get_name());
            const isDir = info.get_file_type() === Gio.FileType.DIRECTORY;
            out.push({
                kind: isDir ? ItemKind.FOLDER : ItemKind.FILE,
                id: child.get_uri(),
            });
            count++;
        }
        enumerator.close(null);
    } catch {
        // empty
    }
    return out;
}

export class StackPopup {
    /**
     * @param {object} opts
     * @param {import('../dock.js').Dock} opts.dock
     * @param {object} opts.item stack or folder item
     * @param {{x:number,y:number,width:number,height:number}} opts.anchor stage rect
     * @param {number} opts.iconSize
     * @param {(child: object) => void} opts.onActivate
     * @param {() => void} opts.onClose
     */
    constructor({dock, item, anchor, iconSize, onActivate, onClose}) {
        this._dock = dock;
        this._item = item;
        this._anchor = anchor;
        this._iconSize = iconSize;
        this._onActivate = onActivate;
        this._onClose = onClose;
        this._buttons = [];
        this._closed = false;

        this.actor = new St.Widget({
            style_class: 'gnomex-stack-popup',
            reactive: true,
            layout_manager: new Clutter.BinLayout(),
        });

        const children = this._resolveChildren();
        const n = Math.max(1, children.length);
        const totalWidth = (n - 1) * FAN_SPREAD + iconSize;
        const startX = anchor.x + anchor.width / 2 - totalWidth / 2;
        const baseY = anchor.y - iconSize - 12;

        children.forEach((child, i) => {
            const btn = this._makeButton(child);
            const targetX = startX + i * FAN_SPREAD;
            const frac = n === 1 ? 0.5 : i / (n - 1);
            const targetY = baseY - Math.sin(frac * Math.PI) * 10;

            btn.set_pivot_point(0.5, 1.0);
            btn.set_scale(0.2, 0.2);
            btn.opacity = 0;
            btn.set_position(
                anchor.x + anchor.width / 2 - iconSize / 2,
                anchor.y);
            this.actor.add_child(btn);
            this._buttons.push(btn);

            btn.ease({
                x: targetX,
                y: targetY,
                scale_x: 1,
                scale_y: 1,
                opacity: 255,
                duration: FAN_DURATION,
                mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
                delay: i * 18,
            });
        });

        this._captureId = global.stage.connect('captured-event', (_s, event) => {
            if (this._closed)
                return Clutter.EVENT_PROPAGATE;
            const type = event.type();
            if (type === Clutter.EventType.BUTTON_PRESS) {
                const [x, y] = event.get_coords();
                if (!this._containsPoint(x, y)) {
                    this.close();
                    return Clutter.EVENT_STOP;
                }
            } else if (type === Clutter.EventType.KEY_PRESS) {
                if (event.get_key_symbol() === Clutter.KEY_Escape) {
                    this.close();
                    return Clutter.EVENT_STOP;
                }
            }
            return Clutter.EVENT_PROPAGATE;
        });

        dock.uiGroup.add_child(this.actor);
        dock.magnifier.retain();
        dock.visibility?.setFolderOpen(this, true);
        dock.setFolderOpenMagnify(true);
    }

    _resolveChildren() {
        if (this._item.kind === ItemKind.STACK)
            return this._item.children || [];
        if (this._item.kind === ItemKind.APP_FOLDER)
            return appFolderChildren(this._item.id);
        if (this._item.kind === ItemKind.FOLDER)
            return listFolderEntries(this._item.id);
        return [];
    }

    _makeButton(child) {
        const box = new St.Button({
            style_class: 'gnomex-stack-item',
            reactive: true,
            track_hover: true,
            can_focus: true,
            width: this._iconSize,
            height: this._iconSize,
        });

        const icon = new St.Icon({
            icon_size: this._iconSize,
            style_class: 'gnomex-icon',
        });

        if (child.kind === ItemKind.APP) {
            const app = resolveApp(child.id);
            if (app)
                icon.gicon = app.app_info.get_icon();
            box.accessible_name = app?.get_name() ?? child.id;
        } else {
            icon.gicon = iconNameForUri(child.id);
            box.accessible_name = displayNameForUri(child.id);
        }

        // set_child after gicon; never assign .label (replaces the icon).
        box.set_child(icon);
        box.connect('clicked', () => {
            this._onActivate?.(child);
            this.close();
        });
        return box;
    }

    _containsPoint(x, y) {
        for (const btn of this._buttons) {
            const [bx, by] = btn.get_transformed_position();
            const [bw, bh] = btn.get_transformed_size();
            if (x >= bx && x <= bx + bw && y >= by && y <= by + bh)
                return true;
        }
        const a = this._anchor;
        return x >= a.x && x <= a.x + a.width && y >= a.y && y <= a.y + a.height;
    }

    close() {
        if (this._closed)
            return;
        this._closed = true;

        if (this._captureId) {
            global.stage.disconnect(this._captureId);
            this._captureId = 0;
        }

        const anchor = this._anchor;
        const iconSize = this._iconSize;
        let remaining = this._buttons.length;

        const finish = () => {
            this.actor.destroy();
            this._dock.visibility?.setFolderOpen(this, false);
            this._dock.magnifier.release();
            this._onClose?.();
        };

        if (remaining === 0) {
            finish();
            return;
        }

        this._buttons.forEach((btn, i) => {
            btn.ease({
                x: anchor.x + anchor.width / 2 - iconSize / 2,
                y: anchor.y,
                scale_x: 0.2,
                scale_y: 0.2,
                opacity: 0,
                duration: FAN_DURATION,
                mode: Clutter.AnimationMode.EASE_IN_CUBIC,
                delay: i * 12,
                onComplete: () => {
                    remaining--;
                    if (remaining <= 0)
                        finish();
                },
            });
        });
    }
}
