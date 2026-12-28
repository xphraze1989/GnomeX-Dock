/**
 * Frame clock adapter with a fake Clutter.Timeline.
 */

import {describe, it} from 'node:test';
import assert from 'node:assert/strict';

import {attachFrameClock} from '../engine/adapters/frameClock.js';

function fakeClutter() {
    const timelines = [];
    return {
        timelines,
        Timeline: {
            new_for_actor() {
                const tl = {
                    delta: 16,
                    running: false,
                    handlers: [],
                    set_repeat_count() {},
                    connect(_signal, fn) {
                        this.handlers.push(fn);
                    },
                    get_delta() {
                        return this.delta;
                    },
                    start() {
                        this.running = true;
                    },
                    stop() {
                        this.running = false;
                    },
                    frame() {
                        for (const fn of this.handlers)
                            fn();
                    },
                };
                timelines.push(tl);
                return tl;
            },
        },
    };
}

describe('frame clock', () => {
    it('passes the clamped step and the raw delta, and stops once idle', () => {
        const Clutter = fakeClutter();
        const seen = [];
        let busy = true;
        const clock = attachFrameClock({
            Clutter,
            actor: {},
            onFrame: (dt, raw) => seen.push([dt, raw]),
            needed: () => busy,
        });
        clock.ensure();
        clock.ensure();
        assert.equal(Clutter.timelines.length, 1, 'one timeline per scene');
        const tl = Clutter.timelines[0];
        tl.delta = 100;
        tl.frame();
        assert.deepEqual(seen[0], [1 / 30, 0.1]);
        busy = false;
        tl.frame();
        assert.equal(tl.running, false);
        tl.frame();
        assert.equal(seen.length, 2, 'a stopped clock does not call onFrame');
    });

    it('logs the first frame failure and then only every 600th', () => {
        const Clutter = fakeClutter();
        const errors = [];
        const original = console.error;
        console.error = (...args) => errors.push(args);
        try {
            const clock = attachFrameClock({
                Clutter,
                actor: {},
                onFrame: () => {
                    throw new Error('boom');
                },
                needed: () => true,
            });
            clock.ensure();
            for (let i = 0; i < 1200; i++)
                Clutter.timelines[0].frame();
        } finally {
            console.error = original;
        }
        assert.equal(errors.length, 3);
        assert.match(String(errors[1][0]), /600 times/);
    });
});
