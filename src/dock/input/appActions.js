/**
 * Click / scroll action decisions and Shell-backed execution.
 *
 * Pure helpers (ClickAction, ScrollAction, decideAction,
 * filterInterestingWindows, getInterestingWindowsFilter) have no GI imports
 * so Node can unit-test them. AppActionRunner takes Main/GLib via its
 * constructor (injected by Dock code running under GJS).
 */

/** Schema nicks for org.gnome.shell.extensions.gnomex-dock.clickAction */
export const ClickAction = Object.freeze({
    SKIP: 'skip',
    MINIMIZE: 'minimize',
    LAUNCH: 'launch',
    CYCLE_WINDOWS: 'cycle-windows',
    MINIMIZE_OR_OVERVIEW: 'minimize-or-overview',
    PREVIEWS: 'previews',
    MINIMIZE_OR_PREVIEWS: 'minimize-or-previews',
    FOCUS_OR_PREVIEWS: 'focus-or-previews',
    FOCUS_OR_APPSPREAD: 'focus-or-appspread',
    FOCUS_MINIMIZE_OR_PREVIEWS: 'focus-minimize-or-previews',
    FOCUS_MINIMIZE_OR_APPSPREAD: 'focus-minimize-or-appspread',
    QUIT: 'quit',
});

/** Schema nicks for org.gnome.shell.extensions.gnomex-dock.scrollAction */
export const ScrollAction = Object.freeze({
    DO_NOTHING: 'do-nothing',
    CYCLE_WINDOWS: 'cycle-windows',
    SWITCH_WORKSPACE: 'switch-workspace',
});

const CYCLE_MEMORY_MS = 3000;

/**
 * @param {object} modifiers
 * @returns {boolean}
 */
function hasShiftOrControl(modifiers) {
    return !!(modifiers?.shift || modifiers?.control);
}

/**
 * Map a configured click-action nick + interaction context to one decision.
 *
 * @param {string} action schema nick (ClickAction value)
 * @param {object} ctx
 * @param {boolean} ctx.running
 * @param {boolean} ctx.focused
 * @param {boolean} ctx.urgent
 * @param {number} ctx.windowCount
 * @param {number} ctx.button
 * @param {{shift?: boolean, control?: boolean}} ctx.modifiers
 * @param {number} ctx.clickCount
 * @param {boolean} ctx.inOverview
 * @param {boolean} ctx.appSpreadSupported
 * @param {boolean} [ctx.reverse] when cycling, prefer reverse order
 * @returns {'none'|'launch'|'activate-first'|'minimize-one'|'minimize-all'|'activate-all'|'cycle'|'cycle-reverse'|'previews'|'app-spread'|'overview-toggle'|'quit'}
 */
export function decideAction(action, ctx) {
    const modifiers = ctx.modifiers ?? {};
    if (modifiers.control)
        return 'launch';
    if (!ctx.running)
        return 'launch';

    let resolved = action;
    if (resolved === ClickAction.FOCUS_OR_APPSPREAD && !ctx.appSpreadSupported)
        resolved = ClickAction.FOCUS_OR_PREVIEWS;
    if (resolved === ClickAction.FOCUS_MINIMIZE_OR_APPSPREAD && !ctx.appSpreadSupported)
        resolved = ClickAction.FOCUS_MINIMIZE_OR_PREVIEWS;

    const button = ctx.button ?? 1;
    const clickCount = ctx.clickCount ?? 1;
    const focused = !!ctx.focused;
    const urgent = !!ctx.urgent;
    const inOverview = !!ctx.inOverview;
    const windowCount = ctx.windowCount ?? 0;
    const mods = hasShiftOrControl(modifiers);
    const primarySimple = button === 1 && !mods;
    const singleOrUrgent = windowCount === 1 || urgent;
    const multiOrModsOrNonPrimary = windowCount > 1 || mods || button !== 1;

    switch (resolved) {
    case ClickAction.SKIP:
        return 'activate-first';

    case ClickAction.LAUNCH:
        return 'launch';

    case ClickAction.QUIT:
        return 'quit';

    case ClickAction.MINIMIZE: {
        // Overview + no modifiers: just raise the first window.
        if (inOverview && !mods)
            return 'activate-first';
        if ((focused && !urgent) || button === 2 || modifiers.shift) {
            const all = (button === 1 && !mods) || clickCount > 1;
            return all ? 'minimize-all' : 'minimize-one';
        }
        return 'activate-all';
    }

    case ClickAction.CYCLE_WINDOWS: {
        if (inOverview)
            return 'activate-first';
        if (focused && !urgent)
            return ctx.reverse ? 'cycle-reverse' : 'cycle';
        return 'activate-first';
    }

    case ClickAction.FOCUS_OR_PREVIEWS: {
        if (focused && !urgent && multiOrModsOrNonPrimary)
            return 'previews';
        return 'activate-first';
    }

    case ClickAction.FOCUS_MINIMIZE_OR_PREVIEWS: {
        if (focused && !urgent) {
            if (multiOrModsOrNonPrimary)
                return 'previews';
            if (!inOverview)
                return 'minimize-one';
            return 'activate-first';
        }
        return 'activate-first';
    }

    case ClickAction.PREVIEWS: {
        if (inOverview)
            return 'activate-first';
        if (singleOrUrgent && primarySimple)
            return 'activate-first';
        return 'previews';
    }

    case ClickAction.MINIMIZE_OR_PREVIEWS: {
        if (inOverview)
            return 'activate-first';
        if (singleOrUrgent && primarySimple)
            return focused ? 'minimize-one' : 'activate-first';
        return 'previews';
    }

    case ClickAction.FOCUS_OR_APPSPREAD: {
        if (focused && !urgent && windowCount > 1 && primarySimple)
            return 'app-spread';
        return 'activate-first';
    }

    case ClickAction.FOCUS_MINIMIZE_OR_APPSPREAD: {
        if (focused && !urgent && windowCount > 1 && primarySimple)
            return 'app-spread';
        if (!focused)
            return 'activate-first';
        return 'minimize-one';
    }

    case ClickAction.MINIMIZE_OR_OVERVIEW: {
        if (singleOrUrgent && primarySimple)
            return focused ? 'minimize-one' : 'activate-first';
        return 'overview-toggle';
    }

    default:
        return 'none';
    }
}

/**
 * Read workspace index from a Meta.Window or a plain test stub.
 * @param {object} window
 * @returns {number|null}
 */
function workspaceIndexOf(window) {
    if (window == null)
        return null;
    if (typeof window.workspaceIndex === 'number')
        return window.workspaceIndex;
    const ws = typeof window.get_workspace === 'function'
        ? window.get_workspace()
        : window.workspace;
    if (ws == null)
        return null;
    if (typeof ws === 'number')
        return ws;
    if (typeof ws.index === 'function')
        return ws.index();
    if (typeof ws.index === 'number')
        return ws.index;
    return null;
}

/**
 * @param {object} window
 * @returns {number|null}
 */
function monitorIndexOf(window) {
    if (window == null)
        return null;
    if (typeof window.monitorIndex === 'number')
        return window.monitorIndex;
    if (typeof window.get_monitor === 'function')
        return window.get_monitor();
    return null;
}

/**
 * @param {object} window
 * @returns {boolean}
 */
function isSkipTaskbar(window) {
    if (window == null)
        return true;
    if (typeof window.skip_taskbar === 'boolean')
        return window.skip_taskbar;
    if (typeof window.skipTaskbar === 'boolean')
        return window.skipTaskbar;
    return false;
}

/**
 * Pure window filter used by isolation and click targets.
 *
 * @param {object[]} windows
 * @param {object} opts
 * @param {number|null} [opts.activeWorkspaceIndex]
 * @param {number|null} [opts.monitorIndex]
 * @param {boolean} [opts.isolateWorkspaces]
 * @param {boolean} [opts.isolateMonitors]
 * @param {boolean} [opts.urgentAgnostic] keep urgent windows across workspaces
 * @param {(w: object) => boolean} [opts.isUrgent]
 * @returns {object[]}
 */
export function filterInterestingWindows(windows, opts = {}) {
    const list = Array.isArray(windows) ? windows : [];
    const {
        activeWorkspaceIndex = null,
        monitorIndex = null,
        isolateWorkspaces = false,
        isolateMonitors = false,
        urgentAgnostic = false,
        isUrgent = () => false,
    } = opts;

    return list.filter(w => {
        if (isSkipTaskbar(w))
            return false;

        if (isolateWorkspaces && activeWorkspaceIndex != null) {
            const ws = workspaceIndexOf(w);
            const inWorkspace = ws === activeWorkspaceIndex;
            if (!inWorkspace && !(urgentAgnostic && isUrgent(w)))
                return false;
        }

        if (isolateMonitors && monitorIndex != null && monitorIndex >= 0) {
            if (monitorIndexOf(w) !== monitorIndex)
                return false;
        }

        return true;
    });
}

/**
 * Build a predicate compatible with Array#filter for the same rules.
 *
 * @param {object} opts same as filterInterestingWindows
 * @returns {(window: object) => boolean}
 */
export function getInterestingWindowsFilter(opts = {}) {
    return window => filterInterestingWindows([window], opts).length > 0;
}

/**
 * Execute a decideAction() result against a Shell.App and its windows.
 *
 * Construct with GJS modules injected so this file stays Node-importable:
 *   new AppActionRunner({ Main, GLib, openPreviews, appSpread })
 */
export class AppActionRunner {
    /**
     * @param {object} opts
     * @param {object} opts.Main resource:///org/gnome/shell/ui/main.js
     * @param {object} [opts.GLib] gi://GLib (needed for cycle memory timeout)
     * @param {() => number} [opts.getCurrentTime]
     * @param {(app: object, windows: object[]) => void} [opts.openPreviews]
     * @param {{toggle: (app: object) => void, supported?: boolean}} [opts.appSpread]
     * @param {number} [opts.cycleMemoryMs]
     */
    constructor({
        Main,
        GLib = null,
        getCurrentTime = null,
        openPreviews = null,
        appSpread = null,
        cycleMemoryMs = CYCLE_MEMORY_MS,
    } = {}) {
        if (!Main)
            throw new Error('AppActionRunner requires Main');

        this._Main = Main;
        this._GLib = GLib;
        this._getCurrentTime = getCurrentTime ?? (() => {
            try {
                return global.get_current_time();
            } catch {
                return 0;
            }
        });
        this._openPreviews = openPreviews;
        this._appSpread = appSpread;
        this._cycleMemoryMs = cycleMemoryMs;

        this._cycleAppId = null;
        this._cycleWindows = null;
        this._cycleIndex = 0;
        this._cycleMonitor = -1;
        this._cycleTimeoutId = 0;
    }

    /**
     * @param {string} decision from decideAction
     * @param {object} ctx
     * @param {object} [ctx.app] Shell.App
     * @param {object[]} [ctx.windows]
     * @param {number} [ctx.monitorIndex]
     * @param {boolean} [ctx.isolateWorkspaces]
     * @param {boolean} [ctx.isolateMonitors]
     * @param {boolean} [ctx.hideOverview]
     */
    execute(decision, ctx = {}) {
        const Main = this._Main;
        const windows = ctx.windows ?? [];
        let hideOverview = ctx.hideOverview !== false;
        let launched = false;

        switch (decision) {
        case 'none':
            hideOverview = false;
            break;
        case 'launch':
            launched = this._launch(ctx);
            break;
        case 'activate-first':
            this._activateFirst(ctx);
            break;
        case 'minimize-one':
            this._minimize(windows, false);
            break;
        case 'minimize-all':
            this._minimize(windows, true);
            break;
        case 'activate-all':
            this._activateAll(ctx);
            break;
        case 'cycle':
            this._cycleThroughWindows(ctx, false);
            break;
        case 'cycle-reverse':
            this._cycleThroughWindows(ctx, true);
            break;
        case 'previews':
            this._openPreviews?.(ctx.app, windows);
            break;
        case 'app-spread':
            hideOverview = false;
            this._appSpread?.toggle(ctx.app);
            break;
        case 'overview-toggle':
            hideOverview = false;
            Main.overview.toggle();
            break;
        case 'quit':
            this._quit(windows);
            break;
        default:
            hideOverview = false;
            break;
        }

        if (hideOverview)
            Main.overview.hide();
        return launched;
    }

    destroy() {
        this._clearCycleMemory();
        this._openPreviews = null;
        this._appSpread = null;
    }

    _launch(ctx) {
        const app = ctx.app;
        if (!app)
            return false;

        if (typeof app.can_open_new_window === 'function' && app.can_open_new_window()) {
            app.open_new_window(-1);
            return true;
        }

        const windows = ctx.windows ?? [];
        if (windows.length > 0) {
            this._Main.activateWindow(windows[0]);
            return false;
        }

        app.activate?.();
        return true;
    }

    _activateFirst(ctx) {
        const windows = ctx.windows ?? [];
        if (windows.length > 0)
            this._Main.activateWindow(windows[0]);
        else
            ctx.app?.activate?.();
    }

    _minimize(windows, all) {
        const workspaceManager = global.workspace_manager;
        const current = workspaceManager.get_active_workspace();

        for (const w of windows) {
            if (w.get_workspace?.() !== current)
                continue;
            if (typeof w.showing_on_its_workspace === 'function' &&
                !w.showing_on_its_workspace())
                continue;
            w.minimize();
            if (!all)
                break;
        }
    }

    _activateAll(ctx) {
        const windows = ctx.windows ?? [];
        const isolate = ctx.isolateWorkspaces || ctx.isolateMonitors;

        if (!isolate)
            ctx.app?.activate?.();

        if (windows.length <= 0)
            return;

        const activeIndex = global.workspace_manager.get_active_workspace_index();
        for (let i = windows.length - 1; i >= 0; i--) {
            const w = windows[i];
            if (w.get_workspace?.()?.index?.() === activeIndex)
                this._Main.activateWindow(w);
        }
    }

    _quit(windows) {
        const time = this._getCurrentTime();
        for (const w of windows)
            w.delete?.(time);
    }

    _cycleThroughWindows(ctx, reversed) {
        const windows = ctx.windows ?? [];
        if (windows.length < 1)
            return;

        this._armCycleMemory();

        const appId = ctx.app?.get_id?.() ?? ctx.app?.id ?? null;
        const monitorIndex = ctx.monitorIndex ?? -1;
        const monitorIsolation = !!ctx.isolateMonitors;

        const stale = !this._cycleAppId ||
            this._cycleAppId !== appId ||
            !this._cycleWindows ||
            this._cycleWindows.length !== windows.length ||
            (monitorIsolation && this._cycleMonitor !== monitorIndex);

        if (stale) {
            this._cycleAppId = appId;
            this._cycleWindows = windows.slice();
            this._cycleIndex = 0;
            this._cycleMonitor = monitorIndex;
        }

        if (reversed) {
            this._cycleIndex--;
            if (this._cycleIndex < 0)
                this._cycleIndex = this._cycleWindows.length - 1;
        } else {
            this._cycleIndex++;
        }

        const index = this._cycleIndex % this._cycleWindows.length;
        const window = this._cycleWindows[index];
        if (window)
            this._Main.activateWindow(window);
    }

    _armCycleMemory() {
        const GLib = this._GLib;
        if (!GLib)
            return;

        if (this._cycleTimeoutId > 0)
            GLib.source_remove(this._cycleTimeoutId);

        this._cycleTimeoutId = GLib.timeout_add(
            GLib.PRIORITY_DEFAULT,
            this._cycleMemoryMs,
            () => {
                this._cycleTimeoutId = 0;
                this._cycleAppId = null;
                this._cycleWindows = null;
                this._cycleIndex = 0;
                this._cycleMonitor = -1;
                return GLib.SOURCE_REMOVE;
            });
    }

    _clearCycleMemory() {
        const GLib = this._GLib;
        if (GLib && this._cycleTimeoutId > 0) {
            GLib.source_remove(this._cycleTimeoutId);
            this._cycleTimeoutId = 0;
        }
        this._cycleAppId = null;
        this._cycleWindows = null;
        this._cycleIndex = 0;
        this._cycleMonitor = -1;
    }
}
