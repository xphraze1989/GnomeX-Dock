/**
 * Engine tests. These run in Node and do not open a GNOME session.
 */

import {describe, it} from 'node:test';
import assert from 'node:assert/strict';

import {
    createScene,
    gridFromRect,
    resampleGrid,
    tessellate,
    heldRect,
    DEFAULT_SPRING,
} from '../engine/index.js';

function rect(x, y = 0, width = 40, height = 40) {
    return {x, y, width, height};
}

describe('spring retarget', () => {
    it('keeps velocity when the target changes', () => {
        const scene = createScene();
        const goal = scene.signal(rect(0));
        const body = scene.createObject({
            id: 'mover',
            kind: 'surface',
            geometry: goal,
            motion: 'spring',
            mesh: {controls: [4, 4], subdivisions: 1},
        });
        goal.set(rect(400));
        for (let i = 0; i < 8; i++)
            scene.step(1 / 60);
        const mid = scene.getWorldRect(body).x;
        assert.ok(mid > 20 && mid < 400, `mid=${mid}`);
        goal.set(rect(mid));
        scene.step(1 / 60);
        assert.ok(scene.getWorldRect(body).x > mid + 0.5);
        scene.dispose();
    });

    it('follows a target that moves every frame and then settles on the last one', () => {
        const scene = createScene();
        const goal = scene.signal(rect(0, 0, 20, 20));
        const body = scene.createObject({
            id: 'chaser',
            kind: 'icon',
            geometry: goal,
            motion: 'spring',
            mesh: {controls: [4, 4], subdivisions: 2},
        });
        let dest = 0;
        let prev = 0;
        let maxDelta = 0;
        for (let i = 0; i < 30; i++) {
            dest += 10;
            goal.set(rect(dest, 0, 20, 20));
            const beforeStep = scene.getWorldRect(body).x;
            scene.step(1 / 60);
            const x = scene.getWorldRect(body).x;
            assert.equal(beforeStep === dest, false);
            maxDelta = Math.max(maxDelta, Math.abs(x - prev));
            prev = x;
        }
        assert.ok(maxDelta < dest, `delta ${maxDelta} traveled as one jump`);
        const steps = scene.runUntilSettled();
        assert.ok(steps < 600);
        assert.equal(scene.getWorldRect(body).x, dest);
        assert.equal(scene.needsFrame, false);
        const idleSteps = scene.diagnostics().steps;
        scene.step(1 / 60);
        assert.equal(scene.diagnostics().steps, idleSteps);
        assert.equal(scene.getWorldVertices(body).length, 16);
        assert.equal(scene.getRenderVertices(body).vertices.length, (3 * 2 + 1) ** 2);
        scene.dispose();
    });

    it('uses rigid follow after a settled spring when settle mode is rigid', () => {
        const scene = createScene();
        const goal = scene.signal(rect(0));
        const body = scene.createObject({
            id: 'window',
            kind: 'window',
            geometry: goal,
            motion: 'spring',
            settle: {mode: 'rigid', epsilonPx: 0.5, velocityEpsilonPxPerSec: 2},
            mesh: {controls: [4, 4], subdivisions: 1},
        });
        goal.set(rect(300));
        assert.equal(scene.getWorldRect(body).x, 0);
        const steps = scene.runUntilSettled();
        assert.ok(steps > 1);
        assert.equal(scene.getWorldRect(body).x, 300);
        goal.set(rect(360));
        assert.equal(scene.getWorldRect(body).x, 360);
        assert.equal(scene.needsFrame, false);
        scene.dispose();
    });
});

describe('mesh', () => {
    it('resamples 2x2 to 4x4 preserving corners and affine quads', () => {
        const affine = (u, v) => ({
            x: 5 + u * 100 + v * 20,
            y: -4 + u * 10 + v * 50,
        });
        const coarse = {
            cols: 2,
            rows: 2,
            vertices: [0, 1].flatMap(r => [0, 1].map(c => {
                const u = c;
                const v = r;
                const p = affine(u, v);
                return {c, r, u, v, x: p.x, y: p.y};
            })),
        };
        const before = JSON.stringify(coarse);
        const fine = resampleGrid(coarse, 4, 4);
        assert.equal(JSON.stringify(coarse), before);
        assert.equal(fine.vertices.length, 16);
        const corner = (u, v) => fine.vertices.find(vertex => vertex.u === u && vertex.v === v);
        for (const u of [0, 1]) {
            for (const v of [0, 1]) {
                const p = corner(u, v);
                const expected = affine(u, v);
                assert.ok(Math.abs(p.x - expected.x) < 1e-9);
                assert.ok(Math.abs(p.y - expected.y) < 1e-9);
            }
        }
        for (const vertex of fine.vertices) {
            const expected = affine(vertex.u, vertex.v);
            assert.ok(Math.abs(vertex.x - expected.x) < 1e-6);
            assert.ok(Math.abs(vertex.y - expected.y) < 1e-6);
        }
    });

    it('tessellates without changing control vertices', () => {
        const controls = gridFromRect({x: 10, y: 20, width: 90, height: 30}, 4, 4);
        const before = JSON.stringify(controls);
        const render = tessellate(controls, 6);
        assert.equal(JSON.stringify(controls), before);
        assert.equal(render.cols, 3 * 6 + 1);
        assert.equal(render.vertices.length, (3 * 6 + 1) ** 2);
        assert.equal(render.vertices[0].x, 10);
        assert.equal(render.vertices.at(-1).x, 100);
        assert.equal(render.vertices.at(-1).y, 50);
    });
});

describe('scene lifetime', () => {
    it('rejects cycles, snapshots, and duplicate ids', () => {
        const scene = createScene();
        const a = scene.derived(() => b.get() + 1);
        const b = scene.derived(() => a.get() + 1);
        assert.throws(() => a.get(), /reactive cycle/);
        assert.throws(() => scene.createObject({
            id: 'plain',
            geometry: rect(0),
            motion: 'rigid',
        }), /live signal or derived/);
        const width = scene.signal(10);
        const geometry = scene.derived(() => rect(width.get()));
        const obj = scene.createObject({
            id: 'bar',
            geometry,
            motion: 'rigid',
            mesh: {controls: [4, 4], subdivisions: 1},
        });
        assert.throws(() => scene.createObject({
            id: 'bar',
            geometry,
            motion: 'rigid',
        }), /duplicate/);
        scene.destroy(obj);
        assert.equal(scene.getWorldRect(obj), null);
        scene.dispose();
        assert.throws(() => width.set(12), /disposed/);
    });

    it('notifies a derived once per batch and drops subscriptions on dispose', () => {
        const scene = createScene();
        const width = scene.signal(1);
        const height = scene.signal(1);
        const box = scene.derived(() => rect(0, 0, width.get(), height.get()));
        let calls = 0;
        const unsub = box.subscribe(() => calls++);
        scene.transaction(() => {
            width.set(4);
            height.set(5);
            width.set(6);
        });
        assert.equal(calls, 1);
        assert.equal(box.get().width, 6);
        assert.equal(box.get().height, 5);
        width.set(6);
        assert.equal(calls, 1);
        unsub();
        width.set(7);
        assert.equal(calls, 1);
        box.dispose();
        height.set(9);
        assert.equal(calls, 1);
        assert.throws(() => box.get(), /disposed/);
        scene.dispose();
    });
});

describe('apply and snap', () => {
    it('holds the grabbed point and then springs onto a moving target without jumping', () => {
        const scene = createScene();
        const pointer = scene.signal({x: 30, y: 25});
        const item = scene.adopt('item', {x: 10, y: 10, width: 40, height: 20});
        assert.deepEqual(scene.getWorldRect(item), {x: 10, y: 10, width: 40, height: 20});

        scene.apply(item, pointer);
        assert.deepEqual(scene.getWorldRect(item), {x: 10, y: 10, width: 40, height: 20});
        pointer.set({x: 80, y: 40});
        const held = scene.getWorldRect(item);
        assert.deepEqual(held, {x: 60, y: 25, width: 40, height: 20});
        assert.equal(held.x + (30 - 10), 80);
        assert.equal(held.y + (25 - 10), 40);

        const place = scene.signal({x: 300, y: 8, width: 48, height: 48});
        scene.snap(item, place);
        assert.deepEqual(scene.getWorldRect(item), held);
        assert.equal(scene.needsFrame, true);
        scene.step(1 / 60);
        const after = scene.getWorldRect(item);
        assert.ok(after.x > held.x && after.x < 300, `x=${after.x}`);
        assert.notEqual(after.x, 300);

        place.set({x: 180, y: 8, width: 48, height: 48});
        const redirected = scene.getWorldRect(item);
        assert.ok(Math.abs(redirected.x - after.x) < 0.01, `teleported to ${redirected.x}`);
        scene.runUntilSettled();
        assert.deepEqual(scene.getWorldRect(item), {x: 180, y: 8, width: 48, height: 48});
        scene.dispose();
    });
});

describe('heldRect', () => {
    it('keeps the grabbed point under the pointer', () => {
        const icon = {x: 100, y: 200, width: 40, height: 40};
        const press = {x: 110, y: 220};
        const moved = heldRect(icon, press, {x: 400, y: 500});
        assert.deepEqual(moved, {x: 390, y: 480, width: 40, height: 40});
        assert.equal(moved.x + (press.x - icon.x), 400);
        assert.equal(moved.y + (press.y - icon.y), 500);
    });

    it('stays put when the pointer has not moved, including off screen', () => {
        const icon = {x: -20, y: 1040, width: 64, height: 80};
        const origin = {x: icon.x, y: icon.y};
        assert.deepEqual(heldRect(icon, origin, origin), icon);
        assert.equal(heldRect(null, origin, origin), null);
        assert.equal(heldRect({x: 0, y: 0, width: 0, height: 10}, origin, origin), null);
    });
});

describe('spring preset', () => {
    it('uses one internal spring definition', () => {
        assert.equal(DEFAULT_SPRING.stiffness, 280);
        assert.equal(DEFAULT_SPRING.damping, 34);
        assert.equal(DEFAULT_SPRING.mass, 1);
        assert.equal(DEFAULT_SPRING.positionEpsilon, 0.5);
        assert.equal(DEFAULT_SPRING.velocityEpsilon, 2);
    });
});
