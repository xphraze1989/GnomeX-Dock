/**
 * Where a pointer sits in a row of icons.
 * Each icon is three zones: the outer quarters insert, the middle half
 * groups. A group that has already started stays while the pointer is
 * still on that icon, so the row can move without dropping the group.
 */

/** @returns {'before' | 'into' | 'after'} */
export function dropZone(rect, x) {
    if (!rect || !(rect.width > 0))
        return 'after';
    const along = (x - rect.x) / rect.width;
    if (along < 0.25)
        return 'before';
    if (along < 0.75)
        return 'into';
    return 'after';
}

/**
 * @param {{x:number,width:number}[]} rects
 * @param {number} x
 * @param {(index: number) => boolean} [canGroup]
 * @param {number} [sticky] index already grouping; kept while the pointer is on it
 * @returns {{index: number, into: number|null}}
 */
export function placeInRow(rects, x, canGroup = null, sticky = -1) {
    const held = rects[sticky];
    if (held && held.width > 0 && canGroup?.(sticky) &&
        x >= held.x - 12 && x < held.x + held.width + 12)
        return {index: sticky, into: sticky};
    let fallback = rects.length;
    for (let i = 0; i < rects.length; i++) {
        const rect = rects[i];
        if (!rect || !(rect.width > 0))
            continue;
        if (x < rect.x) {
            fallback = i;
            break;
        }
        if (x >= rect.x + rect.width)
            continue;
        const zone = dropZone(rect, x);
        if (zone === 'into' && canGroup?.(i))
            return {index: i, into: i};
        if (zone === 'before' || zone === 'into')
            return {index: i, into: null};
        return {index: i + 1, into: null};
    }
    return {index: fallback, into: null};
}
