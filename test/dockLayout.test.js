/**
 * Dock layout tests. The layout is dock code built on the engine.
 * Node only: no GNOME session.
 */

import {describe, it} from 'node:test';
import assert from 'node:assert/strict';

import {createScene} from '../engine/index.js';
import {createDockLayout} from '../src/dock/layout/dockLayout.js';
import {dockStrip as layoutDockStrip, PADDING_X as DOCK_PADDING_X, PADDING_Y as DOCK_PADDING_Y, shelfMetrics} from '../src/dock/layout/strip.js';
import {slotPresentation} from '../src/dock/layout/present.js';
import {applyActorBox} from '../engine/adapters/actorBox.js';

const MONITOR = {x: 0, y: 0, width: 1920, height: 1080};

function publish(layout, monitor, slotWidths, iconSize = 48, spacing = 8) {
    layout.publish({monitor, iconSize, spacing, slotWidths});
}

describe('reactive dock layout', () => {
    it('keeps the glass shoulders and optical baseline fixed through zoom and slide', () => {
        for (const size of [24, 37, 48, 64, 96]) {
            const scene = createScene();
            const layout = createDockLayout(scene, {iconSize: size, spacing: 6});
            const shelf = shelfMetrics(size);
            layout.setChrome({monitor: MONITOR, iconSize: size, spacing: 6, ...shelf});
            layout.sync(['a', 'b', 'c'].map(id => ({id, restWidth: size})));
            const allocation = layout.allocationRect();
            assert.equal(shelf.front + shelf.lip, allocation.height);
            assert.ok(shelf.back < shelf.mirror && shelf.mirror < shelf.front);
            assert.ok(shelf.inset < shelf.paddingX);
            assert.deepEqual(layout.backgroundWorld(), allocation);
            const rest = layout.restRectFor('a');
            layout.setPointer(rest.x + size / 2);
            layout.setEffectWidth(320);
            layout.setMaxScale(3);
            layout.setEnvelopeTarget(1);
            layout.slideTo({to: 17, duration: 0.1});
            scene.runUntilSettled();
            const glass = layout.backgroundWorld();
            const first = layout.worldRectFor('a');
            const last = layout.worldRectFor('c');
            assert.ok(Math.abs(first.x - glass.x - shelf.paddingX) < 1e-6);
            assert.ok(Math.abs(glass.x + glass.width - last.x - last.width - shelf.paddingX) < 1e-6);
            const pose = slotPresentation(rest, first, layout.slideOffset());
            assert.ok(Math.abs(pose.scale - 3) < 1e-6);
            const contact = rest.y + size + pose.translationY - shelf.footInset * pose.scale;
            assert.ok(Math.abs(contact - allocation.y - shelf.mirror) < 1e-6);
            assert.equal(scene.needsFrame, false);
            scene.dispose();
        }
    });

    it('updates the background and every slot once per transaction', () => {
        const scene = createScene();
        const layout = createDockLayout(scene, {iconSize: 48, spacing: 8});
        let calls = 0;
        let seen = null;
        layout.dockRect.subscribe(() => {
            calls++;
            seen = {
                dock: {...layout.dockRect.get()},
                slots: layout.layout.get().slots.map(slot => ({...slot})),
            };
        });

        publish(layout, MONITOR, [48, 48, 64]);
        assert.equal(calls, 1);

        const iconsWidth = 48 + 48 + 64 + 8 * 2;
        const width = Math.round(iconsWidth + DOCK_PADDING_X * 2);
        const height = 48 + DOCK_PADDING_Y * 2;
        const x = Math.round((1920 - width) / 2);
        const y = Math.round(1080 - height);
        assert.deepEqual(seen.dock, {x, y, width, height});
        assert.deepEqual(seen.slots[0], {
            x: x + DOCK_PADDING_X,
            y: y + DOCK_PADDING_Y,
            width: 48,
            height: 48,
        });
        assert.equal(seen.slots[1].x, seen.slots[0].x + 48 + 8);
        assert.equal(seen.slots[2].width, 64);
        assert.equal(scene.getWorldRect(layout.background).width, width);
        assert.equal(scene.needsFrame, false);

        publish(layout, MONITOR, [48, 48, 64]);
        assert.equal(calls, 1);

        scene.transaction(() => {
            publish(layout, MONITOR, [40, 40]);
        });
        assert.equal(calls, 2);
        assert.equal(seen.slots.length, 2);
        scene.dispose();
    });

    it('keeps slot anchors live when the dock rect is unchanged', () => {
        const scene = createScene();
        const layout = createDockLayout(scene, {iconSize: 48, spacing: 8});
        publish(layout, MONITOR, [48, 48]);
        const before = scene.getWorldRect(layout.background).width;
        const follower = scene.createObject({
            id: 'slot-follower',
            kind: 'icon',
            geometry: layout.slotAnchor(0).worldRect,
            motion: 'spring',
            mesh: {controls: [4, 4], subdivisions: 1},
        });
        assert.equal(scene.getWorldRect(follower).width, 48);

        publish(layout, MONITOR, [32, 64]);
        assert.equal(scene.getWorldRect(layout.background).width, before);
        assert.equal(scene.getWorldRect(follower).width, 48);
        assert.equal(scene.needsFrame, true);
        const steps = scene.runUntilSettled();
        assert.ok(steps > 0 && steps < 600);
        assert.equal(scene.getWorldRect(follower).width, 32);
        assert.equal(scene.needsFrame, false);
        scene.dispose();
    });

    it('places an offscreen monitor in negative world space', () => {
        const scene = createScene();
        const layout = createDockLayout(scene, {iconSize: 48, spacing: 8});
        const monitor = {x: -500, y: -300, width: 200, height: 80};
        publish(layout, monitor, [48]);
        const dock = scene.getWorldRect(layout.background);
        assert.ok(dock.x < 0, `x=${dock.x}`);
        assert.ok(dock.y < 0, `y=${dock.y}`);
        assert.equal(dock.x, Math.round(-500 + (200 - dock.width) / 2));
        assert.equal(dock.y, Math.round(-300 + 80 - dock.height));
        const corners = scene.getWorldVertices(layout.background);
        assert.equal(corners.length, 16);
        assert.equal(corners[0].x, dock.x);
        assert.ok(corners.some(vertex => vertex.x < 0 && vertex.y < 0));
        assert.equal(scene.needsFrame, false);
        const steps = scene.diagnostics().steps;
        scene.step(1 / 60);
        assert.equal(scene.diagnostics().steps, steps);
        scene.dispose();
    });

    it('keeps a fractional monitor origin in stage space', () => {
        const monitor = {x: 10.4, y: -20.2, width: 800.6, height: 600.8};
        const laid = layoutDockStrip({
            monitor,
            iconSize: 48,
            spacing: 4,
            slotWidths: [48],
        });
        const width = Math.round(48 + DOCK_PADDING_X * 2);
        assert.equal(laid.dock.width, width);
        assert.equal(laid.dock.x, Math.round(10.4 + (800.6 - width) / 2));
        assert.equal(laid.dock.y, Math.round(-20.2 + 600.8 - laid.dock.height));
        assert.notEqual(laid.dock.x, 0);

        const scene = createScene();
        const primary = createDockLayout(scene, {iconSize: 48, spacing: 4});
        const otherScene = createScene();
        const secondary = createDockLayout(otherScene, {iconSize: 48, spacing: 4});
        publish(primary, MONITOR, [48], 48, 4);
        publish(secondary, {x: 2000, y: 100.5, width: 1280, height: 720}, [48], 48, 4);
        const a = scene.getWorldRect(primary.background);
        const b = otherScene.getWorldRect(secondary.background);
        assert.ok(b.x > MONITOR.width);
        assert.notEqual(a.x, b.x);
        scene.dispose();
        otherScene.dispose();
    });

    it('applies the published rect through the actor adapter', () => {
        const scene = createScene();
        const layout = createDockLayout(scene, {iconSize: 48, spacing: 8});
        publish(layout, MONITOR, [48, 48]);
        const actor = {
            x: -1,
            y: -1,
            width: -1,
            height: -1,
            set_position(x, y) {
                this.x = x;
                this.y = y;
            },
            set_size(width, height) {
                this.width = width;
                this.height = height;
            },
        };
        const world = scene.getWorldRect(layout.background);
        applyActorBox(actor, world);
        assert.equal(actor.x, world.x);
        assert.equal(actor.y, world.y);
        assert.equal(actor.width, world.width);
        assert.equal(actor.height, world.height);
        scene.dispose();
    });

    it('tracks a dock slot while the monitor moves', () => {
        const scene = createScene();
        const layout = createDockLayout(scene, {iconSize: 48, spacing: 8});
        const monitor = {x: 0, y: 0, width: 1000, height: 800};
        publish(layout, monitor, [48]);
        const follower = scene.createObject({
            id: 'window',
            kind: 'window',
            geometry: layout.slotAnchor(0).worldRect,
            motion: 'spring',
            mesh: {controls: [4, 4], subdivisions: 1},
        });
        const start = scene.getWorldRect(follower).x;
        publish(layout, {...monitor, x: monitor.x + 200}, [48]);
        assert.equal(scene.getWorldRect(follower).x, start);
        scene.step(1 / 60);
        const stepped = scene.getWorldRect(follower).x;
        assert.ok(stepped > start);
        assert.ok(stepped < start + 200);
        scene.runUntilSettled();
        const expected = layoutDockStrip({
            monitor: {...monitor, x: 200},
            iconSize: 48,
            spacing: 8,
            slotWidths: [48],
        });
        assert.equal(scene.getWorldRect(follower).x, expected.slots[0].x);
        assert.equal(scene.getWorldRect(follower).y, expected.slots[0].y);
        scene.dispose();
    });
});

