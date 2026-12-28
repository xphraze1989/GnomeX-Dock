/**
 * Intellihide mode table: which windows may push the dock away.
 */

import {describe, it} from 'node:test';
import assert from 'node:assert/strict';

import {rectsOverlap, windowCountsForIntellihide} from '../src/dock/visibility/intellihideRules.js';

const visible = {onActiveWorkspace: true, showing: true};

describe('intellihide window rules', () => {
    it('counts only shown windows on the active workspace, in every mode', () => {
        for (const mode of ['ALL_WINDOWS', 'FOCUS_APPLICATION_WINDOWS', 'MAXIMIZED_WINDOWS', 'ALWAYS_ON_TOP', undefined]) {
            const base = {maximizedVertically: true, focusFullscreen: true, isFocusWindow: true};
            assert.equal(windowCountsForIntellihide(mode, {...base, onActiveWorkspace: false, showing: true}), false, String(mode));
            assert.equal(windowCountsForIntellihide(mode, {...base, onActiveWorkspace: true, showing: false}), false, String(mode));
        }
        assert.equal(windowCountsForIntellihide('ALL_WINDOWS', visible), true);
        assert.equal(windowCountsForIntellihide(undefined, visible), true);
    });

    it('focus-application mode ignores other apps unless above, side by side or a drop-down terminal', () => {
        const mode = 'FOCUS_APPLICATION_WINDOWS';
        const focusApp = {id: 'focus'};
        const topApp = {id: 'top'};
        const other = {...visible, focusApp, topApp, app: {id: 'other'}};
        assert.equal(windowCountsForIntellihide(mode, other), false);
        assert.equal(windowCountsForIntellihide(mode, {...other, app: focusApp}), true);
        assert.equal(windowCountsForIntellihide(mode, {...other, app: topApp}), true);
        assert.equal(windowCountsForIntellihide(mode, {...other, above: true}), true);
        assert.equal(windowCountsForIntellihide(mode, {...other, sideBySide: true}), true);
        assert.equal(windowCountsForIntellihide(mode, {...other, wmClass: 'DropDownTerminalWindow'}), true);
        assert.equal(windowCountsForIntellihide(mode, {...other, focusApp: null}), true,
            'without a focus app every window counts');
    });

    it('maximized mode counts maximized or fullscreen windows only', () => {
        const mode = 'MAXIMIZED_WINDOWS';
        assert.equal(windowCountsForIntellihide(mode, visible), false);
        assert.equal(windowCountsForIntellihide(mode, {...visible, maximizedVertically: true}), true);
        assert.equal(windowCountsForIntellihide(mode, {...visible, maximizedHorizontally: true}), true);
        assert.equal(windowCountsForIntellihide(mode, {...visible, fullscreen: true}), true);
    });

    it('always-on-top mode counts only the focused window when it is fullscreen', () => {
        const mode = 'ALWAYS_ON_TOP';
        assert.equal(windowCountsForIntellihide(mode, {...visible, focusFullscreen: true, isFocusWindow: true}), true);
        assert.equal(windowCountsForIntellihide(mode, {...visible, focusFullscreen: true, isFocusWindow: false}), false);
        assert.equal(windowCountsForIntellihide(mode, {...visible, focusFullscreen: false, isFocusWindow: true}), false);
    });

    it('rectsOverlap treats touching edges as apart and handles negative world coordinates', () => {
        const dock = {x: 300, y: 1000, width: 600, height: 80};
        assert.equal(rectsOverlap({x: 0, y: 0, width: 1920, height: 1000}, dock), false);
        assert.equal(rectsOverlap({x: 0, y: 0, width: 1920, height: 1001}, dock), true);
        assert.equal(rectsOverlap({x: -500, y: 990, width: 801, height: 20}, dock), true);
        assert.equal(rectsOverlap({x: -500, y: 990, width: 800, height: 20}, dock), false);
        assert.equal(rectsOverlap(null, dock), false);
    });
});
