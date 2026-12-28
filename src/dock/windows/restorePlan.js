/**
 * Next step before a dock click plays the unminimize genie.
 *
 * The overview and the app grid are one Shell overview. The genie waits
 * until that overview is gone, and until a workspace switch has finished
 * when the window is not on the workspace the user is looking at.
 */

export function planUnminimize({
    overviewInTheWay = false,
    switchInProgress = false,
    onAllWorkspaces = false,
    windowWorkspace = null,
    activeWorkspace = null,
    workspaceRequested = false,
} = {}) {
    if (overviewInTheWay) {
        return {
            leaveOverview: true,
            activateWorkspace: false,
            play: false,
        };
    }

    const sameWorkspace = onAllWorkspaces ||
        windowWorkspace == null ||
        windowWorkspace === activeWorkspace;
    if (!sameWorkspace) {
        return {
            leaveOverview: false,
            activateWorkspace: !workspaceRequested && !switchInProgress,
            play: false,
        };
    }

    if (switchInProgress) {
        return {
            leaveOverview: false,
            activateWorkspace: false,
            play: false,
        };
    }

    return {
        leaveOverview: false,
        activateWorkspace: false,
        play: true,
    };
}

/**
 * A minimized window the dock should show as a thumbnail when the dock
 * is created. The minimize signal will not fire for these.
 * Taskbar-skipped windows are shell chrome, not apps.
 */
export function shouldDockMinimized(win) {
    if (!win || win.minimized !== true)
        return false;
    if (win.skip_taskbar === true || win.skipTaskbar === true)
        return false;
    return true;
}

/** Match the launcher, not games (steam_app_<id>), overlays or a title. */
export function isSteamClient(wmClass, instance) {
    const name = wmClass?.toLowerCase();
    const owner = instance?.toLowerCase();
    // Mutter can report a null instance even when WM_CLASS contains both.
    return (name === 'steam' || name === 'steamwebhelper') &&
        (!owner || owner === 'steamwebhelper' || owner === 'steam');
}
