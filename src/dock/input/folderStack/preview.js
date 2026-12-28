import Clutter from 'gi://Clutter';
import St from 'gi://St';

import {applyActorBox, applyOpacity, applyRestSize, applyVisible} from '../../../../engine/adapters/actorBox.js';
import {pileLayer, PREVIEW_LIMIT} from './layout.js';

/** Keep Shell's FolderIcon as both the drag source and the native dialog owner. */
export class FolderPreview {
    constructor(dock, actor, beforeChange) {
        this._dock = dock;
        this.actor = actor;
        this.tile = actor.appFolder;
        this._beforeChange = beforeChange;
        this.layers = [];
        this.tile.view.connectObject('view-loaded', () => this.sync(), this.tile);
        this.sync();
    }

    sync() {
        const {tile} = this;
        const {folderPreview, folderOpenStyle, iconSize, maxZoom} = this._dock.config;
        const scale = St.ThemeContext.get_for_stage(global.stage).scaleFactor;
        const apps = tile.view.getAllItems().map(item => item.app);
        // A transfer can redisplay twice: once for membership, then for
        // favorites. Reconcile the final Shell order at the end of commit.
        if (this._saving)
            return;
        const textureSize = Math.ceil(Math.max(64, iconSize * maxZoom / scale));
        const unchanged = this.mode === folderPreview &&
            this.size === iconSize && this.textureSize === textureSize &&
            this.apps.length === apps.length && apps.every((app, i) => app === this.apps[i]);
        if (unchanged && this.style === folderOpenStyle)
            return;
        this._beforeChange();
        this.style = folderOpenStyle;
        if (unchanged)
            return;

        this.mode = folderPreview;
        this.size = iconSize;
        this.textureSize = textureSize;
        this.apps = apps;
        if (folderPreview === 'native') {
            if (this._bin) {
                this._wrapper.remove_child(tile.icon);
                tile.set_child(tile.icon);
                applyVisible(tile.icon, true);
                tile.remove_style_class_name('gnomex-folder-pile');
                this._wrapper.destroy();
                this._wrapper = this._bin = null;
                this.layers = [];
            }
            return;
        }

        if (!this._bin) {
            // Keep BaseIcon parented so Shell can refresh its grid and label.
            this._wrapper = new St.Widget({layout_manager: new Clutter.BinLayout()});
            this._bin = new St.Widget({layout_manager: new Clutter.FixedLayout()});
            tile.set_child(this._wrapper);
            this._wrapper.add_child(tile.icon);
            this._wrapper.add_child(this._bin);
            applyVisible(tile.icon, false);
            tile.add_style_class_name('gnomex-folder-pile');
        }
        applyRestSize(this._bin, iconSize, iconSize);
        this._bin.destroy_all_children();
        this.layers = apps.slice(0, PREVIEW_LIMIT).map(app => app.create_icon_texture(textureSize));
        this.restore();
    }

    /** Reuse the preview actors, including their peak-resolution textures. */
    take(app) {
        const glyph = this.layers[this.apps.indexOf(app)];
        if (!glyph)
            return app.create_icon_texture(this.textureSize);
        this._bin.remove_child(glyph);
        return glyph;
    }

    get membership() {
        return {id: this.tile.id, apps: this.tile.getAppIds()};
    }

    /** Keep an open pile's first four actors in sync without closing or cloning it. */
    commit(apps, rows, save = null) {
        if (apps === this.apps)
            return true;
        const ids = this.tile.getAppIds();
        if (ids.length !== this.apps.length || this.apps.some((app, i) => app.get_id() !== ids[i]))
            return false;
        this._saving = true;
        try {
            const saved = save ? save() :
                this._dock.model.reorderAppFolder(this.tile.id, ids, apps.map(app => app.get_id()));
            if (!saved)
                return false;
        } finally {
            this._saving = false;
        }
        const actual = this.tile.getAppIds();
        if (apps.length !== actual.length || apps.some((app, i) => app.get_id() !== actual[i])) {
            this.sync();
            return true;
        }
        if (this._bin) {
            const textures = new Map(this.layers.map((glyph, i) => [this.apps[i], glyph]));
            for (const row of rows)
                textures.set(row.app, row.object.content);
            this.layers = apps.slice(0, PREVIEW_LIMIT).map(app =>
                textures.get(app) ?? app.create_icon_texture(this.textureSize));
            for (const glyph of this._bin.get_children()) {
                if (!this.layers.includes(glyph))
                    glyph.destroy();
            }
        }
        this.apps = apps;
        return true;
    }

    release(glyph) {
        if (!this.layers.includes(glyph)) {
            glyph.destroy();
            return;
        }
        glyph.get_parent()?.remove_child(glyph);
    }

    restore() {
        const bounds = {x: 0, y: 0, width: this.size, height: this.size};
        for (let i = this.layers.length - 1; i >= 0; i--) {
            const glyph = this.layers[i];
            if (glyph.get_parent() && glyph.get_parent() !== this._bin)
                continue;
            if (!glyph.get_parent())
                this._bin.add_child(glyph);
            else
                this._bin.set_child_above_sibling(glyph, null);
            const {rect, alpha} = pileLayer(bounds, i, this.apps.length);
            applyActorBox(glyph, rect);
            applyOpacity(glyph, alpha);
        }
    }
}
