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

/** Mavericks: shelf extends past the end icons; icons sit onto the floor. */
export const MAVERICKS_PADDING_X = 32;
export const MAVERICKS_PADDING_TOP = 6;
/** How far icons sit down onto the shelf floor (px). */
export const MAVERICKS_ICON_OVERLAP = 10;
/** Front lip thickness (px). */
export const MAVERICKS_LIP_PX = 6;

export function mavericksPaddingBottom(iconSize) {
    // Half the previous apron — thin shelf under the icons.
    return Math.max(18, Math.round(iconSize * 0.35));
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
