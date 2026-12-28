/**
 * Addressable control grids in world space.
 * A 4×4 control grid has 16 vertices and 3×3 intervals.
 * Render subdivision samples those controls and does not change them.
 * 2×2 → 4×4 uses bilinear sampling in UV, which preserves corners
 * and affine mappings of the quad.
 */

function clamp01(v) {
    return Math.min(1, Math.max(0, v));
}

function bilerp(a, b, c, d, u, v) {
    const iu = 1 - u;
    const iv = 1 - v;
    return a * iu * iv + b * u * iv + c * iu * v + d * u * v;
}

function vertexAt(grid, col, row) {
    return grid.vertices[row * grid.cols + col];
}

export function gridFromRect(rect, cols, rows) {
    if (!Number.isInteger(cols) || cols < 1 || !Number.isInteger(rows) || rows < 1)
        throw new Error('grid controls must be positive integers');
    const vertices = [];
    for (let r = 0; r < rows; r++) {
        const v = rows === 1 ? 0 : r / (rows - 1);
        for (let c = 0; c < cols; c++) {
            const u = cols === 1 ? 0 : c / (cols - 1);
            vertices.push({
                c,
                r,
                u,
                v,
                x: rect.x + u * rect.width,
                y: rect.y + v * rect.height,
            });
        }
    }
    return {cols, rows, vertices};
}

/** Bilinear sample. u and v are normalized across the control grid. */
export function sampleGrid(grid, u, v) {
    const cols = grid.cols;
    const rows = grid.rows;
    if (cols < 1 || rows < 1)
        throw new Error('grid is empty');
    const uu = clamp01(u);
    const vv = clamp01(v);
    let c0 = 0;
    let r0 = 0;
    let cu = 0;
    let cv = 0;
    if (cols > 1) {
        const x = uu * (cols - 1);
        c0 = Math.floor(x);
        cu = x - c0;
        if (c0 >= cols - 1) {
            c0 = cols - 2;
            cu = 1;
        }
    }
    if (rows > 1) {
        const y = vv * (rows - 1);
        r0 = Math.floor(y);
        cv = y - r0;
        if (r0 >= rows - 1) {
            r0 = rows - 2;
            cv = 1;
        }
    }
    const p00 = vertexAt(grid, c0, r0);
    const p10 = vertexAt(grid, Math.min(cols - 1, c0 + 1), r0);
    const p01 = vertexAt(grid, c0, Math.min(rows - 1, r0 + 1));
    const p11 = vertexAt(grid, Math.min(cols - 1, c0 + 1), Math.min(rows - 1, r0 + 1));
    return {
        x: bilerp(p00.x, p10.x, p01.x, p11.x, cu, cv),
        y: bilerp(p00.y, p10.y, p01.y, p11.y, cu, cv),
    };
}

/** New grid. The source grid is left unchanged. */
export function resampleGrid(grid, cols, rows) {
    if (!Number.isInteger(cols) || cols < 1 || !Number.isInteger(rows) || rows < 1)
        throw new Error('grid controls must be positive integers');
    const vertices = [];
    for (let r = 0; r < rows; r++) {
        const v = rows === 1 ? 0 : r / (rows - 1);
        for (let c = 0; c < cols; c++) {
            const u = cols === 1 ? 0 : c / (cols - 1);
            const p = sampleGrid(grid, u, v);
            vertices.push({c, r, u, v, x: p.x, y: p.y});
        }
    }
    return {cols, rows, vertices};
}

/**
 * Render samples between controls.
 * `subdivisions` is the number of segments per control interval.
 * A 4×4 control grid with subdivisions s yields (3s+1)² samples.
 */
export function tessellate(grid, subdivisions) {
    const s = Math.max(1, subdivisions | 0);
    const cols = (grid.cols - 1) * s + 1;
    const rows = (grid.rows - 1) * s + 1;
    const vertices = [];
    for (let r = 0; r < rows; r++) {
        const v = rows === 1 ? 0 : r / (rows - 1);
        for (let c = 0; c < cols; c++) {
            const u = cols === 1 ? 0 : c / (cols - 1);
            const p = sampleGrid(grid, u, v);
            vertices.push({c, r, u, v, x: p.x, y: p.y});
        }
    }
    return {cols, rows, vertices};
}
