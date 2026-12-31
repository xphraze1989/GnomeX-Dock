/** Renderer selection and mapping between the window frame and live slot.
 * Flight paths themselves are compiled from animations/*.anim. */
export function genieUsesGpu(mode, _shellMajor) {
    return mode !== 'cpu';
}

/**
 * Origin of Clutter's offscreen buffer for an actor whose local paint box
 * starts at (0, 0). Mutter enlarges that box before allocating the texture
 * (`_clutter_actor_box_enlarge_for_effects`), then stores the new top-left
 * as `fbo_offset`. The deform mesh is drawn in texture pixels and painted
 * with `(vertex + fboOffset) / resourceScale`, so a slot written in actor
 * pixels lands this far up and to the left of the affine thumbnail.
 */
export function offscreenFboOffset(actorWidth, actorHeight) {
    const width = Math.round(actorWidth);
    const height = Math.round(actorHeight);
    const x2 = Math.ceil(actorWidth + 0.75);
    const y2 = Math.ceil(actorHeight + 0.75);
    return {
        x: Math.trunc(x2 - width - 3),
        y: Math.trunc(y2 - height - 3),
    };
}

/** Actor-local point sampled by a deform texel. Inverse of the paint transform. */
export function deformTexelToActor(tx, ty, textureWidth, textureHeight, resourceScale, offset) {
    const scale = resourceScale > 0 ? resourceScale : 1;
    return {
        x: (tx * textureWidth + offset.x) / scale,
        y: (ty * textureHeight + offset.y) / scale,
    };
}

/** Scale and translation that place the window frame on its resting thumbnail. */
export function frameAffine(frame, slot, actorW, actorH) {
    const w = Math.max(actorW, 1);
    const h = Math.max(actorH, 1);
    const fw = frame?.w > 0 ? frame.w : 1;
    const fh = frame?.h > 0 ? frame.h : 1;
    const sx = slot.width / (fw * w);
    const sy = slot.height / (fh * h);
    return {
        sx,
        sy,
        tx: slot.x - (frame?.x ?? 0) * w * sx,
        ty: slot.y - (frame?.y ?? 0) * h * sy,
    };
}

/** Identity at progress 0, the thumbnail transform at progress 1. */
export function interpolatedAffine(finalMap, progress) {
    const p = Math.min(1, Math.max(0, progress));
    return {
        sx: 1 + (finalMap.sx - 1) * p,
        sy: 1 + (finalMap.sy - 1) * p,
        tx: finalMap.tx * p,
        ty: finalMap.ty * p,
    };
}
