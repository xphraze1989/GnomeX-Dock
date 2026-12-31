/** Shared GTK library for read-only bases and independently editable copies. */
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

function button(label, action, icon = null) {
    const widget = new Gtk.Button({valign: Gtk.Align.CENTER, tooltip_text: label});
    if (icon) {
        widget.icon_name = icon;
        widget.add_css_class('flat');
    } else {
        widget.label = label;
    }
    widget.connect('clicked', action);
    return widget;
}

function confirm(window, heading, body, label, action, _) {
    const dialog = new Adw.AlertDialog({heading, body, body_use_markup: false});
    dialog.add_response('cancel', _('Cancel'));
    dialog.add_response('confirm', label);
    dialog.set_response_appearance('confirm', Adw.ResponseAppearance.DESTRUCTIVE);
    dialog.connect('response', (_dialog, response) => {
        if (response === 'confirm')
            action();
    });
    dialog.present(window);
}

export function numberEditor(values, limits, save) {
    return (group, key, title, subtitle = '') => {
        const [lower, upper, step] = limits[key];
        const row = new Adw.SpinRow({
            title, subtitle, digits: step < 0.1 ? 2 : step < 1 ? 1 : 0,
            adjustment: new Gtk.Adjustment({lower, upper, step_increment: step,
                page_increment: step * 5, value: values[key]}),
        });
        row.connect('notify::value', () => save(key, row.value));
        group.add(row);
    };
}

export function buildPresetLibrary(window, page, settings, controls, _, library) {
    const {bases, key, labels, read, resolve, preview, buildEditor} = library;
    const writer = new Gio.Settings({settings_schema: settings.settings_schema, path: settings.path});
    writer.delay();
    const copies = () => settings.get_strv(key).map(read).filter(Boolean);
    const selected = () => library.selection(copies());

    // Stage the record and its assignments together. Preserve unknown records
    // and versions, including when another copy is renamed or deleted.
    function write(item, action) {
        const records = settings.get_strv(key);
        const index = records.findIndex(raw => read(raw)?.id === item.id);
        if (action === 'create')
            records.push(JSON.stringify(item));
        else if (action === 'update' && index >= 0)
            records[index] = JSON.stringify(item);
        else if (action === 'delete' && index >= 0)
            records.splice(index, 1);
        else if (action !== 'select')
            return false;
        if ((action !== 'select' && !writer.set_strv(key, records)) ||
            (action !== 'update' && !library.assign(writer, item, action === 'delete'))) {
            writer.revert();
            window.add_toast(new Adw.Toast({title: _('Could not save settings')}));
            return false;
        }
        writer.apply();
        return true;
    }

    function nameDialog(source, onRename = null) {
        const title = source.name ?? _(bases[source.base].name);
        const used = new Set([...copies().filter(c => !onRename || c.id !== source.id).map(c => c.name),
            ...Object.values(bases).map(spec => _(spec.name))].map(name => name.toLocaleLowerCase()));
        let name = title;
        if (!onRename) {
            const stem = `${title.slice(0, 50)} ${_('copy')}`;
            name = stem;
            for (let i = 2; used.has(name.toLocaleLowerCase()); i++)
                name = `${stem} ${i}`;
        }
        const entry = new Gtk.Entry({text: name, max_length: 64, activates_default: true});
        const error = new Gtk.Label({wrap: true, css_classes: ['error'], visible: false});
        const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 8});
        box.append(entry);
        box.append(error);
        const dialog = new Adw.AlertDialog({
            heading: onRename ? labels.rename : labels.create,
            body: onRename ? '' : _('Your copy will be applied immediately. Changes are saved automatically.'),
            extra_child: box,
        });
        dialog.add_response('cancel', _('Cancel'));
        dialog.add_response('save', onRename ? _('Rename') : _('Save & Customize'));
        dialog.set_response_appearance('save', Adw.ResponseAppearance.SUGGESTED);
        dialog.default_response = 'save';
        const validate = () => {
            const value = entry.text.trim();
            error.label = !value ? _('Enter a name') :
                used.has(value.toLocaleLowerCase()) ? _('This name is already in use') : '';
            error.visible = !!error.label;
            dialog.set_response_enabled('save', !error.visible);
        };
        entry.connect('changed', validate);
        validate();
        dialog.connect('response', (_dialog, response) => {
            if (response !== 'save')
                return;
            const next = entry.text.trim();
            if (onRename) {
                if (write({...source, name: next}, 'update'))
                    onRename(next);
                return;
            }
            const item = {v: 1, id: GLib.uuid_string_random(), name: next, base: source.base,
                values: resolve(source.base, source.values)};
            if (write(item, 'create'))
                edit(item);
        });
        dialog.present(window);
        entry.grab_focus();
        entry.select_region(0, -1);
    }

    function edit(item) {
        if (selected()?.id !== item.id && !write(item, 'select'))
            return;
        const toolbar = new Adw.ToolbarView();
        const header = new Adw.HeaderBar();
        toolbar.add_top_bar(header);
        const subpage = new Adw.NavigationPage({title: item.name, child: toolbar});
        header.pack_end(button(labels.rename, () => nameDialog(item, name => {
            item.name = name;
            subpage.title = name;
        }), 'document-edit-symbolic'));
        const render = () => {
            const editor = new Adw.PreferencesPage();
            const values = resolve(item.base, item.values);
            const group = controls.group(editor, _(bases[item.base].name), labels.editing);
            const sample = preview(item.base, values, true);
            group.add(sample.widget);
            buildEditor(editor, controls, values, item.base, (field, value) => {
                const next = {...item.values, [field]: value};
                if (write({...item, values: next}, 'update')) {
                    item.values = next;
                    sample.update(resolve(item.base, next));
                }
            }, _);
            const actions = controls.group(editor, '');
            const reset = new Adw.ButtonRow({title: labels.reset});
            reset.connect('activated', () => confirm(window, labels.resetPrompt,
                _('Replace your customizations with the original settings. The name will stay the same.'),
                _('Reset'), () => {
                    const original = resolve(item.base);
                    if (write({...item, values: original}, 'update')) {
                        item.values = original;
                        render();
                    }
                }, _));
            actions.add(reset);
            toolbar.content = editor;
        };
        render();
        window.push_subpage(subpage);
    }

    const builtins = controls.group(page, labels.builtins, labels.description);
    const customize = button(_('Customize…'), () => nameDialog(selected()));
    customize.add_css_class('suggested-action');
    builtins.header_suffix = customize;
    const grid = new Gtk.FlowBox({
        homogeneous: true, selection_mode: Gtk.SelectionMode.NONE,
        min_children_per_line: 1, max_children_per_line: 3, row_spacing: 8, column_spacing: 8,
    });
    builtins.add(grid);
    const buttons = new Map();
    for (const [base, spec] of Object.entries(bases)) {
        const content = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 7});
        const sample = preview(base, resolve(base));
        content.append(sample.widget);
        const label = new Gtk.Box({halign: Gtk.Align.CENTER, spacing: 6, margin_bottom: 5});
        const check = new Gtk.Image({icon_name: 'object-select-symbolic'});
        label.append(new Gtk.Label({label: _(spec.name), css_classes: ['heading']}));
        label.append(check);
        content.append(label);
        const tile = new Gtk.ToggleButton({child: content, tooltip_text: _(spec.name)});
        tile.connect('clicked', () => {
            const current = selected();
            if (current?.id || current?.base !== base)
                write({base}, 'select');
            refresh();
            sample.play?.();
        });
        buttons.set(base, {tile, check});
        grid.append(tile);
    }

    const custom = controls.group(page, labels.copies);
    const rows = [];
    let listed = null;
    let activeId;
    function refresh() {
        const items = copies();
        const current = library.selection(items);
        library.updateSummary?.(items);
        for (const [base, {tile, check}] of buttons) {
            tile.active = !current?.id && current?.base === base;
            check.visible = tile.active;
            if (tile.active)
                tile.add_css_class('suggested-action');
            else
                tile.remove_css_class('suggested-action');
        }
        customize.visible = !!current && !current.id;
        if (activeId === current?.id && listed?.length === items.length &&
            listed.every((item, i) => item.id === items[i].id && item.name === items[i].name &&
                item.base === items[i].base)) {
            listed.forEach((item, i) => item.values = items[i].values);
            return;
        }
        activeId = current?.id;
        listed = items;
        for (const row of rows.splice(0))
            custom.remove(row);
        custom.description = items.length ? '' : _('Your saved copies will appear here.');
        for (const item of items) {
            const active = item.id === activeId;
            const row = new Adw.ActionRow({title: item.name, use_markup: false, activatable: true,
                subtitle: _(bases[item.base].name), title_lines: 1});
            row.add_prefix(new Gtk.Image({icon_name: active ? 'object-select-symbolic' : library.icon,
                css_classes: [active ? 'accent' : 'dim-label']}));
            row.connect('activated', () => write(item, 'select'));
            row.add_suffix(button(_('Edit'), () => edit(item)));
            row.add_suffix(button(_('Duplicate…'), () => nameDialog(item), 'edit-copy-symbolic'));
            row.add_suffix(button(labels.remove, () => confirm(window, labels.deletePrompt,
                item.name, _('Delete'), () => write(item, 'delete'), _), 'user-trash-symbolic'));
            rows.push(row);
            custom.add(row);
        }
    }
    controls.watch([key, ...library.watch], refresh);
    return refresh;
}
