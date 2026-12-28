/**
 * Intellihide mode table. No GNOME imports, so it runs under the Node tests.
 */

export const DROPDOWN_TERMINAL = 'DropDownTerminalWindow';

/** Axis-aligned overlap test for plain {x,y,width,height} rects. */
export function rectsOverlap(a, b) {
    if (!a || !b)
        return false;
    return a.x < b.x + b.width &&
        a.x + a.width > b.x &&
        a.y < b.y + b.height &&
        a.y + a.height > b.y;
}

/**
 * Whether one window may push the dock away in `mode`.
 *
 * `w` holds plain facts about the window. Every mode reads onActiveWorkspace
 * and showing. FOCUS_APPLICATION_WINDOWS also reads focusApp, topApp, app,
 * wmClass, sideBySide and above. MAXIMIZED_WINDOWS reads maximizedVertically,
 * maximizedHorizontally and fullscreen. ALWAYS_ON_TOP reads focusFullscreen
 * and isFocusWindow.
 */
export function windowCountsForIntellihide(mode, w) {
    switch (String(mode ?? 'ALL_WINDOWS')) {
    case 'FOCUS_APPLICATION_WINDOWS':
        if (w.focusApp && w.wmClass !== DROPDOWN_TERMINAL &&
            w.app !== w.focusApp && w.app !== w.topApp &&
            !w.sideBySide && !w.above)
            return false;
        break;

    case 'MAXIMIZED_WINDOWS':
        if (!w.maximizedVertically && !w.maximizedHorizontally && !w.fullscreen)
            return false;
        break;

    case 'ALWAYS_ON_TOP':
        // Only a fullscreen focused window counts as overlap.
        if (!w.focusFullscreen || !w.isFocusWindow)
            return false;
        break;

    case 'ALL_WINDOWS':
    default:
        break;
    }
    return !!w.onActiveWorkspace && !!w.showing;
}
