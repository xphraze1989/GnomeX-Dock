/**
 * Reserve the dock's height in Desktop Icons NG so icons stay above it.
 *
 * DING has no public API for this. It exposes DesktopIconsUsableArea on its
 * extension state object; a missing or changed object is ignored silently.
 */

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const DING_USABLE_AREA_UUID = '130cbc66-235c-4bd6-8571-98d2d8bba5e2';

function findDingUsableArea() {
    try {
        const manager = Main.extensionManager;
        if (!manager?.getUuids)
            return null;
        for (const uuid of manager.getUuids()) {
            const area = manager.lookup(uuid)?.stateObj?.DesktopIconsUsableArea;
            if (area?.uuid === DING_USABLE_AREA_UUID)
                return area;
        }
    } catch {
        // extension manager is shutting down
    }
    return null;
}

/**
 * @param {string|null} ourUuid
 * @param {number} monitorIndex
 * @param {number|null} height bottom margin in logical px; null clears ours
 */
export function setDingMargins(ourUuid, monitorIndex, height) {
    if (!ourUuid)
        return;
    const area = findDingUsableArea();
    if (!area)
        return;
    try {
        if (height === null) {
            area.setMarginsForExtension(ourUuid, {});
            return;
        }
        // DING's setMarginsForExtension expects a per-monitor map.
        area.setMarginsForExtension(ourUuid, {
            [monitorIndex]: {top: 0, bottom: Math.round(height), left: 0, right: 0},
        });
    } catch {
        // DING changed its interface
    }
}
