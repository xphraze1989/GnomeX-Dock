import test from 'node:test';
import assert from 'node:assert/strict';

import {
    choosePrimaryWindowSeq,
    chooseExtraWindowSeqs,
    planAppWindows,
    planWindowSlots,
    PLACEMENT_MODE,
} from '../src/dock/windows/slotPolicy.js';
import {WindowSlotRegistry} from '../src/dock/windows/windowSlotRegistry.js';
import {dockedRestWidth, INSERT_SECONDS} from '../src/dock/layout/feel.js';

test('primary window prefers the seq already docked into the app icon', () => {
    assert.equal(choosePrimaryWindowSeq([10, 20, 30], 20), 20);
    assert.equal(choosePrimaryWindowSeq([10, 20, 30], 99), 10);
    assert.equal(choosePrimaryWindowSeq([10, 20, 30], null), 10);
    assert.equal(choosePrimaryWindowSeq([], null), null);
});

test('extra window seqs are every window except the primary', () => {
    assert.deepEqual(chooseExtraWindowSeqs([10, 20, 30], 10), [20, 30]);
    assert.deepEqual(chooseExtraWindowSeqs([10, 20, 30], 20), [10, 30]);
    assert.deepEqual(chooseExtraWindowSeqs([10], 10), []);
    assert.deepEqual(chooseExtraWindowSeqs([], null), []);
});

test('planAppWindows beside-app returns primary plus extras', () => {
    const plan = planAppWindows({
        seqs: [10, 20, 30],
        dockedAppSeq: 20,
        mode: PLACEMENT_MODE.BESIDE_APP,
    });
    assert.equal(plan.primary, 20);
    assert.deepEqual(plan.extras, [10, 30]);
    assert.equal(plan.mode, PLACEMENT_MODE.BESIDE_APP);
});

test('two open windows plan one win: extra beside the app', () => {
    const plan = planWindowSlots({
        apps: [{appId: 'org.gnome.Nautilus.desktop', seqs: [1, 2]}],
        dockedByApp: new Map(),
        existingWinSeqs: [],
    });
    assert.equal(plan.keys.length, 1);
    assert.equal(plan.keys[0].key, 'win:2');
    assert.equal(plan.keys[0].role, 'extra');
    assert.equal(plan.wanted.get(2), 'org.gnome.Nautilus.desktop');
    assert.deepEqual(plan.remove, []);
});

test('sticky primary while docked into app:', () => {
    const plan = planWindowSlots({
        apps: [{appId: 'org.gnome.Nautilus.desktop', seqs: [1, 2, 3]}],
        dockedByApp: {'org.gnome.Nautilus.desktop': 3},
        existingWinSeqs: [1, 2],
    });
    assert.deepEqual([...plan.wanted.keys()].sort(), [1, 2]);
    assert.ok(!plan.wanted.has(3));
});

test('undock while still open keeps win: in plan (not in remove)', () => {
    const model = {
        items: [{kind: 'window', seq: 2, appId: 'org.gnome.Nautilus.desktop'}],
        findWindowItemIndex(seq) {
            return this.items.findIndex(i => i.kind === 'window' && i.seq === seq);
        },
        syncWindowItems() {
            return false;
        },
    };
    const registry = new WindowSlotRegistry({getModel: () => model});
    registry.noteDocked('win:2', 2);
    registry.noteUndocked('win:2');

    const apps = [{appId: 'org.gnome.Nautilus.desktop', seqs: [1, 2]}];
    const plan = registry.plan(apps);
    assert.ok(plan.wanted.has(2));
    assert.ok(!plan.remove.includes('win:2'));
    assert.equal(registry.shouldKeepWindowKey(2, apps), true);
});

test('window close puts win: on remove', () => {
    const plan = planWindowSlots({
        apps: [{appId: 'org.gnome.Nautilus.desktop', seqs: [1]}],
        dockedByApp: new Map(),
        existingWinSeqs: [2],
    });
    assert.deepEqual(plan.remove, ['win:2']);
    assert.equal(plan.wanted.size, 0);
});

test('ensureDestination matches reconcile for an extra window', () => {
    const added = [];
    const registry = new WindowSlotRegistry({getModel: () => ({items: []})});
    const key = registry.ensureDestination({
        seq: 2,
        appId: 'org.gnome.Nautilus.desktop',
        seqs: [1, 2],
        appKeyOccupied: false,
        ensureAppSlot: () => 0,
        hasWindowItem: () => false,
        addWindowItem: (seq, appId) => added.push([seq, appId]),
    });
    assert.equal(key, 'win:2');
    assert.deepEqual(added, [[2, 'org.gnome.Nautilus.desktop']]);

    const plan = planWindowSlots({
        apps: [{appId: 'org.gnome.Nautilus.desktop', seqs: [1, 2]}],
        existingWinSeqs: [],
    });
    assert.ok(plan.wanted.has(2));
});

test('ensureDestination uses free app: for the primary window', () => {
    const registry = new WindowSlotRegistry({getModel: () => ({items: []})});
    const key = registry.ensureDestination({
        seq: 1,
        appId: 'org.gnome.Nautilus.desktop',
        seqs: [1, 2],
        appKeyOccupied: false,
        ensureAppSlot: () => 0,
        hasWindowItem: () => false,
        addWindowItem: () => {
            throw new Error('must not add win: for free primary');
        },
    });
    assert.equal(key, 'app:org.gnome.Nautilus.desktop');
});

test('insert growth opens from zero width to the icon size', () => {
    assert.equal(dockedRestWidth(0, 48, 0), 0);
    assert.ok(dockedRestWidth(0, 48, 0.5) > 0);
    assert.ok(dockedRestWidth(0, 48, 0.5) < 48);
    assert.equal(dockedRestWidth(0, 48, 1), 48);
    assert.ok(INSERT_SECONDS > 0);
});

test('docking into a finished insert grows from the icon size', () => {
    const from = dockedRestWidth(0, 48, 1);
    assert.equal(from, 48);
    assert.equal(dockedRestWidth(from, 120, 0), 48);
    assert.equal(dockedRestWidth(from, 120, 1), 120);
});
