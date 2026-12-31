/**
 * Show/hide state machine for a bottom dock: autohide, intellihide, manual
 * hide and overview. Window overlap comes from intellihide.js, edge reveal
 * from edgeReveal.js; the slide itself is the dock's engine-owned motion.
 */

import GLib from 'gi://GLib';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {ANIMATION_SETTINGS} from '../../animationPresets.js';
import {FOLDER_KEYS} from '../../folderIcons.js';
import {setDingMargins} from './dingMargins.js';
import {EdgeReveal} from './edgeReveal.js';
import {IntellihideMonitor} from './intellihide.js';

const State = Object.freeze({
    HIDDEN: 0,
    SHOWING: 1,
    SHOWN: 2,
    HIDING: 3,
});

const DEFAULT_REQUEST_SHOW_MS = 2000;

export class VisibilityController {
    /**
     * @param {object} opts
     * @param {{actor: import('gi://St').Widget, monitorIndex?: number, extension?: {uuid: string}}} opts.dock
     * @param {import('../../settings.js').Settings} opts.settings
     * @param {() => object} opts.getCfg
     */
    constructor({dock, settings, getCfg}) {
        this._dock = dock;
        this._settings = settings;
        this._getCfg = getCfg;

        this._state = State.SHOWN;
        this._ignoreHover = false;
        this._requiresVisibility = false;
        this._openFolders = new Set();
        this._delayedHide = false;

        this._signalIds = [];
        this._requestShowTimeoutId = 0;

        const getMonitorIndex = () => this.monitorIndex;
        const getCfgSafe = () => this._cfg();
        this._intellihide = new IntellihideMonitor({
            getMonitorIndex,
            getDockActor: () => this._dock?.actor ?? null,
            getCfg: getCfgSafe,
            onChange: () => this.update(),
        });
        this._edge = new EdgeReveal({
            getMonitorIndex,
            getCfg: getCfgSafe,
            isHidden: () => this._state === State.HIDDEN,
            isDockHovered: () => !!this._dock?.pointerInside?.(),
            onReveal: () => this._show(),
        });

        this._connect(dock.actor, 'notify::hover', () => this._onHoverChanged());
        this._connect(Main.overview, 'showing', () => this.update());
        this._connect(Main.overview, 'hiding', () => this.update());
        this._connect(Main.overview, 'item-drag-begin', () => {
            this.setIgnoreHover(true);
            this._show();
        });
        this._connect(Main.overview, 'item-drag-end', () => {
            this.setIgnoreHover(false);
            this.update();
        });
        this._connect(Main.overview, 'item-drag-cancelled', () => {
            this.setIgnoreHover(false);
            this.update();
        });
        this._connect(Main.layoutManager, 'monitors-changed', () => {
            this._intellihide.scheduleCheck();
            this._edge.reconfigure();
            this.update();
        });

        this._settingsChangedId = 0;
        try {
            this._settingsChangedId = settings.settings.connect('changed', (_settings, key) => {
                // Appearance changes never alter the monitor edge or its
                // input callbacks. Dock.positionDock handles layout changes.
                if (ANIMATION_SETTINGS.includes(key) || FOLDER_KEYS.includes(key) ||
                    key === 'custom-themes' || key === 'active-custom-theme' || key === 'theme')
                    return;
                this._edge.reconfigure();
                this._intellihide.scheduleCheck();
                this.update();
                this._updateDingMargins();
            });
        } catch {
            // ignore
        }

        this._edge.reconfigure();
        this._intellihide.scheduleCheck();
        this.update();
        this._updateDingMargins();
    }

    get state() {
        return this._state;
    }

    get requiresVisibility() {
        return this._requiresVisibility;
    }

    get monitorIndex() {
        const idx = this._dock.monitorIndex;
        return Number.isInteger(idx) ? idx : Main.layoutManager.primaryIndex;
    }

    /** Force-show for urgent notifications / genie, for N ms. */
    requestShow(ms = DEFAULT_REQUEST_SHOW_MS) {
        this._requiresVisibility = true;
        this._clearRequestShowTimeout();
        const duration = Math.max(0, Number(ms) || DEFAULT_REQUEST_SHOW_MS);
        this._requestShowTimeoutId = GLib.timeout_add(
            GLib.PRIORITY_DEFAULT, duration, () => {
                this._requestShowTimeoutId = 0;
                this._requiresVisibility = false;
                this.update();
                return GLib.SOURCE_REMOVE;
            });
        this.update();
    }

    setIgnoreHover(ignore) {
        this._ignoreHover = !!ignore;
    }

    /** An unopened native dialog destroyed by Shell must not release an open stack. */
    setFolderOpen(owner, open) {
        const wasOpen = this._openFolders.size > 0;
        if (open)
            this._openFolders.add(owner);
        else
            this._openFolders.delete(owner);
        if (wasOpen !== (this._openFolders.size > 0))
            this.update();
        this._dock.setFolderOpenMagnify?.(this._openFolders.size > 0);
    }

    update() {
        const cfg = this._cfg();

        if (cfg.manualhide) {
            this._ignoreHover = true;
            this._removeAnimations();
            this._animateOut(0, 0);
            this._updateDingMargins();
            return;
        }

        if (Main.overview.visibleTarget || this._openFolders.size) {
            this._ignoreHover = true;
            this._removeAnimations();
            this._animateIn(cfg.animationTime ?? 0.2, 0);
            return;
        }

        if (cfg.dockFixed) {
            this._ignoreHover = true;
            this._removeAnimations();
            this._animateIn(cfg.animationTime ?? 0.2, 0);
            this._updateDingMargins();
            return;
        }

        const intellihideOn = !!cfg.intellihide;
        const autohideOn = !!cfg.autohide;
        const hover = !this._ignoreHover && !!this._dock.pointerInside?.();

        if (intellihideOn) {
            if (this._intellihide.overlap && !this._requiresVisibility) {
                this._ignoreHover = false;
                if (!hover || !autohideOn)
                    this._animateOut(cfg.animationTime ?? 0.2, 0);
                else
                    this._animateIn(cfg.animationTime ?? 0.2, 0);
            } else {
                this._ignoreHover = true;
                this._removeAnimations();
                this._animateIn(cfg.animationTime ?? 0.2, 0);
            }
        } else if (autohideOn) {
            this._ignoreHover = false;
            if (hover || this._requiresVisibility)
                this._animateIn(cfg.animationTime ?? 0.2, 0);
            else
                this._animateOut(cfg.animationTime ?? 0.2, 0);
        } else {
            this._animateOut(cfg.animationTime ?? 0.2, 0);
        }

        this._updateDingMargins();
        this._edge.sync();
    }

    destroy() {
        this._clearRequestShowTimeout();
        this._edge.destroy();
        this._intellihide.destroy();

        for (const [obj, id] of this._signalIds) {
            try {
                obj.disconnect(id);
            } catch {
                // ignore
            }
        }
        this._signalIds = [];

        if (this._settingsChangedId && this._settings?.settings) {
            try {
                this._settings.settings.disconnect(this._settingsChangedId);
            } catch {
                // ignore
            }
        }
        this._settingsChangedId = 0;

        setDingMargins(this._extensionUuid(), this.monitorIndex, null);
        this._removeAnimations();
        this._dock = null;
        this._settings = null;
        this._getCfg = null;
    }

    // —— hover / show / hide ————————————————————————————————

    _onHoverChanged() {
        if (this._ignoreHover || this._openFolders.size)
            return;
        const cfg = this._cfg();
        if (!cfg.autohide)
            return;
        if (this._dock.pointerInside?.() || Main.overview.visible)
            this._show();
        else
            this._hide();
    }

    _show() {
        this._delayedHide = false;
        if (this._state === State.HIDDEN || this._state === State.HIDING) {
            if (this._state === State.HIDING)
                this._removeAnimations();
            const cfg = this._cfg();
            this._animateIn(cfg.animationTime ?? 0.2, 0);
        }
    }

    _hide() {
        if (this._state === State.SHOWN || this._state === State.SHOWING) {
            const cfg = this._cfg();
            if (this._state === State.SHOWING) {
                this._delayedHide = true;
                return;
            }
            this._animateOut(cfg.animationTime ?? 0.2, cfg.hideDelay ?? 0.2);
        }
    }

    _animateIn(time, delay) {
        const actor = this._dock?.actor;
        if (!actor)
            return;

        this._state = State.SHOWING;
        this._delayedHide = false;
        this._removeAnimations();

        const duration = Math.max(0, (Number(time) || 0) * 1000);
        const delayMs = Math.max(0, (Number(delay) || 0) * 1000);

        this._dock.slideTo(0, duration, delayMs, () => {
            this._state = State.SHOWN;
            if (!this._delayedHide)
                this._edge.disarmSoon();
            else
                this._hide();
        });
    }

    _animateOut(time, delay) {
        const actor = this._dock?.actor;
        if (!actor)
            return;

        this._state = State.HIDING;
        this._removeAnimations();

        const duration = Math.max(0, (Number(time) || 0) * 1000);
        const delayMs = Math.max(0, (Number(delay) || 0) * 1000);
        const hiddenY = Math.max(1, actor.height || 1);

        this._dock.slideTo(hiddenY, duration, delayMs, () => {
            this._state = State.HIDDEN;
            this._edge.arm();
        });
    }

    _removeAnimations() {
        this._dock?.cancelSlide?.();
    }

    // —— DING desktop margins ————————————————————————————————

    _extensionUuid() {
        return this._dock?.extension?.uuid ?? null;
    }

    _updateDingMargins() {
        try {
            const height = this._cfg().intellihide ? this._dock?.actor?.height ?? 0 : null;
            setDingMargins(this._extensionUuid(), this.monitorIndex, height);
        } catch {
            // dock actor already gone
        }
    }

    // —— helpers ————————————————————————————————————————————

    _cfg() {
        return this._getCfg?.() ?? {};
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

    _clearRequestShowTimeout() {
        if (this._requestShowTimeoutId) {
            GLib.source_remove(this._requestShowTimeoutId);
            this._requestShowTimeoutId = 0;
        }
    }
}
