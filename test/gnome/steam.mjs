// Staged only in the isolated session started by steam.py.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import DockExtension from './dock.js';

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

async function color(rect) {
    const x = Math.floor(rect.x + rect.width / 2);
    const y = Math.floor(rect.y + rect.height / 2);
    const [pixel] = await new Shell.Screenshot().pick_color(x, y);
    console.log(`GNOMEX pixel ${x},${y}: ${pixel.red},${pixel.green},${pixel.blue}`);
    return pixel;
}

export default class SteamTest extends DockExtension {
    enable() {
        check(GLib.getenv('GNOMEX_STEAM_TEST') === GLib.get_home_dir() &&
            GLib.getenv('GSETTINGS_BACKEND') === 'keyfile', 'Requires steam.py');
        super.enable();
        this.runTest().then(() => console.log('GNOMEX STEAM PASS'))
            .catch(e => console.error('GNOMEX STEAM FAIL', e))
            .finally(() => {
                if (this._manager)
                    super.disable();
                this._client?.force_exit();
                global.context.terminate();
            });
    }

    async openClient(wmClass) {
        this._client = Gio.Subprocess.new([`${GLib.get_home_dir()}/repaint-client`, wmClass],
            Gio.SubprocessFlags.STDIN_PIPE);
        let win;
        for (let i = 0; i < 50 && !win; i++) {
            await wait(100);
            win = global.display.list_all_windows().find(w => w.title === 'GnomeX repaint test');
        }
        check(win, 'XWayland client failed to map');
        check(win.get_client_type() === Meta.WindowClientType.X11, 'Expected XWayland');
        await wait(600);
        return win;
    }

    async closeClient() {
        this._client.force_exit();
        this._client = null;
        await wait(550);
    }

    async runTest() {
        await wait(1700);
        Main.overview.hide();
        await wait(550);
        const dock = this._manager.mainDock;
        const windows = dock.dockedWindows;
        const prefs = this._settings.settings;
        const previousTheme = prefs.get_string('theme');
        prefs.set_string('theme', 'mavericks-dark');
        const game = await this.openClient('steam_app_570');
        // A direct flight uses one transform from the first moving frame.
        // The slot is still growing, so the two scale factors must agree.
        const gameState = () => windows._entries.get(game.get_stable_sequence());
        prefs.set_string('genie-minimize', 'Glide');
        prefs.set_string('genie-unminimize', 'GenieLike');
        game.minimize();
        await wait(170);
        const moving = gameState();
        const proxy = moving?.proxy;
        check(moving?.p > 0 && moving.p < 1 && moving.animation.id === 'Glide' &&
            !proxy.clone.get_effect('gnomex-lamp') && proxy.clone.scale_x < 1 &&
            Math.abs(proxy.clone.scale_x - proxy.clone.scale_y) < 0.0001,
        'Glide used a deformation effect or stretched the moving window');
        game.unminimize();
        await wait(65);
        check(gameState()?.proxy === proxy && gameState().animation.id === 'Glide',
            'An interrupted direct flight changed shape');
        await wait(600);
        check(!gameState(), 'Interrupted Glide did not return to the window');
        prefs.set_string('genie-minimize', 'classic');
        // Use a fresh control window so its initial red buffer is predictable.
        await this.closeClient();
        const controlWindow = await this.openClient('steam_app_570');
        // The red client ends above the dock. Its pixels can only reach the
        // front of the plate through the desktop reflection.
        const glass = dock.layout.backgroundWorld();
        const {front, paddingX} = dock._theme.metrics;
        const edge = {x: glass.x + paddingX - 7, y: glass.y + front - 5, width: 0, height: 0};
        controlWindow.move_frame(true, 320, 60);
        await wait(300);
        const wallpaper = await color(edge);
        controlWindow.move_frame(true, 320, Math.floor(glass.y - controlWindow.get_frame_rect().height - 10));
        await wait(350);
        const reflected = await color(edge);
        check(reflected.red > reflected.green + 50 && reflected.green < wallpaper.green - 20,
            'A visible window above the dock did not replace the wallpaper reflection');
        controlWindow.minimize();
        await wait(850);
        const gameEntry = windows._entries.get(controlWindow.get_stable_sequence());
        check(gameEntry.animation.id === 'GenieLike', 'Retired lamp selection did not fall back');
        const control = await color(dock.slotRectForKey(gameEntry.key));
        check(control.red > 220 && control.green > 220 && control.blue > 220,
            'The game control must show its new buffer, not a held frame');
        const reflection = () => {
            const slot = dock.slotRectForKey(gameEntry.key);
            const {mirror, front} = dock._theme.metrics;
            const y = dock.layout.backgroundWorld().y + (mirror + front) / 2;
            return color({x: slot.x, y, width: slot.width, height: 0});
        };
        const white = await reflection();
        this._client.get_stdin_pipe().write_all(new Uint8Array([114]), null); // 'r' = red
        await wait(450);
        const live = await color(dock.slotRectForKey(gameEntry.key));
        check(live.red > 220 && live.green < 40, 'Minimized control did not repaint red');
        const red = await reflection();
        check(red.red > red.green + 25 && white.green > red.green + 25,
            'Dark shelf did not reflect the minimized repaint');
        prefs.set_string('theme', 'mavericks-light');
        await wait(350);
        const light = await reflection();
        check(light.red > light.green + 25, 'Light shelf lost the live thumbnail');
        const before = dock.slotRectForKey(gameEntry.key);
        const originalClone = gameEntry.proxy.clone;
        prefs.set_int('icon-size', 72);
        await wait(450);
        const resized = dock.slotRectForKey(gameEntry.key);
        check(resized.height === 72 && gameEntry.proxy.clone === originalClone &&
            Math.abs(before.width / before.height - resized.width / resized.height) < 0.01,
        'Theme change distorted or replaced the minimized thumbnail');
        const modals = Main.modalCount;
        const thumbnailActor = dock.itemActors.find(a => a._slotKey === gameEntry.key);
        dock._input._openMenu(thumbnailActor._item, thumbnailActor);
        await wait(250);
        const menu = Main.uiGroup.get_children().map(child => child._delegate)
            .find(m => m?.isOpen && m.sourceActor === thumbnailActor._hit);
        check(menu?._getMenuItems().at(-1)?.label?.text === 'GnomeX Dock Settings',
            'No settings on the minimized window');
        menu.close();
        await wait(350);
        const app = Shell.WindowTracker.get_default().get_window_app(controlWindow);
        dock._input._openPreviews(app, [controlWindow]);
        await wait(250);
        const previews = dock._input._previewMenu;
        check(previews.isOpen && previews.menu._getMenuItems().at(-1)?.label?.text === 'GnomeX Dock Settings',
            'No settings on the window preview');
        previews.close();
        await wait(350);
        check(controlWindow.minimized && Main.modalCount === modals, 'Window menu left a grab or restored the window');
        prefs.set_string('active-custom-theme', '');
        prefs.set_string('theme', previousTheme);
        await this.closeClient();
        prefs.set_strv('custom-animations', [JSON.stringify({v: 1, id: 'sweep', base: 'GenieLike',
            name: 'Sweep', values: {duration: 500, rowDelay: 0.28, initialDipPixels: -25}})]);
        prefs.set_string('genie-minimize', 'sweep');
        const win = await this.openClient('steam');
        const entry = () => windows._entries.get(win.get_stable_sequence());
        const actor = win.get_compositor_private();
        const original = await color(win.get_frame_rect());
        win.minimize();
        await wait(850);
        check(win.minimized && entry()?.p === 1, 'Window did not settle in the dock');
        check(entry().animation.glsl.includes('float rowDelay = 0.28;') && entry().animation.duration === 500,
            'The live GenieLike flight did not use its saved copy');
        const thumbnail = await color(dock.slotRectForKey(entry().key));
        prefs.set_strv('custom-animations', [...prefs.get_strv('custom-animations'), JSON.stringify({v: 1, id: 'high', base: 'Arc',
            name: 'High arc', values: {duration: 600, liftPixels: 180}})]);
        prefs.set_string('genie-unminimize', 'high');
        const parked = entry().proxy.clone;
        windows.restore(win);
        await wait(240);
        check(entry()?.animation.id === 'Arc' && entry().animation.duration === 600 &&
            entry().proxy.clone === parked && !parked.get_effect('gnomex-lamp') &&
            Math.abs(parked.scale_x - parked.scale_y) < 0.0001,
        'A parked window did not pick up the new custom Arc restore');
        await wait(710);
        const restored = await color(win.get_frame_rect());
        check(original.red > 220 && original.green < 40, 'Expected a red window before minimizing');
        check(thumbnail.red > 220 && thumbnail.green < 40, 'The white minimized buffer reached the dock');
        check(!win.minimized && !entry() && restored.red < 40 && restored.green > 220,
            'Restored window did not repaint green');

        // An interrupted flight must keep one source and one hold, even
        // across an external restore and another minimize.
        this._settings.settings.set_string('genie-renderer', 'cpu');
        prefs.set_string('genie-unminimize', 'GenieLike');
        win.minimize();
        await wait(230);
        const clone = entry()?.proxy.clone;
        check(clone?.source === actor && entry().p > 0 && entry().p < 1, 'Missing minimize flight');
        win.unminimize();
        await wait(95);
        win.minimize();
        await wait(850);
        check(win.minimized && entry()?.p === 1 && entry().proxy.clone === clone, 'Reversal lost the clone');
        const again = await color(dock.slotRectForKey(entry().key));
        check(again.green > 220 && again.red < 40, 'Reversal displayed a blank or stale frame');
        win.unminimize();
        await wait(800);
        check(!entry() && actor.opacity === 255, 'External restore left a hidden actor');

        win.minimize();
        await wait(650);
        super.disable();
        check(win.minimized, 'Disabling the dock unminimized the client');
        win.unminimize();
        await wait(800);
        const normal = await color(win.get_frame_rect());
        check(normal.red < 40 && normal.blue > 220 && normal.green < 40 && actor.opacity === 255,
            'Disable leaked a hold');

        super.enable();
        await wait(550);
        win.minimize();
        await wait(700);
        const after = this._manager.mainDock.dockedWindows;
        check(after.isDocked(win), 'Re-enable lost minimize handling');
        await this.closeClient();
        check(!after._entries.size, 'Closing a held client left a proxy');
        super.disable();
        await wait(400);
    }
}
