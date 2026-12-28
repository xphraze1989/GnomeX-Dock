/**
 * World-space queries and parent-to-child rectangles.
 *
 * A child of a moving actor (the dock slides and recenters) must be
 * rebased with stageToParent whenever that parent moves. Keeping the
 * old local coordinates makes the child ride the parent.
 */

export function stageToParent(parentStageX, parentStageY, stageX, stageY) {
    return {
        x: stageX - parentStageX,
        y: stageY - parentStageY,
    };
}

export function rectContains(rect, x, y) {
    return !!rect &&
        x >= rect.x && x < rect.x + rect.width &&
        y >= rect.y && y < rect.y + rect.height;
}

/** Sample two live endpoints at a common progress, without retaining either. */
export function interpolate(from, to, progress) {
    const t = Math.min(1, Math.max(0, progress));
    if (typeof from === 'number')
        return from + (to - from) * t;
    return {
        x: interpolate(from.x, to.x, t),
        y: interpolate(from.y, to.y, t),
        width: interpolate(from.width, to.width, t),
        height: interpolate(from.height, to.height, t),
    };
}

/** Bounding box. The gaps between rectangles are inside the result. */
export function unionRects(rects) {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    let any = false;
    for (const rect of rects) {
        if (!rect || !(rect.width > 0) || !(rect.height > 0))
            continue;
        any = true;
        x0 = Math.min(x0, rect.x);
        y0 = Math.min(y0, rect.y);
        x1 = Math.max(x1, rect.x + rect.width);
        y1 = Math.max(y1, rect.y + rect.height);
    }
    if (!any)
        return null;
    return {x: x0, y: y0, width: x1 - x0, height: y1 - y0};
}

/**
 * Smallest slot rectangle that contains the point.
 * A point in the gap between slots returns null.
 * @param {{id: string, rect: {x:number,y:number,width:number,height:number}}[]} slots
 */
export function slotAtPoint(slots, x, y) {
    let best = null;
    let bestArea = Infinity;
    for (const slot of slots) {
        if (!rectContains(slot.rect, x, y))
            continue;
        const area = slot.rect.width * slot.rect.height;
        if (area < bestArea) {
            best = slot.id;
            bestArea = area;
        }
    }
    return best;
}

export function worldEdges(rect) {
    return {
        left: {x: rect.x, y: rect.y, dx: 0, dy: rect.height},
        right: {x: rect.x + rect.width, y: rect.y, dx: 0, dy: rect.height},
        top: {x: rect.x, y: rect.y, dx: rect.width, dy: 0},
        bottom: {x: rect.x, y: rect.y + rect.height, dx: rect.width, dy: 0},
    };
}

export function worldAnchor(rect, name) {
    switch (name) {
    case 'center':
        return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
    case 'top-left':
        return {x: rect.x, y: rect.y};
    case 'top-right':
        return {x: rect.x + rect.width, y: rect.y};
    case 'bottom-left':
        return {x: rect.x, y: rect.y + rect.height};
    case 'bottom-right':
        return {x: rect.x + rect.width, y: rect.y + rect.height};
    default:
        throw new Error(`unknown anchor ${name}`);
    }
}

/** Local box is UV in the parent: {u, v, w, h} each in 0..1 relative to parent size. */
export function childWorldRect(parent, local) {
    return {
        x: parent.x + local.u * parent.width,
        y: parent.y + local.v * parent.height,
        width: local.w * parent.width,
        height: local.h * parent.height,
    };
}

/**
 * Corner box attached to a slot. `scale` is a fraction of the slot height.
 * The rectangle is reported even when `visible` is false so showing it
 * does not invent a new position.
 */
export function cornerWorldRect(parent, spec) {
    const scale = spec?.scale ?? 1;
    const edge = parent.height * scale;
    let x = parent.x;
    let y = parent.y;
    if (spec?.alignX === 'end')
        x = parent.x + parent.width - edge;
    else if (spec?.alignX === 'center')
        x = parent.x + (parent.width - edge) / 2;
    if (spec?.alignY === 'end')
        y = parent.y + parent.height - edge;
    else if (spec?.alignY === 'center')
        y = parent.y + (parent.height - edge) / 2;
    return {x, y, width: edge, height: edge};
}

/**
 * `rest` scaled about the centre of its bottom edge so that its
 * horizontal centre lands on `centerX`. The bottom edge stays put.
 */
export function scaledFromBottom(rest, scale, centerX) {
    const width = rest.width * scale;
    const height = rest.height * scale;
    return {
        x: centerX - width / 2,
        y: rest.y + rest.height - height,
        width,
        height,
    };
}

/**
 * Move `rect` so the point that was under `from` stays under `to`.
 * The size does not change. A drag, a throw and a handle all use this;
 * none of them read an actor's transform, which can be stale until the
 * next paint.
 */
export function heldRect(rect, from, to) {
    if (!rect || !from || !to)
        return null;
    const width = rect.width;
    const height = rect.height;
    if (!(width > 0) || !(height > 0))
        return null;
    return {
        x: rect.x + (to.x - from.x),
        y: rect.y + (to.y - from.y),
        width,
        height,
    };
}

/** Centered content box inside a slot. */
export function insetRect(rect, fracW, fracH) {
    const width = rect.width * fracW;
    const height = rect.height * fracH;
    return {
        x: rect.x + (rect.width - width) / 2,
        y: rect.y + (rect.height - height) / 2,
        width: Math.max(0, width),
        height: Math.max(0, height),
    };
}

