/**
 * How a magnified slot or background differs from its rest rectangle.
 * The adapter turns these numbers into actor scale and translation.
 * Callers pass world rectangles; the results are parent-space deltas.
 */

export function slotPresentation(rest, presented) {
    const scale = rest.height > 0 ? presented.height / rest.height : 1;
    const restCenter = rest.x + rest.width / 2;
    const presentedCenter = presented.x + presented.width / 2;
    // Pivot is the bottom edge. Magnification keeps that edge put.
    // A hop moves the whole slot, so the bottom has to follow it.
    const restBottom = rest.y + rest.height;
    const presentedBottom = presented.y + presented.height;
    return {
        scale,
        translationX: presentedCenter - restCenter,
        translationY: presentedBottom - restBottom,
    };
}

export function backgroundPresentation(restDock, presented) {
    const scaleX = restDock.width > 0 ? presented.width / restDock.width : 1;
    return {
        scaleX,
        scaleY: 1,
        translationX: presented.x - restDock.x,
        translationY: 0,
    };
}
