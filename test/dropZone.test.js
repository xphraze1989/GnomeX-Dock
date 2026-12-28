import {describe, it} from 'node:test';
import assert from 'node:assert/strict';

import {dropZone, placeInRow} from '../src/dock/drag/dropZone.js';

const icon = {x: 100, width: 90};

describe('drop zones', () => {
    it('splits an icon into before, into, and after', () => {
        assert.equal(dropZone(icon, 100), 'before');
        assert.equal(dropZone(icon, 122), 'before');
        assert.equal(dropZone(icon, 130), 'into');
        assert.equal(dropZone(icon, 160), 'into');
        assert.equal(dropZone(icon, 170), 'after');
        assert.equal(dropZone(icon, 189), 'after');
    });

    it('groups only in the middle, and only when that icon accepts it', () => {
        const row = [{x: 0, width: 90}, {x: 100, width: 90}, {x: 200, width: 90}];
        const groupSecond = index => index === 1;

        assert.deepEqual(placeInRow(row, 10, groupSecond), {index: 0, into: null});
        assert.deepEqual(placeInRow(row, 140, groupSecond), {index: 1, into: 1});
        assert.deepEqual(placeInRow(row, 50, groupSecond), {index: 0, into: null});
        assert.deepEqual(placeInRow(row, 170, groupSecond), {index: 2, into: null});
        assert.deepEqual(placeInRow(row, 270, groupSecond), {index: 3, into: null});
        assert.deepEqual(placeInRow(row, 40, () => false), {index: 0, into: null});
    });

    it('keeps a group while the pointer is still on that icon', () => {
        const row = [{x: 0, width: 90}, {x: 100, width: 90}];
        assert.deepEqual(placeInRow(row, 108, () => true, 1), {index: 1, into: 1});
        assert.deepEqual(placeInRow(row, 10, () => true, 1), {index: 0, into: null});
    });

    it('treats the gap before an icon as an insert', () => {
        const row = [{x: 0, width: 40}, {x: 80, width: 40}];
        assert.deepEqual(placeInRow(row, 60, () => true), {index: 1, into: null});
    });
});
