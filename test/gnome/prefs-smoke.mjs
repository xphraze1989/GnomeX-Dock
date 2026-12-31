import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';
import Gdk from 'gi://Gdk';

import {buildPreferences} from '../../prefs/pages.js';
import {powerProfile, stopPowerProfile, watchPowerProfile} from '../../src/powerProfile.js';
import {fluidityName} from '../../engine/index.js';

Adw.init();

const uuid = 'gnomex-dock@gnomex';
const home = GLib.get_home_dir();
const extPath = `${home}/.local/share/gnome-shell/extensions/${uuid}`;
const dir = Gio.File.new_for_path(extPath);
const schemaDir = Gio.File.new_for_path(`${extPath}/schemas`);
const source = Gio.SettingsSchemaSource.new_from_directory(
    schemaDir.get_path(),
    Gio.SettingsSchemaSource.get_default(),
    false);
const schema = source.lookup('org.gnome.shell.extensions.gnomex-dock', false);
if (!schema)
    throw new Error('schema missing');
const settings = new Gio.Settings({settings_schema: schema});

function wait(ms) {
    return new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
    }));
}

function check(value, message) {
    if (!value)
        throw new Error(message);
}

function* widgets(root) {
    yield root;
    for (let child = root.get_first_child(); child; child = child.get_next_sibling())
        yield* widgets(child);
}

function capture(window, name) {
    const snapshot = new Gtk.Snapshot();
    const paintable = new Gtk.WidgetPaintable({widget: window});
    paintable.snapshot(snapshot, window.get_width(), window.get_height());
    const node = snapshot.to_node();
    const texture = window.get_renderer().render_texture(node, null);
    texture.save_to_png(`${GLib.getenv('GNOMEX_SHELF_OUTPUT')}/${name}.png`);
}

async function checkSidebar(window) {
    const sidebar = [...widgets(window)].find(w => w instanceof Adw.ViewSwitcherSidebar);
    const split = sidebar?.get_ancestor(Adw.NavigationSplitView.$gtype);
    const sections = ['general', 'appearance', 'dock-behavior', 'animations', 'folders', 'applications',
        'widgets', 'gestures', 'performance', 'advanced', 'about'];
    const rows = () => [...widgets(sidebar)].filter(w => w instanceof Gtk.ListBoxRow);
    const noTabs = () => ![...widgets(window)].some(w => w instanceof Adw.ViewSwitcher && w.get_mapped());
    check(split && !split.collapsed && sidebar.get_mapped() && noTabs(), 'Expected sidebar instead of tabs');
    check(rows().length === sections.length, 'Missing preferences sections');
    for (const [index, row] of rows().entries()) {
        row.activate();
        check(window.visible_page_name === sections[index] && split.content.title === sidebar.stack.visible_child.title,
            `Could not select ${sections[index]} using the sidebar`);
    }
    const child = name => window.get_template_child(Adw.PreferencesWindow.$gtype, name);
    child('search_button').active = true;
    await wait(300);
    child('search_entry').text = 'Debug mode';
    await wait(400);
    const results = child('search_results');
    check(results.get_mapped() && results.get_row_at_index(0), 'No cross-page search results');
    results.emit('row-activated', results.get_row_at_index(0));
    await wait(400);
    check(window.visible_page_name === 'advanced', 'Search did not select the result page');
    window.set_default_size(480, 700);
    await wait(550);
    check(split.collapsed && noTabs(), 'Narrow preferences did not collapse');
    check(split.content.activate_action('navigation.pop', null),
        'Back action missing in the compact view');
    for (let i = 0; i < 40 && split.content.get_mapped(); i++)
        await wait(50);
    check(!split.show_content && sidebar.get_mapped() && !split.content.get_mapped(),
        'Missing narrow navigation list');
    capture(window, 'sections-compact');
    rows()[1].activate();
    await wait(450);
    check(split.show_content && window.visible_page_name === 'appearance', 'Narrow page selection failed');
    capture(window, 'appearance-compact');
    window.set_default_size(952, 840);
    await wait(550);
    check(!split.collapsed && sidebar.get_mapped() && noTabs() &&
        window.visible_page_name === 'appearance', 'Resizing lost the selected page');
}

async function appearance(window) {
    check(GLib.getenv('GNOMEX_SHELF_TEST') === home && GLib.getenv('GSETTINGS_BACKEND') === 'keyfile',
        'Theme editing test requires shelf.py --preferences');
    const find = (type, title) => {
        const widget = [...widgets(window)].find(w => w instanceof type && w.get_mapped() &&
            (w.title === title || w.tooltip_text === title || w.label === title));
        check(widget, `Missing ${title}`);
        return widget;
    };
    const click = title => find(Gtk.Button, title).emit('clicked');
    const create = async (title, name) => {
        click(title);
        await wait(350);
        const dialog = window.visible_dialog;
        check(dialog instanceof Adw.AlertDialog, 'No naming dialog');
        const entry = [...widgets(dialog)].find(w => w instanceof Gtk.Entry);
        entry.text = '';
        check(!dialog.get_response_enabled('save'), 'Empty theme name accepted');
        if (window.visible_page_name === 'appearance' && name !== 'Lagoon') {
            entry.text = ' lagoon ';
            check(!dialog.get_response_enabled('save'), 'Duplicate theme name accepted');
        }
        entry.text = name;
        check(dialog.get_response_enabled('save'), 'Valid theme name rejected');
        dialog.emit('response', 'save');
        dialog.close();
        await wait(650);
    };
    const confirm = async () => {
        await wait(350);
        const dialog = window.visible_dialog;
        dialog.emit('response', 'confirm');
        dialog.close();
        await wait(400);
    };
    window.visible_page_name = 'appearance';
    window.present();
    await wait(700);
    await checkSidebar(window);
    click('Mavericks Light');
    await wait(350);
    capture(window, 'appearance');
    const original = settings.get_int('icon-size');
    await create('Customize…', 'Lagoon');
    find(Adw.SpinRow, 'Icons and thumbnails (%)').value = 85;
    const edge = find(Adw.SpinRow, 'Edge highlight (%)');
    for (let value = 100; value >= 0; value--) {
        edge.value = value;
        if (value % 10 === 0)
            await wait(20);
    }
    const color = new Gdk.RGBA();
    color.parse('#45b8ff');
    find(Adw.ActionRow, 'Front tint').activatable_widget.rgba = color;
    await wait(500);
    capture(window, 'theme-editor');
    window.pop_subpage();
    await wait(500);
    check(settings.get_int('icon-size') === original, 'Custom edit overwrote the base');
    await create('Duplicate…', 'Lagoon copy');
    find(Adw.SpinRow, 'Icons and thumbnails (%)').value = 40;
    await create('Rename theme', 'Sea glass');
    find(Adw.ButtonRow, 'Reset to base theme').emit('activated');
    await confirm();
    check(find(Adw.SpinRow, 'Icons and thumbnails (%)').value === 49, 'Reset failed');
    window.pop_subpage();
    await wait(450);
    const copy = find(Adw.ActionRow, 'Sea glass');
    [...widgets(copy)].find(w => w.tooltip_text === 'Delete theme').emit('clicked');
    await confirm();
    check(!settings.get_string('active-custom-theme') && settings.get_strv('custom-themes').length === 1,
        'Deleting the active copy did not restore the base');
    click('GNOME');
    await create('Customize…', 'Roomy');
    find(Adw.SpinRow, 'Side padding (px)').value = 32;
    window.pop_subpage();
    await wait(450);
    click('Dark glass');
    check(settings.get_string('active-custom-theme') === '', 'Base selection did not clear custom id');
    await create('Customize…', 'Midnight');
    find(Adw.SpinRow, 'Border width (px)').value = 3;
    window.pop_subpage();
    await wait(450);
    find(Adw.ActionRow, 'Lagoon').emit('activated');
    await wait(450);
    capture(window, 'my-themes');
    const reopened = new Gio.Settings({settings_schema: schema});
    const saved = reopened.get_strv('custom-themes').map(raw => JSON.parse(raw));
    check(settings.get_int('icon-size') === original, 'Appearance icon size changed with the theme copy');
    check(saved.length === 3 && saved[0].values.mirror === 85 && saved[0].values.glint === 0 &&
        saved[1].values.paddingX === 32 &&
        saved[2].values.borderWidth === 3 && saved[0].id === reopened.get_string('active-custom-theme'),
        'Copies were not persisted independently');

    window.visible_page_name = 'animations';
    await wait(500);
    const direction = [...widgets(window)].find(w => w instanceof Adw.ToggleGroup && w.get_mapped() &&
        w.get_toggle(0)?.label === 'Both');
    check(direction, 'Missing animation direction control');
    click('Glide');
    check(settings.get_string('genie-minimize') === 'Glide' &&
        settings.get_string('genie-unminimize') === 'Glide', 'Both directions did not change');
    direction.active = 1;
    click('GenieLike');
    await wait(500);
    capture(window, 'animations');
    await create('Customize…', 'Slow sweep');
    find(Adw.SpinRow, 'Duration (ms)').value = 930;
    find(Adw.SpinRow, 'Row delay').value = 0.3;
    click('Play preview');
    await wait(450);
    capture(window, 'animation-editor');
    window.pop_subpage();
    await wait(500);
    const first = settings.get_string('genie-minimize');
    check(first !== 'GenieLike' && settings.get_string('genie-unminimize') === 'Glide',
        'Custom minimize changed the restore selection');
    direction.active = 2;
    click('Arc');
    await create('Customize…', 'High arc');
    find(Adw.SpinRow, 'Arc height (px)').value = 190;
    window.pop_subpage();
    await wait(550);
    const animations = reopened.get_strv('custom-animations').map(raw => JSON.parse(raw));
    check(animations.length === 2 && animations[0].id === first && animations[0].values.duration === 930 &&
        animations[0].values.rowDelay === 0.3 && animations[1].values.liftPixels === 190 &&
        animations[1].id === reopened.get_string('genie-unminimize') && first === reopened.get_string('genie-minimize'),
        'Independent animations did not persist');
    capture(window, 'my-animations');
    direction.active = 0;
    await create('Duplicate…', 'Reversible');
    const shared = settings.get_string('genie-minimize');
    check(shared === settings.get_string('genie-unminimize') && shared !== first,
        'Both did not select the new copy for both directions');
    await create('Rename animation', 'Temporary');
    find(Adw.ButtonRow, 'Reset to base animation').emit('activated');
    await confirm();
    check(find(Adw.SpinRow, 'Duration (ms)').value === settings.get_int('genie-duration'),
        'Reset did not restore the default timing');
    window.pop_subpage();
    await wait(450);
    direction.active = 1;
    const temporary = find(Adw.ActionRow, 'Temporary');
    [...widgets(temporary)].find(w => w.tooltip_text === 'Delete animation').emit('clicked');
    await confirm();
    check(settings.get_strv('custom-animations').length === 2 &&
        settings.get_string('genie-minimize') === 'GenieLike' &&
        settings.get_string('genie-unminimize') === 'GenieLike',
    'Deleting the active copy did not restore both directions');
    window.visible_page_name = 'folders';
    await wait(500);
    click('2 × 2');
    await wait(350);
    capture(window, 'folders');
    await create('Customize…', 'Frosted grid');
    find(Adw.SpinRow, 'Fade per layer (%)').value = 22;
    find(Adw.SpinRow, 'Icon scale (%)').value = 90;
    await wait(350);
    capture(window, 'folder-editor');
    window.pop_subpage();
    await wait(500);
    click('Cloud');
    await wait(300);
    capture(window, 'folder-opening');
    find(Adw.SwitchRow, 'Snap to grid').active = true;
    click('Fan');
    check(!settings.get_string('active-folder-icon') && settings.get_string('folder-preview') === 'fan',
        'Built-in selection retained the custom icon');
    find(Adw.ActionRow, 'Frosted grid').emit('activated');
    const [icon] = settings.get_strv('custom-folder-icons').map(raw => JSON.parse(raw));
    check(icon.id === settings.get_string('active-folder-icon') && icon.base === 'native' &&
        icon.values.fade === 22 && icon.values.size === 90 && settings.get_boolean('folder-cloud-snap') &&
        settings.get_string('folder-open-style') === 'cloud', 'Folder preferences did not persist');
    window.visible_page_name = 'about';
    await wait(400);
    check(![...widgets(window)].some(w => w.get_mapped() && w instanceof Adw.PreferencesGroup &&
        w.title === 'Release notes'), 'Release notes are shown inline on About');
    find(Adw.ButtonRow, 'Release notes').emit('activated');
    await wait(400);
    const changelog = new TextDecoder().decode(Gio.File.new_for_path(`${extPath}/CHANGELOG.md`).load_contents(null)[1]);
    const version = changelog.match(/^##\s+(\S+)/m)?.[1];
    const bullet = changelog.match(/^\s*[-*]\s+(.+)$/m)?.[1];
    const current = [...widgets(window)].find(w => w.get_mapped() &&
        w instanceof Adw.ExpanderRow && w.title === version);
    check(version && bullet && current?.expanded &&
        [...widgets(current)].some(w => w instanceof Adw.ActionRow && w.title === bullet),
        'About did not open CHANGELOG.md');
    capture(window, 'about-notes');
}

const app = new Adw.Application({application_id: 'org.gnomex.PrefsSmoke'});
let failed = false;
app.connect('activate', () => {
    const window = new Adw.PreferencesWindow({application: app});
    const extension = {
        metadata: JSON.parse(new TextDecoder().decode(
            Gio.File.new_for_path(`${extPath}/metadata.json`).load_contents(null)[1])),
        dir,
        path: extPath,
        uuid,
    };
    buildPreferences(window, settings, {
        extension,
        _: s => s,
        N_: s => s,
        fluidityName,
        powerProfile,
        watchPowerProfile,
        stopPowerProfile,
        SHELL_MAJOR: 51,
    });
    const run = GLib.getenv('GNOMEX_PREFS_TEST') ? appearance(window) : Promise.resolve();
    run.then(() => print('GNOMEX PREFS SMOKE PASS')).catch(error => {
        failed = true;
        console.error('GNOMEX PREFS FAIL', error);
    }).finally(() => {
        window.close();
        app.quit();
    });
});
app.run([]);
if (failed)
    throw new Error('Preferences test failed');
