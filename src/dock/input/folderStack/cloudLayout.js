/** Cloud is a free desktop. Icons keep a stable origin above the folder;
 * the glass hull follows wherever they are placed. */
import {easeInOut, interpolate, unionRects} from '../../../../engine/index.js';
import {pileLayer} from '../../../folderIcons.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Convert the original center-relative layouts to v2 bottom coordinates. */
export function centerRelativeToBottom(positions, iconSize) {
    const entries = Object.entries(positions);
    if (!entries.length)
        return {};
    const ys = Object.values(positions).map(p => p.y);
    const top = Math.min(...ys) - iconSize / 2 - 96;
    const bottom = Math.max(top + iconSize * 2 + 192, Math.max(...ys) + iconSize / 2 + 22 + 96);
    return Object.fromEntries(entries.map(([id, {x, y}]) => [id, {x, y: y - bottom}]));
}

export function cloudMetrics(slot, area, iconSize, scale, count, options = {}) {
    if (!slot || !area || !count)
        return null;
    const margin = 14 * scale;
    const pad = (options.padding ?? 20) * scale;
    const caption = 32 * scale;
    const edge = (options.size ?? iconSize) * scale;
    const labelH = options.labels === false ? 0 : 28 * scale;
    const labelGap = labelH ? 8 * scale : 0;
    const cellW = Math.max(edge + 28 * scale, (labelH ? 118 : 84) * scale);
    const cellH = edge + labelGap + labelH + 18 * scale;
    const work = {
        x: area.x + margin,
        y: area.y + margin,
        width: area.width - 2 * margin,
        height: Math.min(slot.y, area.y + area.height) - margin - (area.y + margin),
    };
    const columns = Math.min(options.columns ?? 5, Math.floor((work.width - 2 * pad) / cellW));
    if (columns < 2 || columns * cellW < 200 * scale || work.height < cellH + caption)
        return null;
    // Keep the cleanup grid on the monitor even when the folder sits near an edge.
    const origin = {
        x: clamp(slot.x + slot.width / 2,
            work.x + columns * cellW / 2, work.x + work.width - columns * cellW / 2),
        y: work.y + work.height,
    };
    const pagerH = 28 * scale;
    const fit = rows => caption + rows * cellH + pad + (Math.ceil(count / (columns * rows)) > 1 ? pagerH : 0);
    let rows = Math.max(1, Math.ceil(count / columns));
    while (rows > 1 && fit(rows) > work.height)
        rows--;
    if (fit(rows) > work.height || rows < 1)
        return null;
    const pages = Math.ceil(count / (columns * rows));
    return {
        origin, work, edge, scale, labelH, labelGap, caption, pad, cellW, cellH, columns, rows,
        capacity: columns * rows, pages, pagerH, snap: !!options.snap, inset: 6 * scale,
        header: caption,
    };
}

export function cloudCell(metrics, index) {
    const {columns, rows, cellW, cellH, labelH, labelGap, pad, pagerH, pages} = metrics;
    const foot = pad + (pages > 1 ? pagerH : 0);
    return {
        x: (index % columns - (columns - 1) / 2) * cellW,
        y: -(foot + (rows - Math.floor(index / columns) - 0.5) * cellH + (labelGap + labelH) / 2),
    };
}

function workPoint(metrics, point) {
    const {origin, work, edge, labelH, labelGap, cellW, scale, caption} = metrics;
    const half = (cellW - 16 * scale) / 2;
    return {
        x: clamp(point.x, work.x + half - origin.x, work.x + work.width - half - origin.x),
        y: clamp(point.y, work.y + caption + 4 * scale + edge / 2 - origin.y,
            -(edge / 2 + labelGap + labelH + 8 * scale)),
    };
}

export function cloudPoint(metrics, point) {
    const bounded = workPoint(metrics, point);
    if (!metrics.snap)
        return bounded;
    const first = cloudCell(metrics, 0);
    const snap = (v, origin, pitch) => origin + Math.round((v - origin) / pitch) * pitch;
    return workPoint(metrics, {
        x: snap(bounded.x, first.x, metrics.cellW),
        y: snap(bounded.y, first.y, metrics.cellH),
    });
}

export function cloudMemberBox(metrics, offset) {
    const {origin, edge, cellW, labelH, labelGap, scale} = metrics;
    const icon = {
        x: origin.x + offset.x - edge / 2,
        y: origin.y + offset.y - edge / 2,
        width: edge, height: edge,
    };
    return {
        icon,
        box: {
            x: icon.x + (icon.width - cellW) / 2 + 8 * scale,
            y: icon.y - 4 * scale,
            width: cellW - 16 * scale,
            height: icon.height + labelGap + labelH + 12 * scale,
        },
    };
}

/** Glass follows the current icon hull, including a live drag. */
export function cloudHull(metrics, positions, ids) {
    const boxes = ids.map((id, i) =>
        cloudMemberBox(metrics, positions[id] ?? cloudCell(metrics, i)).box);
    const union = unionRects(boxes) ?? {
        x: metrics.origin.x - 80 * metrics.scale,
        y: metrics.origin.y - 80 * metrics.scale,
        width: 160 * metrics.scale, height: 80 * metrics.scale,
    };
    const pager = metrics.pages > 1 ? metrics.pagerH : 0;
    let x = union.x - metrics.pad;
    let y = union.y - metrics.pad - metrics.caption;
    let width = union.width + metrics.pad * 2;
    let height = union.height + metrics.pad * 2 + metrics.caption + pager;
    const minW = Math.min(metrics.work.width, 220 * metrics.scale);
    const minH = Math.min(metrics.work.height, metrics.caption + metrics.edge + metrics.pad * 2);
    if (width < minW) {
        x -= (minW - width) / 2;
        width = minW;
    }
    if (height < minH) {
        y -= minH - height;
        height = minH;
    }
    width = Math.min(width, metrics.work.width);
    height = Math.min(height, metrics.work.height);
    x = clamp(x, metrics.work.x, metrics.work.x + metrics.work.width - width);
    y = clamp(y, metrics.work.y, metrics.origin.y - height);
    // A monitor clamp must not uncover an icon that already sits on the work area.
    if (x > union.x)
        x = union.x;
    if (x + width < union.x + union.width)
        x = union.x + union.width - width;
    if (y + metrics.caption > union.y)
        y = union.y - metrics.caption;
    if (y + height < union.y + union.height)
        y = union.y + union.height - height;
    return {x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height)};
}

function hits(a, b, metrics) {
    return Math.hypot(a.x - b.x, a.y - b.y) < metrics.edge * 0.72;
}

/** Keep every saved place that still fits. Only missing apps take a grid cell. */
export function cloudSeedPositions(ids, saved, metrics) {
    const result = {};
    for (const id of ids) {
        const old = saved?.[id];
        if (Number.isFinite(old?.x) && Number.isFinite(old?.y))
            result[id] = cloudPoint(metrics, old);
    }
    const taken = Object.values(result);
    let cell = 0;
    for (const id of ids) {
        if (result[id])
            continue;
        while (cell < metrics.capacity && taken.some(point => hits(cloudCell(metrics, cell), point, metrics)))
            cell++;
        result[id] = cell < metrics.capacity ? cloudCell(metrics, cell++) : cloudCell(metrics, ids.indexOf(id));
        taken.push(result[id]);
    }
    return result;
}

/** Drop onto another app to swap. Empty space keeps the exact desktop place. */
export function cloudMoveMember(positions, id, point, metrics) {
    const next = cloudPoint(metrics, point);
    const other = Object.keys(positions).find(key =>
        key !== id && hits(next, positions[key], metrics));
    if (other && positions[id])
        return {...positions, [id]: positions[other], [other]: positions[id]};
    return {...positions, [id]: next};
}

export function cloudFrame({slot, metrics, memberIds, positions, progress, preview, rtl, first = 0, count, drag}) {
    const {edge, scale, pages, pagerH} = metrics;
    const travel = clamp(progress, 0, 1);
    const reveal = easeInOut(travel, 0.28, 1);
    const live = drag?.id ? {...positions, [drag.id]: cloudPoint(metrics, drag.point)} : positions;
    const hull = cloudHull(metrics, live, memberIds);
    const rows = memberIds.map((id, index) => {
        const offset = live[id] ?? cloudCell(metrics, index);
        const source = pileLayer(slot, first + index, count ?? memberIds.length, preview, rtl);
        const {icon} = cloudMemberBox(metrics, offset);
        return {id, source: source.rect, alpha: interpolate(source.alpha, 1, travel), target: icon};
    });
    const pager = pages > 1 ? {
        x: hull.x + hull.width / 2 - 48 * scale,
        y: hull.y + hull.height - pagerH - 4 * scale,
        width: 96 * scale, height: pagerH,
    } : null;
    return {
        rows, cloud: hull, hull, center: metrics.origin, pager, travel, reveal,
        tileAlpha: 1 - travel, caption: metrics.caption,
    };
}

/** Hits and names follow the flying icon, so a label never waits at the
 * landing place while its artwork is still in the air. */
export function cloudMember(frame, index, metrics, place) {
    const {edge, cellW, labelH, labelGap, scale} = metrics;
    const {source, target, alpha} = frame.rows[index];
    const icon = interpolate(source, place ?? target, frame.travel);
    const box = {
        x: icon.x + (icon.width - cellW) / 2 + 8 * scale,
        y: icon.y - 4 * scale,
        width: cellW - 16 * scale,
        height: icon.height + labelGap + labelH + 12 * scale,
    };
    return {icon, box, alpha};
}

export function cloudNeighbor(rows, index, dx, dy) {
    if (!rows[index])
        return 0;
    const origin = rows[index].target;
    let best = index, score = Infinity;
    rows.forEach(({target}, i) => {
        const x = target.x - origin.x, y = target.y - origin.y;
        const along = x * dx + y * dy;
        const across = Math.abs(x * dy - y * dx);
        if (along > 0 && along + across * 2 < score) {
            best = i;
            score = along + across * 2;
        }
    });
    return best;
}
