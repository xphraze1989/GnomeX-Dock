import Adw from 'gi://Adw';
import Cairo from 'cairo';
import Gtk from 'gi://Gtk';

import {FOLDER_ICONS, ICON_LIMITS, folderIcon, pileLayer, readFolderIcon} from '../src/folderIcons.js';
import {FOLDER_OPENS, OPEN_LIMITS, folderOpen, readFolderOpen} from '../src/folderOpens.js';
import {buildPresetLibrary, numberEditor} from './presetLibrary.js';

function preview(base, values, large) {
    const edge = large ? 106 : 68;
    const art = new Gtk.DrawingArea({content_width: 144, content_height: edge + 28, hexpand: true});
    const widget = new Gtk.Overlay({child: art, overflow: Gtk.Overflow.HIDDEN, css_classes: ['card']});
    const fixed = new Gtk.Fixed({
        width_request: edge, height_request: edge, halign: Gtk.Align.CENTER, valign: Gtk.Align.CENTER,
    });
    widget.add_overlay(fixed);
    const images = ['Nautilus', 'Weather', 'Calendar', 'Calculator'].map(name =>
        new Gtk.Image({icon_name: `org.gnome.${name}`}));
    for (const image of [...images].reverse())
        fixed.put(image, 0, 0);
    art.set_draw_func((_area, cr, width, height) => {
        const gradient = new Cairo.LinearGradient(0, 0, width, height);
        gradient.addColorStopRGB(0, 0.16, 0.25, 0.40);
        gradient.addColorStopRGB(1, 0.46, 0.60, 0.70);
        cr.setSource(gradient);
        cr.paint();
        if (!values.plate)
            return;
        cr.translate(width / 2, height / 2);
        const r = edge * 0.22;
        for (let i = 0; i < 4; i++) {
            const d = edge / 2 - r;
            cr.arc(i === 0 || i === 3 ? d : -d, i < 2 ? d : -d, r, i * Math.PI / 2, (i + 1) * Math.PI / 2);
        }
        cr.setSourceRGBA(1, 1, 1, 0.22);
        cr.fill();
    });
    const update = look => {
        values = look;
        const slot = {x: 0, y: 0, width: edge, height: edge};
        const rtl = fixed.get_direction() === Gtk.TextDirection.RTL;
        images.forEach((image, i) => {
            const {rect, alpha} = pileLayer(slot, i, images.length, look, rtl);
            const size = Math.max(1, Math.round(rect.width));
            image.pixel_size = size;
            image.set_size_request(size, size);
            image.opacity = alpha;
            fixed.move(image, Math.round(rect.x), Math.round(rect.y));
        });
        art.queue_draw();
    };
    update(values);
    return {widget, update};
}

function buildEditor(page, controls, values, base, save, _) {
    const number = numberEditor(values, ICON_LIMITS, save);
    const layout = controls.group(page, _('Layers'), _('The first apps in the GNOME folder form the dock icon.'));
    number(layout, 'layers', _('Visible apps'));
    number(layout, 'size', _('Icon scale (%)'));
    number(layout, 'spread', ['pile', 'stacked', 'rise', 'fan'].includes(base) ? _('Spread (%)') : _('Spacing (%)'));
    number(layout, 'fade', _('Fade per layer (%)'), _('Set to zero to keep every app fully visible.'));
    for (const [key, title] of [['flip', _('Reverse direction')], ['plate', _('Show folder background')]]) {
        const row = new Adw.SwitchRow({title, active: values[key]});
        row.connect('notify::active', () => save(key, row.active));
        layout.add(row);
    }
}

export function buildFoldersPage(window, settings, controls, _, N_) {
    const page = new Adw.PreferencesPage({title: _('Folders'), icon_name: 'folder-symbolic', name: 'folders'});
    window.add(page);
    buildPresetLibrary(window, page, settings, controls, _, {
        bases: FOLDER_ICONS, key: 'custom-folder-icons', watch: ['folder-preview', 'active-folder-icon'],
        icon: 'folder-symbolic',
        labels: {
            builtins: _('Fading stack'), copies: _('My folder icons'),
            description: _('Layouts for the dock folder icon, including 2 × 2. Customize a copy to change fade, scale and layers.'),
            create: _('Create a custom folder icon'), rename: _('Rename folder icon'),
            editing: _('Changes apply to pinned folders and save automatically.'),
            reset: _('Reset to base icon'), resetPrompt: _('Reset this folder icon?'),
            remove: _('Delete folder icon'), deletePrompt: _('Delete this folder icon?'),
        },
        read: readFolderIcon, resolve: folderIcon, preview, buildEditor,
        selection(items) {
            const base = settings.get_string('folder-preview');
            const id = settings.get_string('active-folder-icon');
            return items.find(item => item.id === id && item.base === base) ?? {base};
        },
        assign(writer, item, deleting) {
            if (deleting && settings.get_string('active-folder-icon') !== item.id)
                return true;
            return writer.set_string('folder-preview', item.base) &&
                writer.set_string('active-folder-icon', deleting ? '' : item.id ?? '');
        },
    });
    buildPresetLibrary(window, page, settings, controls, _, {
        bases: FOLDER_OPENS, key: 'custom-folder-opens',
        watch: ['folder-open-style', 'active-folder-open', 'folder-stack-duration',
            'folder-open-magnify', 'folder-cloud-size', 'folder-cloud-columns',
            'folder-cloud-snap', 'folder-cloud-labels'],
        icon: 'folder-symbolic',
        labels: {
            builtins: _('Opening'), copies: _('My opening styles'),
            description: _('How a pinned folder opens. Customize a copy to change timing, stack spacing or Cloud layout.'),
            create: _('Create a custom opening style'), rename: _('Rename opening style'),
            editing: _('Changes apply the next time a folder opens and save automatically.'),
            reset: _('Reset to base style'), resetPrompt: _('Reset this opening style?'),
            remove: _('Delete opening style'), deletePrompt: _('Delete this opening style?'),
        },
        read: readFolderOpen,
        resolve: (base, values) => folderOpen(base, settings, values),
        preview: openPreview, buildEditor: buildOpenEditor,
        selection(items) {
            const base = settings.get_string('folder-open-style');
            const id = settings.get_string('active-folder-open');
            return items.find(item => item.id === id && item.base === base) ?? {base};
        },
        assign(writer, item, deleting) {
            if (deleting && settings.get_string('active-folder-open') !== item.id)
                return true;
            return writer.set_string('folder-open-style', item.base) &&
                writer.set_string('active-folder-open', deleting ? '' : item.id ?? '');
        },
    });
    const opening = controls.group(page, _('While a folder is open'));
    const duration = controls.spinRow(opening, 'folder-stack-duration', _('Open animation (ms)'), 100, 1000, 10);
    const zoom = controls.comboRow(opening, 'folder-open-magnify', _('Hover zoom while open'), [
        ['collapse', N_('Collapse like macOS')], ['hold', N_('Keep magnified')],
    ], _);
    const cloud = controls.group(page, _('Cloud'),
        _('Icons fly onto a free desktop field. Drag them anywhere; each folder remembers its places. Clean up restores the grid. Snap to grid is optional.'));
    controls.spinRow(cloud, 'folder-cloud-size', _('Icon size (px)'), 32, 88, 4);
    controls.spinRow(cloud, 'folder-cloud-columns', _('Columns'), 3, 8, 1);
    controls.switchRow(cloud, 'folder-cloud-labels', _('Show app names'));
    controls.switchRow(cloud, 'folder-cloud-snap', _('Snap to grid'));
    controls.watch(['folder-open-style', 'active-folder-open'], () => {
        const style = settings.get_string('folder-open-style');
        const custom = !!settings.get_string('active-folder-open');
        duration.sensitive = style !== 'native' && !custom;
        zoom.sensitive = !custom;
        cloud.visible = style === 'cloud' && !custom;
        opening.visible = !custom;
    });
}

function openPreview(base, values, large) {
    const edge = large ? 118 : 72;
    const art = new Gtk.DrawingArea({content_width: 144, content_height: edge + 20, hexpand: true});
    const widget = new Gtk.Overlay({child: art, overflow: Gtk.Overflow.HIDDEN, css_classes: ['card']});
    art.set_draw_func((_area, cr, width, height) => {
        const gradient = new Cairo.LinearGradient(0, 0, width, height);
        gradient.addColorStopRGB(0, 0.16, 0.25, 0.40);
        gradient.addColorStopRGB(1, 0.46, 0.60, 0.70);
        cr.setSource(gradient);
        cr.paint();
        cr.setSourceRGBA(1, 1, 1, 0.92);
        const icon = large ? 16 : 11;
        const paint = (x, y, a = 1) => {
            cr.setSourceRGBA(1, 1, 1, a);
            cr.rectangle(x, y, icon, icon);
            cr.fill();
        };
        if (base === 'native') {
            cr.setSourceRGBA(1, 1, 1, 0.18);
            cr.rectangle(width / 2 - 28, height / 2 - 22, 56, 44);
            cr.fill();
            paint(width / 2 - 22, height / 2 - 16);
            paint(width / 2 + 6, height / 2 - 16);
            paint(width / 2 - 22, height / 2 + 4);
            paint(width / 2 + 6, height / 2 + 4);
            return;
        }
        if (base === 'cloud') {
            cr.setSourceRGBA(0.1, 0.12, 0.16, 0.45);
            cr.rectangle(18, 10, width - 36, height - 20);
            cr.fill();
            paint(36, 22);
            paint(78, 18, 0.85);
            paint(58, 40);
            paint(96, 38, 0.8);
            return;
        }
        const bend = base === 'curved' ? (values.curve ?? 14) / 14 : 0;
        for (let i = 0; i < 4; i++) {
            const y = height - 16 - i * ((values.spacing ?? 14) * (large ? 0.7 : 0.5));
            paint(28 + bend * i * i * 1.4, y, 1 - i * 0.08);
        }
    });
    return {widget, update() { art.queue_draw(); }};
}

function buildOpenEditor(page, controls, values, base, save, _) {
    if (base === 'native')
        return;
    const number = numberEditor(values, OPEN_LIMITS, save);
    const motion = controls.group(page, _('Motion'));
    number(motion, 'duration', _('Open animation (ms)'));
    const magnify = new Adw.ComboRow({
        title: _('Hover zoom while open'),
        model: Gtk.StringList.new([_('Collapse like macOS'), _('Keep magnified')]),
        selected: values.magnify === 'hold' ? 1 : 0,
    });
    magnify.connect('notify::selected', () => save('magnify', magnify.selected === 1 ? 'hold' : 'collapse'));
    motion.add(magnify);
    if (base === 'cloud') {
        const layout = controls.group(page, _('Cloud'));
        number(layout, 'size', _('Icon size (px)'));
        number(layout, 'columns', _('Columns'));
        number(layout, 'padding', _('Field padding (px)'));
        for (const [key, title] of [['labels', _('Show app names')], ['snap', _('Snap to grid')]]) {
            const row = new Adw.SwitchRow({title, active: values[key]});
            row.connect('notify::active', () => save(key, row.active));
            layout.add(row);
        }
        return;
    }
    const stack = controls.group(page, _('Stack'));
    number(stack, 'spacing', _('Row spacing (px)'));
    if (base === 'curved')
        number(stack, 'curve', _('Curve (px)'));
}
