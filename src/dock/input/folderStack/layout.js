import {childWorldRect, easeInOut, interpolate} from '../../../../engine/index.js';

export const PREVIEW_LIMIT = 4;
const LABEL_GAP = 15;

/** Front to back. The same proportions apply in the tile and in flight. */
export function pileLayer(slot, index, count) {
    const depth = Math.min(count, PREVIEW_LIMIT) - 1;
    const step = depth > 0 ? 0.26 / depth : 0;
    const edge = 1 - step * depth;
    const layer = Math.min(index, depth);
    return {
        rect: childWorldRect(slot, {
            u: step * layer, v: step * (depth - layer), w: edge, h: edge,
        }),
        alpha: index > depth ? 0 : 0.64 ** index,
    };
}

/** Bound the number of live rows. A long folder reserves space for a pager. */
export function stackMetrics(slot, area, iconSize, scale, count) {
    const edge = Math.max(38 * scale, Math.min(iconSize, 64 * scale));
    const inset = 6 * scale;
    const labelOffset = inset + edge + LABEL_GAP;
    const pitch = edge + 14 * scale;
    const bottom = Math.min(slot.y, area.y + area.height) - 10 * scale;
    const height = bottom - area.y - 10 * scale;
    const pagerHeight = 38 * scale;
    const paged = count * pitch > height;
    const capacity = Math.floor((height - (paged ? pagerHeight : 0)) / pitch);
    if (capacity < 1 || area.width < edge + 100 * scale || !count)
        return null;
    return {edge, inset, labelOffset, pitch, scale, capacity, pages: Math.ceil(count / capacity), pagerHeight};
}

/** One derived picture for the entire page, with live world-space endpoints. */
export function stackFrame({slot, area, metrics, count, page, preview, style, rtl, progress}) {
    const {edge, inset, pitch, capacity, scale, pages, pagerHeight} = metrics;
    const first = page * capacity;
    const length = Math.min(capacity, count - first);
    const margin = 10 * scale;
    const bottom = Math.min(slot.y, area.y + area.height) - margin;
    const width = Math.min(area.width - 2 * margin, edge + 204 * scale);
    const left = area.x + margin;
    const right = area.x + area.width - margin - width;
    const bend = style === 'curved'
        ? Math.min((length - 1) * 14 * scale, 94 * scale, (right - left) / 2)
        : 0;
    const start = Math.max(left, Math.min(right, slot.x + (slot.width - edge) / 2 - inset));
    const direction = start + bend > right ? -1 : 1;
    const travel = easeInOut(progress);
    const reveal = easeInOut(progress, 0.48, 1);
    const rows = [];
    for (let i = 0; i < length; i++) {
        const index = first + i;
        const curve = length > 1 ? (i / (length - 1)) ** 2 : 0;
        const x = start + direction * bend * curve;
        const y = bottom - (i + 1) * pitch;
        const target = {x: x + inset, y: y + inset, width: edge, height: edge};
        const source = pileLayer(slot, index, count);
        if (preview === 'native') {
            // GNOME's preview stays intact and fades beneath the moving glyphs.
            const cell = index % 4;
            source.rect = childWorldRect(slot, {
                u: 0.05 + (rtl ? 1 - cell % 2 : cell % 2) * 0.5,
                v: 0.05 + Math.floor(cell / 2) * 0.5,
                w: 0.4, h: 0.4,
            });
            source.alpha = 0;
        }
        rows.push({source: source.rect, target, alpha: interpolate(source.alpha, 1, travel)});
    }
    const pager = pages > 1 ? {
        x: rows[length - 1].target.x - inset,
        y: bottom - length * pitch - pagerHeight,
        width, height: pagerHeight - 4 * scale,
    } : null;
    return {rows, pager, width, travel, reveal, tileAlpha: interpolate(1, 0, travel)};
}

/** Grow toward the left, keeping the label edge still and inside its hit area. */
export function highlightedRect(rect, inset) {
    return {
        x: rect.x - inset, y: rect.y - inset / 2,
        width: rect.width + inset, height: rect.height + inset,
    };
}

/** The moving place is the open endpoint, even if closing interrupts a drop. */
export function stackRow(frame, index, metrics, place = frame.rows[index].target) {
    const {edge, inset} = metrics;
    const {source, alpha} = frame.rows[index];
    const icon = interpolate(source, place, frame.travel);
    const box = {
        x: icon.x + icon.width - edge - inset, y: icon.y + (icon.height - edge) / 2 - inset,
        width: frame.width, height: edge + 2 * inset,
    };
    return {icon, box, alpha};
}

/** Use fixed row centers, not the moving neighbors, to avoid oscillating drops. */
export function dropIndex(frame, metrics, x, y, inserting = false) {
    const {pitch, edge, capacity} = metrics;
    const {rows, width} = frame;
    const firstY = rows[0].target.y + edge / 2;
    const rank = Math.round((firstY - y) / pitch);
    const above = inserting && rank === rows.length && rank < capacity;
    const target = rows[above ? rank - 1 : rank]?.target;
    if (!target || x < target.x - edge / 2 || x > target.x + width)
        return -1;
    return Math.max(0, rank);
}

/** The whole insertion corridor must be pickable by Shell DnD, even the
 * empty place and the space between the folder and the bottom app. */
export function dropArea(frame, metrics, slot) {
    const first = frame.rows[0].target;
    const last = frame.rows.at(-1).target;
    const x = Math.min(slot.x, Math.min(first.x, last.x) - metrics.edge / 2);
    const right = Math.max(slot.x + slot.width, Math.max(first.x, last.x) + frame.width);
    // A short final page must not close beneath a stationary pointer when
    // hovering the pager on the taller preceding page.
    const y = frame.pager
        ? frame.pager.y - (metrics.capacity - frame.rows.length) * metrics.pitch
        : last.y - metrics.inset - (frame.rows.length < metrics.capacity ? metrics.pitch : 0);
    return {x, y, width: right - x, height: slot.y - y};
}

export function moveMember(apps, from, to) {
    if (from === to || from < 0 || to < 0 || from >= apps.length || to >= apps.length)
        return apps;
    const next = [...apps];
    next.splice(from, 1);
    next.splice(to, 0, apps[from]);
    return next;
}
