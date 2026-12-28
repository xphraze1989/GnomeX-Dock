/**
 * Overview integration — hide stock dash, reserve dock space, optional
 * startup overview skip.
 */

import Clutter from 'gi://Clutter';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

export class OverviewIntegration {
    /**
     * @param {object} opts
     * @param {{mainDock?: object}} opts.manager
     * @param {import('./shellPatch.js').MethodInjections} opts.patches
     * @param {import('../settings.js').Settings} opts.settings
     */
    constructor({manager, patches, settings}) {
        this._manager = manager;
        this._patches = patches;
        this._settings = settings;

        this._mainDock = null;
        this._oldDash = null;
        this._enabled = false;
        this._signalIds = [];
        this._hadOverview = null;
        this._startupCompleteId = 0;
        this._allocateRestore = null;
    }

    get overviewControls() {
        try {
            return Main.overview._overview?.controls ?? null;
        } catch {
            return null;
        }
    }

    get searchController() {
        try {
            return this.overviewControls?._searchController ?? null;
        } catch {
            return null;
        }
    }

    enable() {
        if (this._enabled)
            return;
        this._enabled = true;

        try {
            if (!Main.overview.isDummy)
                this._hideStockDash();
        } catch (e) {
            console.error('GnomeX Dock: hide stock dash failed', e);
        }

        try {
            this._installAllocatePatch();
        } catch (e) {
            console.error('GnomeX Dock: overview allocate patch failed', e);
        }

        try {
            this._wireDashAdapter();
        } catch (e) {
            console.error('GnomeX Dock: overview dash adapter failed', e);
        }

        try {
            this._maybeDisableOverviewOnStartup();
        } catch (e) {
            console.error('GnomeX Dock: startup overview tweak failed', e);
        }
    }

    /**
     * @param {object} dock
     */
    bindMainDock(dock) {
        this._mainDock = dock ?? null;
        try {
            if (dock && !dock.showAppsButton)
                dock.showAppsButton = this._ensureShowAppsButton(dock);
        } catch {
            // ignore
        }
        if (this._enabled) {
            try {
                this._wireDashAdapter();
            } catch {
                // ignore
            }
            try {
                Main.overview._overview?.controls?.queue_relayout?.();
            } catch {
                // ignore
            }
        }
    }

    destroy() {
        this._enabled = false;

        if (this._startupCompleteId) {
            try {
                Main.layoutManager.disconnect(this._startupCompleteId);
            } catch {
                // ignore
            }
            this._startupCompleteId = 0;
        }

        if (this._hadOverview != null) {
            try {
                Main.sessionMode.hasOverview = this._hadOverview;
            } catch {
                // ignore
            }
            this._hadOverview = null;
        }

        for (const [obj, id] of this._signalIds) {
            try {
                obj.disconnect(id);
            } catch {
                // ignore
            }
        }
        this._signalIds = [];

        try {
            this._allocateRestore?.();
        } catch {
            // ignore
        }
        this._allocateRestore = null;

        try {
            this._restoreStockDash();
        } catch (e) {
            console.error('GnomeX Dock: restore stock dash failed', e);
        }

        this._mainDock = null;
        this._manager = null;
        this._patches = null;
        this._settings = null;
    }

    // —— stock dash ————————————————————————————————————————

    _hideStockDash() {
        const dash = Main.overview.dash;
        if (!dash)
            return;

        this._oldDash = dash;

        try {
            dash.hide();
        } catch {
            // ignore
        }

        // Height 0, not 1. Blur My Shell treats any dash with a positive
        // size as a dock and would blur this hidden one instead of ours.
        try {
            dash.set_height?.(0);
        } catch {
            // ignore
        }

        this._connect(dash, 'notify::visible', () => {
            try {
                if (dash.visible)
                    dash.hide();
            } catch {
                // ignore
            }
        });
        this._connect(dash, 'notify::height', () => {
            try {
                if (dash.height !== 0)
                    dash.set_height(0);
            } catch {
                // ignore
            }
        });

        try {
            this._patches?.inject?.(dash, 'setMaxSize', () => {});
            this._patches?.inject?.(dash, 'allocate', () => {});
        } catch {
            // ignore
        }
    }

    _restoreStockDash() {
        const controls = this.overviewControls;
        const search = this.searchController;
        const dash = this._oldDash ?? Main.overview.dash;

        try {
            if (controls && dash) {
                controls.dash = dash;
                if (controls.layout_manager)
                    controls.layout_manager._dash = dash;
            }
        } catch {
            // ignore
        }

        try {
            if (search && dash?.showAppsButton)
                search._showAppsButton = dash.showAppsButton;
        } catch {
            // ignore
        }

        try {
            if (dash) {
                dash.show();
                dash.set_height?.(-1);
                if ('_maxHeight' in dash)
                    dash._maxHeight = -1;
            }
        } catch {
            // ignore
        }

        this._oldDash = null;
    }

    // —— main dock as overview dash ——————————————————————————

    _ensureShowAppsButton(dock) {
        if (dock.showAppsButton)
            return dock.showAppsButton;

        const button = new St.Button({
            style_class: 'show-apps',
            toggle_mode: true,
            visible: false,
            reactive: true,
            can_focus: true,
            track_hover: true,
        });
        try {
            // Keep off-stage; overview only needs the toggle identity.
            button.hide();
        } catch {
            // ignore
        }
        dock.showAppsButton = button;
        return button;
    }

    _wireDashAdapter() {
        const dock = this._mainDock ?? this._manager?.mainDock ?? null;
        if (!dock?.actor)
            return;

        // Shell and Blur my Shell expect Main.overview.dash to be a real
        // actor with GObject signals. Keep the layout manager on the stock
        // dash: the dock's own scene still controls its allocation.
        dock.actor.showAppsButton = this._ensureShowAppsButton(dock);

        try {
            const controls = this.overviewControls;
            if (controls)
                controls.dash = dock.actor;
        } catch {
            // ignore
        }

        try {
            const search = this.searchController;
            if (search)
                search._showAppsButton = dock.showAppsButton;
        } catch {
            // ignore
        }
    }

    // —— allocate: reserve dock height ———————————————————————

    _installAllocatePatch() {
        const controls = this.overviewControls;
        if (!controls?.layout_manager)
            return;

        const LayoutClass = controls.layout_manager.constructor;
        const proto = LayoutClass?.prototype;
        // Shell calls vfunc_allocate. Older shells exposed allocate.
        const methodName = typeof proto?.vfunc_allocate === 'function'
            ? 'vfunc_allocate'
            : 'allocate';
        if (typeof proto?.[methodName] !== 'function' || !this._patches)
            return;

        const self = this;

        this._allocateRestore = this._patches.inject(
            proto, methodName, function (originalAllocate, container, box, ...rest) {
                let adjusted = box;
                try {
                    const dock = self._mainDock ?? self._manager?.mainDock;
                    const height = dock?.actor?.height ?? 0;
                    if (height > 0 && box && Number.isFinite(box.y2)) {
                        const room = (box.y2 - box.y1) - height;
                        if (room > 0) {
                            adjusted = new Clutter.ActorBox({
                                x1: box.x1,
                                y1: box.y1,
                                x2: box.x2,
                                y2: box.y2 - height,
                            });
                        }
                    }
                } catch {
                    adjusted = box;
                }
                return originalAllocate.call(this, container, adjusted, ...rest);
            });
    }

    // —— startup overview ————————————————————————————————————

    _maybeDisableOverviewOnStartup() {
        let disable = false;
        try {
            disable = !!this._settings?.snapshot?.()?.disableOverviewOnStartup ||
                !!this._settings?.getBoolean?.('disable-overview-on-startup');
        } catch {
            disable = false;
        }

        if (!disable || !Main.layoutManager._startingUp)
            return;

        try {
            this._hadOverview = Main.sessionMode.hasOverview;
            Main.sessionMode.hasOverview = false;
        } catch {
            this._hadOverview = null;
            return;
        }

        try {
            this._startupCompleteId = Main.layoutManager.connect(
                'startup-complete', () => {
                    this._startupCompleteId = 0;
                    if (this._hadOverview != null) {
                        try {
                            Main.sessionMode.hasOverview = this._hadOverview;
                        } catch {
                            // ignore
                        }
                        this._hadOverview = null;
                    }
                });
        } catch {
            if (this._hadOverview != null) {
                try {
                    Main.sessionMode.hasOverview = this._hadOverview;
                } catch {
                    // ignore
                }
                this._hadOverview = null;
            }
        }
    }

    _connect(obj, signal, cb) {
        if (!obj?.connect)
            return;
        try {
            const id = obj.connect(signal, cb);
            this._signalIds.push([obj, id]);
        } catch {
            // ignore
        }
    }
}
