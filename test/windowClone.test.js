/**
 * Window-clone adapter: never hands a non-finite rect or pose to Clutter.
 */

import {describe, it} from 'node:test';
import assert from 'node:assert/strict';

import {applyClonePose, placeClone} from '../engine/adapters/windowClone.js';

function fakeClone() {
    const writes = [];
    return {
        width: 400,
        height: 300,
        translation_x: 0,
        translation_y: 0,
        writes,
        set_position(x, y) {
            writes.push(['position', x, y]);
        },
        set_size(w, h) {
            writes.push(['size', w, h]);
        },
        set_pivot_point(x, y) {
            writes.push(['pivot', x, y]);
        },
        set_scale(x, y) {
            writes.push(['scale', x, y]);
        },
    };
}

describe('window clone adapter', () => {
    it('skips a placement with NaN coordinates, as reported by an unallocated actor', () => {
        const clone = fakeClone();
        assert.equal(placeClone(clone, NaN, 10, 400, 300), false);
        assert.deepEqual(clone.writes, []);
        assert.equal(placeClone(clone, -20, 10, 400, 300), true, 'negative world positions are valid');
        assert.deepEqual(clone.writes, [['position', -20, 10], ['size', 400, 300]]);
    });

    it('keeps the last pose when the slot rect is not finite', () => {
        const clone = fakeClone();
        applyClonePose(clone, {sx: 0.5, sy: 0.5, tx: 12, ty: 34});
        applyClonePose(clone, {sx: NaN, sy: 0.5, tx: 0, ty: 0});
        applyClonePose(clone, {sx: Infinity, sy: 1, tx: 0, ty: 0});
        assert.equal(clone.translation_x, 12);
        assert.equal(clone.translation_y, 34);
        assert.deepEqual(clone.writes.filter(w => w[0] === 'scale'), [['scale', 0.5, 0.5]]);
    });
});
