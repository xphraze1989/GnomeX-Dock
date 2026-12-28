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
        this._client = Gio.Subprocess.new([`${GLib.get_home_dir()}/repaint-client`, wmClass], Gio.SubprocessFlags.NONE);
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
        const game = await this.openClient('steam_app_570');
        game.minimize();
        await wait(850);
        const gameEntry = windows._entries.get(game.get_stable_sequence());
        const control = await color(dock.slotRectForKey(gameEntry.key));
        check(control.red > 220 && control.green > 220 && control.blue > 220,
            'The game control must show its new buffer, not a held frame');
        await this.closeClient();
        const win = await this.openClient('steam');
        const entry = () => windows._entries.get(win.get_stable_sequence());
        const actor = win.get_compositor_private();
        const original = await color(win.get_frame_rect());
        win.minimize();
        await wait(850);
        check(win.minimized && entry()?.p === 1, 'Window did not settle in the dock');
        const thumbnail = await color(dock.slotRectForKey(entry().key));
        windows.restore(win);
        await wait(850);
        const restored = await color(win.get_frame_rect());
        check(original.red > 220 && original.green < 40, 'Expected a red window before minimizing');
        check(thumbnail.red > 220 && thumbnail.green < 40, 'The white minimized buffer reached the dock');
        check(!win.minimized && !entry() && restored.red < 40 && restored.green > 220,
            'Restored window did not repaint green');

        // An interrupted flight must keep one source and one hold, even
        // across an external restore and another minimize.
        this._settings.settings.set_string('genie-renderer', 'cpu');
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
