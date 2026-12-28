/**
 * When a dock click may play the unminimize genie.
 */

import {describe, it} from 'node:test';
import assert from 'node:assert/strict';

import {isSteamClient, planUnminimize, shouldDockMinimized} from '../src/dock/windows/restorePlan.js';

describe('Steam client class matching', () => {
    it('matches the XWayland client with or without a reported instance', () => {
        assert.equal(isSteamClient('steam', 'steamwebhelper'), true);
        assert.equal(isSteamClient('Steam', null), true);
        assert.equal(isSteamClient('Steamwebhelper', 'steamwebhelper'), true);
    });

    it('does not select games or other web views based on a substring', () => {
        assert.equal(isSteamClient('steam_app_570', 'steam'), false);
        assert.equal(isSteamClient('steam', 'steam_app_570'), false);
        assert.equal(isSteamClient('steamoverlay', 'steamwebhelper'), false);
        assert.equal(isSteamClient('Chromium', 'steam'), false);
        assert.equal(isSteamClient(null, null), false);
    });
});

describe('planUnminimize', () => {
    it('plays immediately on the current workspace', () => {
        assert.deepEqual(planUnminimize({
            windowWorkspace: 0,
            activeWorkspace: 0,
        }), {
            leaveOverview: false,
            activateWorkspace: false,
            play: true,
        });
    });

    it('leaves the overview or app grid before anything else', () => {
        assert.deepEqual(planUnminimize({
            overviewInTheWay: true,
            windowWorkspace: 2,
            activeWorkspace: 0,
        }), {
            leaveOverview: true,
            activateWorkspace: false,
            play: false,
        });
    });

    it('switches workspace once, then waits until the switch finishes', () => {
        assert.deepEqual(planUnminimize({
            windowWorkspace: 2,
            activeWorkspace: 0,
        }), {
            leaveOverview: false,
            activateWorkspace: true,
            play: false,
        });
        assert.deepEqual(planUnminimize({
            windowWorkspace: 2,
            activeWorkspace: 0,
            workspaceRequested: true,
            switchInProgress: true,
        }).play, false);
        assert.equal(planUnminimize({
            windowWorkspace: 2,
            activeWorkspace: 2,
            workspaceRequested: true,
            switchInProgress: true,
        }).play, false);
        assert.equal(planUnminimize({
            windowWorkspace: 2,
            activeWorkspace: 2,
            workspaceRequested: true,
            switchInProgress: false,
        }).play, true);
    });

    it('does not switch a window that is on every workspace', () => {
        assert.equal(planUnminimize({
            onAllWorkspaces: true,
            windowWorkspace: 3,
            activeWorkspace: 0,
        }).play, true);
    });

    it('plays when the window has no workspace to switch to', () => {
        assert.equal(planUnminimize({
            windowWorkspace: null,
            activeWorkspace: 1,
        }).play, true);
    });
});

describe('shouldDockMinimized', () => {
    it('docks a minimized app window', () => {
        assert.equal(shouldDockMinimized({minimized: true}), true);
    });

    it('leaves open windows and taskbar-skipped windows alone', () => {
        assert.equal(shouldDockMinimized({minimized: false}), false);
        assert.equal(shouldDockMinimized(null), false);
        assert.equal(shouldDockMinimized({minimized: true, skip_taskbar: true}), false);
        assert.equal(shouldDockMinimized({minimized: true, skipTaskbar: true}), false);
    });
});
