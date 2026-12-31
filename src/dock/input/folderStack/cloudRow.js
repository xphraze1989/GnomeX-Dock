import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {applyActorBox, applyOpacity} from '../../../../engine/adapters/actorBox.js';
import {cloudMember} from './cloudLayout.js';

/** Freeform cloud member: icon + centered name under it. */
export class CloudRow {
    constructor({dock, preview, frame, metrics, highlight, app, index}) {
        this.app = app;
        this._scene = dock.scene;
        this._spring = dock.layout.reflowSpring();
        this.rank = this._scene.signal(index);
        const id = `${preview.actor._slotKey}/cloud/${app.get_id()}`;
        this._raised = this._scene.derived(() => highlight.get() === app.get_id());
        // Lift the whole desktop icon. Growing only the glyph made the name
        // stay put while the artwork sprang on its own.
        this._target = this._scene.derived(() => {
            const {target} = frame.get().rows[this.rank.get()];
            if (!this._raised.get())
                return target;
            const lift = metrics.inset;
            return {...target, y: target.y - lift};
        });
        this._place = this._scene.createObject({
            id: `${id}/place`, kind: 'anchor', geometry: this._target,
            motion: St.Settings.get().enable_animations ? 'spring' : 'rigid',
            spring: this._spring, mesh: {controls: [2, 2]},
        });
        this._picture = this._scene.derived(() =>
            cloudMember(frame.get(), this.rank.get(), metrics, this._place.presented.get()));
        this._geometry = this._scene.derived(() => this._picture.get().icon);
        this.object = this._scene.createObject({
            id, content: preview.take(app), geometry: this._geometry,
            motion: 'rigid', mesh: {controls: [2, 2]},
        });
        const name = app.get_name();
        const label = new St.Label({
            text: name, x_expand: true, x_align: Clutter.ActorAlign.FILL,
            y_align: Clutter.ActorAlign.START, style: 'text-align: center;',
            visible: metrics.labelH > 0,
        });
        label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        label.clutter_text.line_wrap = true;
        label.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
        label.clutter_text.single_line_mode = false;
        const body = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true, y_expand: true,
            x_align: Clutter.ActorAlign.FILL,
        });
        body.add_child(new St.Widget({
            reactive: false,
            style: `height: ${Math.round((metrics.edge + metrics.labelGap) / metrics.scale)}px;`,
        }));
        if (metrics.labelH > 0)
            body.add_child(label);
        this.button = new St.Button({
            style_class: 'gnomex-cloud-cell',
            child: body, accessible_name: name,
            can_focus: true, track_hover: true,
        });
    }

    get place() {
        return this._place;
    }

    land() {
        this._scene.snap(this._place, this._target, {spring: this._spring});
        if (!St.Settings.get().enable_animations)
            this._scene.bind(this._place, {motion: 'rigid'});
    }

    apply(reveal, reactive) {
        const {box, alpha} = this._picture.get();
        if (!this.carried) {
            const glyph = this.object.content;
            applyActorBox(glyph, this.object.presented.get());
            applyOpacity(glyph, this.receiving ? 0 : alpha);
            glyph.reactive = false;
            this._style(glyph);
        }
        applyActorBox(this.button, box);
        applyOpacity(this.button, this.carried ? 0 : reveal);
        this.button.reactive = reactive;
        this._style(this.button);
    }

    _style(actor) {
        const highlighted = this._raised.get();
        if (highlighted !== actor.has_style_class_name('gnomex-folder-highlight')) {
            if (highlighted)
                actor.add_style_class_name('gnomex-folder-highlight');
            else
                actor.remove_style_class_name('gnomex-folder-highlight');
        }
    }

    destroy(preview) {
        this.destroyed = true;
        this._scene.destroy(this.object);
        this._geometry.dispose();
        this._picture.dispose();
        if (!this.carried) {
            this._scene.destroy(this._place);
            this.object.content.remove_style_class_name('gnomex-folder-highlight');
            preview.release(this.object.content);
        }
        this.button.remove_style_class_name('gnomex-folder-highlight');
        this._target.dispose();
        this._raised.dispose();
        this.rank.dispose();
        this.button.destroy();
    }
}
