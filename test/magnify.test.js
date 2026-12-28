/**
 * Node tests for the pure magnification math.
 * Run: node --test test/magnify.test.js
 */

import {describe, it} from 'node:test';
import assert from 'node:assert/strict';

import {
    hannAt,
    computeScales,
    computeLayout,
    layoutFrame,
    clamp,
} from '../src/dock/layout/magnify.js';

describe('hannAt', () => {
    it('peaks at 1 when rest center equals pointer', () => {
        const v = hannAt(100, 100, 200);
        assert.ok(Math.abs(v - 1) < 1e-9, `expected 1, got ${v}`);
    });

    it('is 0 outside the effect window', () => {
        assert.equal(hannAt(0, 100, 200), 0);
        assert.equal(hannAt(200, 100, 200), 0);
        assert.equal(hannAt(300, 100, 200), 0);
    });

    it('has no flat plateau: 1px off center is strictly less than peak', () => {
        const peak = hannAt(100, 100, 280);
        const left = hannAt(99, 100, 280);
        const right = hannAt(101, 100, 280);
        assert.equal(peak, 1);
        assert.ok(left < peak, `left ${left} should be < peak`);
        assert.ok(right < peak, `right ${right} should be < peak`);
        assert.ok(Math.abs(left - right) < 1e-9, 'symmetric');
    });

    it('is smooth and positive inside the window', () => {
        const mid = hannAt(50, 100, 200);
        assert.ok(mid > 0 && mid < 1);
    });
});

describe('computeScales', () => {
    it('returns rest scale when envelope is 0', () => {
        const scales = computeScales([0, 50, 100], 50, 200, 0, 2);
        assert.deepEqual(scales, [1, 1, 1]);
    });

    it('peaks only on the icon nearest the pointer', () => {
        const centers = [0, 60, 120, 180];
        const scales = computeScales(centers, 60, 240, 1, 2);
        const max = Math.max(...scales);
        assert.ok(Math.abs(scales[1] - max) < 1e-9);
        assert.ok(scales[1] > scales[0]);
        assert.ok(scales[1] > scales[2]);
    });

    it('icons outside the effect width stay at scale 1', () => {
        const centers = [0, 500];
        const scales = computeScales(centers, 0, 100, 1, 2);
        assert.ok(scales[0] > 1);
        assert.equal(scales[1], 1);
    });
});

describe('computeLayout / cursor anchor', () => {
    it('keeps the rest-space point under the pointer under the pointer', () => {
        const elements = [
            {p1: 0, p2: 48, center: 24},
            {p1: 56, p2: 104, center: 80},
            {p1: 112, p2: 160, center: 136},
        ];
        const pointer = 80;
        const scales = computeScales(
            elements.map(e => e.center), pointer, 200, 1, 2);
        const layout = computeLayout(elements, scales, pointer);

        // Reconstruct mapped pointer within the scaled strip.
        const {bounds, newBounds, shift} = layout;
        let i = 0;
        while (i < bounds.length - 2 && bounds[i + 1] < pointer)
            i++;
        const mapped = newBounds[i] + (pointer - bounds[i]) * scales[i] + shift;
        assert.ok(Math.abs(mapped - pointer) < 1e-6,
            `anchor drift: mapped=${mapped} pointer=${pointer}`);
    });

    it('neighbors outside the bulge only translate, scale stays 1', () => {
        const elements = [];
        for (let i = 0; i < 8; i++) {
            const p1 = i * 56;
            elements.push({p1, p2: p1 + 48, center: p1 + 24});
        }
        const pointer = elements[3].center;
        const frame = layoutFrame(elements, pointer, 160, 1, 2);
        // Far icons
        assert.equal(frame.scales[0], 1);
        assert.equal(frame.scales[7], 1);
        // Far icons still move (centers differ from rest) due to shift / growth
        assert.ok(Math.abs(frame.centers[0] - elements[0].center) > 0.01 ||
                  Math.abs(frame.centers[7] - elements[7].center) > 0.01);
    });
});

describe('clamp', () => {
    it('clamps to range', () => {
        assert.equal(clamp(5, 0, 3), 3);
        assert.equal(clamp(-1, 0, 3), 0);
        assert.equal(clamp(2, 0, 3), 2);
    });
});
