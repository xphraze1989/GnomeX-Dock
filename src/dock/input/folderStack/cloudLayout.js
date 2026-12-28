/**
 * Pure geometry for the cloud folder open style: seeded freeform places,
 * content-driven bounds, and open/close frames from the dock pile.
 *
 * Icon offsets are relative to the cloud's bottom-center, which stays pinned
 * over the folder dock icon so dragging one icon never scrolls the others.
 */

import {easeInOut, interpolate} from '../../../../engine/index.js';
import {pileLayer} from './layout.js';

/** Padding so the cartoon cloud body wraps icons + labels. */
export const CLOUD_PAD = 96;
export const CLOUD_LABEL_H = 22;
/** Extra paint slack so spring overshoot / fast drags do not clip the silhouette. */
export const CLOUD_PAINT_SLACK = 96;
/** Gap between cloud bottom and the top of the folder dock icon. */
export const CLOUD_DOCK_GAP = 16;

/**
 * Cloud chrome opacity vs expand progress — locked to icon travel.
 * @param {number} progress 0..1 travel (already eased by the expand scalar)
 * @param {boolean} [_opening]
 */
export function cloudChromeAlpha(progress, _opening) {
    const p = typeof progress === 'number' && Number.isFinite(progress)
        ? Math.min(1, Math.max(0, progress))
        : 0;
    return p;
}

/**
 * Grow the cloud paint rect to cover live icon boxes + slack (no hard clip).
 * @param {{x:number,y:number,width:number,height:number}} base
 * @param {{x:number,y:number,width:number,height:number}[]} [icons]
 * @param {number} [slack]
 */
export function expandCloudPaintRect(base, icons = [], slack = CLOUD_PAINT_SLACK) {
    if (!base)
        return {x: 0, y: 0, width: 1, height: 1};
    let minX = base.x;
    let minY = base.y;
    let maxX = base.x + base.width;
    let maxY = base.y + base.height;
    for (const box of icons) {
        if (!box || !(box.width > 0 && box.height > 0))
            continue;
        minX = Math.min(minX, box.x);
        minY = Math.min(minY, box.y);
        maxX = Math.max(maxX, box.x + box.width);
        maxY = Math.max(maxY, box.y + box.height);
    }
    const pad = Math.max(0, slack);
    return {
        x: minX - pad,
        y: minY - pad,
        width: Math.max(1, maxX - minX + pad * 2),
        height: Math.max(1, maxY - minY + pad * 2),
    };
}

/**
 * Dock slot center as UV inside the cloud rect (may sit slightly below 1).
 * @param {{x:number,y:number,width:number,height:number}} cloudRect
 * @param {{x:number,y:number,width:number,height:number}} slotRect
 * @returns {{u:number,v:number}}
 */
export function suckUv(cloudRect, slotRect) {
    const w = Math.max(1, cloudRect?.width ?? 1);
    const h = Math.max(1, cloudRect?.height ?? 1);
    const cx = (slotRect?.x ?? 0) + (slotRect?.width ?? 0) / 2;
    const cy = (slotRect?.y ?? 0) + (slotRect?.height ?? 0) / 2;
    return {
        u: (cx - (cloudRect?.x ?? 0)) / w,
        v: (cy - (cloudRect?.y ?? 0)) / h,
    };
}

/**
 * Bottom-center stage point that stays over the folder dock icon.
 * @param {{x:number,y:number,width:number,height:number}} slot
 * @param {number} [scale]
 */
export function cloudBottomAnchor(slot, scale = 1) {
    return {
        x: slot.x + slot.width / 2,
        y: slot.y - CLOUD_DOCK_GAP * scale,
    };
}

/**
 * Reference lobe centers for tests / seed docs (shader embeds its own metaballs).
 * @param {number} [seed]
 * @returns {{u:number,v:number,ru:number,rv:number,peak:number}[]}
 */
export function cloudPuffs(seed = 0) {
    const h = (hashSeed(`cloud:${seed >>> 0}`) >>> 0);
    const wobble = (n, span) => ((Math.imul(h ^ (n * 2654435761), 1597334677) >>> 0) % 1000) / 1000 * span - span / 2;
    const lobes = [
        {u: 0.50, v: 0.60, ru: 0.40, rv: 0.30, peak: 0.9},
        {u: 0.26, v: 0.56, ru: 0.28, rv: 0.30, peak: 0.85},
        {u: 0.74, v: 0.56, ru: 0.28, rv: 0.30, peak: 0.85},
        {u: 0.40, v: 0.38, ru: 0.26, rv: 0.28, peak: 0.9},
        {u: 0.60, v: 0.36, ru: 0.29, rv: 0.30, peak: 0.9},
        {u: 0.50, v: 0.28, ru: 0.22, rv: 0.24, peak: 0.8},
    ];
    return lobes.map((puff, i) => ({
        u: Math.min(0.88, Math.max(0.12, puff.u + wobble(i * 2, 0.03))),
        v: Math.min(0.82, Math.max(0.18, puff.v + wobble(i * 2 + 1, 0.025))),
        ru: puff.ru * (1 + wobble(i * 3, 0.04)),
        rv: puff.rv * (1 + wobble(i * 3 + 1, 0.04)),
        peak: puff.peak,
    }));
}

function finite(n) {
    return typeof n === 'number' && Number.isFinite(n);
}

/** Stable hash for deterministic scatter when no saved offset exists. */
export function hashSeed(id) {
    const text = String(id ?? '');
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) {
        h ^= text.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

/**
 * Convert legacy center-relative offsets to bottom-center relative.
 * @param {Record<string, {x:number,y:number}>} positions
 * @param {number} iconSize
 * @param {number} [pad]
 * @param {number} [labelH]
 */
export function centerRelativeToBottom(positions, iconSize, pad = CLOUD_PAD, labelH = CLOUD_LABEL_H) {
    const b = cloudBounds(positions, iconSize, pad, labelH);
    const bottom = b.y + b.height;
    const out = {};
    for (const [id, p] of Object.entries(positions ?? {})) {
        if (!p || !finite(p.x) || !finite(p.y))
            continue;
        out[id] = {x: p.x, y: p.y - bottom};
    }
    return out;
}

/**
 * Offsets from the cloud bottom-center to each icon center (y is typically negative).
 * @param {string[]} memberIds
 * @param {Record<string, {x?:number,y?:number}>} [saved]
 * @param {number} [iconSize]
 * @returns {Record<string, {x:number,y:number}>}
 */
export function cloudSeedPositions(memberIds, saved = {}, iconSize = 48) {
    const positions = {};
    const n = memberIds.length;
    const ring = Math.max(iconSize * 1.15, 36);
    // Cluster sits above the bottom anchor (negative y).
    const lift = ring + iconSize * 0.85;
    memberIds.forEach((id, i) => {
        const prior = saved?.[id];
        if (prior && finite(prior.x) && finite(prior.y)) {
            positions[id] = {x: prior.x, y: prior.y};
            return;
        }
        const h = hashSeed(id);
        const angle = (i / Math.max(n, 1)) * Math.PI * 2 +
            ((h % 628) / 100);
        const r = ring * (0.4 + (h % 40) / 100);
        positions[id] = {
            x: Math.round(Math.cos(angle) * r),
            y: Math.round(Math.sin(angle) * r - iconSize * 0.15 - lift),
        };
    });
    return positions;
}

/**
 * Relative AABB around icon centers (includes label band under icons).
 * Origin is whatever the positions use (bottom-center for live layouts).
 * @param {Record<string, {x:number,y:number}>} positions
 * @param {number} iconSize
 * @param {number} [pad]
 * @param {number} [labelH]
 */
export function cloudBounds(positions, iconSize, pad = CLOUD_PAD, labelH = CLOUD_LABEL_H) {
    const half = Math.max(1, iconSize) / 2;
    const entries = Object.values(positions ?? {});
    const minSize = iconSize * 2 + pad * 2;
    if (!entries.length) {
        return {
            x: -minSize / 2,
            y: -minSize,
            width: minSize,
            height: minSize,
        };
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of entries) {
        minX = Math.min(minX, p.x - half);
        minY = Math.min(minY, p.y - half);
        maxX = Math.max(maxX, p.x + half);
        maxY = Math.max(maxY, p.y + half + labelH);
    }
    const width = Math.max(minSize, maxX - minX + pad * 2);
    const height = Math.max(minSize, maxY - minY + pad * 2);
    return {
        x: minX - pad,
        y: minY - pad,
        width,
        height,
    };
}

/**
 * Fixed shell size from positions (bottom-anchored). Extents below y=0 do not
 * grow the cloud — icons may leave the silhouette without reflow.
 * @returns {{width:number, height:number}}
 */
export function cloudShellSize(positions, iconSize, pad = CLOUD_PAD, labelH = CLOUD_LABEL_H) {
    const half = Math.max(1, iconSize) / 2;
    const minSize = iconSize * 2 + pad * 2;
    const entries = Object.values(positions ?? {});
    if (!entries.length)
        return {width: minSize, height: minSize};

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    for (const p of entries) {
        minX = Math.min(minX, p.x - half);
        maxX = Math.max(maxX, p.x + half);
        // Only upward extent counts; y>0 is below the pinned bottom.
        const top = p.y - half;
        const labelBottom = Math.min(0, p.y + half + labelH);
        minY = Math.min(minY, top, labelBottom);
    }
    const width = Math.max(minSize, maxX - minX + pad * 2);
    const height = Math.max(minSize, -Math.min(minY, 0) + pad);
    return {width, height};
}

/**
 * Metrics for cloud mode (single page; always fits if the work area is usable).
 */
export function cloudMetrics(slot, area, iconSize, scale, count) {
    if (!count || !area || area.width < 80 * scale)
        return null;
    const edge = Math.max(38 * scale, Math.min(iconSize, 64 * scale));
    return {
        edge,
        inset: 4 * scale,
        scale,
        labelH: CLOUD_LABEL_H * scale,
        pad: CLOUD_PAD * scale,
        capacity: count,
        pages: 1,
        pitch: edge,
        pagerHeight: 0,
        labelOffset: 0,
        cloud: true,
    };
}

/**
 * Place cloud so its bottom-center stays on the folder anchor.
 * Horizontal clamp never shifts that center.
 */
function pinCloudBottomCenter(width, height, anchor, area) {
    const margin = 10;
    let w = Math.max(1, width);
    let h = Math.max(1, height);
    const maxH = Math.max(1, anchor.y - (area.y + margin));
    h = Math.min(h, maxH);
    w = Math.min(w, Math.max(1, area.width - margin * 2));
    return {
        x: anchor.x - w / 2,
        y: anchor.y - h,
        width: w,
        height: h,
    };
}

/**
 * @param {{
 *   slot: {x:number,y:number,width:number,height:number},
 *   area: {x:number,y:number,width:number,height:number},
 *   metrics: ReturnType<typeof cloudMetrics>,
 *   memberIds: string[],
 *   positions: Record<string, {x:number,y:number}>,
 *   progress: number,
 *   preview?: string,
 *   shell?: {width:number, height:number} | null,
 * }} input
 */
export function cloudFrame({
    slot,
    area,
    metrics,
    memberIds,
    positions,
    progress,
    preview = 'stacked',
    shell = null,
}) {
    const {edge, pad, labelH, scale} = metrics;
    // Expand scalar already eases (playEase); avoid a second S-curve that feels mushy.
    const travel = Math.min(1, Math.max(0,
        typeof progress === 'number' && Number.isFinite(progress) ? progress : 0));
    const reveal = easeInOut(travel, 0.35, 1);

    // Layout origin is always the folder bottom-center — never the live AABB.
    const anchor = cloudBottomAnchor(slot, scale);
    const centerX = anchor.x;
    const centerY = anchor.y;

    const sized = shell?.width > 0 && shell?.height > 0
        ? shell
        : cloudShellSize(positions, edge, pad, labelH);
    const cloud = pinCloudBottomCenter(sized.width, sized.height, anchor, area);

    const closed = {
        x: slot.x + (slot.width - edge) / 2,
        y: slot.y + (slot.height - edge) / 2,
        width: edge,
        height: edge,
    };
    // Layout / hit tests still interpolate a small→large cloud; chrome paints
    // `openCloud` at full size and scales from the dock icon (no white square).
    const cloudRect = interpolate(closed, {
        x: cloud.x,
        y: cloud.y,
        width: cloud.width,
        height: cloud.height,
    }, travel);

    const rows = [];
    const count = memberIds.length;
    memberIds.forEach((id, index) => {
        const offset = positions[id] ?? {x: 0, y: 0};
        const open = {
            x: centerX + offset.x - edge / 2,
            y: centerY + offset.y - edge / 2,
            width: edge,
            height: edge,
        };
        // Always fan from the dock pile layers (same geometry as the folder tile),
        // even when the tile preview mode is native — continuity beats the grid cells.
        const source = pileLayer(slot, index, count);
        const target = open;
        rows.push({
            id,
            source: source.rect,
            target,
            alpha: interpolate(source.alpha, 1, travel),
        });
    });

    return {
        rows,
        cloud: cloudRect,
        openCloud: {
            x: cloud.x,
            y: cloud.y,
            width: cloud.width,
            height: cloud.height,
        },
        pager: null,
        width: cloudRect.width,
        travel,
        reveal,
        tileAlpha: interpolate(1, 0, travel),
        center: {x: centerX, y: centerY},
        anchor,
    };
}

/**
 * Picture for one cloud member: icon rect + label under it.
 * Open/close: lerp pile → layout target with travel (same curve as the cloud).
 * Settled: `place` may differ while dragging.
 */
export function cloudMember(frame, index, metrics, place = frame.rows[index].target) {
    const {edge, labelH} = metrics;
    const row = frame.rows[index];
    const {source, target, alpha} = row;
    // Until fully open, ignore drag springs — travel alone fans from the pile.
    const openEnd = frame.travel >= 0.999 ? place : target;
    const icon = interpolate(source, openEnd, frame.travel);
    const box = {
        x: icon.x - 6,
        y: icon.y + icon.height + 2,
        width: Math.max(edge + 12, icon.width + 12),
        height: labelH,
    };
    return {icon, box, alpha};
}

/**
 * Move one member; returns new positions (does not mutate).
 * @param {Record<string, {x:number,y:number}>} positions
 * @param {string} appId
 * @param {number} x bottom-center-relative
 * @param {number} y bottom-center-relative
 */
export function cloudMoveMember(positions, appId, x, y) {
    return {
        ...positions,
        [appId]: {x, y},
    };
}
