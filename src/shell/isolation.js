/**
 * Workspace / monitor isolation for dock running-app lists and activate().
 */

import Gio from 'gi://Gio';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {SignalTracker} from './shellPatch.js';

export class IsolationManager {
    /**
     * @param {object} opts
     * @param {import('../settings.js').Settings} opts.settings
     * @param {import('../items.js').ItemModel} opts.model
     * @param {import('./shellPatch.js').MethodInjections} opts.patches
     * @param {import('../dockManager.js').DockManager} opts.manager
     */
    constructor({settings, model, patches, manager}) {
        this.settings = settings;
        this.model = model;
        this.patches = patches;
        this.manager = manager;

        this._signals = new SignalTracker();
        this._isolationSignals = new SignalTracker();
        this._appSwitcher = new Gio.Settings({
            schema_id: 'org.gnome.shell.app-switcher',
        });
        this._active = false;
        this._activateRestore = null;
        this._enabled = false;
    }

    enable() {
        if (this._enabled)
            return;
        this._enabled = true;

        this._signals.connect(this.settings.settings, 'changed::isolate-workspaces',
            () => this.update());
        this._signals.connect(this.settings.settings, 'changed::isolate-monitors',
            () => this.update());
        this._signals.connect(this.settings.settings,
            'changed::workspace-agnostic-urgent-windows',
            () => this._refresh());
        this._signals.connect(this._appSwitcher, 'changed::current-workspace-only',
            () => this.update());

        this.update();
    }

    update() {
        if (!this._enabled)
            return;

        // Mirror shell app-switcher "current-workspace-only" onto isolation
        // when true (without clearing the dock preference when it is false).
        const shellWsOnly = this._appSwitcher.get_boolean('current-workspace-only');
        const isolateWs = this.settings.getBoolean('isolate-workspaces') || shellWsOnly;
        const isolateMon = this.settings.getBoolean('isolate-monitors');

        if (isolateWs || isolateMon)
            this._enableIsolation(isolateMon);
        else
            this._disableIsolation();

        this._refresh();
    }

    _refresh() {
        if (this.model?.notify)
            this.model.notify();
        else if (this.manager?._recreateDocks)
            this.manager._recreateDocks();
    }

    _enableIsolation(isolateMonitors) {
        this._isolationSignals.disconnectAll();

        const onChange = () => this._refresh();

        this._isolationSignals.connect(global.display, 'restacked', onChange);
        this._isolationSignals.connect(global.display, 'window-marked-urgent', onChange);
        this._isolationSignals.connect(global.display, 'window-demands-attention', onChange);
        this._isolationSignals.connect(global.window_manager, 'switch-workspace', onChange);

        if (isolateMonitors) {
            this._isolationSignals.connect(global.display, 'window-entered-monitor',
                onChange);
        }

        if (!this._activateRestore) {
            this._activateRestore = this.patches.inject(
                Shell.App.prototype,
                'activate',
                function (_original) {
                    const activeIndex =
                        global.workspaceManager.get_active_workspace_index();
                    const windows = this.get_windows().filter(w => {
                        if (w.skip_taskbar)
                            return false;
                        try {
                            return w.get_workspace().index() === activeIndex;
                        } catch {
                            return false;
                        }
                    });
                    if (windows.length > 0)
                        return Main.activateWindow(windows[0]);
                    return this.open_new_window(-1);
                });
        }

        this._active = true;
    }

    _disableIsolation() {
        this._isolationSignals.disconnectAll();
        if (this._activateRestore) {
            this._activateRestore();
            this._activateRestore = null;
        }
        this._active = false;
    }

    destroy() {
        this._disableIsolation();
        this._signals.destroy();
        this._isolationSignals.destroy();
        this._enabled = false;
        this.model = null;
        this.manager = null;
        this.patches = null;
        this.settings = null;
        this._appSwitcher = null;
    }
}
