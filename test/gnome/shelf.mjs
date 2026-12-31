// Staged only by shelf.py; all settings and crops belong to the test session.
import Clutter from 'gi://Clutter';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import DockExtension from './dock.js';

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

async function shot(name, width, height) {
    const file = Gio.File.new_for_path(`${GLib.getenv('GNOMEX_SHELF_OUTPUT')}/${name}.png`);
    const stream = file.replace(null, false, Gio.FileCreateFlags.NONE, null);
    try {
        await new Shell.Screenshot().screenshot_area((1440 - width) / 2, 900 - height, width, height, stream);
    } finally {
        stream.close(null);
    }
    return GdkPixbuf.Pixbuf.new_from_file(file.get_path());
}

// Changing just the source icon must change the mirror directly below it,
// not the next slot, the lip, or only the upright icon.
function checkReflection(before, after, x, size, metrics) {
    const a = before.get_pixels();
    const b = after.get_pixels();
    const delta = (left, y1, y2) => {
        let sum = 0;
        for (let y = y1; y < y2; y++) {
            for (let col = left; col < left + size; col++) {
                const i = y * before.rowstride + col * before.n_channels;
                for (let j = i; j < i + 3; j++)
                    sum += Math.abs(a[j] - b[j]);
            }
        }
        return sum / (size * (y2 - y1) * 3);
    };
    const lip = before.height - metrics.lip;
    const start = lip - metrics.paddingBottom + metrics.lip + 1;
    const mirror = delta(x, start, lip);
    check(mirror > 3 && delta(x + size + 6, start, lip) < 1 &&
        delta(x, lip, before.height) < 1, `Reflection or clipping mismatch: ${mirror}`);
}

async function checkThemes(dock, prefs) {
    const {actor, _background: bg} = dock;
    const blur = !!GLib.getenv('GNOMEX_TEST_BLUR');
    const groups = () => actor.get_children().filter(child => child.name === 'bms-dash-backgroundgroup');
    const surfaces = () => global.blur_my_shell?._dash_to_dock_blur?.dashes
        .filter(surface => surface.dash === actor) ?? [];
    const sequence = ['gnome', 'mavericks-dark', 'light-glass', 'gnome', 'solid',
        'mavericks-light', 'gnome', 'mavericks-light', 'dark-glass'];
    for (const name of sequence) {
        prefs.set_string('theme', name);
        await wait(450);
        const native = name === 'gnome';
        const shelf = name.startsWith('mavericks-');
        const expectedBlur = native && blur ? 1 : 0;
        check(groups().length === expectedBlur && surfaces().length === expectedBlur,
            `${name}: expected ${expectedBlur} blur layers, got ${groups().length} groups / ${surfaces().length} surfaces`);
        check(actor.has_style_class_name(`theme-${name}`) &&
            actor.style_class.split(/\s+/).filter(c => c.startsWith('theme-')).length === 1,
        `${name}: conflicting theme classes: ${actor.style_class}`);
        check((actor.name === 'dash') === native && (actor._background === bg) === native &&
            bg.has_style_class_name('dash-background') === native, `${name}: wrong GNOME dash identity`);
        const sources = shelf ? [dock.windowLayer, dock.iconBox] : [];
        check(bg.get_n_children() === sources.length &&
            sources.every((source, i) => bg.get_child_at_index(i).source === source) &&
            bg.get_effects().length === Number(shelf) &&
            bg.clip_to_allocation === shelf, `${name}: wrong shader, input or clipping state`);
        if (!native) {
            const node = bg.get_theme_node();
            check((node.get_background_color().alpha === 0) === shelf &&
                (!shelf || !node.get_box_shadow()), `${name}: wrong background fill or shadow`);
            for (const widget of [actor, bg]) {
                check(!['light-dash', 'dark-dash', 'borderless-dash'].some(c => widget.has_style_class_name(c)),
                    `${name}: stale Blur my Shell modifier: ${widget.style_class}`);
            }
        }
    }
    // A pending discovery must not attach after the next selection.
    prefs.set_string('theme', 'gnome');
    prefs.set_string('theme', 'mavericks-dark');
    await wait(400);
    check(!groups().length && !surfaces().length, 'Late discovery added a second background');
}

async function checkDesktop(dock, idle) {
    const glass = dock.layout.backgroundWorld();
    const {back, front, paddingX} = dock._theme.metrics;
    const depth = front - back;
    const y = glass.y + back;
    const band = (top, height, color) => {
        const actor = new St.Widget({
            x: glass.x, y: top, width: glass.width, height, reactive: false,
            style: `background-color: ${color};`,
        });
        global.window_group.add_child(actor);
        return actor;
    };
    // A different color directly beneath the floor distinguishes a reflection
    // of the two bands above it from a translucent or upside-down overlay.
    const far = band(y - 4 * depth, 2 * depth, '#0040ff');
    const near = band(y - 2 * depth, 2 * depth, '#ff2000');
    const below = band(y, depth, '#00ff00');
    const sample = async t => {
        const [pixel] = await new Shell.Screenshot().pick_color(
            Math.floor(glass.x + paddingX - 8), Math.floor(y + t * depth));
        return [pixel.red, pixel.green, pixel.blue];
    };
    try {
        await wait(350);
        const rear = await sample(0.36);
        const edge = await sample(0.80);
        await shot('desktop-mirror', 800, 220);
        check(rear[0] > rear[2] + 50 && edge[2] > edge[0] + 50,
            `Wrong desktop reflection: rear=${rear}, front=${edge}`);
        far.set_style('background-color: #ff2000;');
        await wait(300);
        const changed = await sample(0.80);
        check(changed[0] > changed[2] + 50, `Desktop change above the dock was missed: ${changed}`);
        below.set_style('background-color: #000000;');
        await wait(250);
        const steady = await sample(0.36);
        check(steady.every((c, i) => Math.abs(c - rear[i]) < 3), `Background leaked through: ${steady}`);
        await idle();
        // The scene can be asleep while a faulty capture keeps scheduling
        // compositor paints. Allow incidental Shell damage, not a frame loop.
        let paints = 0;
        const id = global.stage.connect('after-paint', () => paints++);
        await wait(600);
        global.stage.disconnect(id);
        check(paints < 5, `Continuous painting on a static desktop: ${paints} paints in 600 ms`);
    } finally {
        for (const actor of [far, near, below])
            actor.destroy();
    }
}

// Sample the completed view before advancing the next gesture frame.
function nextPaint() {
    return new Promise(resolve => {
        const id = global.stage.connect_after('paint-view', () => {
            global.stage.disconnect(id);
            resolve();
        });
    });
}

async function checkShellLayers(dock) {
    const glass = dock.layout.backgroundWorld();
    const {back, front, paddingX} = dock._theme.metrics;
    const depth = front - back;
    const y = glass.y + back;
    const x = Math.floor(glass.x + paddingX - 8);
    const marker = (group, color, reach = 4 * depth) => {
        const actor = new St.Widget({
            x: 0, y: y - reach, width: 1440, height: 4 * depth,
            style: `background-color: ${color};`,
        });
        group.add_child(actor);
        return actor;
    };
    const checkColor = async (name, red) => {
        const [p] = await new Shell.Screenshot().pick_color(x, Math.floor(y + 0.8 * depth));
        check((red ? p.red - p.blue : p.blue - p.red) > 50,
            `${name}: stale reflection (${p.red}, ${p.green}, ${p.blue})`);
    };
    // Shell puts these monitor groups above the regular window group.
    const controller = Main.wm._workspaceAnimation;
    controller._prepareWorkspaceSwitch([0, 1]);
    try {
        const monitor = controller._switchData.monitors[0];
        const [first, second] = monitor._workspaceGroups;
        marker(first, '#ff2000');
        marker(second, '#0040ff');
        await wait(300);
        for (const progress of [0.12, 0.86, 0.2, 0.92, 0.08]) {
            const painted = nextPaint();
            monitor.progress = progress;
            await painted;
            await checkColor(`workspace ${progress}`, progress < 0.5);
        }
    } finally {
        controller.cancelSwitchAnimation();
    }
    for (const state of [1, 2]) {
        const adjustment = Main.overview._overview.controls._stateAdjustment;
        const ranges = [];
        const shader = dock._theme._shelf._glass;
        const project = shader.setProjection;
        let actual;
        shader.setProjection = (width, fraction) => {
            actual = shader.effect.region._source.height * fraction;
            project(width, fraction);
        };
        const track = adjustment.connect_after('notify::value', () => {
            ranges.push({state: adjustment.value, reach: actual});
        });
        Main.overview.show(state);
        await wait(850);
        check(!global.window_group.mapped, 'Desktop still mapped in Overview');
        const group = Main.layoutManager.overviewGroup;
        // Put the marker at the app row, beyond the normal desktop reach.
        const strip = marker(group, '#0040ff', 300);
        try {
            await wait(200);
            await checkColor(`overview ${state}`, false);
            strip.set_style('background-color: #ff2000;');
            await wait(200);
            await checkColor(`overview ${state} repaint`, true);
        } finally {
            strip.destroy();
        }
        await wait(300);
        await shot(state === 1 ? 'overview' : 'launcher', 1000, 270);
        Main.overview.hide();
        await wait(700);
        adjustment.disconnect(track);
        shader.setProjection = project;
        const intermediate = ranges.filter(sample => sample.state > 0.01 && sample.state < 0.99);
        check(intermediate.length > 1 && intermediate.every(sample =>
            Math.abs(sample.reach - (depth * 4 + (300 - depth * 4) * sample.state)) < 0.1),
        `Reflection did not track the transition: ${JSON.stringify(ranges)}`);
    }
}

async function stressMaterial(dock, prefs) {
    const item = {v: 1, id: 'edge', name: 'Edge', base: 'mavericks-dark',
        values: {iconSize: 64, iconSpacing: 6, opacity: 0.2, mirror: 100, contact: 99,
            apron: 26, overlap: 57, perspective: 1, glint: 52}};
    const save = () => prefs.set_strv('custom-themes', [JSON.stringify(item)]);
    prefs.set_boolean('dock-fixed', false);
    prefs.set_boolean('require-pressure-to-show', true);
    prefs.set_boolean('autohide', true);
    prefs.set_boolean('intellihide', false);
    prefs.set_string('theme', item.base);
    save();
    prefs.set_string('active-custom-theme', item.id);
    await wait(1000);
    const effect = dock._background.get_effects()[0];
    let rebuilds = 0;
    let layouts = 0;
    const edge = dock.visibility._edge;
    const setup = edge.reconfigure;
    const layout = dock.positionDock;
    edge.reconfigure = function () {
        rebuilds++;
        return setup.call(this);
    };
    dock.positionDock = function () {
        layouts++;
        return layout.call(this);
    };
    try {
        for (let i = 0; i <= 200; i++) {
            item.values.glint = i <= 100 ? i : 200 - i;
            save();
            if (i % 5 === 0)
                await wait(16);
        }
        await wait(500);
        check(dock.config.appearance.glint === 0 && dock._background.get_effects()[0] === effect,
            'Edge Highlight failed to reach zero on the original shader');
        check(!rebuilds && !layouts, `Edge Highlight caused ${rebuilds} edge resets and ${layouts} layouts`);
    } finally {
        edge.reconfigure = setup;
        dock.positionDock = layout;
    }
    prefs.set_boolean('dock-fixed', true);
    await wait(650);

    // Inspect both front highlights away from the icons and running lights.
    const {lip} = dock._theme.metrics;
    const x = Math.floor(dock.layout.backgroundWorld().x + 16);
    const sample = async y => {
        const [pixel] = await new Shell.Screenshot().pick_color(x, y);
        return pixel.green;
    };
    let previous;
    for (const glint of [0, 50, 100]) {
        item.values.glint = glint;
        save();
        await wait(200);
        const seam = await sample(900 - lip - 1);
        const rim = await sample(899);
        if (previous) {
            check(seam > previous.seam + 10 && rim > previous.rim + 10,
                `Front highlight at ${glint}%: seam ${previous.seam} → ${seam}, rim ${previous.rim} → ${rim}`);
        }
        previous = {seam, rim};
    }
}

async function checkMenus(dock, prefs, device, move) {
    const modals = Main.modalCount;
    let opened = 0;
    // Exercise Shell's real pick, popup and grab. Stop at the extension
    // boundary so the test never opens the user's preferences process.
    dock.extension.openPreferences = () => opened++;
    const click = async (x, y, button) => {
        move(x, y);
        await wait(200);
        device.notify_button(GLib.get_monotonic_time(), button, Clutter.ButtonState.PRESSED);
        await wait(80);
        device.notify_button(GLib.get_monotonic_time(), button, Clutter.ButtonState.RELEASED);
        await wait(400);
    };
    const run = async (x, y, name, dismiss = false) => {
        const before = opened;
        await click(x, y, Clutter.BUTTON_SECONDARY);
        const menu = Main.uiGroup.get_children().map(a => a._delegate)
            .find(m => m?.isOpen && m._getMenuItems && (m.sourceActor === dock.captureActor ||
                dock.itemActors.some(a => m.sourceActor === a._hit)));
        check(menu && dock._input.menuOpen && Main.modalCount === modals + 1, `No menu on ${name}`);
        const items = menu._getMenuItems();
        const matches = items.filter(i => i.label?.text === 'GnomeX Dock Settings');
        check(matches.length === 1 && items.at(-1) === matches[0], `Wrong settings footer on ${name}`);
        if (name === 'app') {
            check(items.length > 1, 'App menu lost its original actions');
            await shot('app-menu', 1000, 530);
        }
        if (dismiss) {
            await click(100, 100, Clutter.BUTTON_PRIMARY);
        } else {
            const [left, top] = matches[0].get_transformed_position();
            const [width, height] = matches[0].get_transformed_size();
            await click(left + width / 2, top + height / 2, Clutter.BUTTON_PRIMARY);
        }
        check(opened === before + (dismiss ? 0 : 1) && !dock._input.menuOpen &&
            Main.modalCount === modals, `Activation or cleanup failed on ${name}`);
    };
    prefs.set_double('max-zoom', 1);
    move(100, 100);
    await wait(650);
    const bg = dock.layout.backgroundWorld();
    const first = dock.layout.slotRect(0);
    const y = first.y + first.height / 2;
    await run(bg.x + 10, bg.y + bg.height - 6, 'shelf', true);
    await run(first.x + first.width + 3, y, 'gap');
    await run(first.x + first.width / 2, y, 'app');
    prefs.set_boolean('show-show-apps-button', true);
    await wait(750);
    const apps = dock.layout.worldRectFor('show-apps');
    await run(apps.x + apps.width / 2, y, 'Show Apps');
    dock.model.pinAppFolder('Utilities', 0);
    await wait(750);
    const folder = dock.layout.worldRectFor('app-folder:Utilities');
    await run(folder.x + folder.width / 2, y, 'folder');
}

export default class ShelfTest extends DockExtension {
    enable() {
        check(GLib.getenv('GNOMEX_SHELF_TEST') === GLib.get_home_dir() &&
            GLib.getenv('GSETTINGS_BACKEND') === 'keyfile', 'Requires shelf.py');
        super.enable();
        this.runTest().then(() => console.log('GNOMEX SHELF PASS'))
            .catch(e => console.error('GNOMEX SHELF FAIL', e))
            .finally(() => {
                super.disable();
                global.context.terminate();
            });
    }

    async runTest() {
        await wait(1800);
        Main.overview.hide();
        const dock = this._manager.mainDock;
        const prefs = this._settings.settings;
        const seat = global.stage.context.get_backend().get_default_seat();
        const device = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
        const move = (x, y) => device.notify_absolute_motion(GLib.get_monotonic_time(), x, y);
        move(200, 200);
        prefs.set_boolean('show-trash', false);
        prefs.set_boolean('show-show-apps-button', false);
        prefs.set_boolean('hide-tooltip', true);
        prefs.set_double('max-zoom', 3);
        prefs.set_int('icon-spacing', 6);
        prefs.set_int('effect-width', 500);
        prefs.set_double('opacity', 0.6);
        await wait(950);
        if (GLib.getenv('GNOMEX_INTERACTION_TEST')) {
            await stressMaterial(dock, prefs);
            await checkMenus(dock, prefs, device, move);
            return;
        }
        const editor = GLib.getenv('GNOMEX_PREFS_TEST');
        if (editor) {
            const app = Gio.Subprocess.new(['gjs', '-m', editor], Gio.SubprocessFlags.NONE);
            await new Promise((resolve, reject) => app.wait_check_async(null, (proc, result) => {
                try {
                    resolve(proc.wait_check_finish(result));
                } catch (error) {
                    reject(error);
                }
            }));
            await wait(400);
            check(dock.config.theme === 'mavericks-light' &&
                dock.config.iconSize === prefs.get_int('icon-size') &&
                dock.config.appearance.mirror === 85 && dock.config.appearance.front === '#45b8ff',
                `Shell did not apply the saved theme: ${JSON.stringify(dock.config.appearance)}`);
            await shot('custom-shelf', 920, 160);
            return;
        }
        await checkThemes(dock, prefs);
        const idle = async () => {
            for (let i = 0; i < 60 && dock._clockNeeded(); i++)
                await wait(50);
            const before = dock.scene.diagnostics();
            await wait(250);
            const after = dock.scene.diagnostics();
            check(!dock._clockNeeded() && after.steps === before.steps &&
                after.invalidations === before.invalidations, `Not idle: ${JSON.stringify(after)}`);
        };
        for (const size of [64, 24, 96]) {
            prefs.set_int('icon-size', size);
            for (const variant of ['light', 'dark']) {
                prefs.set_string('theme', `mavericks-${variant}`);
                await wait(350);
                for (const index of [0, 2, 5])
                    dock.itemActors[index].setRunning(1, 'line');
                dock.applyScene();
                await idle();
                const bg = dock.layout.backgroundWorld();
                check(dock._background.get_effects().length === 1, 'Missing or duplicated shader');
                const width = Math.ceil(bg.width / 2) * 2 + 64;
                const before = await shot(`${variant}-${size}`, width, bg.height + 34);
                if (variant === 'dark' && size === 64) {
                    const icon = dock.itemActors[0].iconActor;
                    icon.hide();
                    await wait(250);
                    const after = await shot('source-hidden', width, bg.height + 34);
                    icon.show();
                    checkReflection(before, after, 32 + dock._theme.metrics.paddingX,
                        size, dock._theme.metrics);
                    await checkDesktop(dock, idle);
                    await checkShellLayers(dock);
                }
            }
            if (size === 64) {
                move(720, 860);
                await wait(800);
                await idle();
                check(dock.layout.envelope() > 0.99, 'Hover did not wake the scene');
                await shot('zoom', 1440, 248);
                const center = 'app:shelf-test-Calculator.desktop';
                const oldWidth = dock.layout.worldRectFor(center).width;
                move(855, 860);
                await wait(400);
                await idle();
                await shot('shift', 1440, 248);
                check(dock.layout.worldRectFor(center).width < oldWidth - 10, 'Pointer did not retarget zoom');
                move(200, 200);
                await wait(750);
                await idle();
                check(dock.layout.envelope() < 0.01, 'Zoom did not collapse');
            }
        }
        prefs.set_string('theme', 'dark-glass');
        await wait(300);
        check(!dock._background.get_effects().length && !dock._background.get_n_children(),
            'Shelf survived a theme switch');
    }
}
