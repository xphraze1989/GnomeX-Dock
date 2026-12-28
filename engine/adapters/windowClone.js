/**
 * Writes for the lamp clone. The slot rectangle is computed by the scene;
 * this file only applies the resulting transform to the Clutter clone.
 */

import {requestWindowRedraw} from './gnomeWindows.js';

// ENGINE SPLIT step 3: the frame-to-slot affine belongs to the minimize
// effect, which now lives in src/dock/windows/deform.js. This adapter
// applies the pose; the effect decides it.
// Unallocated actors report NaN transformed positions (e.g. during enable()),
// and Clutter asserts on NaN allocations. Such writes are skipped; the next
// scene apply after allocation places the clone.
const finite = (...values) => values.every(Number.isFinite);

/** Returns false when the rect is not finite and nothing was written. */
export function placeClone(clone, x, y, width, height) {
    if (!finite(x, y, width, height))
        return false;
    clone.set_position(x, y);
    clone.set_size(Math.max(1, width), Math.max(1, height));
    return true;
}

export function applyCloneIdentity(clone) {
    clone.set_pivot_point(0, 0);
    clone.set_scale(1, 1);
    clone.translation_x = 0;
    clone.translation_y = 0;
}

/** Pivot at the actor origin, then scale and translation. */
export function applyClonePose(clone, pose) {
    if (!clone || !pose || !finite(pose.sx, pose.sy, pose.tx, pose.ty))
        return;
    clone.set_pivot_point(0, 0);
    clone.set_scale(pose.sx, pose.sy);
    clone.translation_x = pose.tx;
    clone.translation_y = pose.ty;
}

export function redrawClone(clone, source) {
    if (clone) {
        try {
            clone.show();
            clone.opacity = 255;
        } catch {
            // clone is already gone
        }
        const parent = clone.get_parent?.();
        // Mutter keeps a minimized window's picture only while a clone of
        // it is mapped. A clone that was added before the dock was on
        // screen never counts, and the window stays blank.
        if (parent?.is_mapped?.() && clone.is_mapped && !clone.is_mapped()) {
            try {
                clone.map();
            } catch {
                // parent cannot map it yet
            }
        }
        try {
            clone.invalidate_paint_volume?.();
            clone.queue_redraw();
        } catch {
            // clone is already gone
        }
    }
    requestWindowRedraw(source);
}
