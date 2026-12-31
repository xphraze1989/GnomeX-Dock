/**
 * Thin GSettings wrapper used by the dock runtime.
 */

import {centerRelativeToBottom} from './dock/input/folderStack/cloudLayout.js';
import {selectedAppearance} from './appearance.js';
import {selectedFolderIcon} from './folderIcons.js';
import {selectedFolderOpen} from './folderOpens.js';

export class Settings {
    constructor(gsettings) {
        this._settings = gsettings;
        this._changedIds = [];
    }

    get settings() {
        return this._settings;
    }

    getInt(key) {
        return this._settings.get_int(key);
    }

    getDouble(key) {
        return this._settings.get_double(key);
    }

    getBoolean(key) {
        return this._settings.get_boolean(key);
    }

    getString(key) {
        return this._settings.get_string(key);
    }

    getStrv(key) {
        return this._settings.get_strv(key);
    }

    getEnum(key) {
        return this._settings.get_enum(key);
    }

    setStrv(key, value) {
        this._settings.set_strv(key, value);
    }

    setString(key, value) {
        this._settings.set_string(key, value);
    }

    setBoolean(key, value) {
        this._settings.set_boolean(key, value);
    }

    setInt(key, value) {
        this._settings.set_int(key, value);
    }

    connectChanged(key, callback) {
        const id = this._settings.connect(`changed::${key}`, callback);
        this._changedIds.push(id);
        return id;
    }

    connectAny(callback) {
        const id = this._settings.connect('changed', callback);
        this._changedIds.push(id);
        return id;
    }

    disconnect(id) {
        const index = this._changedIds.indexOf(id);
        if (index < 0 || !this._settings)
            return;
        this._changedIds.splice(index, 1);
        this._settings.disconnect(id);
    }

    destroy() {
        for (const id of this._changedIds)
            this._settings.disconnect(id);
        this._changedIds = [];
        this._settings = null;
    }

    /** Snapshot of values the magnifier and dock read every frame / on rebuild. */
    snapshot() {
        const s = this._settings;
        const folderOpen = selectedFolderOpen(s);
        return {
            ...selectedAppearance(s),
            maxZoom: s.get_double('max-zoom'),
            effectWidth: s.get_int('effect-width'),
            envelopeOmega: s.get_double('envelope-omega'),
            folderIcon: selectedFolderIcon(s),
            folderOpen,
            folderOpenStyle: folderOpen.base,
            folderStackDuration: folderOpen.duration,
            folderOpenMagnify: folderOpen.magnify,
            cloud: {
                size: folderOpen.size,
                columns: folderOpen.columns,
                snap: folderOpen.snap,
                labels: folderOpen.labels,
                padding: folderOpen.padding,
            },
            genieDuration: s.get_int('genie-duration'),
            customAnimations: s.get_strv('custom-animations'),
            genieTilesX: s.get_int('genie-tiles-x'),
            genieTilesY: s.get_int('genie-tiles-y'),
            genieMinimize: s.get_string('genie-minimize'),
            genieUnminimize: s.get_string('genie-unminimize'),
            genieRenderer: s.get_string('genie-renderer'),
            genieFreezeFrame: s.get_boolean('genie-freeze-frame'),
            debugMode: s.get_boolean('debug-mode'),
            debugSpline: s.get_boolean('debug-spline'),
            debugSlowmo: s.get_boolean('debug-slowmo'),
            debugFps: s.get_boolean('debug-fps'),
            liveDockedWindows: s.get_boolean('live-docked-windows'),

            dockFixed: s.get_boolean('dock-fixed'),
            manualhide: s.get_boolean('manualhide'),
            intellihide: s.get_boolean('intellihide'),
            intellihideMode: s.get_string('intellihide-mode'),
            autohide: s.get_boolean('autohide'),
            requirePressureToShow: s.get_boolean('require-pressure-to-show'),
            pressureThreshold: s.get_double('pressure-threshold'),
            autohideInFullscreen: s.get_boolean('autohide-in-fullscreen'),
            showDockUrgentNotify: s.get_boolean('show-dock-urgent-notify'),
            animationTime: s.get_double('animation-time'),
            showDelay: s.get_double('show-delay'),
            hideDelay: s.get_double('hide-delay'),

            preferredMonitor: s.get_int('preferred-monitor'),
            preferredMonitorByConnector: s.get_string('preferred-monitor-by-connector'),
            multiMonitor: s.get_boolean('multi-monitor'),

            showRunning: s.get_boolean('show-running'),
            runningAppsExclusions: s.get_strv('running-apps-exclusions'),
            showFavorites: s.get_boolean('show-favorites'),
            showTrash: s.get_boolean('show-trash'),
            showMounts: s.get_boolean('show-mounts'),
            showMountsOnlyMounted: s.get_boolean('show-mounts-only-mounted'),
            showMountsNetwork: s.get_boolean('show-mounts-network'),
            isolateLocations: s.get_boolean('isolate-locations'),
            showShowAppsButton: s.get_boolean('show-show-apps-button'),
            showAppsAtTop: s.get_boolean('show-apps-at-top'),
            disableOverviewOnStartup: s.get_boolean('disable-overview-on-startup'),
            hideTooltip: s.get_boolean('hide-tooltip'),
            danceUrgentApplications: s.get_boolean('dance-urgent-applications'),
            scrollToFocusedApplication: s.get_boolean('scroll-to-focused-application'),

            isolateWorkspaces: s.get_boolean('isolate-workspaces'),
            workspaceAgnosticUrgentWindows: s.get_boolean('workspace-agnostic-urgent-windows'),
            isolateMonitors: s.get_boolean('isolate-monitors'),

            clickAction: s.get_string('click-action'),
            scrollAction: s.get_string('scroll-action'),
            shiftClickAction: s.get_string('shift-click-action'),
            middleClickAction: s.get_string('middle-click-action'),
            shiftMiddleClickAction: s.get_string('shift-middle-click-action'),
            showWindowsPreview: s.get_boolean('show-windows-preview'),
            defaultWindowsPreviewToOpen: s.get_boolean('default-windows-preview-to-open'),
            previewSizeScale: s.get_double('preview-size-scale'),

            showIconsEmblems: s.get_boolean('show-icons-emblems'),
            showIconsNotificationsCounter: s.get_boolean('show-icons-notifications-counter'),
            applicationCounterOverridesNotifications: s.get_boolean('application-counter-overrides-notifications'),

            hotKeys: s.get_boolean('hot-keys'),
            hotkeysShowDock: s.get_boolean('hotkeys-show-dock'),
            hotkeysOverlay: s.get_boolean('hotkeys-overlay'),
            shortcutTimeout: s.get_double('shortcut-timeout'),
        };
    }

    /**
     * Freeform cloud offsets: folderId → {v:2, positions: appId → {x,y}} from
     * cloud bottom-center (legacy flat maps are migrated on read).
     * @returns {Record<string, unknown>}
     */
    getFolderCloudLayouts() {
        try {
            const raw = this._settings.get_string('folder-cloud-layouts') || '{}';
            const parsed = JSON.parse(raw);
            return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
                ? parsed
                : {};
        } catch {
            return {};
        }
    }

    /**
     * @param {string} folderId
     * @returns {Record<string, {x:number,y:number}>}
     */
    getFolderCloudLayout(folderId) {
        if (!folderId)
            return {};
        const all = this.getFolderCloudLayouts();
        const folder = all[folderId];
        if (!folder || typeof folder !== 'object' || Array.isArray(folder))
            return {};
        // v2: bottom-center relative
        if (folder.v === 2 && folder.positions && typeof folder.positions === 'object')
            return this._cleanCloudPositions(folder.positions);
        // Legacy flat appId → {x,y} was center-relative; shift to bottom-center.
        if (folder.v == null && !folder.positions) {
            const legacy = this._cleanCloudPositions(folder);
            if (!Object.keys(legacy).length)
                return {};
            return centerRelativeToBottom(legacy, 48);
        }
        return {};
    }

    /**
     * @param {string} folderId
     * @param {Record<string, {x:number,y:number}>} positions
     */
    setFolderCloudLayout(folderId, positions) {
        if (!folderId || !this._settings)
            return;
        const all = this.getFolderCloudLayouts();
        all[folderId] = {v: 2, positions: this._cleanCloudPositions(positions)};
        try {
            this._settings.set_string('folder-cloud-layouts', JSON.stringify(all));
        } catch (e) {
            console.error('GnomeX Dock: could not save cloud folder layout', e);
        }
    }

    /** @param {Record<string, {x?:number,y?:number}>} positions */
    _cleanCloudPositions(positions) {
        const clean = {};
        for (const [appId, pos] of Object.entries(positions ?? {})) {
            if (!appId || !pos || appId === 'v' || appId === 'positions')
                continue;
            const x = Number(pos.x);
            const y = Number(pos.y);
            if (!Number.isFinite(x) || !Number.isFinite(y))
                continue;
            clean[appId] = {x, y};
        }
        return clean;
    }
}
