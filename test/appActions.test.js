/**
 * Node tests for pure app action decision logic.
 */

import {describe, it} from 'node:test';
import assert from 'node:assert/strict';

import {
    decideAction,
    filterInterestingWindows,
    ClickAction,
} from '../src/dock/input/appActions.js';

const base = {
    running: true,
    focused: false,
    urgent: false,
    windowCount: 2,
    button: 1,
    modifiers: {shift: false, control: false},
    clickCount: 1,
    inOverview: false,
    appSpreadSupported: true,
};

describe('decideAction', () => {
    it('ctrl always launches', () => {
        assert.equal(decideAction(ClickAction.MINIMIZE, {
            ...base,
            modifiers: {shift: false, control: true},
        }), 'launch');
    });

    it('not running launches', () => {
        assert.equal(decideAction(ClickAction.MINIMIZE, {
            ...base,
            running: false,
        }), 'launch');
    });

    it('skip activates first', () => {
        assert.equal(decideAction(ClickAction.SKIP, base), 'activate-first');
    });

    it('launch launches', () => {
        assert.equal(decideAction(ClickAction.LAUNCH, base), 'launch');
    });

    it('quit quits', () => {
        assert.equal(decideAction(ClickAction.QUIT, base), 'quit');
    });

    it('cycle when focused', () => {
        assert.equal(decideAction(ClickAction.CYCLE_WINDOWS, {
            ...base,
            focused: true,
        }), 'cycle');
    });

    it('cycle activates when unfocused', () => {
        assert.equal(decideAction(ClickAction.CYCLE_WINDOWS, base), 'activate-first');
    });

    it('focus-minimize-or-previews minimizes focused single', () => {
        assert.equal(decideAction(ClickAction.FOCUS_MINIMIZE_OR_PREVIEWS, {
            ...base,
            focused: true,
            windowCount: 1,
        }), 'minimize-one');
    });

    it('focus-minimize-or-previews shows previews for multi', () => {
        assert.equal(decideAction(ClickAction.FOCUS_MINIMIZE_OR_PREVIEWS, {
            ...base,
            focused: true,
            windowCount: 3,
        }), 'previews');
    });

    it('focus-or-appspread uses spread when multi and focused', () => {
        assert.equal(decideAction(ClickAction.FOCUS_OR_APPSPREAD, {
            ...base,
            focused: true,
            windowCount: 3,
        }), 'app-spread');
    });

    it('focus-or-appspread falls back to previews', () => {
        assert.equal(decideAction(ClickAction.FOCUS_OR_APPSPREAD, {
            ...base,
            focused: true,
            windowCount: 3,
            appSpreadSupported: false,
        }), 'previews');
    });

    it('minimize-or-overview toggles overview for multi', () => {
        assert.equal(decideAction(ClickAction.MINIMIZE_OR_OVERVIEW, base),
            'overview-toggle');
    });
});

describe('filterInterestingWindows', () => {
    const wins = [
        {skip_taskbar: false, get_workspace: () => ({index: () => 0}), get_monitor: () => 0, urgent: false},
        {skip_taskbar: true, get_workspace: () => ({index: () => 0}), get_monitor: () => 0, urgent: false},
        {skip_taskbar: false, get_workspace: () => ({index: () => 1}), get_monitor: () => 0, urgent: true},
        {skip_taskbar: false, get_workspace: () => ({index: () => 0}), get_monitor: () => 1, urgent: false},
    ];

    // Adapt to whatever shape filterInterestingWindows expects
    function adapt(list) {
        return list.map(w => ({
            skipTaskbar: w.skip_taskbar,
            skip_taskbar: w.skip_taskbar,
            workspaceIndex: w.get_workspace().index(),
            monitorIndex: w.get_monitor(),
            get_workspace: w.get_workspace,
            get_monitor: w.get_monitor,
            urgent: w.urgent,
            demandsAttention: false,
        }));
    }

    it('drops skip-taskbar', () => {
        const out = filterInterestingWindows(adapt(wins), {
            isolateWorkspaces: false,
            isolateMonitors: false,
        });
        assert.equal(out.length, 3);
    });

    it('isolates workspace', () => {
        const out = filterInterestingWindows(adapt(wins), {
            activeWorkspaceIndex: 0,
            isolateWorkspaces: true,
            isolateMonitors: false,
            urgentAgnostic: false,
            isUrgent: w => w.urgent,
        });
        assert.ok(out.every(w => {
            const idx = w.get_workspace?.()?.index?.() ?? w.workspaceIndex;
            return idx === 0;
        }));
    });

    it('keeps urgent across workspaces when agnostic', () => {
        const out = filterInterestingWindows(adapt(wins), {
            activeWorkspaceIndex: 0,
            isolateWorkspaces: true,
            isolateMonitors: false,
            urgentAgnostic: true,
            isUrgent: w => !!(w.urgent || w.demandsAttention),
        });
        assert.ok(out.some(w => w.urgent));
    });
});
