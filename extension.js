/**
 * GnomeX Dock — GNOME Shell extension entry point.
 *
 * DockManager owns per-monitor docks, minimize routing, overview integration,
 * isolation, locations, Unity badges, and hotkeys.
 */

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {Settings} from './src/settings.js';
import {DockManager} from './src/dockManager.js';
import {
    clearAllWindowPresentations,
    releaseAllWindowUpdates,
    restoreHiddenWindowActors,
} from './engine/adapters/gnomeWindows.js';

export default class GnomeXDockExtension extends Extension {
    enable() {
        this._settings = new Settings(this.getSettings());
        this._manager = new DockManager({
            settings: this._settings,
            extension: this,
        });
    }

    disable() {
        try {
            this._manager?.destroy();
        } catch (e) {
            console.error('GnomeX Dock: manager destroy failed', e);
        }
        this._manager = null;

        // Normally empty after destroy(). If teardown failed part-way,
        // this still releases update holds and hidden actors.
        releaseAllWindowUpdates();
        clearAllWindowPresentations();
        const restored = restoreHiddenWindowActors();
        if (restored > 0)
            console.warn(`GnomeX Dock: restored ${restored} hidden window(s) on disable`);

        this._settings?.destroy();
        this._settings = null;
    }
}
