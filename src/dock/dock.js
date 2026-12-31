/**
 * GnomeX Dock — bottom-monitor dock actor and orchestration.
 *
 * Actor tree:
 *   actor (chrome). Named dash in the GNOME theme, with _background a
 *   direct child, which is the actor Blur My Shell blurs.
 *   ├── _background   (Mavericks: glass and reflections in one shader)
 *   ├── windowLayer
 *   └── iconBox
 *
 * Helpers, all advanced from _onFrame / applyScene here:
 *   dockDrag.js   drag gap; the carried picture is scene.apply / scene.snap
 *   dockInput.js  clicks, scroll, menus, tooltips, launch feedback
 *   dockItems.js  visible items, icons, badges, running watches
 *   dockDebug.js  debug-mode frame readout
 */

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {ItemModel, ItemKind, resolveApp} from '../items.js';
import {changesDockLayout} from '../appearance.js';
import {ANIMATION_SETTINGS} from '../animationPresets.js';
import {FOLDER_KEYS} from '../folderIcons.js';
import {DockItemActor} from './dockItem.js';
import {Magnifier} from './magnifier.js';
import {DockedWindowManager} from './windows/dockedWindow.js';
import {VisibilityController} from './visibility/visibility.js';
import {DockDrag} from './drag/dockDrag.js';
import {DockInput} from './input/dockInput.js';
import {DockDebug} from './dockDebug.js';
import {
    slotKeyForItem,
    interestingWindows,
    visibleItems,
    populateIcon,
    updateItemBadges,
    RunningWatch,
} from './dockItems.js';
import {WindowSlotRegistry, PLACEMENT_MODE} from './windows/windowSlotRegistry.js';
import {createScene} from '../../engine/index.js';
import {createDockLayout} from './layout/dockLayout.js';
import {cornerScaleFor, REFLOW_SPRING} from './layout/feel.js';
import {PADDING_X as DOCK_PADDING_X, PADDING_Y as DOCK_PADDING_Y} from './layout/strip.js';
import {applyActorBox} from '../../engine/adapters/actorBox.js';
import {attachFrameClock} from '../../engine/adapters/frameClock.js';
import {slotPresentation, backgroundPresentation} from './layout/present.js';
import {
    applyPose,
    applySlide,
    applyRotation,
    placeActor,
    restoreIcon,
} from '../../engine/adapters/slotActor.js';
import {DockTheme} from './theme.js';

const URGENT_SHOW_MS = 3000;

export class Dock {
    /**
     * @param {object} opts
     * @param {import('../settings.js').Settings} opts.settings
     * @param {object} opts.extension
     * @param {import('../dockManager.js').DockManager} [opts.manager]
     * @param {import('../items.js').ItemModel} [opts.model]
     * @param {number} [opts.monitorIndex]
     * @param {boolean} [opts.isMain]
     */
    constructor({settings, extension, manager = null, model = null, monitorIndex = -1, isMain = true}) {
        this._settings = settings;
        this._extension = extension;
        this.manager = manager;
        this._cfg = settings.snapshot();
        this.monitorIndex = monitorIndex >= 0
            ? monitorIndex
            : Main.layoutManager.primaryIndex;
        this.isMain = isMain;
        this._itemActors = [];
        this._actorsByKey = new Map();
        this._ownsModel = !model;

        this.uiGroup = Main.uiGroup;

        this.actor = new St.Widget({
            name: 'gnomex-dock',
            style_class: 'gnomex-dock',
            reactive: true,
            track_hover: true,
            layout_manager: new Clutter.BinLayout(),
        });

        // Direct child of the dock. Blur My Shell inserts its blur
        // immediately below this widget, so a wrapper in between drops it.
        this._background = new St.Widget({
            x_expand: false,
            y_expand: false,
        });
        this.actor.add_child(this._background);

        this.windowLayer = new Clutter.Actor({
            name: 'gnomex-dock-windows',
            layout_manager: new Clutter.FixedLayout(),
            reactive: false,
            x_expand: true,
            y_expand: true,
        });
        this.actor.add_child(this.windowLayer);

        this.iconBox = new St.BoxLayout({
            style_class: 'gnomex-dock-icons',
            reactive: true,
            track_hover: true,
            x_align: Clutter.ActorAlign.CENTER,
            // START + top padding keeps icons on the shelf apron (not vertically
            // centered into the Mavericks floor band).
            y_align: Clutter.ActorAlign.START,
            x_expand: true,
            y_expand: true,
        });
        this.actor.add_child(this.iconBox);

        // Show-apps toggle for overview integration
        this.showAppsButton = new St.Button({
            style_class: 'show-apps',
            toggle_mode: true,
            visible: false,
        });

        const affectsStruts = !!this._cfg.dockFixed;
        Main.layoutManager.addChrome(this.actor, {
            affectsStruts,
            trackFullscreen: true,
        });

        this._drag = new DockDrag(this, actor => this._input.openDropStack(actor));

        // Stage-level band. It is not a child of the dock, so the rest-size
        // allocation does not clip the magnified height.
        this._capture = new St.Widget({
            name: 'gnomex-dock-capture',
            reactive: true,
            track_hover: true,
        });
        this.uiGroup.add_child(this._capture);
        this.uiGroup.set_child_above_sibling(this._capture, this.actor);
        this._drag.setDropDelegate(this._capture);
        this._pointerInside = false;

        // Reflect the same back-to-front layers the dock paints, never the
        // background itself or a second set of individual window proxies.
        this._overviewAdjustment = Main.overview._overview?.controls?._stateAdjustment;
        this._theme = new DockTheme(this.actor, this._background, [this.windowLayer, this.iconBox]);
        this._theme.apply(this._cfg);

        this.model = model ?? new ItemModel(settings);
        this._windowSlots = new WindowSlotRegistry({
            getModel: () => this.model,
            getPlacementMode: () => PLACEMENT_MODE.BESIDE_APP,
        });
        this._initScene();

        this.magnifier = new Magnifier({
            dock: this,
            getSettings: () => this._cfg,
        });
        this.dockedWindows = new DockedWindowManager({
            dock: this,
            getSettings: () => this._cfg,
        });
        this._clockRunning = false;
        this._debug = new DockDebug({
            getCfg: () => this._cfg,
            getMonitor: () => this._monitor(),
        });

        this.visibility = new VisibilityController({
            dock: this,
            settings,
            getCfg: () => this._cfg,
        });

        this._input = new DockInput(this);

        /** @type {Map<string, {motion: object, target: object, to: number}>} */
        this._presenceMotions = new Map();
        /** Keys shrinking out; kept in the row until width reaches 0. */
        this._removingKeys = new Set();
        this._itemsReady = false;
        // Watchers can sync synchronously on construct — sets above must exist first.
        this._unsubModel = this.model.onChanged(() => this._rebuildItems());
        this._running = new RunningWatch(() => this._onRunningChanged());
        this._rebuildItems();
        this.positionDock();

        this._signalIds = [];
        this._connect(this.actor, 'notify::hover', () => this.syncPointerTarget());
        this._connect(this._capture, 'notify::hover', () => this.syncPointerTarget());
        this._connect(this.actor, 'motion-event', () => this.requestPointerSample());
        this._connect(this._capture, 'motion-event', () => this.requestPointerSample());
        const onScroll = (_a, event) => this._input?.onDockScroll(event) ?? Clutter.EVENT_PROPAGATE;
        this._connect(this._capture, 'scroll-event', onScroll);
        this._connect(this._capture, 'button-press-event', (_actor, event) => {
            this._input?.onBackgroundPress(event);
            return Clutter.EVENT_STOP;
        });
        this._connect(this.actor, 'button-press-event', (_actor, event) =>
            this._input?.onBackgroundPress(event) ?? Clutter.EVENT_PROPAGATE);
        this._connect(this.actor, 'scroll-event', onScroll);
        this._connect(Main.layoutManager, 'monitors-changed', () => this.positionDock());
        this._connect(global.display, 'workareas-changed', () => this.positionDock());
        if (this._overviewAdjustment) {
            // Shell drives this value for timed transitions, gestures and
            // cancellations alike. Don't start a second animation or clock.
            this._connect(this._overviewAdjustment, 'notify::value', () => {
                if (this._theme.metrics)
                    this._syncTheme(this._dockLayout.allocationRect(), this._dockLayout.backgroundWorld());
            });
        }

        // Overview: stay visible (overview integration owns stock dash)
        this._connect(Main.overview, 'showing', () => {
            this.visibility?.setIgnoreHover?.(true);
            this.visibility?.requestShow?.(0);
        });
        this._connect(Main.overview, 'hiding', () => {
            this.visibility?.setIgnoreHover?.(false);
            this.visibility?.update?.();
            this.showAppsButton.checked = false;
        });

        this._settingsId = this._settings.connectAny((_s, key) => {
            if (key === 'genie-hardware-status')
                return;
            this.onSettingsChanged(key);
        });

        this._drag.setDropDelegate(this.iconBox);

        this._connect(this.showAppsButton, 'notify::checked', () => {
            this._onShowAppsToggled();
        });
        this._debug.sync(false);
    }

    get settings() {
        return this._settings;
    }

    /** Current settings snapshot. Read-only for helpers. */
    get config() {
        return this._cfg;
    }

    get extension() {
        return this._extension;
    }

    /** Slot actors in visible order. Do not mutate. */
    get itemActors() {
        return this._itemActors;
    }

    /** Engine dock layout (slot geometry, magnification, slide). */
    get layout() {
        return this._dockLayout;
    }

    get scene() {
        return this._scene;
    }

    get drag() {
        return this._drag;
    }

    get captureActor() {
        return this._capture;
    }

    onSettingsChanged(key = null) {
        // Positions are read on open. Saving a drop must not rebuild the dock
        // or interrupt the modal gesture that made the edit.
        if (key === 'folder-cloud-layouts')
            return;
        const previous = this._cfg;
        this._cfg = this._settings.snapshot();
        if (ANIMATION_SETTINGS.includes(key))
            return;
        if (FOLDER_KEYS.includes(key)) {
            for (const actor of this._itemActors)
                actor.folderPreview?.sync();
            if (this._folderOpen)
                this.setFolderOpenMagnify(true);
            return;
        }
        this._theme.apply(this._cfg);
        if (previous.iconSize !== this._cfg.iconSize)
            this.dockedWindows.resizeThumbnails(this._cfg.iconSize);
        else if (key === 'custom-themes' || key === 'active-custom-theme' || key === 'theme') {
            const indicatorsChanged = previous.runningIndicator !== this._cfg.runningIndicator;
            if (indicatorsChanged)
                this._refreshRunningIndicators();
            if (changesDockLayout(previous, this._cfg)) {
                this.positionDock();
            } else {
                // setMaterial updates only changed shader uniforms. Leave the
                // scene and its input actors alone for color/highlight edits.
                const {reach, overviewReach} = this._cfg.appearance;
                if (reach !== previous.appearance.reach || overviewReach !== previous.appearance.overviewReach)
                    this._syncTheme(this._dockLayout.allocationRect(), this._dockLayout.backgroundWorld());
                if (indicatorsChanged)
                    this._placeRunningIndicators();
            }
            return;
        }
        for (const a of this._itemActors) {
            a.setSizes(this._cfg.iconSize, this._cfg.maxZoom);
            a.folderPreview?.sync();
        }
        this.positionDock();
        this.magnifier.update();
        this.visibility?.update?.();
        this._rebuildItems();
        this.dockedWindows?.syncDebug?.();
        this._debug?.sync(this._clockRunning);
    }

    _connect(obj, signal, cb) {
        const id = obj.connect(signal, cb);
        this._signalIds.push([obj, id]);
    }

    destroy() {
        // A dying dock must not rebuild: docked-window teardown below edits the model.
        this._unsubModel?.();
        this._unsubModel = null;
        if (this._settingsId) {
            this._settings.disconnect(this._settingsId);
            this._settingsId = 0;
        }
        this._debug?.destroy();
        this._debug = null;
        this._drag?.destroy();
        this._input?.destroy();
        this._input = null;
        this.visibility?.destroy?.();
        this.visibility = null;

        try {
            this.dockedWindows?.destroy();
        } catch {
            // ignore
        }
        this.dockedWindows = null;
        this.magnifier?.destroy();
        this.magnifier = null;
        this._running?.destroy();
        this._running = null;
        for (const key of [...(this._presenceMotions?.keys?.() ?? [])])
            this._stopPresenceAnimation(key, {snap: true});
        this._presenceMotions = null;
        this._removingKeys = null;
        for (const [appId, watch] of this._launchWatches ?? []) {
            try {
                watch.app.disconnect(watch.sid);
            } catch {
                // already gone
            }
            if (watch.tid)
                GLib.source_remove(watch.tid);
            void appId;
        }
        this._launchWatches = null;

        // Before any actor is destroyed: disconnecting from a disposed actor is a GJS critical.
        for (const [obj, id] of this._signalIds) {
            try {
                obj.disconnect(id);
            } catch {
                // ignore
            }
        }
        this._signalIds = [];

        this._theme.destroy();
        this._windowSlots = null;
        this._capture?.destroy();
        this._capture = null;
        if (this._ownsModel)
            this.model?.destroy();
        this.model = null;

        try {
            this._clock?.destroy();
        } catch (e) {
            console.error('GnomeX Dock: frame clock destroy failed', e);
        }
        this._clock = null;
        try {
            this._scene?.dispose();
        } catch (e) {
            console.error('GnomeX Dock: scene dispose failed', e);
        }
        this._scene = null;
        this._dockLayout = null;
        this._drag = null;

        if (this.actor) {
            Main.layoutManager.removeChrome(this.actor);
            this.actor.destroy();
            this.actor = null;
        }
        this.windowLayer = null;
    }

    _monitor() {
        return Main.layoutManager.monitors[this.monitorIndex] ??
            Main.layoutManager.primaryMonitor;
    }

    // —— engine scene and frame clock ———————————————————————

    _initScene() {
        this._scene = createScene();
        this._dockLayout = createDockLayout(this._scene, {
            iconSize: this._cfg.iconSize,
            spacing: this._cfg.iconSpacing,
        });
        this._magnifyHover = false;
        this._magnifyPaused = false;
        this._folderOpen = false;
        this._pointerPending = false;
        this._clockHold = 0;
        this._cloneNudge = 0;
        this._clock = attachFrameClock({
            Clutter,
            actor: this.actor,
            onFrame: (dt, rawDt) => this._onFrame(dt, rawDt),
            needed: () => this._clockNeeded(),
        });
    }

    _clockNeeded() {
        return !!this._scene?.needsFrame ||
            this._pointerPending ||
            this._clockHold > 0 ||
            this._cloneNudge > 0 ||
            !!this._drag?.needsFrame ||
            !!this.dockedWindows?.hasPendingRestore?.();
    }

    /**
     * Minimized windows only upload a picture while a clone is mapped.
     * After resume that upload lands late, so keep painting the clones
     * until it does. Do not detach the clone; that suspends the window.
     */
    nudgeDockedClones(frames = 300) {
        this._cloneNudge = Math.max(this._cloneNudge || 0, frames | 0);
        this.ensureClock();
    }

    ensureClock() {
        if (this._clockNeeded())
            this._clock?.ensure();
    }

    // The hit actors and gaps cover the whole magnified row. Coalesce their
    // motion into the next scene step; a stationary pointer needs no timeline.
    requestPointerSample() {
        if (!this._magnifyPaused && !this._folderCollapses() && !this._pointerPending) {
            this._pointerPending = true;
            this.ensureClock();
        }
        return Clutter.EVENT_PROPAGATE;
    }

    /** Collapse keeps the envelope at rest for the whole open folder. */
    _folderCollapses() {
        return this._folderOpen && this._cfg.folderOpenMagnify !== 'hold';
    }

    setMagnifyHover(hovered) {
        if (this._folderCollapses())
            hovered = false;
        this._magnifyHover = hovered;
        this._dockLayout?.setEnvelopeTarget(hovered ? 1 : 0);
        if (hovered && !this._magnifyPaused)
            this.magnifier?.sample();
        this.ensureClock();
    }

    setMagnifyPaused(paused) {
        this._magnifyPaused = paused;
        this._dockLayout?.setEnvelopePaused(paused);
        if (!paused)
            this.requestPointerSample();
    }

    /**
     * While a folder/stack is open: `hold` freezes the current zoom;
     * `collapse` drops magnification to rest and ignores hover and icon drags
     * until the folder closes.
     */
    setFolderOpenMagnify(open) {
        this._folderOpen = !!open;
        if (!open) {
            this.setMagnifyPaused(false);
            this.syncPointerTarget();
            return;
        }
        if (this._cfg.folderOpenMagnify === 'hold') {
            this.setMagnifyPaused(true);
            return;
        }
        this.setMagnifyPaused(false);
        this._magnifyHover = false;
        this._dockLayout?.setEnvelopeTarget(0);
        this.ensureClock();
    }

    /** Keep the clock awake for something still on its own ease (the stack fan). */
    setClockHold(hold) {
        this._clockHold = Math.max(0, hold | 0);
        this.ensureClock();
    }

    _onFrame(dt, rawDt) {
        this._clockRunning = true;
        try {
            this._debug?.recordFrame(rawDt ?? dt);
            if (this._cloneNudge > 0) {
                this._cloneNudge--;
                this.dockedWindows?.redrawSettled?.();
            }
            this.dockedWindows?.tickRestoreWaits?.();
            this._drag?.tick();
            this._pointerPending = false;
            if ((this._magnifyHover || this._drag?.wantsMagnify) &&
                !this._magnifyPaused && !this._folderCollapses())
                this.magnifier?.sample();
            this._scene?.step(dt);
            this.applyScene();
            this.syncPointerTarget();
        } finally {
            this._clockRunning = this._clockNeeded();
            this._debug?.sync(this._clockRunning);
        }
    }

    showDebugSpline(paths) {
        this._debug?.showSpline(paths);
    }

    slideTo(to, durationMs, delayMs, onComplete) {
        this._dockLayout?.slideTo({
            to,
            duration: Math.max(0, durationMs || 0) / 1000,
            delay: Math.max(0, delayMs || 0) / 1000,
            onComplete: () => {
                this.applyScene();
                onComplete?.();
            },
        });
        this.applyScene();
        this.ensureClock();
    }

    cancelSlide() {
        this._dockLayout?.cancelSlide();
    }

    trackLinear(id, speed, value = 0) {
        const target = this._scene.signal(value);
        const motion = this._scene.createScalar({
            id,
            motion: 'linear',
            speed,
            value,
            target,
        });
        this.ensureClock();
        return motion;
    }

    releaseLinear(motion) {
        this._scene?.destroyScalar(motion);
    }

    slotFor(id) {
        return this._dockLayout?.slotById(id) ?? null;
    }

    createSlot({id, restWidth, insert = 'right'}) {
        const slot = this._dockLayout.createSlot({id, restWidth, insert});
        this.applyScene();
        return slot;
    }

    /** Publish monitor, icon size and slot order to the layout. */
    positionDock() {
        const monitor = this._monitor();
        if (!monitor || !this.actor || !this._dockLayout)
            return;

        const iconSize = this._cfg.iconSize;
        const spacing = this._cfg.iconSpacing;
        const shelf = this._theme.metrics;
        const paddingX = shelf?.paddingX ?? this._cfg.appearance.paddingX ?? DOCK_PADDING_X;
        const paddingTop = shelf?.paddingTop ?? this._cfg.appearance.paddingY ?? DOCK_PADDING_Y;
        const paddingBottom = shelf?.paddingBottom ?? this._cfg.appearance.paddingY ?? DOCK_PADDING_Y;
        const entries = this._drag.layoutEntries(iconSize);
        this._scene.transaction(() => {
            this._dockLayout.setChrome({
                monitor: {
                    x: monitor.x,
                    y: monitor.y,
                    width: monitor.width,
                    height: monitor.height,
                },
                iconSize,
                spacing,
                paddingX,
                paddingTop,
                paddingBottom,
                footInset: shelf?.footInset ?? 0,
            });
            this._dockLayout.sync(entries);
        });
        this.applyScene();
        // St scales CSS lengths, but the strip and its shader use stage units.
        const cssScale = St.ThemeContext.get_for_stage(global.stage).scaleFactor || 1;
        this.iconBox.set_style(`spacing: ${spacing / cssScale}px; ` +
            `padding: ${paddingTop / cssScale}px ${paddingX / cssScale}px 0;`);
        this.visibility?.update?.();
    }

    /** Write the current scene to every dock actor. The only per-frame actor writer. */
    applyScene() {
        if (!this.actor || !this._dockLayout)
            return;
        const allocation = this._dockLayout.allocationRect();
        applyActorBox(this.actor, allocation);
        const slide = this._dockLayout.slideOffset();
        applySlide(this.actor, slide);
        if (allocation.width > 1 && allocation.height > 1)
            applyActorBox(this._background, {
                x: 0, y: 0, width: allocation.width, height: allocation.height,
            });
        const glass = this._dockLayout.backgroundWorld();
        const background = backgroundPresentation(allocation, glass);
        applyPose(this._background, {...background, pivotX: 0, pivotY: 0.5});
        const dragged = this._drag?.draggedActor;
        for (const actor of this._itemActors) {
            if (actor === dragged)
                continue;
            const id = actor._slotKey;
            if (!id)
                continue;
            const rest = this._dockLayout.restRectFor(id);
            const world = this._dockLayout.worldRectFor(id);
            if (!rest || !world)
                continue;
            const pose = slotPresentation(rest, world, slide);
            applyPose(actor.magnifyActor, {
                ...pose, scaleX: pose.scale, scaleY: pose.scale, pivotX: 0.5, pivotY: 1,
            });
            applyRotation(actor.iconBin, this._dockLayout.wiggleAngleFor(id));
            this._placeCornerIcon(actor, this.slotFor(id));
            if (actor._hit)
                applyActorBox(actor._hit, world);
        }
        this._placeRunningIndicators();
        const band = this._dockLayout.captureRect();
        if (this._capture && band)
            applyActorBox(this._capture, band);
        this._syncTheme(allocation, glass);
        this._input?.applyFolderStack();
        this._input?.placeTooltip();
        this._drag?.applyFlight();
        this.dockedWindows?.syncAll();
    }

    _syncTheme(allocation, glass) {
        this._theme.sync(allocation, glass, this._monitor()?.height ?? 0,
            this._overviewAdjustment?.value ?? 0);
    }

    /** Pointer is inside the magnified band, including the gaps between icons. */
    pointerInside() {
        if (this._drag?.draggedActor)
            return true;
        const [x, y] = global.get_pointer();
        return !!this._dockLayout?.pointerInside(x, y);
    }

    syncPointerTarget() {
        const inside = this.pointerInside();
        if (inside === this._pointerInside)
            return;
        this._pointerInside = inside;
        this.magnifier?.setHovered(inside && !this._folderCollapses());
        this.visibility?.update?.();
    }

    // —— items ——————————————————————————————————————————————

    interestingWindows(app) {
        return interestingWindows(app, this._cfg, this.monitorIndex);
    }

    _appHasInterestingWindows(appId) {
        // A docked thumbnail must keep its slot even if isolation briefly
        // hides every window (otherwise the clone is orphaned on screen).
        if (this.dockedWindows?.hasKey?.(`app:${appId}`))
            return true;
        const app = resolveApp(appId);
        return !!app && this.interestingWindows(app).length > 0;
    }

    /**
     * Create the minimize destination as soon as an app is launched.
     * Marks the slot `_launching` so it stays visible through the STARTING
     * race (ArtCraft / other apps that are slow to join get_running()).
     */
    ensureRunningAppSlot(appId) {
        if (!appId || !this.model)
            return null;
        const app = resolveApp(appId);
        const id = app?.get_id?.() ?? appId;
        const idx = this.model.ensureAppSlot(id, {launching: true});
        if (idx < 0)
            return null;
        this._watchLaunchState(app ?? resolveApp(id), id);
        return `app:${id}`;
    }

    /**
     * Record that activate() has run. The launch watch ignores STOPPED until
     * this point, because ensureRunningAppSlot happens first.
     */
    noteLaunchActivated(appId) {
        const watch = this._launchWatches?.get(appId);
        if (!watch)
            return;
        watch.activated = true;
        const state = watch.app.get_state?.();
        if (state === Shell.AppState.STARTING)
            watch.sawStarting = true;
        else if (state === Shell.AppState.RUNNING)
            this._clearLaunchWatch(appId);
    }

    _clearLaunchWatch(appId) {
        const watch = this._launchWatches?.get(appId);
        if (!watch)
            return;
        this._launchWatches.delete(appId);
        try {
            watch.app.disconnect(watch.sid);
        } catch {
            // already gone
        }
        if (watch.tid)
            GLib.source_remove(watch.tid);
        const item = this.model?.items?.find(
            i => i.kind === ItemKind.APP && i.id === appId);
        if (item?._launching) {
            item._launching = false;
            this.model?.syncRunning?.(this._launchingIds());
        }
    }

    /**
     * Clear `_launching` after Shell has entered STARTING and then left it
     * (RUNNING, or STOPPED on a failed launch). Do not clear on the initial
     * STOPPED state — ensureRunningAppSlot runs before activate().
     */
    _watchLaunchState(app, appId) {
        this._launchWatches ??= new Map();
        if (!app || this._launchWatches.has(appId))
            return;
        const watch = {
            app,
            sid: 0,
            tid: 0,
            activated: false,
            sawStarting: app.get_state?.() === Shell.AppState.STARTING,
        };
        try {
            watch.sid = app.connect('notify::state', () => {
                const current = this._launchWatches?.get(appId);
                if (!current)
                    return;
                const state = app.get_state?.();
                if (state === Shell.AppState.STARTING) {
                    current.sawStarting = true;
                    return;
                }
                if (state === Shell.AppState.RUNNING || current.sawStarting)
                    this._clearLaunchWatch(appId);
            });
        } catch {
            return;
        }
        // A short-lived process can return to STOPPED without a STARTING
        // notify. Do not treat the pre-activate STOPPED as a finished launch.
        watch.tid = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 700, () => {
            const current = this._launchWatches?.get(appId);
            if (current)
                current.tid = 0;
            const state = app.get_state?.();
            if (state !== Shell.AppState.STARTING && state !== Shell.AppState.RUNNING)
                this._clearLaunchWatch(appId);
            return GLib.SOURCE_REMOVE;
        });
        this._launchWatches.set(appId, watch);
        if (app.get_state?.() === Shell.AppState.RUNNING)
            this._clearLaunchWatch(appId);
    }

    _launchingIds() {
        const ids = new Set();
        for (const item of this.model?.items ?? []) {
            if (item.kind === ItemKind.APP && item._launching)
                ids.add(item.id);
        }
        return [...ids];
    }

    _onRunningChanged() {
        // Window create often beats app-state-changed. Resync from both
        // get_running() and WindowTracker so odd WM-class apps still appear.
        if (this.isMain) {
            this.model?.syncRunning?.(this._launchingIds());
            for (const id of this._launchingIds()) {
                if (!this._appHasInterestingWindows(id))
                    continue;
                const item = this.model?.items?.find(
                    i => i.kind === ItemKind.APP && i.id === id);
                if (item)
                    item._launching = false;
            }
            if (this._syncExtraWindowSlots())
                return;
        }
        this._rebuildItems();
    }

    /**
     * One dedicated `win:` slot per extra window so minimize already has a
     * landing place. The first / app-docked window keeps the app icon.
     * Owned by WindowSlotRegistry — Dock only gathers the running snapshot.
     * @returns {boolean} true when the shared model notified (rebuild follows)
     */
    _syncExtraWindowSlots() {
        if (!this.model || !this._cfg.showRunning || !this._windowSlots)
            return false;
        return this._windowSlots.reconcile(this._runningWindowSnapshot());
    }

    /** @returns {{appId: string, seqs: number[]}[]} */
    _runningWindowSnapshot() {
        let running = [];
        try {
            running = Shell.AppSystem.get_default().get_running() ?? [];
        } catch {
            running = [];
        }
        const apps = [];
        for (const app of running) {
            const appId = app.get_id?.();
            if (!appId || this._cfg.runningAppsExclusions?.includes(appId))
                continue;
            const wins = app.get_windows?.()?.filter(w => w && !w.skip_taskbar) ?? [];
            apps.push({
                appId,
                seqs: wins.map(w => w.get_stable_sequence()),
            });
        }
        return apps;
    }

    _windowSlotVisible(seq, appId) {
        if (this.dockedWindows?.hasKey?.(`win:${seq}`))
            return true;
        if (!appId)
            return false;
        const app = resolveApp(appId);
        if (!app)
            return false;
        return this.interestingWindows(app).some(w => w.get_stable_sequence() === seq);
    }

    _rebuildItems() {
        if (!this._removingKeys || !this._actorsByKey || !this.iconBox)
            return;
        const items = visibleItems(
            this.model.items,
            this._cfg,
            id => this._appHasInterestingWindows(id),
            (seq, appId) => this._windowSlotVisible(seq, appId));
        const actors = [];
        const retained = new Set();
        const previousKeys = new Set(this._actorsByKey.keys());
        const seenKeys = new Set();
        const animatePresence = this._itemsReady;
        const toOpen = [];
        const toClose = [];

        const takeActor = (item, index, key) => {
            let actor = key ? this._actorsByKey.get(key) : null;
            if (actor && retained.has(actor))
                return actor;
            if (actor) {
                retained.add(actor);
                actor._item = item;
                actor._index = index;
                actor.setSizes(this._cfg.iconSize, this._cfg.maxZoom);
                return actor;
            }
            actor = this._createItemActor(item, index);
            actor._slotKey = key;
            if (animatePresence && key && !previousKeys.has(key))
                actor.setInsertProgress(0);
            retained.add(actor);
            return actor;
        };

        items.forEach((item, index) => {
            const key = slotKeyForItem(item);
            if (key)
                seenKeys.add(key);
            const actor = takeActor(item, index, key);
            actors.push({actor, item, key});
        });

        // Keep any docked thumbnail whose model row was filtered out (isolation
        // flicker, folder sync). Destroying it orphans the clone on screen.
        for (const key of previousKeys) {
            if (seenKeys.has(key) || !this.dockedWindows?.hasKey?.(key))
                continue;
            const item = this._actorsByKey.get(key)?._item ??
                this.model.items.find(i => slotKeyForItem(i) === key);
            if (!item)
                continue;
            seenKeys.add(key);
            this._removingKeys.delete(key);
            const actor = takeActor(item, actors.length, key);
            actors.push({actor, item, key});
        }

        // Shrink departing slots in place. Appending them while their rest-x
        // springs are still near the left edge reverses the magnification
        // bounds and can give the background a negative width.
        const previous = this._itemActors;
        for (const [index, actor] of previous.entries()) {
            const key = actor._slotKey;
            if (!key || seenKeys.has(key) || retained.has(actor))
                continue;
            if (!animatePresence) {
                this._stopPresenceAnimation(key, {snap: true});
                continue;
            }
            seenKeys.add(key);
            retained.add(actor);
            this._removingKeys.add(key);
            actors.splice(index, 0, {actor, item: actor._item, key, removing: true});
            toClose.push(key);
        }

        // Dismissing a folder on destroy can synchronously apply the scene
        // through visibility. Never present a half-destroyed actor. Retained
        // tiles must stay parented even on a rename inside the native dialog.
        this._itemActors = [];
        this._actorsByKey.clear();
        for (const actor of previous) {
            if (!retained.has(actor)) {
                this._stopPresenceAnimation(actor._slotKey, {snap: true});
                actor.destroy();
            }
        }

        for (const entry of actors) {
            const index = this._itemActors.length;
            if (!entry.actor.get_parent())
                this.iconBox.insert_child_at_index(entry.actor, index);
            else if (this.iconBox.get_child_at_index(index) !== entry.actor)
                this.iconBox.set_child_at_index(entry.actor, index);
            this._itemActors.push(entry.actor);
            if (entry.key) {
                this._actorsByKey.set(entry.key, entry.actor);
                const state = this.dockedWindows?.slotStateFor(entry.key);
                if (state)
                    entry.actor.setDockState(state.q, state.slotW);
                if (!entry.removing && animatePresence) {
                    if (this._removingKeys.has(entry.key)) {
                        // Came back while shrinking — reverse to open.
                        this._removingKeys.delete(entry.key);
                        toOpen.push(entry.key);
                    } else if (entry.actor.insertProgress < 1 &&
                        !previousKeys.has(entry.key)) {
                        toOpen.push(entry.key);
                    }
                }
            }
            if (!entry.removing)
                this._updateItemBadges(entry.actor, entry.item);
        }

        this.positionDock();
        this._watchDockApps();
        this._refreshRunningIndicators();
        this.syncPointerTarget();
        if (this._pointerInside)
            this.magnifier.update();
        else
            this.dockedWindows?.syncAll();

        this._itemsReady = true;
        for (const key of toOpen)
            this._animateSlotPresence(key, 1);
        for (const key of toClose)
            this._animateSlotPresence(key, 0);
    }

    _createItemActor(item, index) {
        const actor = new DockItemActor({
            iconSize: this._cfg.iconSize,
            maxZoom: this._cfg.maxZoom,
        });
        actor._item = item;
        actor._index = index;
        populateIcon(actor, item, this._cfg, app => this.interestingWindows(app).length, this);
        actor.setSizes(this._cfg.iconSize, this._cfg.maxZoom);
        this._input.attachSlot(actor, item);
        return actor;
    }

    /**
     * Spring a slot's presence 0..1 (width) on the scene clock.
     * At 0 the actor and layout slot are removed.
     */
    _animateSlotPresence(key, to) {
        if (!key || !this._scene)
            return;
        const actor = this._actorsByKey.get(key);
        const slot = this.slotFor(key);
        if (!actor || !slot)
            return;

        const goal = to >= 1 ? 1 : 0;
        const existing = this._presenceMotions.get(key);
        if (existing?.to === goal)
            return;

        const from = actor.insertProgress;
        this._stopPresenceAnimation(key, {snap: false});

        if (Math.abs(from - goal) < 0.001) {
            actor.setInsertProgress(goal);
            slot.setRestWidth(actor.restWidth);
            if (goal === 0)
                this._finishSlotRemoval(key);
            return;
        }

        this.drag?.holdReflow();
        this._dockLayout?.refreshRestTargets?.();

        const target = this._scene.signal(from);
        const motion = this._scene.createScalar({
            id: `${key}/presence`,
            motion: 'spring',
            value: from,
            target,
            spring: {
                ...REFLOW_SPRING,
                positionEpsilon: 0.01,
                velocityEpsilon: 0.05,
            },
        });
        this._presenceMotions.set(key, {motion, target, to: goal});

        const unsub = motion.subscribe((value, settled) => {
            const live = this._actorsByKey.get(key);
            const liveSlot = this.slotFor(key);
            if (!live || !liveSlot) {
                unsub();
                this._stopPresenceAnimation(key, {snap: true});
                return;
            }
            live.setInsertProgress(value);
            liveSlot.setRestWidth(live.restWidth);
            this._dockLayout?.refreshRestTargets?.();
            if (settled) {
                unsub();
                this._stopPresenceAnimation(key, {snap: false});
                if (goal === 0)
                    this._finishSlotRemoval(key);
                else
                    this._removingKeys.delete(key);
            }
        });
        target.set(goal);
        this.ensureClock();
    }

    _stopPresenceAnimation(key, {snap = false} = {}) {
        const entry = key ? this._presenceMotions.get(key) : null;
        if (!entry)
            return;
        this._presenceMotions.delete(key);
        try {
            this._scene?.destroyScalar?.(entry.motion);
        } catch {
            // already gone
        }
        try {
            entry.target?.dispose?.();
        } catch {
            // already gone
        }
        if (!snap)
            return;
        const actor = this._actorsByKey.get(key);
        if (!actor)
            return;
        actor.setInsertProgress(entry.to >= 1 ? 1 : 0);
        const slot = this.slotFor(key);
        if (slot)
            slot.setRestWidth(actor.restWidth);
    }

    _finishSlotRemoval(key) {
        this._removingKeys.delete(key);
        this._stopPresenceAnimation(key, {snap: true});
        const actor = this._actorsByKey.get(key);
        if (!actor)
            return;
        this._actorsByKey.delete(key);
        this._itemActors = this._itemActors.filter(a => a !== actor);
        try {
            actor.destroy();
        } catch {
            // already gone
        }
        this.drag?.holdReflow();
        this.positionDock();
        this.ensureClock();
    }

    _updateItemBadges(actor, item) {
        if (!updateItemBadges(actor, item, this._cfg, this.manager))
            return;
        if (this._cfg.danceUrgentApplications)
            this._wiggle(actor);
        if (this._cfg.showDockUrgentNotify)
            this.visibility?.requestShow?.(URGENT_SHOW_MS);
    }

    _wiggle(actor) {
        if (actor._slotKey && this._dockLayout?.startSlotWiggle(actor._slotKey))
            this.ensureClock();
    }

    _watchDockApps() {
        for (const actor of this._itemActors) {
            const item = actor._item;
            if (item?.kind === ItemKind.APP)
                this._running?.watchApp(resolveApp(item.id));
        }
    }

    _refreshRunningIndicators() {
        const style = this._cfg.runningIndicator || 'dot';
        for (const actor of this._itemActors) {
            const item = actor._item;
            if (!item || item.kind !== ItemKind.APP)
                continue;
            const app = resolveApp(item.id);
            actor.setRunning(app ? this.interestingWindows(app).length : 0, style);
        }
    }

    _placeCornerIcon(actor, slot) {
        const icon = actor?.iconActor;
        if (!icon)
            return;
        const spec = slot?.cornerSpec?.();
        if (spec?.visible) {
            const rect = slot.cornerWorldRect?.();
            if (!rect)
                return;
            if (actor.reparentIcon(this.uiGroup))
                this.uiGroup.set_child_above_sibling(icon, this.actor);
            actor._cornerHeld = true;
            placeActor(icon, rect);
            const edge = Math.max(1, Math.round(Math.min(rect.width, rect.height)));
            if (icon.icon_size !== edge)
                icon.icon_size = edge;
            return;
        }
        if (!actor._cornerHeld)
            return;
        actor._cornerHeld = false;
        actor.reparentIcon(actor.iconBin);
        restoreIcon(icon, actor.iconSize, actor.maxZoom);
    }

    _placeRunningIndicators() {
        const monitor = this._monitor();
        if (!monitor)
            return;
        const slide = this._dockLayout.slideOffset?.() ?? 0;
        const screenBottom = monitor.y + monitor.height + slide;
        const lip = this._theme.metrics?.lip;
        for (const actor of this._itemActors) {
            const indicator = actor._indicator;
            const size = actor.indicatorSize?.();
            if (!indicator || !size || !actor._slotKey)
                continue;
            const world = this._dockLayout.worldRectFor(actor._slotKey);
            if (!world)
                continue;
            if (indicator.get_parent() !== Main.uiGroup) {
                indicator.get_parent()?.remove_child(indicator);
                Main.uiGroup.add_child(indicator);
            }
            // Running lights sit in the cut edge, below the reflected image.
            if (indicator._shelfLip !== lip) {
                indicator._shelfLip = lip;
                if (lip)
                    indicator.add_style_class_name('shelf-light');
                else
                    indicator.remove_style_class_name('shelf-light');
                applyPose(indicator, {
                    pivotX: 0.5, pivotY: 0.5, translationX: 0, translationY: 0,
                    scaleX: lip ? Math.min(1.5, 0.8 + lip * 0.1) : 1,
                    scaleY: lip ? Math.min(1, lip * 0.12) : 1,
                });
            }
            applyActorBox(indicator, {
                x: world.x + (world.width - size.width) / 2,
                y: screenBottom - (lip ? (lip + size.height) / 2 : 2 + size.height),
                width: size.width,
                height: size.height,
            });
        }
    }

    // —— hotkeys and overview ———————————————————————————————

    _launchableActors() {
        return this._itemActors.filter(actor =>
            actor._item?.kind === ItemKind.APP || actor._item?.kind === ItemKind.WINDOW);
    }

    showHotkeyOverlay(show) {
        this._launchableActors().forEach((actor, i) => {
            const n = i + 1;
            if (show && n <= 10)
                actor.setHotkeyOverlay(n === 10 ? '0' : String(n));
            else
                actor.setHotkeyOverlay(null);
        });
    }

    /** Super+N: act as a left click on the Nth app or window slot (0-based). */
    activateItemAt(index) {
        const actor = this._launchableActors()[index];
        if (actor?._item)
            this._input?.activate(actor._item, actor, 1, {});
    }

    _onShowAppsToggled() {
        // Unchecking this button means "back to the window overview",
        // which is what a downward swipe from the app grid does when it
        // finishes. Hiding the overview here closed the desktop instead.
        if (!this.showAppsButton?.checked)
            return;
        if (Main.overview.visible)
            return;
        try {
            Main.overview.show(2); // ControlsState.APP_GRID
        } catch {
            Main.overview.show();
        }
    }

    // —— window slots ———————————————————————————————————————

    resolveWindowApp(metaWindow) {
        return Shell.WindowTracker.get_default().get_window_app(metaWindow);
    }

    ensureSlotForWindow(metaWindow, app) {
        const seq = metaWindow.get_stable_sequence();
        const appId = app?.get_id() ?? null;
        const winKey = `win:${seq}`;
        // Prefer a slot already listed for this exact window.
        if (this.model.findWindowItemIndex(seq) >= 0 || this._actorsByKey.has(winKey))
            return winKey;

        let seqs = [seq];
        try {
            const wins = app?.get_windows?.()?.filter(w => w && !w.skip_taskbar) ?? [];
            if (wins.length)
                seqs = wins.map(w => w.get_stable_sequence());
        } catch {
            seqs = [seq];
        }

        return this._windowSlots.ensureDestination({
            seq,
            appId,
            seqs,
            appKeyOccupied: appId
                ? !!this.dockedWindows?.hasKey?.(`app:${appId}`)
                : false,
            ensureAppSlot: id => this.model.ensureAppSlot(id),
            hasWindowItem: s => this.model.findWindowItemIndex(s) >= 0,
            addWindowItem: (s, id) => this.model.addWindowItem(s, id),
        });
    }

    /** Running-apps snapshot for registry keep/remove decisions. */
    runningWindowSnapshot() {
        return this._runningWindowSnapshot();
    }

    noteWindowDocked(key, seq) {
        this._windowSlots?.noteDocked(key, seq);
    }

    noteWindowUndocked(key) {
        this._windowSlots?.noteUndocked(key);
    }

    slotRectForKey(key) {
        const rect = this._dockLayout?.worldRectFor(key);
        return rect ? {...rect} : null;
    }

    setSlotState(key, q, slotW) {
        const actor = this._actorsByKey.get(key);
        if (actor)
            actor.setDockState(q, slotW);
        const slot = this.slotFor(key);
        if (slot) {
            const width = actor?.restWidth ?? this._cfg.iconSize;
            slot.setRestWidth(width);
            const iconFrom = (actor?.insertProgress ?? 1) >= 1 ? 1 : 0;
            slot.setCorner({
                visible: q > 0,
                scale: cornerScaleFor(q, iconFrom),
                alignX: 'start',
                alignY: 'start',
            });
        }
        // The frame clock paints this. Rebuilding the dock here ran the
        // whole layout, stylesheet and visibility pass on every genie step,
        // and the row spring fought the growing width, which jerked the window.
    }

    clearSlot(key) {
        if (!key || !this.actor)
            return;
        this.slotFor(key)?.restoreWindow();
        this.setSlotState(key, 0, this._cfg.iconSize);
        if (!key.startsWith('win:'))
            return;
        const seq = Number(key.slice(4));
        // win: identity persists while the window is still an open extra.
        // Only the registry/reconcile path removes the model row.
        if (this._windowSlots?.shouldKeepWindowKey(seq, this._runningWindowSnapshot()))
            return;
        this.model?.removeWindowItem(seq);
    }
}
