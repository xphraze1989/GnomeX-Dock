/**
 * Window-actor visibility adapter. Fake actors stand in for Meta.WindowActor.
 */

import {describe, it} from 'node:test';
import assert from 'node:assert/strict';

import {
    hideWindowActor,
    showWindowActor,
    restoreHiddenWindowActors,
    hiddenWindowActorCount,
    holdWindowUpdates,
    releaseWindowUpdates,
    releaseAllWindowUpdates,
    requestWindowRedraw,
    applyWindowActorPresentation,
    clearAllWindowPresentations,
    windowPresentationCount,
} from '../engine/adapters/gnomeWindows.js';

function fakeActor(opacity = 255) {
    const handlers = new Map();
    let next = 1;
    return {
        opacity,
        freezes: 0,
        redraws: 0,
        freeze() {
            this.freezes++;
        },
        thaw() {
            this.freezes--;
        },
        queue_redraw() {
            this.redraws++;
        },
        connect(signal, fn) {
            const id = next++;
            handlers.set(id, {signal, fn});
            return id;
        },
        disconnect(id) {
            if (!handlers.delete(id))
                throw new Error(`no handler ${id}`);
        },
        emit(signal) {
            for (const {signal: name, fn} of [...handlers.values()]) {
                if (name === signal)
                    fn();
            }
        },
        get handlerCount() {
            return handlers.size;
        },
    };
}

describe('window actor visibility', () => {
    it('restores only the actors it hid, and leaves no handlers', () => {
        const ours = fakeActor();
        const other = fakeActor(128);
        hideWindowActor(ours);
        hideWindowActor(ours);
        assert.equal(ours.opacity, 0);
        assert.equal(hiddenWindowActorCount(), 1);
        assert.equal(restoreHiddenWindowActors(), 1);
        assert.equal(ours.opacity, 255);
        assert.equal(other.opacity, 128, 'an actor the dock never hid was changed');
        assert.equal(ours.handlerCount, 0);
        assert.equal(hiddenWindowActorCount(), 0);
    });

    it('forgets a hidden actor that is destroyed', () => {
        const actor = fakeActor();
        hideWindowActor(actor);
        actor.emit('destroy');
        assert.equal(hiddenWindowActorCount(), 0);
        assert.equal(restoreHiddenWindowActors(), 0);
    });

    it('shows a window that was never hidden without tracking it', () => {
        const actor = fakeActor(0);
        showWindowActor(actor);
        assert.equal(actor.opacity, 255);
        assert.equal(hiddenWindowActorCount(), 0);
    });
});

describe('window update holds', () => {
    it('balances only its own freeze across repeated requests and refreshes once on release', () => {
        const actor = fakeActor(180);
        actor.freeze(); // Another compositor effect.
        assert.equal(holdWindowUpdates(actor), true);
        assert.equal(holdWindowUpdates(actor), true);
        assert.equal(actor.freezes, 2);
        requestWindowRedraw(actor);
        assert.equal(actor.redraws, 0);
        assert.equal(releaseWindowUpdates(actor), true);
        assert.equal(releaseWindowUpdates(actor), false);
        assert.equal(actor.freezes, 1);
        assert.equal(actor.redraws, 1);
        assert.equal(actor.handlerCount, 0);
        assert.equal(actor.opacity, 180);
        requestWindowRedraw(actor);
        assert.equal(actor.redraws, 2);
    });

    it('forgets destroyed actors and releases surviving sources on disable', () => {
        const gone = fakeActor();
        const active = fakeActor();
        holdWindowUpdates(gone);
        holdWindowUpdates(active);
        gone.emit('destroy');
        releaseAllWindowUpdates();
        releaseAllWindowUpdates();
        assert.equal(gone.redraws, 0);
        assert.equal(active.freezes, 0);
        assert.equal(active.redraws, 1);
        assert.equal(active.handlerCount, 0);
    });

    it('leaves unsupported sources and unrelated actors alone', () => {
        const actor = fakeActor();
        actor.thaw = null;
        assert.equal(holdWindowUpdates(actor), false);
        assert.equal(holdWindowUpdates(null), false);
        assert.equal(releaseWindowUpdates(fakeActor()), false);
        assert.equal(actor.freezes, 0);
        assert.equal(actor.handlerCount, 0);
    });

    it('applies and clears temporary presentation without touching freeze holds', () => {
        const actor = {
            ...fakeActor(),
            pivot: null,
            scale: [1, 1],
            translation_x: 0,
            translation_y: 0,
            is_destroyed() {
                return false;
            },
            set_pivot_point(x, y) {
                this.pivot = [x, y];
            },
            set_scale(x, y) {
                this.scale = [x, y];
            },
            set_position(x, y) {
                this.x = x;
                this.y = y;
            },
            set_size(w, h) {
                this.width = w;
                this.height = h;
            },
        };
        applyWindowActorPresentation(actor, {x: 4, y: 8, width: 100, height: 60});
        assert.equal(actor.x, 4);
        assert.equal(windowPresentationCount(), 1);
        applyWindowActorPresentation(actor, null);
        assert.equal(windowPresentationCount(), 0);
        clearAllWindowPresentations();
    });
});
