import test from 'node:test';
import assert from 'node:assert/strict';
import {createScene, easeInOut, interpolate} from '../engine/index.js';
import {applyOpacity, applyVisible} from '../engine/adapters/actorBox.js';

test('ease-in-out is bounded, symmetric and slow at both ends', () => {
    assert.equal(easeInOut(-1), 0);
    assert.equal(easeInOut(2), 1);
    assert.equal(easeInOut(0.5), 0.5);
    assert.ok(easeInOut(0.25) < 0.25);
    assert.equal(easeInOut(0.25), 1 - easeInOut(0.75));
    assert.equal(easeInOut(0.75, 0.5, 1), 0.5);
    assert.throws(() => easeInOut(0, 0, 0), RangeError);
});

test('a reversible phase samples live rectangles and sleeps at either end', () => {
    const scene = createScene();
    const a = scene.signal({x: -200, y: 20, width: 40, height: 40});
    const b = scene.signal({x: 100, y: -40, width: 80, height: 60});
    const phase = scene.createScalar({id: 'phase', motion: 'linear', speed: 8});
    const geometry = scene.derived(() =>
        interpolate(a.get(), b.get(), easeInOut(phase.presented.get())));
    const surface = scene.createObject({id: 'surface', geometry});
    const rect = () => scene.getWorldRect(surface);
    phase.setTarget(1);
    scene.step(1 / 32);
    const first = rect();
    scene.step(1 / 32);
    assert.deepEqual(rect(), {x: -50, y: -10, width: 60, height: 50});
    phase.setTarget(0);
    assert.equal(rect().x, -50);
    scene.step(1 / 32);
    assert.deepEqual(rect(), first);
    a.set({...a.get(), x: -150.5});
    assert.ok(rect().x > first.x);
    scene.runUntilSettled();
    assert.deepEqual(rect(), a.get());
    assert.equal(scene.needsFrame, false);
    phase.setTarget(1);
    scene.step(1 / 32);
    b.set({...b.get(), y: -123.25});
    scene.runUntilSettled();
    assert.deepEqual(rect(), b.get());
    assert.equal(scene.needsFrame, false);
    scene.dispose();
});

test('alpha reaches byte endpoints, rounds once and ignores non-finite input', () => {
    const actor = {};
    applyOpacity(actor, interpolate(0.25, 0.75, 0.5));
    assert.equal(actor.opacity, 128);
    applyOpacity(actor, NaN);
    assert.equal(actor.opacity, 128);
    applyOpacity(actor, -0.5);
    assert.equal(actor.opacity, 0);
    applyOpacity(actor, 2);
    assert.equal(actor.opacity, 255);
    applyVisible(actor, false);
    assert.equal(actor.opacity, 0);
    applyVisible(actor, true);
    assert.equal(actor.opacity, 255);
});
