/**
 * Lamp deformation shared by tests and the Clutter effect.
 * Vertices are in the same space as `slot` (actor-local or world).
 */

function smoothstep(t) {
    const x = Math.min(1, Math.max(0, t));
    return x * x * (3 - 2 * x);
}

/** Automatic uses the GPU shader (Shell 51). cpu forces the mesh. */
export function genieUsesGpu(mode, _shellMajor) {
    if (mode === 'cpu')
        return false;
    return true;
}

/** Fraction of progress by which the top row lags the bottom.
 *  The GPU fragment shader in src/dock/windows/windowProxy.js copies 0.45 and the 0.12 bow.
 */
export const ROW_LAG = 0.45;

/** Progress at which the bottom edge has arrived at the slot. */
export const BOTTOM_ARRIVES = 1 - ROW_LAG;

export function rowWeight(ty, progress) {
    const t = (progress - (1 - ty) * ROW_LAG) / (1 - ROW_LAG);
    return smoothstep(t);
}

/**
 * One lamp vertex. `frame` is the window-frame UV box inside the actor.
 * `slot` is the target rectangle in the same coordinates as the actor box.
 */
export function lampVertex({width, height, tx, ty, frame, slot, progress}) {
    const wx = tx * width;
    const wy = ty * height;
    const u = (tx - frame.x) / frame.w;
    const v = (ty - frame.y) / frame.h;
    const sx = slot.x + u * slot.width;
    const sy = slot.y + v * slot.height;
    const wt = rowWeight(ty, progress);
    let x = wx + (sx - wx) * wt;
    const y = wy + (sy - wy) * wt;
    const dx = sx - wx;
    x += Math.sin(wt * Math.PI) * dx * 0.12 * Math.sin(ty * Math.PI);
    return {x, y};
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

/**
 * Scale and translation that place the frame rectangle on `slot`.
 * Same numbers as the resting thumbnail.
 */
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

const BOW = 0.12;

/**
 * Bent position of one window pixel. `px`/`py` are actor pixels.
 * This is the point the mesh and the GPU shader both aim at.
 */
export function geniePoint(px, py, actorW, actorH, frame, slot, progress) {
    const safeW = actorW > 0 ? actorW : 1;
    const safeH = actorH > 0 ? actorH : 1;
    const map = frameAffine(frame, slot, safeW, safeH);
    const ty = py / safeH;
    const wrow = rowWeight(ty, progress);
    const qx = map.tx + px * map.sx;
    const qy = map.ty + py * map.sy;
    const factor = wrow + Math.sin(wrow * Math.PI) * BOW * Math.sin(ty * Math.PI);
    return {
        x: px + (qx - px) * factor,
        y: py + (qy - py) * wrow,
    };
}

/**
 * Window pixel that lands on output point `(gx, gy)`.
 * Null when that point is outside the bent window.
 */
export function genieUnproject(gx, gy, actorW, actorH, frame, slot, progress) {
    const safeW = actorW > 0 ? actorW : 1;
    const safeH = actorH > 0 ? actorH : 1;
    const map = frameAffine(frame, slot, safeW, safeH);
    const yAt = py => geniePoint(0, py, safeW, safeH, frame, slot, progress).y;
    const y0 = yAt(0);
    const y1 = yAt(safeH);
    const yMin = Math.min(y0, y1);
    const yMax = Math.max(y0, y1);
    if (gy < yMin - 0.75 || gy > yMax + 0.75)
        return null;
    let lo = 0;
    let hi = safeH;
    const up = y1 >= y0;
    for (let i = 0; i < 16; i++) {
        const mid = 0.5 * (lo + hi);
        const y = yAt(mid);
        if ((up && y < gy) || (!up && y > gy))
            lo = mid;
        else
            hi = mid;
    }
    const py = 0.5 * (lo + hi);
    const ty = py / safeH;
    const wrow = rowWeight(ty, progress);
    const factor = wrow + Math.sin(wrow * Math.PI) * BOW * Math.sin(ty * Math.PI);
    const denom = 1 + (map.sx - 1) * factor;
    const px = Math.abs(denom) > 1e-5 ? (gx - map.tx * factor) / denom : gx;
    if (px < -0.75 || px > safeW + 0.75)
        return null;
    return {x: px, y: py};
}

/** Actor-pixel box covering the bent window, with a small pad. */
export function genieBounds(actorW, actorH, frame, slot, progress) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let iy = 0; iy <= 8; iy++) {
        for (let ix = 0; ix <= 4; ix++) {
            const g = geniePoint(
                actorW * ix / 4,
                actorH * iy / 8,
                actorW,
                actorH,
                frame,
                slot,
                progress);
            minX = Math.min(minX, g.x);
            minY = Math.min(minY, g.y);
            maxX = Math.max(maxX, g.x);
            maxY = Math.max(maxY, g.y);
        }
    }
    const pad = 2;
    return {
        x: minX - pad,
        y: minY - pad,
        w: Math.max(1, maxX - minX + pad * 2),
        h: Math.max(1, maxY - minY + pad * 2),
    };
}

/**
 * Genie mesh vertex.
 *
 * The clone's scale and translation move every pixel toward the thumbnail.
 * This vertex is only the bend on top of that: row lag and the sideways
 * bow. At progress 0 and 1 the bend is zero, so the mesh is the untouched
 * window and the clone transform alone matches the thumbnail.
 */
export function genieMeshVertex({
    tx,
    ty,
    textureW,
    textureH,
    actorW,
    actorH,
    frame,
    slot,
    progress,
}) {
    const safeW = actorW > 0 ? actorW : textureW;
    const safeH = actorH > 0 ? actorH : textureH;
    const px = tx * safeW;
    const py = ty * safeH;
    const bent = geniePoint(px, py, safeW, safeH, frame, slot, progress);
    const map = frameAffine(frame, slot, safeW, safeH);
    const rigid = interpolatedAffine(map, progress);
    const localX = rigid.sx !== 0 ? (bent.x - rigid.tx) / rigid.sx : px;
    const localY = rigid.sy !== 0 ? (bent.y - rigid.ty) / rigid.sy : py;
    return {
        x: localX * (textureW / safeW),
        y: localY * (textureH / safeH),
    };
}

/**
 * Bézier warp from docs/AlternativeMagicLamp.md.
 * The lab's (48, 42) shift is a preview-canvas offset and is not applied.
 * Rows stay straight, so one tile across still draws this shape exactly.
 * Timing matches the classic lamp: the bottom row finishes at 0.55 and the
 * top row finishes at 1.
 */
export const WARP_STAGGER_EXPONENT = 1;
export const WARP_ROW_DELAY = 0.45;
export const WARP_ROW_DURATION = 0.55;
export const WARP_HORIZONTAL_LEAD = 0.85;
export const WARP_INITIAL_DIP = 0.06;
export const WARP_APPROACH = 0.35;
export const WARP_TRAVEL_EXPONENT = 1;
export const WARP_SHRINK_EXPONENT = 1;

function smootherstep(u) {
    const t = Math.min(1, Math.max(0, u));
    return t * t * t * (t * (t * 6 - 15) + 10);
}

function framePixels(frame, actorW, actorH) {
    const w = actorW > 0 ? actorW : 1;
    const h = actorH > 0 ? actorH : 1;
    return {
        x: (frame?.x ?? 0) * w,
        y: (frame?.y ?? 0) * h,
        w: Math.max(1e-3, (frame?.w > 0 ? frame.w : 1) * w),
        h: Math.max(1e-3, (frame?.h > 0 ? frame.h : 1) * h),
    };
}

/** Actor-pixel position of one window pixel on the Bézier warp. */
export function warpPoint(px, py, actorW, actorH, frame, slot, progress) {
    const safeW = actorW > 0 ? actorW : 1;
    const safeH = actorH > 0 ? actorH : 1;
    const box = framePixels(frame, safeW, safeH);
    const ty = Math.min(1, Math.max(0, (py - box.y) / box.h));
    const staggerBase = 1 - ty;
    const rowStart = Math.pow(staggerBase, WARP_STAGGER_EXPONENT) * WARP_ROW_DELAY;
    const weight = smootherstep((progress - rowStart) / WARP_ROW_DURATION);
    const scale = Math.min(slot.width / box.w, slot.height / box.h);
    const thumbX = slot.x + (slot.width - box.w * scale) / 2;
    const thumbY = slot.y + (slot.height - box.h * scale) / 2;
    const startBottomX = box.x + box.w / 2;
    const startBottomY = box.y + box.h;
    const endBottomX = thumbX + box.w * scale / 2;
    const endBottomY = thumbY + box.h * scale;
    const p0x = startBottomX;
    const p0y = startBottomY;
    const p1x = p0x + (endBottomX - p0x) * WARP_HORIZONTAL_LEAD;
    const p1y = p0y + WARP_INITIAL_DIP * box.h;
    const p3x = endBottomX;
    const p3y = endBottomY;
    const p2x = p3x;
    const p2y = p3y - Math.abs(endBottomY - startBottomY) * WARP_APPROACH;
    const q = Math.pow(weight, WARP_TRAVEL_EXPONENT);
    const iq = 1 - q;
    const shrinkPhase = weight * weight * (3 - 2 * weight);
    const shrink = Math.pow(shrinkPhase, WARP_SHRINK_EXPONENT);
    const c0 = iq * iq * iq;
    const c1 = 3 * iq * iq * q;
    const c2 = 3 * iq * q * q;
    const c3 = q * q * q;
    const centerX = c0 * p0x + c1 * p1x + c2 * p2x + c3 * p3x;
    const centerY = c0 * p0y + c1 * p1y + c2 * p2y + c3 * p3y;
    const liveScale = 1 + (scale - 1) * shrink;
    return {
        x: centerX + (px - startBottomX) * liveScale,
        y: centerY + (py - startBottomY) * liveScale,
    };
}

/** Window pixel that the warp places on `(gx, gy)`. Null when it misses. */
export function warpUnproject(gx, gy, actorW, actorH, frame, slot, progress) {
    const safeW = actorW > 0 ? actorW : 1;
    const safeH = actorH > 0 ? actorH : 1;
    const yAt = py => warpPoint(0, py, safeW, safeH, frame, slot, progress).y;
    const y0 = yAt(0);
    const y1 = yAt(safeH);
    const yMin = Math.min(y0, y1);
    const yMax = Math.max(y0, y1);
    if (gy < yMin - 0.75 || gy > yMax + 0.75)
        return null;
    let lo = 0;
    let hi = safeH;
    const up = y1 >= y0;
    for (let i = 0; i < 16; i++) {
        const mid = 0.5 * (lo + hi);
        const y = yAt(mid);
        if ((up && y < gy) || (!up && y > gy))
            lo = mid;
        else
            hi = mid;
    }
    const py = 0.5 * (lo + hi);
    const box = framePixels(frame, safeW, safeH);
    const left = warpPoint(box.x, py, safeW, safeH, frame, slot, progress);
    const right = warpPoint(box.x + box.w, py, safeW, safeH, frame, slot, progress);
    const span = right.x - left.x;
    const px = Math.abs(span) > 1e-5
        ? box.x + (gx - left.x) / span * box.w
        : box.x + box.w / 2;
    if (px < -0.75 || px > safeW + 0.75)
        return null;
    return {x: px, y: py};
}

/** Actor-pixel box covering the warped window, with a small pad. */
export function warpBounds(actorW, actorH, frame, slot, progress) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let iy = 0; iy <= 8; iy++) {
        for (let ix = 0; ix <= 4; ix++) {
            const g = warpPoint(
                actorW * ix / 4,
                actorH * iy / 8,
                actorW,
                actorH,
                frame,
                slot,
                progress);
            minX = Math.min(minX, g.x);
            minY = Math.min(minY, g.y);
            maxX = Math.max(maxX, g.x);
            maxY = Math.max(maxY, g.y);
        }
    }
    const pad = 2;
    return {
        x: minX - pad,
        y: minY - pad,
        w: Math.max(1, maxX - minX + pad * 2),
        h: Math.max(1, maxY - minY + pad * 2),
    };
}

/**
 * Warp mesh vertex in texture pixels. The clone stays at identity, so this
 * is the whole travel, not a residual on top of a scale.
 */
export function warpMeshVertex({
    tx,
    ty,
    textureW,
    textureH,
    actorW,
    actorH,
    frame,
    slot,
    progress,
}) {
    const safeW = actorW > 0 ? actorW : textureW;
    const safeH = actorH > 0 ? actorH : textureH;
    const bent = warpPoint(tx * safeW, ty * safeH, safeW, safeH, frame, slot, progress);
    return {
        x: bent.x * (textureW / safeW),
        y: bent.y * (textureH / safeH),
    };
}
