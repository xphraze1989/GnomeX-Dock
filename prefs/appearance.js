import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gtk from 'gi://Gtk';

import {BASE_THEMES, LIMITS, readTheme, resolveAppearance} from '../src/appearance.js';
import {buildPresetLibrary, numberEditor} from './presetLibrary.js';
import {themePreview} from './themePreview.js';

export function buildThemeLibrary(window, page, settings, controls, _) {
    buildPresetLibrary(window, page, settings, controls, _, {
        bases: BASE_THEMES,
        key: 'custom-themes',
        watch: ['theme', 'active-custom-theme', 'icon-size', 'icon-spacing'],
        icon: 'preferences-desktop-appearance-symbolic',
        labels: {
            builtins: _('Built-in themes'), copies: _('My themes'),
            description: _('Choose a theme, then customize a copy.'),
            create: _('Create a custom theme'), rename: _('Rename theme'),
            editing: _('Custom theme · Changes are applied and saved automatically.'),
            reset: _('Reset to base theme'), resetPrompt: _('Reset this theme?'),
            remove: _('Delete theme'), deletePrompt: _('Delete theme?'),
        },
        read: readTheme,
        resolve: (base, values) => resolveAppearance(base, settings, values),
        preview: themePreview,
        buildEditor,
        selection(items) {
            const base = settings.get_string('theme');
            const id = settings.get_string('active-custom-theme');
            return items.find(item => item.id === id && item.base === base) ?? {base};
        },
        assign(writer, item, deleting) {
            if (deleting && settings.get_string('active-custom-theme') !== item.id)
                return true;
            return writer.set_string('theme', item.base) &&
                writer.set_string('active-custom-theme', deleting ? '' : item.id ?? '');
        },
    });
}

function buildEditor(page, controls, values, base, save, _) {
    const {renderer} = BASE_THEMES[base];
    const number = numberEditor(values, LIMITS, save);
    const color = (group, key, title) => {
        const rgba = new Gdk.RGBA();
        rgba.parse(values[key]);
        const picker = new Gtk.ColorDialogButton({
            dialog: new Gtk.ColorDialog({title, with_alpha: false}), rgba, valign: Gtk.Align.CENTER,
        });
        picker.connect('notify::rgba', () => {
            const c = picker.rgba;
            save(key, '#' + [c.red, c.green, c.blue].map(v =>
                Math.round(v * 255).toString(16).padStart(2, '0')).join(''));
        });
        const row = new Adw.ActionRow({title, activatable_widget: picker});
        row.add_suffix(picker);
        group.add(row);
    };
    if (renderer !== 'shelf') {
        const layout = controls.group(page, _('Layout'));
        number(layout, 'paddingX', _('Side padding (px)'));
        number(layout, 'paddingY', _('Vertical padding (px)'));
        if (renderer === 'native') {
            layout.description = _('GNOME controls the background, including Blur my Shell when enabled.');
            return;
        }
    }
    if (renderer === 'css') {
        const surface = controls.group(page, _('Background'));
        color(surface, 'fill', _('Color'));
        number(surface, 'opacity', _('Background opacity'));
        number(surface, 'cornerRadius', _('Corner radius (px)'));
        color(surface, 'border', _('Border color'));
        number(surface, 'borderWidth', _('Border width (px)'));
        number(surface, 'borderAlpha', _('Border opacity (%)'));
        number(surface, 'shadow', _('Shadow opacity (%)'));
        return;
    }
    const glass = controls.group(page, _('Glass'));
    number(glass, 'opacity', _('Glass tint strength'), _('Lower values show more of the reflection.'));
    color(glass, 'rear', _('Rear tint'));
    color(glass, 'front', _('Front tint'));
    color(glass, 'lipColor', _('Front edge color'));
    number(glass, 'glint', _('Edge highlight (%)'));
    number(glass, 'contact', _('Contact shadow (%)'));
    const mirror = controls.group(page, _('Reflections'));
    number(mirror, 'mirror', _('Icons and thumbnails (%)'));
    number(mirror, 'softness', _('Softness'));
    number(mirror, 'perspective', _('Perspective (%)'));
    number(mirror, 'reach', _('Desktop reach'), _('Screen area reflected, in multiples of the shelf depth.'));
    number(mirror, 'overviewReach', _('Overview reach (%)'), _('Minimum reach as a share of monitor height. Set to 0 for the desktop scale.'));
    const shape = controls.group(page, _('Shelf proportions'), _('Relative to icon size unless marked in pixels.'));
    number(shape, 'apron', _('Depth in front of icons (%)'));
    number(shape, 'overlap', _('Depth behind icons (%)'));
    number(shape, 'inset', _('Side taper (%)'));
    number(shape, 'lip', _('Front edge thickness (%)'));
    number(shape, 'cornerRadius', _('Corner radius (px)'), _('Limited by the front edge thickness.'));
}
