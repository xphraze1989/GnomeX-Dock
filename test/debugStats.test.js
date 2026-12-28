import {describe, it} from 'node:test';
import assert from 'node:assert/strict';

import {frameStats} from '../src/dock/debugStats.js';

describe('debug frame stats', () => {
    it('reports average fps and the slowest 1%', () => {
        const times = Array.from({length: 100}, () => 1000 / 60);
        times[0] = 100;
        const stats = frameStats(times);
        assert.ok(Math.abs(stats.fps - (100 / (99 / 60 + 0.1))) < 0.01);
        assert.ok(Math.abs(stats.low - 10) < 0.01);
    });

    it('returns null when nothing has been drawn', () => {
        assert.equal(frameStats([]), null);
    });
});
