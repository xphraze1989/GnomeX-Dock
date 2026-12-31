/**
 * Rest geometry of the dock: one bottom-centred bar on one monitor.
 *
 * The chrome box is rounded at this boundary so it matches the integers
 * the dock passes to the actor. Slot positions are derived from that
 * snapped origin. Values stay in stage logical pixels and may be negative
 * when the monitor itself is off the primary origin.
 *
 * Monitor rectangles are already stage logical pixels. This function does
 * not multiply by a framebuffer scale.
 */

export const PADDING_X = 14;
export const PADDING_Y = 8;
export const MARGIN_BOTTOM = 0;

/** One cross-section in stage pixels for layout, the glass and its mirror. */
export function shelfMetrics(iconSize, {lip: lipPercent = 8.3, apron: apronPercent = 24,
    inset: insetPercent = 43, overlap = 31} = {}) {
    const paddingTop = Math.round(iconSize * 0.09);
    const lip = Math.max(3, Math.round(iconSize * lipPercent / 100));
    const apron = Math.round(iconSize * apronPercent / 100);
    const baseline = paddingTop + iconSize;
    const inset = Math.round(iconSize * insetPercent / 100);
    // Typical icon artwork ends just inside its texture. Keep that point
    // on the glass as the transparent margin grows during magnification.
    const footInset = iconSize * 0.055;
    return {
        paddingX: inset + Math.round(iconSize * 0.06),
        paddingTop,
        paddingBottom: apron + lip,
        footInset,
        back: baseline - Math.round(iconSize * overlap / 100),
        mirror: baseline - footInset,
        front: baseline + apron,
        lip,
        inset,
    };
}

/** Shell's state adjustment is 0 on desktop, 1 in Overview and 2 in
 * Show Apps. Sample the full transition range once and animate the UVs,
 * so an interrupted swipe never resizes the GPU texture every frame. */
export function reflectionRange(depth, monitorHeight, state, {reach, overviewReach}) {
    const progress = Math.min(1, Math.max(0, state));
    const normal = Math.min(depth * reach, monitorHeight * 0.8);
    const expanded = Math.max(normal, monitorHeight * overviewReach / 100);
    const height = progress > 0 ? expanded : normal;
    const visible = normal + (expanded - normal) * progress;
    return {height, fraction: height > 0 ? visible / height : 1};
}

function finite(value) {
    return typeof value === 'number' && Number.isFinite(value);
}

/**
 * @param {object} input
 * @param {{x:number,y:number,width:number,height:number}} input.monitor
 * @param {number} input.iconSize
 * @param {number} input.spacing
 * @param {number[]} input.slotWidths rest width of each icon slot, in order
 * @param {number} [input.paddingX]
 * @param {number} [input.paddingY] used when top/bottom omitted (symmetric)
 * @param {number} [input.paddingTop]
 * @param {number} [input.paddingBottom]
 * @param {number} [input.marginBottom]
 * @returns {{dock: {x:number,y:number,width:number,height:number}, slots: {x:number,y:number,width:number,height:number}[]}}
 */
export function dockStrip({
    monitor,
    iconSize,
    spacing,
    slotWidths,
    paddingX = PADDING_X,
    paddingY = PADDING_Y,
    paddingTop = paddingY,
    paddingBottom = paddingY,
    marginBottom = MARGIN_BOTTOM,
}) {
    if (!monitor || !finite(monitor.x) || !finite(monitor.y) ||
        !finite(monitor.width) || !finite(monitor.height))
        throw new Error('dockStrip monitor must be a finite world rect');
    if (!finite(iconSize) || iconSize < 0)
        throw new Error('dockStrip iconSize must be a finite size');
    if (!finite(spacing) || spacing < 0)
        throw new Error('dockStrip spacing must be a finite size');
    if (!finite(paddingTop) || paddingTop < 0)
        throw new Error('dockStrip paddingTop must be a finite size');
    if (!finite(paddingBottom) || paddingBottom < 0)
        throw new Error('dockStrip paddingBottom must be a finite size');

    const widths = slotWidths ?? [];
    let iconsWidth = 0;
    for (const w of widths) {
        if (!finite(w) || w < 0)
            throw new Error('dockStrip slot width must be finite');
        iconsWidth += w;
    }
    const n = widths.length;
    if (n > 1)
        iconsWidth += (n - 1) * spacing;
    else if (n === 0)
        iconsWidth = iconSize;

    const width = Math.round(iconsWidth + paddingX * 2);
    const height = Math.round(iconSize + paddingTop + paddingBottom);
    const x = Math.round(monitor.x + (monitor.width - width) / 2);
    const y = Math.round(monitor.y + monitor.height - height - marginBottom);

    let cursor = x + paddingX;
    const slots = widths.map(w => {
        const rect = {
            x: cursor,
            y: y + paddingTop,
            width: w,
            height: iconSize,
        };
        cursor += w + spacing;
        return rect;
    });
    return {
        dock: {x, y, width, height},
        slots,
    };
}
