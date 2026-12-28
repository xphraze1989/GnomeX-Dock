import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';

/** Rows that depend on a master switch; disabled rows stay visible but insensitive when gated off. */
export class Branch {
    constructor({sensitiveWhenEnabled = true} = {}) {
        this._rows = [];
        this._enabled = true;
        this._sensitiveWhenEnabled = sensitiveWhenEnabled;
    }

    add(row) {
        row.add_css_class('gnomex-branch');
        this._rows.push(row);
        this._update();
        return row;
    }

    set enabled(on) {
        this._enabled = on;
        this._update();
    }

    _update() {
        const on = this._enabled;
        for (const row of this._rows) {
            if (this._sensitiveWhenEnabled)
                row.sensitive = on;
            else
                row.visible = on;
        }
    }
}

export class PreferenceControls {
    constructor(settings) {
        this.settings = settings;
        this._ids = [];
        this._cleanups = [];
        const display = Gdk.Display.get_default();
        const style = new Gtk.CssProvider();
        style.load_from_string('.gnomex-branch box.header { padding-left: 24px; }');
        Gtk.StyleContext.add_provider_for_display(display, style, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
        this.onClose(() => Gtk.StyleContext.remove_provider_for_display(display, style));
    }

    onClose(callback) {
        this._cleanups.push(callback);
    }

    onChanged(key, callback) {
        this._ids.push(this.settings.connect(`changed::${key}`, callback));
    }

    watch(keys, refresh) {
        for (const key of keys)
            this.onChanged(key, refresh);
        refresh();
    }

    dispose() {
        for (const id of this._ids.splice(0))
            this.settings.disconnect(id);
        for (const callback of this._cleanups.splice(0))
            callback();
    }

    /** Reset one key to its schema default. */
    reset(key) {
        if (this.settings.settings_schema.has_key(key))
            this.settings.reset(key);
    }

    group(page, title, description = '') {
        const group = new Adw.PreferencesGroup({title, description});
        page.add(group);
        return group;
    }

    infoRow(group, title, subtitle) {
        const row = new Adw.ActionRow({title, subtitle});
        group.add(row);
        return row;
    }

    switchRow(group, key, title, subtitle = '') {
        const row = new Adw.SwitchRow({title, subtitle});
        group.add(row);
        this.settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
        return row;
    }

    spinRow(group, key, title, min, max, step, subtitle = '') {
        const row = new Adw.SpinRow({
            title,
            subtitle,
            adjustment: new Gtk.Adjustment({
                lower: min,
                upper: max,
                step_increment: step,
                page_increment: step * 5,
            }),
        });
        group.add(row);
        this.settings.bind(key, row, 'value', Gio.SettingsBindFlags.DEFAULT);
        return row;
    }

    doubleRow(group, key, title, min, max, step, subtitle = '') {
        const row = new Adw.SpinRow({
            title,
            subtitle,
            digits: 2,
            adjustment: new Gtk.Adjustment({
                lower: min,
                upper: max,
                step_increment: step,
                page_increment: step * 5,
            }),
        });
        group.add(row);
        const update = () => {
            row.value = this.settings.get_double(key);
        };
        update();
        row.connect('changed', () => this.settings.set_double(key, row.value));
        this.onChanged(key, update);
        return row;
    }

    comboRow(group, key, title, pairs, _, subtitle = '') {
        const row = new Adw.ComboRow({
            title,
            subtitle,
            model: new Gtk.StringList({strings: pairs.map(p => _(p[1]))}),
        });
        group.add(row);
        const nicks = pairs.map(p => p[0]);
        const sync = () => {
            row.selected = Math.max(0, nicks.indexOf(this.settings.get_string(key)));
        };
        sync();
        row.connect('notify::selected', () => {
            this.settings.set_string(key, nicks[row.selected] ?? nicks[0]);
        });
        this.onChanged(key, sync);
        return row;
    }

    stringRow(group, key, title, subtitle = '') {
        // Adw.EntryRow has no subtitle property (Adw 1.x); use tooltip instead.
        const row = new Adw.EntryRow({title});
        if (subtitle)
            row.tooltip_text = subtitle;
        group.add(row);
        row.text = this.settings.get_string(key);
        row.connect('changed', () => this.settings.set_string(key, row.text));
        this.onChanged(key, () => {
            row.text = this.settings.get_string(key);
        });
        return row;
    }

    animRow(group, key, title, anims, _) {
        const list = anims.length ? anims : [{id: 'classic', name: _('Classic lamp')}];
        const ids = list.map(anim => anim.id);
        const row = new Adw.ComboRow({
            title,
            model: new Gtk.StringList({strings: list.map(anim => anim.name)}),
        });
        group.add(row);
        const sync = () => {
            const index = ids.indexOf(this.settings.get_string(key));
            row.selected = Math.max(0, index);
        };
        sync();
        row.connect('notify::selected', () => {
            this.settings.set_string(key, ids[row.selected] ?? ids[0]);
        });
        this.onChanged(key, sync);
        return row;
    }
}