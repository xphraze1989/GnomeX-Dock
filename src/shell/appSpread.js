/**
 * Temporary overview filter that shows only one app's windows ("app spread").
 *
 * Patches Workspace / WorkspaceThumbnail overview-window predicates and
 * disables overview search while active. Restores everything when the
 * overview hides or destroy() is called.
 */

import Atk from 'gi://Atk';
import Clutter from 'gi://Clutter';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Workspace from 'resource:///org/gnome/shell/ui/workspace.js';
import * as WorkspaceThumbnail from 'resource:///org/gnome/shell/ui/workspaceThumbnail.js';
import * as SearchController from 'resource:///org/gnome/shell/ui/searchController.js';

const APP_SPREAD_RESTORE_ACTION = 'gnomex-app-spread-restore';

export class AppSpread {
    /**
     * @param {object} opts
     * @param {import('./shellPatch.js').MethodInjections} opts.patches
     */
    constructor({patches}) {
        this._patches = patches;
        this._restores = [];
        this._signalIds = [];
        this._clickGesture = null;

        this.app = null;
        this.windows = [];
        this._supported = true;

        if (Main.overview.isDummy ||
            !Workspace?.Workspace?.prototype?._isOverviewWindow ||
            !WorkspaceThumbnail?.WorkspaceThumbnail?.prototype?._isOverviewWindow) {
            console.warn(
                'GnomeX Dock: app spread unavailable (overview window hooks missing); ' +
                'falling back to window previews');
            this._supported = false;
        }
    }

    get supported() {
        return this._supported;
    }

    get isInAppSpread() {
        return !!this.app;
    }

    /**
     * Toggle filtered overview for @app. Calling again with the same app
     * (or with null while active) exits; a different app switches target.
     *
     * @param {object|null} app Shell.App
     */
    toggle(app) {
        if (!this._supported)
            return;

        // Same app (or null) → exit; different app → switch target.
        const newApp = this.app !== app;
        if (this.app)
            Main.overview.hide();

        if (app && newApp)
            this._show(app);
    }

    destroy() {
        if (!this._supported) {
            this.app = null;
            this.windows = [];
            return;
        }
        this._hide({activateRemaining: false});
        this._supported = false;
    }

    _show(app) {
        if (this.isInAppSpread)
            return;

        this.app = app;
        this._updateWindows();

        this._connect(Main.overview, 'hidden', () => this._hide({activateRemaining: true}));

        const self = this;

        this._inject(Workspace.Workspace.prototype, '_isOverviewWindow',
            function (original, window) {
                const allowed = original.call(this, window);
                return allowed && self.windows.includes(window);
            });

        this._inject(WorkspaceThumbnail.WorkspaceThumbnail.prototype, '_isOverviewWindow',
            function (original, windowActor) {
                const allowed = original.call(this, windowActor);
                const metaWindow = windowActor?.metaWindow ?? windowActor?.meta_window;
                return allowed && self.windows.includes(metaWindow);
            });

        this._disableSearch();
        this._hookActivitiesRestore();
        this._hookShowAppsRestore();

        this._connect(this.app, 'windows-changed', () => {
            this._updateWindows();
            if (this.windows.length <= 1)
                Main.overview.hide();
        });

        Main.overview.show();
    }

    _hide({activateRemaining}) {
        if (!this.isInAppSpread)
            return;

        const remaining = this.windows.slice();

        if (Main.overview.visible) {
            const activities = Main.panel.statusArea?.activities;
            activities?.add_style_pseudo_class?.('overview');
            activities?.add_accessible_state?.(Atk.StateType.CHECKED);
        }

        this.app = null;
        this._enableSearch();
        this._clearInjections();
        this._disconnectSignals();
        this._removeActivitiesGesture();

        this.windows = [];

        if (activateRemaining && remaining.length === 1)
            Main.activateWindow(remaining[0]);
    }

    _updateWindows() {
        this.windows = this.app?.get_windows?.() ?? [];
    }

    _disableSearch() {
        if (Main.overview.searchEntry) {
            Main.overview.searchEntry.opacity = 0;
            Main.overview.searchEntry.reactive = false;
        }

        const proto = SearchController?.SearchController?.prototype;
        if (!proto)
            return;

        // Shell 50 and earlier. Shell 51 starts search from the entry text.
        if (proto._shouldTriggerSearch) {
            this._inject(proto, '_shouldTriggerSearch', () => false);
            return;
        }
        if (proto._onTextChanged)
            this._inject(proto, '_onTextChanged', () => {});
    }

    _enableSearch() {
        if (Main.overview.searchEntry) {
            Main.overview.searchEntry.opacity = 255;
            Main.overview.searchEntry.reactive = true;
        }
    }

    _hookShowAppsRestore() {
        const button = Main.overview.dash?.showAppsButton;
        if (!button)
            return;

        this._connect(button, 'notify::checked', () => {
            if (button.checked)
                this._restoreDefaultOverview();
        });
    }

    _hookActivitiesRestore() {
        const activitiesButton = Main.panel.statusArea?.activities;
        if (!activitiesButton)
            return;

        this._connect(Main.overview, 'showing', () => {
            activitiesButton.remove_style_pseudo_class?.('overview');
            activitiesButton.remove_accessible_state?.(Atk.StateType.CHECKED);
        });

        // Shell 50+: ClickGesture on the Activities button.
        try {
            const click = new Clutter.ClickGesture();
            click.set_recognize_on_press?.(true);
            click.set_enabled?.(true);
            click.connect('recognize', () => {
                if (Main.overview.shouldToggleByCornerOrButton?.())
                    this._restoreDefaultOverview();
            });
            activitiesButton.add_action_with_name?.(APP_SPREAD_RESTORE_ACTION, click);
            this._clickGesture = click;
        } catch {
            this._clickGesture = null;
        }
    }

    _removeActivitiesGesture() {
        const activitiesButton = Main.panel.statusArea?.activities;
        try {
            activitiesButton?.remove_action_by_name?.(APP_SPREAD_RESTORE_ACTION);
        } catch {
            // ignore
        }
        this._clickGesture = null;
    }

    _restoreDefaultOverview() {
        // Leaving app-spread while overview may stay open: drop filters and
        // re-emit window-added so the full overview repopulates.
        const wasActive = this.isInAppSpread;
        const {workspaceManager} = global;

        this._hide({activateRemaining: false});

        if (!wasActive)
            return;

        for (let i = 0; i < workspaceManager.n_workspaces; i++) {
            const metaWorkspace = workspaceManager.get_workspace_by_index(i);
            for (const w of metaWorkspace.list_windows())
                metaWorkspace.emit('window-added', w);
        }
    }

    _inject(obj, name, wrapper) {
        const restore = this._patches.inject(obj, name, wrapper);
        this._restores.push(restore);
    }

    _clearInjections() {
        while (this._restores.length) {
            const restore = this._restores.pop();
            try {
                restore();
            } catch {
                // ignore
            }
        }
    }

    _connect(obj, signal, cb) {
        if (!obj?.connect)
            return;
        const id = obj.connect(signal, cb);
        this._signalIds.push([obj, id]);
    }

    _disconnectSignals() {
        for (const [obj, id] of this._signalIds) {
            try {
                obj.disconnect(id);
            } catch {
                // ignore
            }
        }
        this._signalIds = [];
    }
}
