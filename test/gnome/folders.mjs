// Staged as extension.js by folders.py only in an isolated Shell.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as AppDisplay from 'resource:///org/gnome/shell/ui/appDisplay.js';
import DockExtension from './dock.js';
import {FOLDER_ICONS, pileLayer} from './src/folderIcons.js';
import {cloudCell, cloudPoint} from './src/dock/input/folderStack/cloudLayout.js';

function check(ok, message) {
    if (!ok)
        throw new Error(message);
}

function wait(ms) {
    return new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
    }));
}

function checkStackStyle(popup) {
    const buttons = popup._rows.map(row => row.button);
    if (popup._pager)
        buttons.push(popup._pager);
    for (const actor of [popup._layer, popup._outside, popup._marker, ...buttons]) {
        const node = actor.get_theme_node();
        check(node.get_background_color().alpha === 0 && !node.get_box_shadow(),
            `Stack background is not transparent: ${actor}`);
    }
    for (const button of buttons) {
        const shadow = button.child.get_theme_node().get_text_shadow();
        check(shadow?.blur > 0 && shadow.color.alpha > 0, `Missing text shadow: ${button.child.text}`);
    }
    for (const {button, object} of popup._rows) {
        // A left-aligned label actor can still contain centered text.
        const text = button.child.get_clutter_text();
        const [ok, firstX] = text.position_to_coords(0);
        const [x] = object.content.get_transformed_position();
        const [width] = object.content.get_transformed_size();
        const gap = text.get_transformed_position()[0] + firstX - (x + width);
        check(ok && Math.abs(gap - 15) < 1, `${button.child.text}: expected 15 px, got ${gap}`);
    }
}

function checkPreview(actor) {
    const preview = actor.appFolder.icon.icon;
    const glyph = preview.get_first_child().child;
    check(preview.width === actor.iconSize && glyph.width <= actor.iconSize / 2 + 1,
        `Preview overflow: grid=${preview.width}, glyph=${glyph.width}, tile=${actor.iconSize}`);
    check(glyph.icon_size === Math.ceil(Math.floor(actor.iconSize * 0.4) * actor.maxZoom),
        `Wrong texture request: ${glyph.icon_size} for ${actor.iconSize} at ${actor.maxZoom}x`);
}

async function checkGlass(dialog) {
    if (!GLib.getenv('GNOMEX_TEST_BLUR'))
        return;
    const blur = global.blur_my_shell?._appfolder_blur;
    check(blur?.dialogs.has(dialog), 'Blur my Shell missed the dock dialog');
    const pipeline = dialog._bms_appfolder_pipeline;
    // The first shader compilation on software rendering can outlast the
    // stock dialog zoom. Wait for BMS's own fade to finish separately.
    for (let i = 0; i < 30 && pipeline?.opacityFactor !== 1; i++)
        await wait(50);
    check(pipeline?.pipelineId === 'pipeline_vapor_glass' && pipeline.actor.mapped &&
        pipeline.actor.width > 0 && pipeline.opacityFactor === 1,
        `Glass surface: ${pipeline?.pipelineId}, mapped=${pipeline?.actor?.mapped}, ` +
        `width=${pipeline?.actor?.width}, opacity=${pipeline?.opacityFactor}`);
    check(dialog._viewBox.style_class.includes('appfolder-dialogs-'), 'Missing Blur my Shell style');
}

export default class FolderTest extends DockExtension {
    enable() {
        check(GLib.getenv('GNOMEX_FOLDER_TEST') === GLib.get_home_dir() &&
            GLib.getenv('GSETTINGS_BACKEND') === 'keyfile', 'Requires folders.py');
        super.enable();
        this.runTest().then(() => console.log('GNOMEX FOLDERS PASS'))
            .catch(e => console.error('GNOMEX FOLDERS FAIL', e))
            .finally(() => {
                if (this._manager)
                    super.disable();
                global.context.terminate();
            });
    }

    async cloud(grid, seat, move, button) {
        const dock = this._manager.mainDock;
        const prefs = this._settings.settings;
        const id = 'CloudTest';
        const apps = Array.from({length: 18}, (_, i) => `folder-test-${i}.desktop`);
        const folder = new Gio.Settings({schema_id: 'org.gnome.desktop.app-folders.folder',
            path: `${grid._folderSettings.path}folders/${id}/`});
        folder.set_string('name', 'Essentials');
        folder.set_strv('apps', apps.slice(0, 9));
        grid._folderSettings.set_strv('folder-children', [id]);
        prefs.set_string('folder-open-style', 'cloud');
        prefs.set_int('folder-stack-duration', 240);
        prefs.set_boolean('hide-tooltip', true);
        dock.model.pinAppFolder(id, 0);
        Main.overview.hide();
        await wait(950);
        const before = Main.modalCount;
        const tile = dock.itemActors.find(a => a._item.id === id);
        const preview = tile.folderPreview;
        const stack = () => dock._input._folderStack;
        const key = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        const press = symbol => {
            for (const state of [Clutter.KeyState.PRESSED, Clutter.KeyState.RELEASED])
                key.notify_keyval(GLib.get_monotonic_time(), symbol, state);
        };
        const open = async () => {
            dock._input.activate(tile._item, tile, 1, {});
            await wait(700);
            check(stack()?._grab && stack()._cloud && Main.modalCount === before + 1,
                'Cloud failed to take exactly one grab');
        };
        const center = row => {
            const r = row.object.presented.get();
            return [r.x + r.width / 2, r.y + r.height / 2];
        };
        const drag = async (from, to, cancel = false) => {
            move(...from);
            await wait(220);
            button(true);
            await wait(90);
            move(...to);
            await wait(220);
            check(dock.drag.active, 'Cloud drag never began');
            if (cancel) {
                press(Clutter.KEY_Escape);
                await wait(120);
            }
            const dragged = stack()?._press?.row?.app.get_id();
            button(false);
            for (let i = 0; i < 40 && (dock.drag.needsFrame || dock.scene.needsFrame); i++)
                await wait(50);
            check(!dock.drag.needsFrame, `Cloud carry did not settle after dragging ${dragged}`);
            check(dock.layout.envelope() < 0.05, `Cloud drag magnified the dock: envelope=${dock.layout.envelope()}`);
        };
        for (const base of Object.keys(FOLDER_ICONS)) {
            prefs.set_string('folder-preview', base);
            await wait(80);
            check(preview.look.base === base && preview.layers.length === 4, `Missing ${base} preview`);
        }
        prefs.set_string('folder-preview', 'native');
        prefs.set_strv('custom-folder-icons', [JSON.stringify({
            v: 1, id: 'grid', name: 'Grid', base: 'native', values: {fade: 20},
        })]);
        prefs.set_string('active-folder-icon', 'grid');
        check(preview.layers[1].opacity === 204, '2×2 did not use the saved layer fade');
        await open();
        check(dock.layout.envelope() < 0.05 && tile._hit.width <= tile.iconSize + 1,
            `Cloud left the dock magnified: envelope=${dock.layout.envelope()}`);
        const popup = stack();
        const panel = popup._frame.get().cloud;
        const [one, two, three] = popup._rows;
        check(popup._rows.length === 9 && one.object.content === preview.layers[0], 'Missing apps or copied glyph');
        check(popup._metrics.labelGap === 8, 'Cloud labels sat against the icons');
        const icon = one.object.presented.get();
        move(icon.x + icon.width / 2, icon.y + icon.height / 2);
        await wait(280);
        check(one.button.has_style_class_name('gnomex-folder-highlight') &&
            one.object.content.has_style_class_name('gnomex-folder-highlight'),
            'Cloud hover did not select the icon and name');
        if (GLib.getenv('GNOMEX_TEST_BLUR'))
            check(global.blur_my_shell?._popup?.surfaces.has(popup._backdrop), 'Cloud blur not discovered');
        const file = Gio.File.new_for_path(`${GLib.getenv('GNOMEX_TEST_CLOUD')}/cloud.png`);
        const stream = file.replace(null, false, Gio.FileCreateFlags.NONE, null);
        await new Shell.Screenshot().screenshot_area(190, 200, 900, 600, stream);
        stream.close(null);
        const first = center(one);
        const neighbor = center(two);
        const target = [panel.x + panel.width - 87, panel.y + panel.height - 74];
        await drag(first, target, true);
        check(!dock.settings.getFolderCloudLayouts()[id], 'Escape saved a position');
        await drag(center(one), target);
        check(Math.abs(center(one)[0] - target[0]) < 8 && Math.abs(center(two)[0] - neighbor[0]) < 1,
            'Free placement shifted other apps or missed the target');
        const hull = stack()._frame.get().cloud;
        check(stack() === popup && center(one)[0] > hull.x && center(one)[0] < hull.x + hull.width &&
            center(one)[1] > hull.y && center(one)[1] < hull.y + hull.height,
            'Cloud hull lost the placed icon');
        await drag(center(two), center(three));
        check(Math.abs(center(three)[0] - neighbor[0]) < 1, 'Dropping on another icon did not swap');
        press(Clutter.KEY_Escape);
        await wait(550);
        check(!stack() && Main.modalCount === before, 'Closing Cloud leaked the grab');
        await open();
        check(Math.abs(center(stack()._rows[0])[0] - target[0]) < 8, 'Position lost on reopen');
        const tidy = stack()._cloudChrome.cleanup;
        const [tx, ty] = tidy.get_transformed_position();
        move(tx + tidy.width / 2, ty + tidy.height / 2);
        await wait(120);
        button(true);
        await wait(60);
        button(false);
        await wait(650);
        check(Math.abs(center(stack()._rows[0])[0] - first[0]) < 1, 'Clean up did not restore grid');
        check(folder.get_strv('apps').join() === apps.slice(0, 9).join(), 'Local layout changed GNOME membership');
        prefs.set_boolean('folder-cloud-snap', true);
        stack()?.close();
        await wait(550);
        await open();
        const snappedFrom = center(stack()._rows[0]);
        await drag(snappedFrom, [snappedFrom[0] + 17, snappedFrom[1] - 9]);
        const snapped = stack()._positions.get()[apps[0]];
        const metrics = {...stack()._metrics, snap: true};
        const expected = cloudPoint(metrics, {
            x: snappedFrom[0] + 17 - metrics.origin.x,
            y: snappedFrom[1] - 9 - metrics.origin.y,
        });
        check(Math.abs(snapped.x - expected.x) < 1 && Math.abs(snapped.y - expected.y) < 1,
            `Snap to grid missed ${JSON.stringify(expected)}: ${JSON.stringify(snapped)}`);
        check([0, 1, 2, 3, 4, 5, 6, 7, 8].some(i => {
            const cell = cloudCell(metrics, i);
            return Math.abs(cell.x - snapped.x) < 1 && Math.abs(cell.y - snapped.y) < 1;
        }), `Snap to grid left a free place: ${JSON.stringify(snapped)}`);
        prefs.set_boolean('folder-cloud-snap', false);
        stack()?.close();
        await wait(550);
        await open();
        const band = dock.layout.allocationRect();
        await drag(center(stack()._rows[0]), [band.x + 3, band.y + band.height - 15]);
        const pin = dock.itemActors.find(actor => actor._item.id === apps[0]);
        check(pin && !folder.get_strv('apps').includes(apps[0]) && !stack(),
            'Cloud → dock transfer did not create a pin');
        move(200, 200);
        await wait(650);
        await open();
        const pinRect = dock.layout.worldRectFor(pin._slotKey);
        const panelAfter = stack()._frame.get().cloud;
        await drag([pinRect.x + pinRect.width / 2, pinRect.y + pinRect.height / 2],
            [panelAfter.x + panelAfter.width - 80, panelAfter.y + panelAfter.height - 80]);
        check(stack()?.rowFor(apps[0]) && folder.get_strv('apps').includes(apps[0]) &&
            !dock.itemActors.some(actor => actor._item.id === apps[0]), 'Dock → Cloud insertion failed');
        stack().close();
        await wait(550);
        prefs.set_int('folder-cloud-columns', 3);
        prefs.set_int('folder-cloud-size', 88);
        folder.set_strv('apps', apps);
        await wait(400);
        await open();
        check(stack()._pager, 'Missing Cloud overflow page');
        press(Clutter.KEY_Page_Down);
        await wait(500);
        check(stack()._page === 1 && stack()._rows.length, 'Cloud did not turn the page');
        move(100, 100);
        await wait(100);
        button(true);
        await wait(80);
        button(false);
        await wait(600);
        check(!stack() && Main.modalCount === before && !dock.scene.needsFrame,
            'Outside click did not close and settle');
    }

    async groupPins(grid, move, button) {
        const dock = this._manager.mainDock;
        const prefs = this._settings.settings;
        prefs.set_string('folder-open-style', 'curved');
        prefs.set_string('folder-preview', 'stacked');
        prefs.set_int('effect-width', 500);
        prefs.set_int('icon-size', 64);
        prefs.set_int('icon-spacing', 6);
        prefs.set_boolean('show-show-apps-button', false);
        prefs.set_boolean('show-trash', false);
        const pins = Array.from({length: 16}, (_, i) => `folder-test-${i}.desktop`);
        global.settings.set_strv('favorite-apps', pins);
        grid._folderSettings.set_strv('folder-children', []);
        Main.overview.hide();
        await wait(950);

        // Near the left end of a long row, sending retiring slots to the
        // right end used to invert the magnified background on release.
        const [, target, source] = pins;
        const center = key => {
            const r = dock.layout.restRectFor(key);
            return [r.x + r.width / 2, r.y + r.height / 2];
        };
        const [x, y] = center(`app:${source}`);
        move(x, y);
        await wait(550);
        button(true);
        await wait(120);
        move(x, y - 24);
        await wait(320);
        move(...center(`app:${target}`));
        await wait(500);
        check(dock.drag._drag?.into?._item.id === target, 'Dock drag missed the target app');
        button(false);
        for (let i = 0; i < 60 && (dock.drag.needsFrame || dock.scene.needsFrame); i++)
            await wait(50);

        const children = grid._folderSettings.get_strv('folder-children');
        const [id] = children;
        const key = `app-folder:${id}`;
        const expected = pins.map(app => `app:${app}`);
        expected.splice(1, 2, key);
        check(children.length === 1 && prefs.get_strv('pinned-items').join() === expected.join(),
            'Grouping did not replace both pins with one launcher folder');
        const folder = dock.itemActors.find(actor => actor._slotKey === key);
        check(!dock.drag.needsFrame && folder?.insertProgress === 1,
            `Folder did not settle: progress=${folder?.insertProgress}, carry=${dock.drag.needsFrame}`);
        check(!dock.itemActors.some(actor => [source, target].includes(actor._item.id)),
            'Grouped pins still have dock actors');
        check(folder.appFolder.visible && folder.appFolder.getAppIds().join() === [target, source].join(),
            `Wrong folder contents: ${folder.appFolder.getAppIds()}, visible=${folder.appFolder.visible}`);
        move(...center(key));
        await wait(450);
        button(true);
        await wait(70);
        button(false);
        await wait(550);
        const stack = dock._input._folderStack;
        check(stack?._grab && stack.rowFor(source) && stack.rowFor(target), 'New folder was not clickable');
        check(dock.layout.envelope() < 0.05, `Grouped folder left the dock magnified: ${dock.layout.envelope()}`);
        stack.close();
        await wait(550);
        dock.model.removeAt(dock.model.items.indexOf(folder._item));
        Main.overview.show(2);
        await wait(950);
        check(grid._items.get(id)?.getAppIds().join() === [target, source].join(),
            'Unpinning did not return the new folder to Show Apps');
        super.disable();
        Main.overview.hide();
        await wait(650);
    }

    async transfers(grid, seat, move, button) {
        const dock = this._manager.mainDock;
        const prefs = this._settings.settings;
        const [a, b, c, d, e] = [0, 1, 2, 3, 4].map(i => `folder-test-${i}.desktop`);
        const folder = (id, ids) => {
            const settings = new Gio.Settings({schema_id: 'org.gnome.desktop.app-folders.folder',
                path: `${grid._folderSettings.path}folders/${id}/`});
            settings.set_string('name', id);
            settings.set_strv('apps', ids);
            return settings;
        };
        const left = folder('Left', [a, b]);
        left.set_strv('categories', ['X-GnomeXTest']);
        const right = folder('Right', [d, e]);
        grid._folderSettings.set_strv('folder-children', ['Left', 'Right']);
        prefs.set_string('folder-open-style', 'curved');
        prefs.set_string('folder-preview', 'stacked');
        prefs.set_int('folder-stack-duration', 240);
        dock.model.pinAppFolder('Left', 0);
        dock.model.pinAppFolder('Right', 1);
        Main.overview.hide();
        await wait(850);
        const modals = Main.modalCount;
        const actor = id => dock.itemActors.find(item => item._item.id === id);
        const center = r => [r.x + r.width / 2, r.y + r.height / 2];
        const slot = id => center(dock.layout.worldRectFor(actor(id)._slotKey));
        const stack = () => dock._input._folderStack;
        const hover = () => dock._input._dropStack;
        const member = (id, popup = stack()) => center(popup.rowFor(id).object.content);
        const settle = async () => {
            for (let i = 0; i < 40 && (dock.drag.active || dock.drag.needsFrame || dock.scene.needsFrame); i++)
                await wait(50);
        };
        const open = async id => {
            const item = actor(id);
            dock._input.activate(item._item, item, 1, {});
            await wait(450);
            await settle();
            check(stack()?._grab && Main.modalCount === modals + 1, `Failed to open ${id}`);
            check(dock.layout.envelope() < 0.05, `${id} left the dock magnified: ${dock.layout.envelope()}`);
        };
        const start = async (point, dest) => {
            move(...point);
            await wait(170);
            const picked = String(global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, ...point));
            button(true);
            await wait(120);
            const pressed = stack()?._press;
            move(...dest);
            await wait(320);
            if (!dock.drag.active) {
                button(false);
                await wait(120);
                throw new Error(`No drag from ${point} to ${dest}: ${picked}, ` +
                    `pressed=${pressed?.row?.app.get_id() ?? pressed?.actor?._slotKey}, ` +
                    `modal=${Main.modalCount}, stack=${!!stack()}, pointer=${global.get_pointer()}`);
            }
        };
        const end = async () => {
            button(false);
            await wait(900);
            await settle();
            check(!dock.drag.active && !dock.drag.needsFrame, 'Drop did not settle');
        };
        const edge = () => {
            // Rest allocation stays put while hover zoom is still collapsing.
            const band = dock.layout.allocationRect();
            return [band.x + 3, band.y + band.height - 15];
        };
        const favorites = () => global.settings.get_strv('favorite-apps');
        const keyboard = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        const escape = () => {
            for (const state of [Clutter.KeyState.PRESSED, Clutter.KeyState.RELEASED])
                keyboard.notify_keyval(GLib.get_monotonic_time(), Clutter.KEY_Escape, state);
        };
        await open('Left');
        const glyph = stack().rowFor(c).object.content;
        await start(member(c), edge());
        check(dock.drag._carry.box === glyph && dock.slotFor('drag-gap') &&
            !favorites().includes(c) && !actor(c), 'Stack → dock replaced the glyph or committed early');
        await end();
        check(actor(c) && dock.itemActors.indexOf(actor(c)) < dock.itemActors.indexOf(actor('Left')) &&
            favorites().includes(c) && left.get_strv('excluded-apps').includes(c) &&
            !stack() && Main.modalCount === modals, 'Category app did not land as a standalone pin');
        await open('Left');
        await start(slot(c), member(b));
        check(stack()._insert === 1 && actor(c) && favorites().includes(c), 'No live insertion space');
        await end();
        check(!actor(c) && !favorites().includes(c) && !left.get_strv('excluded-apps').includes(c) &&
            left.get_strv('apps').join() === [a, c, b].join() && stack()?.rowFor(c),
            `Dock → open stack failed: ${left.get_strv('apps')}`);
        checkStackStyle(stack());
        for (const cancel of [true, false]) {
            await start(member(c), slot('Right'));
            await wait(600);
            check(hover()?.rowFor(e) && Main.modalCount === modals + 1, 'Hover did not open a second stack');
            move(...member(e, hover()));
            await wait(300);
            check(hover()._insert === 1 && right.get_strv('apps').join() === [d, e].join(),
                'Hover committed before release');
            if (cancel) {
                escape();
                await wait(200);
            }
            await end();
            if (cancel) {
                check(!hover() && stack()?.rowFor(c) && left.get_strv('apps').join() === [a, c, b].join() &&
                    right.get_strv('apps').join() === [d, e].join(), 'Escape changed a folder');
            }
        }
        check(left.get_strv('apps').join() === [a, b].join() && !actor(c) &&
            right.get_strv('apps').join() === [d, c, e].join() && !hover() && !stack() &&
            Main.modalCount === modals, 'Stack → stack failed or left a modal behind');
        await open('Right');
        await start(member(c), edge());
        await end();
        check(actor(c) && favorites().includes(c), 'Second extraction failed');
        // Start a real Shell DND gesture on the dock with no stack open.
        // Magnification preserves the rest-space point under the pointer.
        const rest = id => center(dock.layout.restRectFor(actor(id)._slotKey));
        for (const cancel of [true, false]) {
            const [x, y] = rest(c);
            move(x, y);
            await wait(550);
            await start([x, y], [x, y - 24]);
            move(...rest('Left'));
            await wait(1100);
            check(hover()?.rowFor(a), `Shell drag did not unfold Left: ${dock.drag._drag?.into?._slotKey}`);
            move(...member(a, hover()));
            await wait(320);
            if (cancel) {
                escape();
                await wait(250);
            }
            await end();
            for (let i = 0; i < 30 && hover(); i++)
                await wait(50);
            if (cancel)
                check(actor(c)?.opacity === 255 && favorites().includes(c) && !hover() &&
                    left.get_strv('apps').join() === [a, b].join(), 'Shell Escape changed the dock or folder');
        }
        for (let i = 0; i < 30 && hover(); i++)
            await wait(50);
        check(left.get_strv('apps').join() === [c, a, b].join() && !actor(c) && !hover() &&
            !favorites().includes(c) && Main.modalCount === modals, 'Shell drop into spring-loaded folder failed');

        // Drop straight on the tile without waiting for a pop-up, then group
        // the last app with a pin. Only the empty folder should disappear.
        await open('Right');
        await start(member(d), slot('Left'));
        await end();
        check(left.get_strv('apps').join() === [c, a, b, d].join() &&
            right.get_strv('apps').join() === e, 'Closed folder did not append the app');
        await open('Left');
        await start(member(d), edge());
        await end();
        check(actor(d) && favorites().includes(d), 'Third extraction failed');
        await open('Right');
        await start(member(e), rest(d));
        // The incoming gap recenters the row after the first jump.
        move(...rest(d));
        await wait(350);
        await end();
        const children = grid._folderSettings.get_strv('folder-children');
        const created = children.find(id => id !== 'Left');
        check(children.length === 2 && !children.includes('Right') && !actor('Right') &&
            !actor(d) && !favorites().includes(d) &&
            actor(created)?.appFolder.getAppIds().join() === [d, e].join() &&
            !hover() && !stack() && Main.modalCount === modals, `Last-member group failed: ${children}`);

        // Shell owns the grab in Show Apps. Use only pointer input to reach
        // a later page while holding an app from the grid.
        const many = [c, a, b, ...Array.from({length: 12}, (_, i) => `folder-test-${i + 5}.desktop`)];
        left.set_strv('apps', many);
        prefs.set_string('folder-open-style', 'straight');
        prefs.set_string('folder-preview', 'native');
        Main.overview.show(2);
        await wait(950);
        const incoming = 'folder-test-17.desktop';
        const source = grid._items.get(incoming);
        check(source, 'Missing standalone drawer app');
        grid.goToPage(grid._grid.getItemPosition(source)[0], false);
        await wait(350);
        const [sx, sy] = source.get_transformed_position();
        const x = sx + source.width / 2;
        const y = sy + source.height / 2;
        move(x, y);
        await wait(150);
        button(true);
        await wait(200);
        move(x + 30, y + 20);
        await wait(200);
        move(...rest('Left'));
        await wait(1100);
        check(hover()?._pager, `Drawer drag did not open a paged stack: ${dock.drag._drag?.into?._slotKey}`);
        const capacity = hover()._metrics.capacity;
        move(...center(hover()._pager));
        await wait(610);
        check(hover()?._page === 1, 'Held drawer app did not advance the page');
        await settle();
        move(...member(many[capacity], hover()));
        await wait(240);
        await end();
        for (let i = 0; i < 30 && hover(); i++)
            await wait(50);
        many.splice(capacity, 0, incoming);
        check(!hover() && left.get_strv('apps').join() === many.join() && !grid._items.has(incoming) &&
            !actor(incoming) && !favorites().includes(incoming), 'Drawer → stack did not preserve row and page');
        super.disable();
        await wait(450);
        check(grid._items.get('Left')?.getAppIds().join() === many.join() &&
            grid._items.get(created)?.getAppIds().join() === [d, e].join(),
            'Native drawer did not retain transfers after disable');
        Main.overview.hide();
        await wait(500);
    }

    async runTest() {
        await wait(1700);
        const seat = global.stage.context.get_backend().get_default_seat();
        const pointer = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
        const move = (x, y) => pointer.notify_absolute_motion(GLib.get_monotonic_time(), x, y);
        const button = down => pointer.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY,
            down ? Clutter.ButtonState.PRESSED : Clutter.ButtonState.RELEASED);
        move(400, 400);
        await wait(180);
        Main.overview.hide();
        await wait(650);
        Main.overview.show(2);
        await wait(900);
        const grid = Main.overview._overview.controls.appDisplay;
        check(grid.mapped, 'Grid not mapped');
        if (GLib.getenv('GNOMEX_TEST_CLOUD'))
            return this.cloud(grid, seat, move, button);
        if (GLib.getenv('GNOMEX_TEST_GROUP'))
            return this.groupPins(grid, move, button);
        if (GLib.getenv('GNOMEX_TEST_TRANSFERS'))
            return this.transfers(grid, seat, move, button);
        const original = Object.getPrototypeOf(grid)._loadApps;
        const id = 'GnomeXTest';
        const settings = new Gio.Settings({schema_id: 'org.gnome.desktop.app-folders.folder',
            path: `${grid._folderSettings.path}folders/${id}/`});
        const apps = [0, 1, 2].map(n => `folder-test-${n}.desktop`);
        settings.set_string('name', 'Test Folder');
        settings.set_strv('apps', apps.slice(0, 2));
        settings.set_strv('categories', ['X-GnomeXTest']);
        grid._folderSettings.set_strv('folder-children', [id]);
        await wait(450);
        const dock = this._manager.mainDock;
        const source = grid._items.get(id);
        check(source instanceof AppDisplay.FolderIcon, `No native drag source: ${grid._folderIcons.map(i => i.id)}`);
        grid.goToPage(grid._grid.getItemPosition(source)[0], false);
        await wait(350);
        const [sx, sy] = source.get_transformed_position();
        const x = sx + source.width / 2;
        const y = sy + source.height / 2;
        const rect = dock.layout.allocationRect();
        const picked = () => global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, ...global.get_pointer().slice(0, 2));
        move(x, y);
        await wait(150);
        check(source.contains(picked()), `Wrong source at ${x}, ${y}: ${picked()}`);
        button(true);
        await wait(320);
        move(x + 30, y + 20);
        await wait(200);
        check(source._dragging, `Drag did not start: ${global.get_pointer()} ${picked()}`);
        move(rect.x + rect.width / 2, rect.y + rect.height / 2);
        await wait(250);
        check(dock.drag.active, `No drag over ${JSON.stringify(rect)}: ${global.get_pointer()} ${picked()}`);
        button(false);
        await wait(750);
        const actor = dock.itemActors.find(a => a._item.id === id);
        check(actor?.appFolder instanceof AppDisplay.FolderIcon, 'No native tile in slot');
        check(!grid._items.has(id) && !apps.some(a => grid._items.has(a)), 'Drawer duplicated folder or apps');
        check(actor.appFolder.getAppIds().join() === apps.join(), 'Membership mismatch');
        check(actor.appFolder.width === actor.iconSize, 'Wrong folder allocation');
        check(grid._folderIcons.includes(actor.appFolder), 'Dock tile not discoverable');
        checkPreview(actor);
        for (const zoom of [1.5, 3]) {
            this._settings.settings.set_double('max-zoom', zoom);
            await wait(250);
            check(actor.maxZoom === zoom, 'Dock did not pick up zoom change');
            checkPreview(actor);
        }
        Main.overview.hide();
        await wait(600);
        const before = Main.modalCount;
        const slot = dock.layout.restRectFor(actor._slotKey);
        move(slot.x + slot.width / 2, slot.y + slot.height / 2);
        await wait(450);
        check(actor._hit.width > actor.iconSize, 'Slot did not magnify');
        const live = dock.layout.worldRectFor(actor._slotKey);
        check(picked() === actor._hit, `Missed ${JSON.stringify(live)}: ${global.get_pointer()} ${picked()}`);
        actor.appFolder._ensureFolderDialog();
        const dialog = actor.appFolder._dialog;
        button(true);
        await wait(70);
        button(false);
        await wait(450);
        check(dialog instanceof AppDisplay.AppFolderDialog && dialog.mapped && dialog._isOpen,
            'Desktop folder did not open');
        await checkGlass(dialog);
        check(dock.layout.envelope() < 0.05 && actor._hit.width <= actor.iconSize + 1,
            `Native folder left the dock magnified: envelope=${dock.layout.envelope()} hit=${actor._hit.width}`);
        check(dialog._source === actor._hit && !dialog._needsZoomAndFade &&
            dialog.child.scale_x === 1, 'Native zoom did not complete from the slot');
        settings.set_string('name', 'Renamed');
        settings.set_strv('excluded-apps', [apps[1]]);
        dock.model.notify();
        await wait(350);
        check(dialog._isOpen && actor.accessible_name === 'Renamed' &&
            actor.appFolder.getAppIds().join() === [apps[0], apps[2]].join(),
            'Live rename, category membership or exclusion ignored');
        checkPreview(actor);
        move(20, 20);
        await wait(200);
        button(true);
        await wait(70);
        button(false);
        await wait(450);
        check(!dialog.visible && Main.modalCount === before, 'Grab or dialog leaked');
        actor.appFolder.open();
        await wait(450);
        actor.appFolder.view.getAllItems()[0].emit('clicked', 1);
        await wait(350);
        check(!dialog.visible && Main.modalCount === before, 'App activation left the dialog open');

        const prefs = this._settings.settings;
        const click = async () => {
            button(true);
            await wait(60);
            button(false);
        };
        const aim = async () => {
            move(slot.x + slot.width / 2, slot.y + slot.height / 2);
            await wait(450);
        };
        const stack = () => dock._input._folderStack;
        const keyboard = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        const press = key => {
            keyboard.notify_keyval(GLib.get_monotonic_time(), key, Clutter.KeyState.PRESSED);
            keyboard.notify_keyval(GLib.get_monotonic_time(), key, Clutter.KeyState.RELEASED);
        };
        const ctrlPress = key => {
            keyboard.notify_keyval(GLib.get_monotonic_time(), Clutter.KEY_Control_L, Clutter.KeyState.PRESSED);
            press(key);
            keyboard.notify_keyval(GLib.get_monotonic_time(), Clutter.KEY_Control_L, Clutter.KeyState.RELEASED);
        };
        prefs.set_string('folder-preview', 'stacked');
        await aim();
        const layers = actor.folderPreview.layers;
        const front = layers[0];
        const bin = front.get_parent();
        check(layers.length === 2 && front.opacity === 255 && layers[1].opacity < 255 &&
            layers[1].opacity > 0 && bin.get_last_child() === front, 'Wrong pile order or opacity');
        check(front.icon_size >= actor.iconSize * actor.maxZoom, 'Pile texture is undersized');
        await click();
        await wait(450);
        check(dialog._isOpen, 'Pile preview broke independent native opening');
        await checkGlass(dialog);
        dialog.popdown();
        await wait(450);

        prefs.set_string('folder-open-style', 'straight');
        prefs.set_int('folder-stack-duration', 500);
        await aim();
        const [startX, startY] = front.get_transformed_position();
        const [startW] = front.get_transformed_size();
        const origin = pileLayer(dock.layout.worldRectFor(actor._slotKey), 0, layers.length).rect;
        check(Math.abs(startX - origin.x) < 3 && Math.abs(startY - origin.y) < 3 &&
            Math.abs(startW - origin.width) < 3,
            `Wrong pile origin: ${startX},${startY},${startW} vs ${JSON.stringify(origin)}`);
        const objects = dock.scene.diagnostics().objects;
        const restOrigin = pileLayer(dock.layout.restRectFor(actor._slotKey), 0, layers.length).rect;
        await click();
        await wait(170);
        const popup = stack();
        check(popup?._rows.length === 2 && !dialog.visible && Main.modalCount === before + 1,
            'Stack did not take a modal grab');
        check(popup._rows[0].object.content === front && front.get_parent() !== bin &&
            front.y < restOrigin.y && popup._phase.value > 0 && popup._phase.value < 1,
            `Pile did not unfold from rest: ${JSON.stringify(restOrigin)} -> ${front.x},${front.y},${front.width}`);
        await wait(600);
        check(dock.layout.envelope() < 0.05 && actor._hit.width <= actor.iconSize + 1,
            `Straight stack left the dock magnified: envelope=${dock.layout.envelope()}`);
        const [one, two] = popup._rows;
        checkStackStyle(popup);
        check(one.button.child.text === 'Folder Test 0' && two.button.child.text === 'Folder Test 2' &&
            front.x === two.object.content.x && front.y > two.object.content.y &&
            two.object.content.opacity === 255 && !dock.scene.needsFrame, 'Wrong straight stack layout');
        const focusBefore = global.stage.get_key_focus();
        press(Clutter.KEY_Up);
        await wait(120);
        check(two.button.has_key_focus(), `Wrong focus: ${focusBefore} -> ${global.stage.get_key_focus()}`);
        press(Clutter.KEY_Escape);
        await wait(150);
        check(Main.modalCount === before && stack() === popup, 'Escape did not begin collapse');
        await click();
        await wait(400);
        check(stack() === popup && popup._rows[0].object.content === front && popup._phase.value === 1,
            'Reopening during collapse lost the original rows');
        const center = glyph => [glyph.x + glyph.width / 2, glyph.y + glyph.height / 2];
        const rear = two.object.content;
        const bottom = center(front);
        const top = center(rear);
        const size = front.width;
        move(...bottom);
        await wait(420);
        check(one.button.contains(picked()), `Glyph is not clickable: ${picked()}`);
        check(front.width > size + 3 && front.has_style_class_name('gnomex-folder-highlight') &&
            !rear.has_style_class_name('gnomex-folder-highlight'), 'Hover did not lift just the selected app');
        checkStackStyle(popup);
        const drag = async (from, to) => {
            move(...from);
            await wait(160);
            button(true);
            await wait(90);
            move(...to);
            await wait(350);
        };
        await drag(bottom, top);
        check(dock.layout.envelope() < 0.05 && actor._hit.width <= actor.iconSize + 1,
            `Dragging a stack row magnified the dock: envelope=${dock.layout.envelope()}`);
        check(stack() === popup && popup._rows[1] === one && front.y < rear.y &&
            Math.abs(center(front)[1] - top[1]) < 2 && actor.appFolder.getAppIds()[0] === apps[0],
            `Drag failed to move rows before release: ${popup._press?.to}, ${front.y}, ${rear.y}`);
        button(false);
        await wait(650);
        const reordered = [apps[2], apps[0]];
        check(stack() === popup && popup._rows[0] === two && actor.folderPreview.layers[0] === rear &&
            actor.appFolder.getAppIds().join() === reordered.join() &&
            settings.get_strv('apps').includes(apps[1]) &&
            settings.get_strv('excluded-apps').join() === apps[1] &&
            settings.get_strv('categories').join() === 'X-GnomeXTest',
            `Drop did not persist the native folder order: ${actor.appFolder.getAppIds()}`);
        await drag(top, bottom);
        press(Clutter.KEY_Escape);
        await wait(100);
        button(false);
        await wait(550);
        check(stack() === popup && popup._rows[0] === two && front.y < rear.y &&
            actor.appFolder.getAppIds().join() === reordered.join(), 'Escape did not undo the drag');
        await drag(bottom, [20, 20]);
        button(false);
        await wait(650);
        check(stack() === popup && popup._rows[0] === two && actor.appFolder.getAppIds().join() === reordered.join(),
            'Outside drop closed or edited the folder');
        ctrlPress(Clutter.KEY_Up);
        await wait(450);
        check(popup._rows[1] === two && two.button.has_key_focus() &&
            actor.appFolder.getAppIds()[0] === apps[0], 'Ctrl+Up failed to move the focused app');
        ctrlPress(Clutter.KEY_Down);
        await wait(450);
        check(popup._rows[0] === two && two.button.has_key_focus() &&
            actor.appFolder.getAppIds().join() === reordered.join(), 'Ctrl+Down failed to restore order');
        move(...top);
        await wait(550);
        check(!dock.scene.needsFrame && !rear.has_style_class_name('gnomex-folder-highlight'),
            'Hover or return flight did not settle');
        checkStackStyle(popup);
        await click();
        await wait(900);
        for (let i = 0; i < 40 && (dock.scene.needsFrame ||
            dock.itemActors.some(a => a._slotKey === `app:${apps[0]}`)); i++)
            await wait(50);
        check(!stack() && Main.modalCount === before && bin.get_last_child() === rear &&
            front.get_parent() === bin && front.opacity < rear.opacity &&
            !front.has_style_class_name('gnomex-folder-highlight') &&
            dock.scene.diagnostics().objects === objects,
            `Launch leaked: stack=${!!stack()} modal=${Main.modalCount}/${before} objects=${dock.scene.diagnostics().objects}/${objects} ids=${dock.itemActors.map(a => a._slotKey)}`);

        prefs.set_string('folder-open-style', 'curved');
        prefs.set_string('folder-preview', 'native');
        prefs.set_int('folder-stack-duration', 240);
        settings.set_strv('categories', ['X-GnomeXTest', 'X-GnomeXOverflow']);
        await aim();
        checkPreview(actor);
        await click();
        await wait(450);
        check(stack()?._pager && stack()._rows[0].object.content.x !== stack()._rows[1].object.content.x,
            'Curved stack did not bend or page');
        check(dock.layout.envelope() < 0.05 && actor._hit.width <= actor.iconSize + 1,
            `Curved stack left the dock magnified: envelope=${dock.layout.envelope()}`);
        const restSlot = dock.layout.restRectFor(actor._slotKey);
        const frontRow = stack()._rows.map(row => row.object.presented.get())
            .reduce((near, row) => row.y > near.y ? row : near);
        check(Math.abs(frontRow.x + frontRow.width / 2 - (restSlot.x + restSlot.width / 2)) < 12,
            `Curved stack opened from a magnified slot: ${JSON.stringify({frontRow, restSlot})}`);
        checkStackStyle(stack());
        const curved = stack();
        const first = curved._rows[0];
        check(first.app.get_id() === apps[2], 'Reopening lost the new first app');
        await drag(center(first.object.content), center(curved._rows[1].object.content));
        press(Clutter.KEY_Page_Down);
        await wait(200);
        check(stack()._page === 1 && stack()._rows[1] === first, 'Held icon did not follow page change');
        move(...center(curved._rows[0].object.content));
        await wait(150);
        button(false);
        await wait(600);
        check(stack() === curved && curved._rows[0] === first &&
            actor.appFolder.getAppIds()[curved._metrics.capacity] === apps[2],
            'Cross-page drop failed');
        checkStackStyle(curved);
        move(20, 20);
        await wait(150);
        ctrlPress(Clutter.KEY_Down);
        await wait(550);
        check(curved._page === 0 && curved._rows.at(-1) === first && first.button.has_key_focus(),
            'Keyboard reorder across pages lost the original icon');
        await click();
        await wait(480);
        check(!stack() && Main.modalCount === before && actor.appFolder.opacity === 255,
            'Outside dismissal did not restore native tile');
        settings.set_strv('apps', [apps[2], apps[1], apps[0]]);
        settings.set_strv('categories', ['X-GnomeXTest']);
        prefs.set_string('folder-preview', 'stacked');
        await wait(300);
        check(actor.folderPreview.layers.length === 2, 'Live membership change ignored');
        Main.overview.show(2);
        await wait(600);
        check(!grid._items.has(id) && grid._items.has(apps[1]), 'Wrong redisplay');
        const overviewGrabs = Main.modalCount;
        dock._input.activate(actor._item, actor, 1, {});
        await wait(100);
        check(stack()?._grab, 'No open stack to unpin');
        dock.model.removeAt(dock.model.items.indexOf(actor._item));
        await wait(450);
        check(!stack() && Main.modalCount === overviewGrabs, 'Unpin leaked a stack or grab');
        check(grid._items.get(id)?.name === 'Renamed', 'Unpin failed to restore folder');
        check(!grid._folderIcons.includes(actor.appFolder) &&
            !global.blur_my_shell?._appfolder_blur?.dialogs.has(dialog), 'Unpin leaked a dialog');
        dock.model.pinAppFolder(id);
        await wait(450);
        const repinned = dock.itemActors.find(a => a._item.id === id);
        dock._input.activate(repinned._item, repinned, 1, {});
        await wait(350);
        check(stack()?._grab, 'No custom grab to test disable');
        await drag(...stack()._rows.map(row => center(row.object.content)));
        check(stack()._press?.pointer, 'No drag to test disable');
        super.disable();
        button(false);
        await wait(450);
        check(grid._loadApps === original && grid._items.has(id) &&
            !Main.uiGroup.get_children().some(a => a.name === 'gnomex-folder-stack'),
            'Disable did not remove the stack and restore the drawer');
        prefs.set_string('folder-open-style', 'native');
        prefs.set_string('folder-preview', 'native');
        super.enable();
        await wait(500);
        const restored = this._manager.mainDock.itemActors.find(a => a._item.id === id);
        check(restored?.appFolder && !grid._items.has(id), 'Re-enable lost pin');
        check(restored.appFolder.getAppIds().join() === reordered.join(), 'Native folder lost saved order');
        restored.appFolder.open();
        await wait(350);
        check(restored.appFolder._dialog.mapped, 'Overview folder did not open');
        await checkGlass(restored.appFolder._dialog);
        super.disable();
        await wait(400);
        check(grid._items.has(id), 'Disable with open folder lost folder');
        Main.overview.hide();
        await wait(450);
    }
}
