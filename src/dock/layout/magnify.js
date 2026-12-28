/**
 * Pure macOS Dock magnification math.
 *
 * Scale is a raised cosine (Hann window) over each icon's REST center.
 * Peak is only at the pointer — no flat max-zoom dead zone.
 * Layout walks scaled slot widths, then shifts so the rest-space point
 * under the pointer stays under the pointer.
 */

export function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

/**
 * Raised-cosine contribution for one rest center.
 * @returns {number} 0 outside the window, 1 on the pointer
 */
export function hannAt(restCenter, pointer, effectWidth) {
    if (effectWidth <= 0)
        return 0;
    const minP = pointer - effectWidth / 2;
    const t = (restCenter - minP) / effectWidth;
    if (t <= 0 || t >= 1)
        return 0;
    const theta = t * 2 * Math.PI;
    return (1 - Math.cos(theta)) / 2;
}

export function computeScales(restCenters, pointer, effectWidth, envelope, maxScale) {
    const gain = envelope * (maxScale - 1);
    return restCenters.map(c => 1 + gain * hannAt(c, pointer, effectWidth));
}

/**
 * Cumulative magnified layout with cursor anchoring.
 * @param {{p1: number, p2: number, center: number}[]} elements
 */
export function computeLayout(elements, scales, pointer) {
    const n = elements.length;
    if (n === 0)
        return {centers: [], scales: [], shift: 0, bounds: [], newBounds: []};

    const bounds = new Array(n + 1);
    bounds[0] = elements[0].p1;
    for (let i = 1; i < n; i++)
        bounds[i] = (elements[i - 1].p2 + elements[i].p1) / 2;
    bounds[n] = elements[n - 1].p2;

    const newBounds = new Array(n + 1);
    newBounds[0] = bounds[0];
    for (let i = 0; i < n; i++) {
        newBounds[i + 1] = newBounds[i] +
            (bounds[i + 1] - bounds[i]) * scales[i];
    }

    let shift = 0;
    if (pointer > bounds[0] && pointer < bounds[n]) {
        let i = 0;
        while (i < n - 1 && bounds[i + 1] < pointer)
            i++;
        const mapped = newBounds[i] +
            (pointer - bounds[i]) * scales[i];
        shift = pointer - mapped;
    } else if (pointer >= bounds[n]) {
        shift = bounds[n] - newBounds[n];
    }

    const centers = new Array(n);
    for (let i = 0; i < n; i++) {
        centers[i] = newBounds[i] +
            (elements[i].center - bounds[i]) * scales[i] + shift;
    }

    return {centers, scales, shift, bounds, newBounds};
}

export function layoutFrame(elements, pointer, effectWidth, envelope, maxScale) {
    const restCenters = elements.map(e => e.center);
    const scales = computeScales(restCenters, pointer, effectWidth, envelope, maxScale);
    return computeLayout(elements, scales, pointer);
}
