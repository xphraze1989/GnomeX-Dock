/**
 * Super+N style dock activation shortcuts and optional overlay shortcut.
 */

import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const NUM_HOTKEYS = 10;
const APP_KEY_PREFIXES = [
    'app-hotkey-',
    'app-shift-hotkey-',
    'app-ctrl-hotkey-',
];

export class Hotkeys {
    /**
     * @param {object} opts
     * @param {import('../settings.js').Settings} opts.settings
     * @param {import('../dockManager.js').DockManager} opts.manager
     */
    constructor({settings, manager}) {
        this.settings = settings;
        this.manager = manager;
        this._hotKeysEnabled = false;
        this._shortcutEnabled = false;
        this._enabled = false;
    }

    enable() {
        this._enabled = true;
        this.update();
    }

    update() {
        if (!this._enabled)
            return;

        const hotKeys = this.settings.getBoolean('hot-keys');
        if (hotKeys)
            this._enableHotKeys();
        else
            this._disableHotKeys();

        const wantShortcut = hotKeys &&
            (this.settings.getBoolean('hotkeys-overlay') ||
             this.settings.getBoolean('hotkeys-show-dock'));
        if (wantShortcut)
            this._enableShortcut();
        else
            this._disableShortcut();
    }

    _gsettings() {
        return this.settings.settings;
    }

    _enableHotKeys() {
        if (this._hotKeysEnabled)
            return;

        const gs = this._gsettings();
        const flags = Meta.KeyBindingFlags.IGNORE_AUTOREPEAT;
        const modes = Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW;

        for (const prefix of APP_KEY_PREFIXES) {
            for (let i = 0; i < NUM_HOTKEYS; i++) {
                const index = i;
                Main.wm.addKeybinding(
                    `${prefix}${i + 1}`,
                    gs,
                    flags,
                    modes,
                    () => {
                        this.manager?.activateAppAtIndex?.(index);
                        this.manager?.showOverlay?.();
                    });
            }
        }

        this._hotKeysEnabled = true;
    }

    _disableHotKeys() {
        if (!this._hotKeysEnabled)
            return;

        for (const prefix of APP_KEY_PREFIXES) {
            for (let i = 0; i < NUM_HOTKEYS; i++) {
                try {
                    Main.wm.removeKeybinding(`${prefix}${i + 1}`);
                } catch {
                    // ignore
                }
            }
        }

        this._hotKeysEnabled = false;
    }

    _enableShortcut() {
        if (this._shortcutEnabled)
            return;

        Main.wm.addKeybinding(
            'shortcut',
            this._gsettings(),
            Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW,
            () => this.manager?.showOverlay?.());

        this._shortcutEnabled = true;
    }

    _disableShortcut() {
        if (!this._shortcutEnabled)
            return;

        try {
            Main.wm.removeKeybinding('shortcut');
        } catch {
            // ignore
        }
        this._shortcutEnabled = false;
    }

    destroy() {
        this._disableHotKeys();
        this._disableShortcut();
        this._enabled = false;
        this.manager = null;
        this.settings = null;
    }
}
