/**
 * DockedWindowManager — drives one WindowProxy per minimized window.
 *
 * State per window is a single progress scalar p (0 = window, 1 = slot).
 * Minimize animates p 0→1. Restore animates p 1→0 from wherever p is.
 * The slot's open amount is derived from p; the proxy reads the slot rect
 * live. Nothing is captured from another object, nothing is reparented.
 *
 * Mutter's completed_minimize / completed_unminimize are never deferred:
 * GNOME Shell completes them immediately (we only suppress its own
 * animation), so the compositor can never be left waiting on us.
 */

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {insetRect} from '../../../engine/index.js';
import {genieUsesGpu} from './deform.js';
import {
    hideWindowActor, holdWindowUpdates, releaseWindowUpdates, showWindowActor,
} from '../../../engine/adapters/gnomeWindows.js';
import {WindowProxy} from './windowProxy.js';
import {planUnminimize, shouldDockMinimized} from './restorePlan.js';
import {captureWindowGeometry} from './windowGeometry.js';
import {windowAnimation} from '../../animationLibrary.js';
import {isPowerSaver} from '../../powerProfile.js';
import * as Config from 'resource:///org/gnome/shell/misc/config.js';

function clamp01(t) {
    return Math.min(1, Math.max(0, t));
}

const State = {
    MINIMIZING: 'minimizing',
    DOCKED: 'docked',
    RESTORING: 'restoring',
};

// The thumbnail slot should be fully open before the window arrives.
const SLOT_OPEN_PROGRESS = 0.55;

export class DockedWindowManager {
    /**
     * @param {object} opts
     * @param {import('../dock.js').Dock} opts.dock
     * @param {() => object} opts.getSettings
     */
    constructor({dock, getSettings}) {
        this._dock = dock;
        this._getSettings = getSettings;
        /** @type {Map<number, object>} seq → entry */
        this._entries = new Map();
        /** @type {Map<string, object>} slot key → entry */
        this._byKey = new Map();
    }

    destroy() {
        for (const entry of [...this._entries.values()])
            this._teardown(entry, {clearSlot: false});
        this._entries.clear();
        this._byKey.clear();
        this._dock = null;
    }

    // ---- queries ----------------------------------------------------------

    isDocked(metaWindow) {
        return this._entries.has(metaWindow.get_stable_sequence());
    }

    hasKey(key) {
        return this._byKey.has(key);
    }

    /** Stable sequence of the window docked at `key`, or null. */
    seqForKey(key) {
        return this._byKey.get(key)?.seq ?? null;
    }

    /** Seqs of windows currently docked into a `win:` slot. */
    dockedWindowSeqs() {
        const seqs = [];
        for (const entry of this._entries.values()) {
            if (entry.key?.startsWith('win:'))
                seqs.push(entry.seq);
        }
        return seqs;
    }

    /** Slot visual state for a key, used when the dock rebuilds its items. */
    slotStateFor(key) {
        const entry = this._byKey.get(key);
        if (!entry)
            return null;
        return {
            q: this._slotOpen(entry.p),
            slotW: entry.thumb.slotW,
        };
    }

    /** Called by the magnifier after it moved slots: re-apply geometry. */
    syncAll() {
        for (const entry of this._entries.values())
            entry.proxy?.sync();
    }

    /** Preserve the same live clone and flight phase across theme size changes. */
    resizeThumbnails(iconSize) {
        for (const entry of this._entries.values()) {
            entry.thumb = this._computeThumb(entry.metaWindow, iconSize);
            this._dock.setSlotState(entry.key, this._slotOpen(entry.p), entry.thumb.slotW);
        }
    }

    // ---- minimize ---------------------------------------------------------

    /**
     * @param {Meta.WindowActor} windowActor
     * @param {{holdFrame?: boolean}} [options]
     * @returns {boolean} handled
     */
    minimize(windowActor, {holdFrame = false} = {}) {
        if (!this._adopt(windowActor, {settled: false}))
            return false;
        // Steam's X11 web helper may commit a white buffer on iconify.
        // Keep the existing clone on the pre-iconify surface for both flights.
        if (holdFrame)
            holdWindowUpdates(windowActor);
        return true;
    }

    /**
     * Window is already minimized. Put its thumbnail in the slot with no flight.
     * @param {Meta.WindowActor} windowActor
     */
    dockSettled(windowActor) {
        if (!shouldDockMinimized(windowActor?.meta_window))
            return false;
        return this._adopt(windowActor, {settled: true});
    }

    _adopt(windowActor, {settled}) {
        const metaWindow = windowActor?.meta_window;
        if (!metaWindow)
            return false;

        const seq = metaWindow.get_stable_sequence();
        const existing = this._entries.get(seq);
        if (existing) {
            if (settled) {
                this._stopTimeline(existing);
                existing.p = 1;
                existing.state = State.DOCKED;
                this._apply(existing);
                this._ensureMotion(existing, 1);
                this._watchActorContent(existing);
                return true;
            }
            // Re-minimized mid-restore: just turn around.
            existing.state = State.MINIMIZING;
            this._animateTo(existing, 1);
            return true;
        }

        const app = this._dock.resolveWindowApp(metaWindow);
        const key = this._dock.ensureSlotForWindow(metaWindow, app);
        if (!key)
            return false;

        const cfg = this._getSettings();
        const thumb = this._computeThumb(metaWindow, cfg.iconSize);

        const entry = {
            seq,
            key,
            metaWindow,
            windowActor,
            app,
            thumb,
            animation: windowAnimation(cfg, false),
            p: settled ? 1 : 0,
            state: settled ? State.DOCKED : State.MINIMIZING,
            timeline: null,
            proxy: null,
            unmanagedId: 0,
            hiddenRealActor: false,
        };

        const geometry = this._dock.manager?.takeWindowGeometry?.(seq)
            ?? captureWindowGeometry(metaWindow);
        entry.proxy = new WindowProxy({
            windowActor,
            metaWindow,
            layer: this._dock.windowLayer,
            tilesX: cfg.genieTilesX,
            tilesY: cfg.genieTilesY,
            gpu: genieUsesGpu(cfg.genieRenderer, parseInt(Config.PACKAGE_VERSION, 10)),
            onHardware: text => this._noteHardware(text),
            freeze: !!cfg.genieFreezeFrame && isPowerSaver(),
            animation: entry.animation,
            getSlotRect: () => this._thumbRect(entry),
            geometry,
        });

        this._entries.set(seq, entry);
        this._byKey.set(key, entry);
        this._dock.noteWindowDocked?.(key, seq);
        this._dock.slotFor(key)?.adoptWindow(key);

        entry.unmanagedId = metaWindow.connect('unmanaged', () => {
            this._teardown(entry, {clearSlot: true});
        });

        this._apply(entry);
        entry.proxy?.sync();
        if (!settled) {
            // Keep the dock on-screen for the flight (autohide / intellihide).
            this._dock.visibility?.requestShow?.(Math.max(500, this._durationMs(entry) + 200));
            this._animateTo(entry, 1);
            return true;
        }
        // Park the genie at the slot. A scalar created at 0 would treat the
        // first unminimize as already finished and the window would just pop.
        this._ensureMotion(entry, 1);
        this._watchActorContent(entry);
        entry.proxy?.rebind();
        return true;
    }

    // ---- restore ----------------------------------------------------------

    restoreByKey(key) {
        const entry = this._byKey.get(key);
        if (entry)
            this._requestRestore(entry);
    }

    restore(metaWindow) {
        const entry = this._entries.get(metaWindow.get_stable_sequence());
        if (entry)
            this._requestRestore(entry);
    }

    /** True while a click is waiting for overview or a workspace switch. */
    hasPendingRestore() {
        for (const entry of this._entries.values()) {
            if (entry._restoreWait)
                return true;
        }
        return false;
    }

    /**
     * Advance clicks that are waiting to unminimize. The dock frame clock
     * calls this; the genie itself still runs on the scene.
     */
    tickRestoreWaits() {
        for (const entry of [...this._entries.values()]) {
            if (!entry._restoreWait)
                continue;
            const place = this._windowPlace(entry);
            const step = planUnminimize({
                overviewInTheWay: this._overviewInTheWay(),
                switchInProgress: this._workspaceSwitchRunning(),
                onAllWorkspaces: place.onAll,
                windowWorkspace: place.index,
                activeWorkspace: this._activeWorkspaceIndex(),
                workspaceRequested: !!entry._workspaceRequested,
            });
            if (step.leaveOverview)
                this._leaveOverview();
            if (step.activateWorkspace) {
                entry._workspaceRequested = true;
                this._activateWindowWorkspace(entry);
            }
            if (!step.play)
                continue;
            entry._restoreWait = false;
            this._restore(entry);
        }
    }

    _requestRestore(entry) {
        if (!entry || entry.state === State.RESTORING || entry._restoreWait)
            return;
        entry._restoreWait = true;
        entry._workspaceRequested = false;
        this.tickRestoreWaits();
        this._dock?.ensureClock?.();
    }

    _overviewInTheWay() {
        const overview = Main.overview;
        if (!overview || overview.isDummy)
            return false;
        // The app grid is an overview state, so this covers both.
        return !!(overview.visible || overview.animationInProgress || overview.visibleTarget);
    }

    _leaveOverview() {
        try {
            if (Main.overview?.visibleTarget)
                Main.overview.hide();
        } catch {
            // ignore
        }
    }

    _workspaceSwitchRunning() {
        const wm = Main.wm;
        if (!wm)
            return false;
        // Shell sets this around the workspace slide and clears it when
        // the slide's completion callback runs.
        if (wm._switchInProgress)
            return true;
        return !!wm._workspaceAnimation?._switchData?.inProgress;
    }

    _activeWorkspaceIndex() {
        try {
            return global.workspace_manager.get_active_workspace_index();
        } catch {
            return null;
        }
    }

    _windowPlace(entry) {
        const win = entry?.metaWindow;
        if (!win)
            return {onAll: false, index: null};
        try {
            if (win.is_on_all_workspaces?.())
                return {onAll: true, index: null};
            const ws = win.get_workspace?.();
            if (!ws || typeof ws.index !== 'function')
                return {onAll: false, index: null};
            return {onAll: false, index: ws.index()};
        } catch {
            return {onAll: false, index: null};
        }
    }

    _activateWindowWorkspace(entry) {
        try {
            const ws = entry.metaWindow?.get_workspace?.();
            ws?.activate(global.get_current_time());
        } catch {
            // ignore
        }
    }

    _restore(entry) {
        if (entry.state === State.RESTORING)
            return;
        // A parked window can use a newly selected restore preset. If a
        // flight is interrupted, retrace its current shape without a jump.
        if (entry.p === 1) {
            entry.animation = windowAnimation(this._getSettings(), true);
            entry.proxy.setAnimation(entry.animation);
        }
        entry._restoreWait = false;
        entry.state = State.RESTORING;

        // Bring the real window back now (focus, stacking). Our unminimize
        // hook sees RESTORING and leaves it alone. The real actor is kept
        // transparent until the proxy has arrived on top of it.
        try {
            if (entry.metaWindow.minimized)
                entry.metaWindow.unminimize();
        } catch {
            // ignore
        }
        this._hideRealActor(entry);

        // Destination may have changed while docked (monitor changes etc.).
        // Invisible at p=1; makes p=0 land exactly on the real actor.
        entry.proxy?.placeAtWindow();

        this._animateTo(entry, 0);
    }

    /**
     * Unminimize signal from the shell (we or someone else triggered it).
     */
    onUnminimize(windowActor) {
        const metaWindow = windowActor?.meta_window;
        if (!metaWindow)
            return;
        const entry = this._entries.get(metaWindow.get_stable_sequence());
        if (!entry || entry.state === State.RESTORING || entry._restoreWait)
            return;

        if (Main.overview.visible) {
            // Overview has its own transition; don't fight it.
            this._teardown(entry, {clearSlot: true});
            return;
        }
        this._restore(entry);
    }

    // ---- internals --------------------------------------------------------

    _computeThumb(metaWindow, iconSize) {
        let fw = 4;
        let fh = 3;
        try {
            const frame = metaWindow.get_frame_rect();
            fw = Math.max(1, frame.width);
            fh = Math.max(1, frame.height);
        } catch {
            // keep default aspect
        }
        const maxW = iconSize * 1.8;
        const maxH = iconSize;
        const s = Math.min(maxW / fw, maxH / fh);
        const thumbW = fw * s;
        const thumbH = fh * s;
        const slotW = Math.max(thumbW, iconSize * 0.6);
        return {
            slotW,
            fracW: thumbW / slotW,
            fracH: thumbH / iconSize,
        };
    }

    /** Thumbnail rect derived from the live slot. Null if that slot is gone. */
    _thumbRect(entry) {
        const bin = this._dock.slotRectForKey(entry.key);
        if (!bin)
            return null;
        return insetRect(bin, entry.thumb.fracW, entry.thumb.fracH);
    }

    _noteHardware(text) {
        try {
            const settings = this._dock.manager?.settings;
            if (!settings || settings.getString('genie-hardware-status') === text)
                return;
            settings.setString('genie-hardware-status', text);
        } catch (e) {
            console.error('GnomeX Dock: hardware status', e);
        }
    }

    _slotOpen(p) {
        return clamp01(p / SLOT_OPEN_PROGRESS);
    }

    _apply(entry) {
        if (!entry.proxy || entry.proxy.destroyed)
            return;
        // Slot first (allocation request), then proxy (reads live rect at paint).
        this._dock.setSlotState(entry.key, this._slotOpen(entry.p), entry.thumb.slotW);
        entry.proxy.setProgress(entry.p);
        this._publishSpline();
    }

    _animateTo(entry, target) {
        this._ensureMotion(entry);
        entry.motion.setSpeed(1000 / this._durationMs(entry));
        // Reverse even if the preceding command hasn't advanced a frame.
        // Otherwise the old restore target can unfreeze a re-minimized source.
        entry.motion.setTarget(target);
        if (entry.motion.settled) {
            entry.p = target;
            this._apply(entry);
            this._arrived(entry);
            return;
        }
        this._dock.ensureClock();
    }

    _durationMs(entry) {
        const cfg = this._getSettings();
        if (cfg.debugMode && cfg.debugSlowmo)
            return 6000;
        return Math.max(16, entry.animation?.duration ?? cfg.genieDuration);
    }

    /** Apply the current duration to flights already in motion. */
    syncDebug() {
        for (const entry of this._entries.values())
            entry.motion?.setSpeed?.(1000 / this._durationMs(entry));
        this._publishSpline();
    }

    _publishSpline() {
        const cfg = this._getSettings();
        if (!cfg.debugMode || !cfg.debugSpline) {
            this._dock?.showDebugSpline?.(null);
            return;
        }
        const paths = [];
        for (const entry of this._entries.values()) {
            if (entry.state !== State.MINIMIZING || !(entry.p < 1))
                continue;
            const drawn = entry.proxy?.debugSpline?.();
            const list = Array.isArray(drawn) ? drawn : [drawn];
            for (const path of list) {
                if (path?.points?.length)
                    paths.push(path);
            }
        }
        this._dock?.showDebugSpline?.(paths);
    }

    _ensureMotion(entry, value = 0) {
        if (entry.motion)
            return;
        const durationMs = this._durationMs(entry);
        entry.motion = this._dock.trackLinear(
            `genie-${entry.seq}`,
            1000 / durationMs,
            value);
        entry._motionUnsub = entry.motion.subscribe((value, settled) => {
            entry.p = value;
            this._apply(entry);
            if (settled)
                this._arrived(entry);
        });
    }

    _watchActorContent(entry) {
        const actor = entry?.windowActor;
        if (!actor || entry.damagedId)
            return;
        const refresh = () => {
            if (entry.state !== State.DOCKED)
                return;
            entry.proxy?.rebind();
        };
        try {
            entry.damagedId = actor.connect('damaged', refresh);
        } catch {
            entry.damagedId = 0;
        }
        try {
            entry.firstFrameId = actor.connect('first-frame', refresh);
        } catch {
            entry.firstFrameId = 0;
        }
        try {
            entry.suspendId = entry.metaWindow?.connect('notify::suspend-state', refresh) ?? 0;
        } catch {
            entry.suspendId = 0;
        }
    }

    rebindSettled() {
        for (const entry of this._entries.values()) {
            if (entry.state === State.DOCKED)
                entry.proxy?.rebind();
        }
    }

    redrawSettled() {
        for (const entry of this._entries.values()) {
            if (entry.state === State.DOCKED)
                entry.proxy?.redraw();
        }
    }

    _stopTimeline(entry) {
        entry._motionUnsub?.();
        entry._motionUnsub = null;
        if (entry.motion) {
            this._dock.releaseLinear(entry.motion);
            entry.motion = null;
        }
    }

    _arrived(entry) {
        if (entry.p >= 1) {
            entry.state = State.DOCKED;
            this._publishSpline();
        } else if (entry.p <= 0) {
            this._finishRestore(entry);
        }
    }

    _finishRestore(entry) {
        // Proxy is pixel-identical to the real actor here; swap is invisible.
        releaseWindowUpdates(entry.windowActor);
        this._showRealActor(entry);
        try {
            entry.metaWindow.activate(global.get_current_time());
        } catch {
            // ignore
        }
        this._teardown(entry, {clearSlot: true});
    }

    _hideRealActor(entry) {
        if (entry.hiddenRealActor || !entry.windowActor)
            return;
        entry.hiddenRealActor = true;
        try {
            hideWindowActor(entry.windowActor);
        } catch (e) {
            console.error('GnomeX Dock: could not hide window actor', e);
        }
    }

    _showRealActor(entry) {
        if (!entry.windowActor)
            return;
        entry.hiddenRealActor = false;
        try {
            showWindowActor(entry.windowActor);
        } catch (e) {
            console.error('GnomeX Dock: could not show window actor', e);
        }
    }

    _teardown(entry, {clearSlot}) {
        entry._restoreWait = false;
        this._stopTimeline(entry);
        releaseWindowUpdates(entry.windowActor);

        if (entry.unmanagedId && entry.metaWindow) {
            try {
                entry.metaWindow.disconnect(entry.unmanagedId);
            } catch {
                // ignore
            }
            entry.unmanagedId = 0;
        }
        if (entry.damagedId && entry.windowActor) {
            try {
                entry.windowActor.disconnect(entry.damagedId);
            } catch {
                // ignore
            }
            entry.damagedId = 0;
        }
        if (entry.firstFrameId && entry.windowActor) {
            try {
                entry.windowActor.disconnect(entry.firstFrameId);
            } catch {
                // ignore
            }
            entry.firstFrameId = 0;
        }
        if (entry.suspendId && entry.metaWindow) {
            try {
                entry.metaWindow.disconnect(entry.suspendId);
            } catch {
                // ignore
            }
            entry.suspendId = 0;
        }

        if (entry.hiddenRealActor)
            this._showRealActor(entry);

        entry.proxy?.destroy();
        entry.proxy = null;

        this._entries.delete(entry.seq);
        if (this._byKey.get(entry.key) === entry)
            this._byKey.delete(entry.key);

        this._dock?.noteWindowUndocked?.(entry.key);
        if (clearSlot)
            this._dock?.clearSlot?.(entry.key);
        this._publishSpline();
    }
}
