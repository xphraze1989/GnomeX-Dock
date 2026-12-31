/**
 * Pointer input on dock slots: click/middle-click actions, scroll, the
 * context menu, stack popups, window previews and tooltips.
 *
 * Hit actors are sized from engine slot rects in Dock.applyScene; this
 * module only reacts to events and turns them into product actions.
 */

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as WorkspaceSwitcherPopup from 'resource:///org/gnome/shell/ui/workspaceSwitcherPopup.js';

import {ItemKind, resolveApp} from '../../items.js';
import {StackPopup} from './stack.js';
import {FolderStack} from './folderStack.js';
import {FolderPreview} from './folderStack/preview.js';
import {addDockSettings, openItemMenu, showTooltip, placeTooltip} from './itemMenu.js';
import {decideAction, AppActionRunner, ScrollAction} from './appActions.js';
import {WindowPreviewMenu} from './windowPreviews.js';
import {LaunchFeedback} from './launchFeedback.js';

const SCROLL_DEAD_MS = 250;
const TOOLTIP_DELAY_MS = 150;

export class DockInput {
    /** @param {import('../dock.js').Dock} dock */
    constructor(dock) {
        this._dock = dock;
        this._menuClose = null;
        this._scrollDeadId = 0;
        this._tooltip = null;
        this._tooltipActor = null;
        this._tooltipTimeout = 0;
        this._stackPopup = null;
        this._folderStack = null;
        this._dropStack = null;
        this._previewMenu = null;

        this._launch = new LaunchFeedback({
            getLayout: () => this._dock?.layout ?? null,
            ensureClock: () => this._dock?.ensureClock(),
        });
        this._actionRunner = new AppActionRunner({
            Main,
            GLib,
            openPreviews: (app, windows) => this._openPreviews(app, windows),
            appSpread: dock.manager?.appSpread ?? null,
        });
    }

    get menuOpen() {
        return !!this._menuClose;
    }

    onBackgroundPress(event) {
        if (event.get_button() !== Clutter.BUTTON_SECONDARY)
            return Clutter.EVENT_PROPAGATE;
        this._openMenu(null, null);
        return Clutter.EVENT_STOP;
    }

    /**
     * Click target sized to the magnified slot. The capture actor behind it
     * is the tall band, so gaps between icons keep hover without launching.
     */
    attachSlot(actor, item) {
        const dock = this._dock;
        const hit = new St.Widget({
            name: 'gnomex-slot-hit',
            reactive: true,
            track_hover: true,
        });
        dock.uiGroup.add_child(hit);
        if (dock.captureActor)
            dock.uiGroup.set_child_above_sibling(hit, dock.captureActor);
        actor._hit = hit;
        if (actor.appFolder) {
            const dismiss = () => {
                if (this._folderStack?.preview.actor === actor)
                    this._folderStack.destroy();
                if (this._dropStack?.preview.actor === actor)
                    this._dropStack.destroy();
            };
            actor.folderPreview = new FolderPreview(dock, actor, dismiss);
            actor.appFolder.connect('destroy', dismiss);
        }
        actor.connect('destroy', () => {
            if (actor._hit) {
                actor._hit.destroy();
                actor._hit = null;
            }
            // Releasing a folder grab during teardown can put the pointer
            // back over this slot after the input controller was cleared.
            if (this._tooltipActor === actor)
                this.clearTooltip();
        });

        hit.connect('button-release-event', (_a, event) => {
            if (event.get_button() === 1) {
                this.activate(item, actor, 1, {});
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
        hit.connect('button-press-event', (_a, event) => {
            const button = event.get_button();
            if (button === Clutter.BUTTON_SECONDARY) {
                this._openMenu(actor._item, actor);
                return Clutter.EVENT_STOP;
            }
            if (button === 2) {
                const mods = event.get_state();
                this.activate(item, actor, 2, {
                    shift: !!(mods & Clutter.ModifierType.SHIFT_MASK),
                    control: !!(mods & Clutter.ModifierType.CONTROL_MASK),
                });
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
        hit.connect('scroll-event', (_a, event) => this._onIconScroll(item, event));
        hit.connect('motion-event', () => dock.requestPointerSample());
        hit.connect('notify::hover', () => {
            if (hit.hover && !this.menuOpen && !this._folderStack && !this._dock.drag?.active && !this._dock.config.hideTooltip)
                this._scheduleTooltip(actor, actor.accessible_name);
            else if (!hit.hover)
                this.clearTooltip();
            this._dock.syncPointerTarget();
        });

        dock.drag.attachSlot(actor, hit);
    }

    /** What a click on `item` does: restore a docked window, open, launch, focus, cycle… */
    activate(item, actor, button, modifiers) {
        const dock = this._dock;
        const key = actor._slotKey;
        if (key && dock.dockedWindows?.hasKey(key) && button === 1 && !modifiers.shift && !modifiers.control) {
            dock.dockedWindows.restoreByKey(key);
            return;
        }

        if (item.kind === ItemKind.SHOW_APPS) {
            dock.showAppsButton.checked = !dock.showAppsButton.checked;
            return;
        }
        if (item.kind === ItemKind.LOCATION) {
            if (typeof item.activate === 'function') {
                item.activate();
            } else if (item.uri) {
                Gio.AppInfo.launch_default_for_uri_async(item.uri, null, null, null);
            } else if (item.mount) {
                try {
                    const root = item.mount.get_default_location?.();
                    if (root)
                        Gio.AppInfo.launch_default_for_uri_async(root.get_uri(), null, null, null);
                } catch {
                    // ignore
                }
            }
            return;
        }
        if (item.kind === ItemKind.FILE) {
            Gio.AppInfo.launch_default_for_uri_async(item.id, null, null, null);
            return;
        }
        if (item.kind === ItemKind.APP_FOLDER && actor.appFolder) {
            this.clearTooltip();
            this._stackPopup?.close();
            if (!actor.appFolder.visible)
                return;
            this._dropStack?.destroy();
            if (this._folderStack?.preview.actor !== actor)
                this._folderStack?.destroy();
            if (dock.config.folderOpenStyle !== 'native') {
                this._folderStack ??= new FolderStack(dock, actor.folderPreview, () => {
                    this._folderStack = null;
                    dock.setFolderOpenMagnify(!!this._dropStack);
                });
                if (this._folderStack.open())
                    return;
                // Not enough usable height for even one row on this monitor.
                this._folderStack = null;
            }
            actor.appFolder.open();
            return;
        }
        if (item.kind === ItemKind.FOLDER || item.kind === ItemKind.STACK ||
            item.kind === ItemKind.APP_FOLDER) {
            this._openStack(item, actor);
            return;
        }
        if (item.kind === ItemKind.WINDOW) {
            const win = this._windowForSeq(item.seq);
            if (win)
                Main.activateWindow(win);
            return;
        }
        if (item.kind !== ItemKind.APP)
            return;

        const app = resolveApp(item.id);
        if (!app)
            return;

        // Stack / folder launches have no dock icon yet — create it now so
        // minimize has a Fluidity slot before the first window maps.
        if (!dock.model?.items?.some(i => i.kind === ItemKind.APP && i.id === item.id))
            dock.ensureRunningAppSlot?.(app.get_id());

        const cfg = dock.config;
        let action = cfg.clickAction;
        if (button === 2)
            action = modifiers.shift ? cfg.shiftMiddleClickAction : cfg.middleClickAction;
        else if (modifiers.shift)
            action = cfg.shiftClickAction;

        const windows = dock.interestingWindows(app);
        const focused = Shell.WindowTracker.get_default().focus_app === app;
        const decision = decideAction(action, {
            running: app.get_n_windows() > 0,
            focused,
            urgent: !!app.get_windows().some(w => w.urgent || w.demandsAttention),
            windowCount: windows.length,
            button,
            modifiers,
            clickCount: 1,
            inOverview: Main.overview.visible,
            appSpreadSupported: !!dock.manager?.appSpread?.supported,
        });
        const launched = this._actionRunner.execute(decision, {app, windows});
        if (launched)
            dock.noteLaunchActivated?.(app.get_id());
        if (launched && key)
            this._launch.bounce(app, key);
    }

    onDockScroll(event) {
        if (this._dock.config.scrollAction !== ScrollAction.SWITCH_WORKSPACE)
            return Clutter.EVENT_PROPAGATE;
        if (Main.overview.visible)
            return Clutter.EVENT_PROPAGATE;
        if (!this._startScrollDeadTime())
            return Clutter.EVENT_STOP;

        const dir = event.get_scroll_direction();
        let motion;
        if (dir === Clutter.ScrollDirection.UP)
            motion = Meta.MotionDirection.UP;
        else if (dir === Clutter.ScrollDirection.DOWN)
            motion = Meta.MotionDirection.DOWN;
        else
            return Clutter.EVENT_PROPAGATE;

        const ws = global.workspace_manager.get_active_workspace();
        const neighbor = ws.get_neighbor(motion);
        if (neighbor && neighbor !== ws) {
            Main.wm.actionMoveWorkspace(neighbor);
            this._showWorkspaceSwitcher(neighbor.index());
        }
        return Clutter.EVENT_STOP;
    }

    applyFolderStack() {
        this._folderStack?.apply();
        this._dropStack?.apply();
    }

    openDropStack(actor) {
        this.clearTooltip();
        this._dropStack?.destroy();
        if (this._folderStack?.preview.actor === actor)
            this._folderStack.destroy();
        const stack = new FolderStack(this._dock, actor.folderPreview, () => {
            this._dropStack = null;
            this._dock.setFolderOpenMagnify(!!this._folderStack);
        });
        if (stack.open(true))
            this._dropStack = stack;
        return this._dropStack;
    }

    /** Keep the tooltip on its slot while magnification moves it; runs inside Dock.applyScene. */
    placeTooltip() {
        if (!this._tooltip || !this._tooltipActor)
            return;
        const key = this._tooltipActor._slotKey;
        const rect = key ? this._dock.layout?.worldRectFor(key) : null;
        if (rect)
            placeTooltip(this._tooltip, rect);
    }

    clearTooltip() {
        if (this._tooltipTimeout) {
            GLib.source_remove(this._tooltipTimeout);
            this._tooltipTimeout = 0;
        }
        this._tooltipActor = null;
        if (this._tooltip) {
            this._tooltip.destroy();
            this._tooltip = null;
        }
    }

    destroy() {
        this._folderStack?.destroy();
        this._dropStack?.destroy();
        this._menuClose?.();
        this._menuClose = null;
        this.clearTooltip();
        this._stackPopup?.close?.();
        this._stackPopup = null;
        this._previewMenu?.destroy?.();
        this._previewMenu = null;
        if (this._scrollDeadId) {
            GLib.source_remove(this._scrollDeadId);
            this._scrollDeadId = 0;
        }
        this._launch.destroy();
    }

    // —— private ————————————————————————————————————————————

    _windowForSeq(seq) {
        if (seq == null)
            return null;
        try {
            const windows = global.display.list_all_windows?.() ?? [];
            return windows.find(w => w.get_stable_sequence() === seq) ?? null;
        } catch {
            return null;
        }
    }

    /** One scroll step per dead time, so a trackpad flick does not skip ten workspaces. */
    _startScrollDeadTime() {
        if (this._scrollDeadId)
            return false;
        this._scrollDeadId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SCROLL_DEAD_MS, () => {
            this._scrollDeadId = 0;
            return GLib.SOURCE_REMOVE;
        });
        return true;
    }

    _onIconScroll(item, event) {
        if (this._dock.config.scrollAction !== ScrollAction.CYCLE_WINDOWS)
            return Clutter.EVENT_PROPAGATE;
        if (item.kind !== ItemKind.APP)
            return Clutter.EVENT_PROPAGATE;
        if (!this._startScrollDeadTime())
            return Clutter.EVENT_STOP;

        const app = resolveApp(item.id);
        if (!app || app.get_n_windows() === 0)
            return Clutter.EVENT_STOP;

        const reverse = event.get_scroll_direction() === Clutter.ScrollDirection.UP;
        const windows = this._dock.interestingWindows(app);
        this._actionRunner.execute(reverse ? 'cycle-reverse' : 'cycle', {app, windows});
        return Clutter.EVENT_STOP;
    }

    /**
     * Same popup GNOME shows for its own workspace keybindings. The shell
     * keeps it in a private field; reuse it so two popups never stack.
     */
    _showWorkspaceSwitcher(index) {
        try {
            if (!Main.wm._workspaceSwitcherPopup) {
                Main.wm._workspaceSwitcherPopup = new WorkspaceSwitcherPopup.WorkspaceSwitcherPopup();
                Main.wm._workspaceSwitcherPopup.connect('destroy', () => {
                    Main.wm._workspaceSwitcherPopup = null;
                });
            }
            Main.wm._workspaceSwitcherPopup.display(index);
        } catch {
            // popup API changed; the switch itself already happened
        }
    }

    _openPreviews(app, windows) {
        const dock = this._dock;
        const actor = dock.itemActors.find(a =>
            a._item?.kind === ItemKind.APP && a._item.id === app.get_id());
        this._previewMenu?.destroy?.();
        this._previewMenu = new WindowPreviewMenu(actor ?? dock.actor, {
            previewSizeScale: dock.config.previewSizeScale,
            side: St.Side.BOTTOM,
            monitorIndex: dock.monitorIndex,
        });
        addDockSettings(this._previewMenu.menu, dock);
        this._previewMenu.open(app, windows);
    }

    _openMenu(item, actor) {
        const dock = this._dock;
        this._menuClose?.();
        this.clearTooltip();
        dock.visibility?.setFolderOpen(this, true);
        this._menuClose = openItemMenu({
            dock,
            item,
            actor,
            onDestroy: () => {
                this._menuClose = null;
                dock.visibility?.setFolderOpen(this, false);
            },
            onPreview: app => this._openPreviews(app, dock.interestingWindows(app)),
            onQuit: app => {
                for (const w of app.get_windows()) {
                    try {
                        w.delete(global.get_current_time());
                    } catch {
                        // ignore
                    }
                }
            },
        });
    }

    _openStack(item, actor) {
        this._stackPopup?.close();
        const rest = this._dock.config.folderOpenMagnify === 'hold'
            ? null : this._dock.layout.restRectFor(actor._slotKey);
        const [x, y] = actor.get_transformed_position();
        const [w, h] = actor.get_transformed_size();
        this._stackPopup = new StackPopup({
            dock: this._dock,
            item,
            anchor: rest ?? {x, y, width: w, height: h},
            iconSize: this._dock.config.iconSize,
            onActivate: child => this.activate(child, actor, 1, {}),
            onClose: () => {
                this._stackPopup = null;
            },
        });
    }

    _scheduleTooltip(actor, text) {
        this.clearTooltip();
        this._tooltipActor = actor;
        this._tooltipTimeout = GLib.timeout_add(GLib.PRIORITY_DEFAULT, TOOLTIP_DELAY_MS, () => {
            this._tooltipTimeout = 0;
            this._tooltip = showTooltip(text, this._dock.uiGroup);
            this.placeTooltip();
            return GLib.SOURCE_REMOVE;
        });
    }
}
