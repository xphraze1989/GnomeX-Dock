import assert from 'node:assert/strict';
import test from 'node:test';
import {extractMember, folderOrder, insertMember} from '../src/dock/contents/appFolders/order.js';

test('a folder reorder retains hidden and excluded IDs without adding category-only entries unnecessarily', () => {
    const raw = ['hidden', 'A', 'excluded', 'B', 'unavailable'];
    const visible = ['A', 'B', 'C', 'D', 'E'];
    assert.deepEqual(folderOrder(raw, visible, ['B', 'A', 'C', 'D', 'E']),
        ['hidden', 'B', 'excluded', 'A', 'unavailable']);
    assert.deepEqual(folderOrder(raw, visible, ['A', 'D', 'B', 'C', 'E']),
        ['hidden', 'A', 'excluded', 'D', 'unavailable', 'B']);
    assert.deepEqual(folderOrder([], visible, ['E', 'A', 'B', 'C', 'D']), ['E']);
    assert.deepEqual(folderOrder([], visible, ['B', 'C', 'D', 'E', 'A']), ['B', 'C', 'D', 'E']);
});

test('folder reorder rejects stale order, additions, removals and duplicates', () => {
    assert.equal(folderOrder(['B', 'A'], ['A', 'B'], ['B', 'A']), null);
    assert.equal(folderOrder(['A', 'B'], ['A', 'B'], ['C', 'A']), null);
    assert.equal(folderOrder(['A', 'B'], ['A', 'B'], ['A']), null);
    assert.equal(folderOrder(['A', 'B'], ['A', 'B'], ['A', 'A']), null);
});

test('transfers preserve category rules, filtered apps and unrelated exclusions', () => {
    const stored = ['A', 'hidden', 'B'];
    const visible = ['A', 'B', 'C', 'D'];
    assert.deepEqual(extractMember(stored, ['old'], visible, 'C', true),
        {apps: stored, excluded: ['old', 'C']});
    assert.deepEqual(extractMember(stored, ['old'], visible, 'A', true),
        {apps: ['hidden', 'B'], excluded: ['old', 'A']});
    assert.deepEqual(extractMember(['A'], [], ['A'], 'A', false), {apps: [], excluded: []});
    assert.deepEqual(insertMember(stored, ['old', 'X'], visible, 'X', 3),
        {apps: ['A', 'hidden', 'B', 'C', 'X'], excluded: ['old']});
    assert.deepEqual(insertMember(['A', 'X', 'B'], [], ['A', 'B'], 'X', 0),
        {apps: ['X', 'A', 'B'], excluded: []});
});

test('a failed transfer cannot introduce duplicates or move an absent app', () => {
    assert.equal(extractMember(['A'], [], ['A'], 'B', true), null);
    assert.equal(extractMember(['A'], ['A'], ['A'], 'A', true), null);
    assert.equal(insertMember(['A'], [], ['A'], 'A', 0), null);
    assert.equal(insertMember(['A'], [], ['A'], 'B', 2), null);
    assert.equal(insertMember(['B', 'A'], [], ['A', 'B'], 'C', 0), null);
});
