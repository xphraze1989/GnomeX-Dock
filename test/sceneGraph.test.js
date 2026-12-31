/**
 * IconSlot hierarchy, magnification, autohide, and genie progress.
 * Node only: no GNOME session.
 */

import {describe, it} from 'node:test';
import assert from 'node:assert/strict';

import {
    createScene,
    stageToParent,
    rectContains,
    unionRects,
    slotAtPoint,
} from '../engine/index.js';
import {createDockLayout} from '../src/dock/layout/dockLayout.js';
import {IconSlot, createContent} from '../src/dock/layout/slot.js';
import {slotPresentation} from '../src/dock/layout/present.js';
import {
    genieUsesGpu,
    frameAffine,
    interpolatedAffine,
} from '../src/dock/windows/deform.js';
import {frameInBuffer} from '../src/dock/windows/windowGeometry.js';

const MONITOR = {x: 0, y: 0, width: 1200, height: 800};

function chrome(layout) {
    layout.setChrome({
        monitor: MONITOR,
        iconSize: 48,
        spacing: 8,
    });
}

describe('IconSlot hierarchy', () => {
    it('uses one slot type with a main and a corner container', () => {
        const scene = createScene();
        const layout = createDockLayout(scene, {iconSize: 48, spacing: 8});
        chrome(layout);
        const app = layout.createSlot({id: 'app:files', restWidth: 48});
        const win = layout.createSlot({id: 'win:4', restWidth: 48, insert: 'right'});
        assert.equal(app.constructor, IconSlot);
        assert.equal(win.constructor, IconSlot);
        assert.equal(app.kind, 'icon-slot');
        assert.equal(app.main.kind, 'main-container');
        assert.equal(app.cornerObject.kind, 'corner-container');
        assert.equal(app.mainContent.kind, 'icon');
        assert.equal(app.mainWorldRect().width, app.getWorldRect().width);
        assert.equal(app.mainWorldRect().height, app.getWorldRect().height);
        scene.dispose();
    });

    it('keeps content identity when it moves between containers and slots', () => {
        const scene = createScene();
        const layout = createDockLayout(scene, {iconSize: 48, spacing: 8});
        chrome(layout);
        const slot = layout.createSlot({id: 'app:edit', restWidth: 48});
        const icon = slot.mainContent;
        const id = icon.id;
        slot.moveMainToCorner();
        assert.equal(slot.cornerContent, icon);
        assert.equal(icon.id, id);
        assert.equal(icon.container, 'corner');
        assert.equal(slot.mainContent, null);

        const windowContent = createContent('window', 'app:edit');
        slot.showWindow(windowContent);
        assert.equal(slot.mainContent, windowContent);
        assert.equal(slot.cornerContent, icon);
        assert.equal(icon.id, id);

        slot.restoreWindow();
        assert.equal(slot.mainContent, icon);
        assert.equal(slot.cornerContent, null);
        assert.equal(windowContent.slot, null);

        const other = layout.createSlot({id: 'app:web', restWidth: 48});
        other.setMainContent(icon);
        assert.equal(slot.mainContent, null);
        assert.equal(other.mainContent, icon);
        assert.equal(icon.id, id);
        scene.dispose();
    });

    it('moves children when the parent slot moves, including offscreen slide', () => {
        const scene = createScene();
        const layout = createDockLayout(scene, {iconSize: 48, spacing: 8});
        chrome(layout);
        const slot = layout.createSlot({id: 'app:term', restWidth: 48});
        const before = slot.getWorldRect();
        const allocationY = layout.allocationRect().y;
        layout.slideTo({to: 200, duration: 0, delay: 0});
        const after = slot.getWorldRect();
        assert.equal(after.y, before.y + 200);
        assert.ok(after.y + after.height > MONITOR.y + MONITOR.height);
        assert.equal(layout.allocationRect().y, allocationY);
        const corner = slot.cornerWorldRect();
        const parent = slot.getWorldRect();
        slot.setCorner({visible: true, scale: 0.3, alignX: 'end', alignY: 'start'});
        const placed = slot.cornerWorldRect();
        assert.ok(Math.abs((placed.x + placed.width) - (parent.x + parent.width)) < 1e-6);
        assert.equal(placed.y, parent.y);
        assert.equal(slot.mainWorldRect().y, after.y);
        assert.notEqual(corner.y, before.y);
        scene.dispose();
    });

    it('reorders slots without replacing them and drops them on remove', () => {
        const scene = createScene();
        const layout = createDockLayout(scene, {iconSize: 48, spacing: 8});
        chrome(layout);
        const left = layout.createSlot({id: 'app:left', restWidth: 40});
        const right = layout.createSlot({id: 'app:right', restWidth: 70});
        const leftX = left.getWorldRect().x;
        layout.sync([
            {id: 'app:right', restWidth: 70},
            {id: 'app:left', restWidth: 40},
        ]);
        assert.equal(layout.slotById('app:left'), left);
        assert.equal(layout.slotById('app:right'), right);
        assert.ok(left.getWorldRect().x > leftX);
        assert.ok(right.getWorldRect().x < left.getWorldRect().x);
        layout.removeSlot('app:left');
        assert.equal(layout.slotById('app:left'), null);
        assert.throws(() => left.getWorldRect(), /removed/);
        assert.equal(scene.needsFrame, false);
        scene.dispose();
    });

    it('hops the slot by a fraction of its height and returns when the bounce stops', () => {
        const scene = createScene();
        const layout = createDockLayout(scene, {iconSize: 48, spacing: 8});
        chrome(layout);
        const slot = layout.createSlot({id: 'app:bounce', restWidth: 48});
        const restY = slot.getWorldRect().y;
        assert.equal(layout.startSlotBounce('app:bounce'), true);
        assert.equal(scene.needsFrame, true);
        let hopped = false;
        for (let i = 0; i < 12 && !hopped; i++) {
            scene.step(1 / 60);
            if (slot.getWorldRect().y < restY - 2)
                hopped = true;
        }
        assert.equal(hopped, true);
        layout.stopSlotBounce('app:bounce');
        const steps = scene.runUntilSettled();
        assert.ok(steps > 15, `first hop was cut after ${steps} steps`);
        assert.ok(Math.abs(slot.getWorldRect().y - restY) < 0.5);
        assert.equal(scene.needsFrame, false);
        scene.dispose();
    });

    it('wiggles an urgent slot once without moving it, then sleeps', () => {
        const scene = createScene();
        const layout = createDockLayout(scene, {iconSize: 48, spacing: 8});
        chrome(layout);
        const slot = layout.createSlot({id: 'app:urgent', restWidth: 48});
        const rest = slot.getWorldRect();
        assert.equal(layout.wiggleAngleFor('app:urgent'), 0);
        assert.equal(layout.startSlotWiggle('app:urgent'), true);
        assert.equal(layout.startSlotWiggle('app:urgent'), false, 'a running wiggle restarted');
        assert.equal(scene.needsFrame, true);
        let peak = 0;
        let steps = 0;
        while (scene.needsFrame && steps < 600) {
            scene.step(1 / 60);
            steps++;
            peak = Math.max(peak, Math.abs(layout.wiggleAngleFor('app:urgent')));
            assert.deepEqual(slot.getWorldRect(), rest);
        }
        assert.ok(peak > 10 && peak <= 15, `peak ${peak}`);
        assert.ok(steps >= 28 && steps <= 32, `wiggle took ${steps} frames`);
        assert.equal(layout.wiggleAngleFor('app:urgent'), 0);
        assert.equal(scene.needsFrame, false);
        assert.equal(layout.startSlotWiggle('app:urgent'), true, 'a finished wiggle can run again');
        layout.removeSlot('app:urgent');
        assert.equal(scene.needsFrame, false);
        scene.dispose();
    });
});

describe('magnification drives slots', () => {
    it('scales the slot and its children together, then sleeps', () => {
        const scene = createScene();
        const layout = createDockLayout(scene, {iconSize: 48, spacing: 8});
        chrome(layout);
        const slot = layout.createSlot({id: 'app:zoom', restWidth: 48});
        const rest = slot.getWorldRect();
        layout.setMaxScale(2);
        layout.setEffectWidth(400);
        layout.setPointer(rest.x + rest.width / 2);
        layout.setEnvelopeTarget(1);
        assert.equal(scene.needsFrame, true);
        const steps = scene.runUntilSettled();
        assert.ok(steps > 1 && steps < 600);
        const grown = slot.getWorldRect();
        assert.ok(grown.height > rest.height * 1.8, `height ${grown.height}`);
        assert.ok(Math.abs(grown.width - rest.width * (grown.height / rest.height)) < 1e-6);
        assert.equal(slot.mainWorldRect().width, grown.width);
        assert.equal(slot.mainWorldRect().height, grown.height);
        assert.equal(scene.diagnostics().activeIds.includes('app:zoom/main'), false);
        assert.equal(scene.needsFrame, false);
        const idle = scene.diagnostics().steps;
        scene.step(1 / 60);
        assert.equal(scene.diagnostics().steps, idle);
        scene.dispose();
    });

    it('keeps a settled rigid window rigid while the slot magnifies', () => {
        const scene = createScene();
        const layout = createDockLayout(scene, {iconSize: 48, spacing: 8});
        chrome(layout);
        const slot = layout.createSlot({id: 'app:docked', restWidth: 48});
        const win = scene.createObject({
            id: 'docked-window',
            kind: 'window',
            geometry: slot.worldRect,
            motion: 'spring',
            settle: {mode: 'rigid', epsilonPx: 0.5, velocityEpsilonPxPerSec: 2},
            mesh: {controls: [4, 4], subdivisions: 1},
        });
        layout.setChrome({
            monitor: {x: 80, y: 0, width: 1200, height: 800},
            iconSize: 48,
            spacing: 8,
        });
        scene.runUntilSettled();
        const rest = slot.getWorldRect();
        layout.setMaxScale(2);
        layout.setEffectWidth(480);
        layout.setPointer(rest.x + rest.width / 2);
        layout.setEnvelopeTarget(1);
        let sprung = false;
        for (let i = 0; i < 90 && scene.needsFrame; i++) {
            if (scene.diagnostics().activeIds.includes('docked-window'))
                sprung = true;
            scene.step(1 / 60);
        }
        scene.runUntilSettled();
        assert.equal(sprung, false);
        assert.equal(scene.getWorldRect(win).width, slot.getWorldRect().width);
        assert.equal(scene.getWorldRect(win).x, slot.getWorldRect().x);
        assert.equal(scene.needsFrame, false);
        scene.dispose();
    });
});

describe('pointer targets', () => {
    it('uses the magnified slot for clicks and the tall band for hover gaps', () => {
        const restDock = {x: 100, y: 700, width: 200, height: 64};
        const left = {x: 114, y: 620, width: 80, height: 144};
        const right = {x: 220, y: 660, width: 60, height: 104};
        const band = unionRects([restDock, left, right]);
        assert.equal(band.x, 100);
        assert.equal(band.y, 620);
        assert.equal(band.width, 200);
        assert.equal(band.height, 144);
        const gapX = 200;
        const gapY = 640;
        assert.equal(rectContains(band, gapX, gapY), true);
        assert.equal(slotAtPoint([
            {id: 'left', rect: left},
            {id: 'right', rect: right},
        ], gapX, gapY), null);
        assert.equal(slotAtPoint([
            {id: 'left', rect: left},
            {id: 'right', rect: right},
        ], 130, 630), 'left');
        assert.equal(rectContains(restDock, 130, 630), false);
    });

    it('lifts the icon with the slot and leaves a pure magnification on the bottom edge', () => {
        const rest = {x: 100, y: 700, width: 48, height: 48};
        const magnified = {x: 90, y: 652, width: 68, height: 96};
        const zoom = slotPresentation(rest, magnified);
        assert.equal(zoom.translationY, 0);
        assert.ok(Math.abs(zoom.scale - 2) < 1e-9);

        const hopped = {...magnified, y: magnified.y - 28};
        const bounce = slotPresentation(rest, hopped);
        assert.equal(bounce.translationY, -28);
        assert.equal(bounce.scale, zoom.scale);
    });
});

describe('stage rebase', () => {
    it('keeps a stage point fixed when its parent slides or recenters', () => {
        const stage = {x: 100, y: 240};
        const hiddenDock = {x: 400, y: 1000};
        const shownDock = {x: 400, y: 1000 - 64};
        const recentered = {x: 360, y: 1000 - 64};
        const hiddenLocal = stageToParent(hiddenDock.x, hiddenDock.y, stage.x, stage.y);
        const shownLocal = stageToParent(shownDock.x, shownDock.y, stage.x, stage.y);
        const shiftedLocal = stageToParent(recentered.x, recentered.y, stage.x, stage.y);
        assert.equal(hiddenDock.y + hiddenLocal.y, stage.y);
        assert.equal(shownDock.y + shownLocal.y, stage.y);
        assert.equal(recentered.x + shiftedLocal.x, stage.x);
        assert.equal(shownLocal.y - hiddenLocal.y, 64);
        assert.equal(shiftedLocal.x - shownLocal.x, 40);
    });
});

describe('window flight progress and thumbnail mapping', () => {
    it('reverses without jumping and follows a moving slot', () => {
        const scene = createScene();
        const progress = scene.createScalar({
            id: 'genie-1',
            motion: 'linear',
            speed: 2,
            value: 0,
        });
        progress.setTarget(1);
        scene.step(1 / 30);
        const mid = progress.value;
        assert.ok(Math.abs(mid - 2 / 30) < 1e-9, `mid ${mid}`);
        progress.setTarget(0);
        assert.equal(progress.value, mid);
        scene.step(1 / 30);
        assert.ok(Math.abs(progress.value - (mid - 2 / 30)) < 1e-9);
        scene.runUntilSettled();
        assert.equal(progress.value, 0);
        assert.equal(scene.needsFrame, false);

        const slot = {x: 400, y: 700, width: 48, height: 48};
        const frame = {x: 0, y: 0, w: 1, h: 1};
        const moved = {...slot, x: slot.x + 30};
        const before = interpolatedAffine(frameAffine(frame, slot, 200, 100), 0.7);
        const after = interpolatedAffine(frameAffine(frame, moved, 200, 100), 0.7);
        assert.ok(Math.abs(after.tx - before.tx - 21) < 1e-6);

        const pose = frameAffine(frame, slot, 800, 600);
        assert.ok(Math.abs((pose.tx + 800 * pose.sx) - (slot.x + slot.width)) < 1e-6);
        assert.ok(Math.abs((pose.ty + 600 * pose.sy) - (slot.y + slot.height)) < 1e-6);
        assert.deepEqual(interpolatedAffine(pose, 0), {sx: 1, sy: 1, tx: 0, ty: 0});

        assert.equal(genieUsesGpu('gpu', 51), true);
        assert.equal(genieUsesGpu('cpu', 51), false);
        assert.equal(genieUsesGpu('auto', 51), true);

        const fractions = frameInBuffer(
            {x: 10, y: 20, width: 200, height: 100},
            {x: 18, y: 28, width: 180, height: 80});
        assert.equal(fractions.x, 8 / 200);
        assert.equal(fractions.y, 8 / 100);
        assert.equal(fractions.w, 180 / 200);
        assert.equal(fractions.h, 80 / 100);

        scene.dispose();
    });
});

describe('drag reflow', () => {
    it('slides neighbors toward a new slot, then a flight resizes into it', () => {
        const scene = createScene();
        const layout = createDockLayout(scene, {iconSize: 48, spacing: 8});
        chrome(layout);
        layout.sync([
            {id: 'a', restWidth: 48},
            {id: 'b', restWidth: 48},
        ]);
        const start = layout.worldRectFor('b').x;
        layout.setReflow(true);
        layout.sync([
            {id: 'gap', restWidth: 48},
            {id: 'a', restWidth: 48},
            {id: 'b', restWidth: 48},
        ]);
        const ideal = layout.restRectFor('b').x;
        const held = layout.worldRectFor('b').x;
        assert.ok(ideal > start + 20, `ideal ${ideal} start ${start}`);
        assert.ok(Math.abs(held - start) < 1, `held ${held} start ${start}`);
        scene.step(1 / 60);
        const mid = layout.worldRectFor('b').x;
        assert.ok(mid > held + 0.5 && mid < ideal, `mid ${mid} held ${held} ideal ${ideal}`);
        scene.runUntilSettled();
        assert.ok(Math.abs(layout.worldRectFor('b').x - ideal) < 1);
        assert.equal(layout.reflowSettled(), true);

        layout.setReflow(false);
        layout.sync([
            {id: 'a', restWidth: 48},
            {id: 'b', restWidth: 48},
        ]);
        assert.ok(Math.abs(layout.worldRectFor('b').x - layout.restRectFor('b').x) < 0.01);

        const origin = scene.signal({x: 12, y: 24, width: 90, height: 90});
        const dest = scene.signal({x: 320, y: 640, width: 48, height: 48});
        const flight = scene.createObject({
            id: 'flight',
            geometry: origin,
            motion: 'spring',
            spring: layout.reflowSpring(),
        });
        scene.bind(flight, {
            geometry: dest,
            motion: 'spring',
            spring: layout.reflowSpring(),
        });
        assert.equal(scene.getWorldRect(flight).width, 90);
        scene.step(1 / 60);
        const width = scene.getWorldRect(flight).width;
        assert.ok(width < 90 && width > 48, `width ${width}`);
        const x = scene.getWorldRect(flight).x;
        assert.ok(x > 12 && x < 320, `x ${x}`);
        scene.dispose();
    });
});
