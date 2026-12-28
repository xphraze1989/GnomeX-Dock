/**
 * Stage overlays for the debug page. Geometry writes stay in this adapter.
 *
 * GNOME 51 has no Clutter.Canvas. St.DrawingArea is the shell's cairo actor.
 */

import Cairo from 'gi://cairo';

export function createDebugOverlay({St, parent}) {
    const label = new St.Label({
        name: 'gnomex-debug-fps',
        reactive: false,
        style: 'background-color: rgba(0,0,0,0.78); color: white; '
            + 'padding: 8px 10px; font-size: 13px; border-radius: 8px;',
        text: 'Draw not needed',
        visible: false,
    });
    const spline = new St.DrawingArea({
        name: 'gnomex-debug-spline',
        reactive: false,
        visible: false,
    });
    let paths = [];
    spline.connect('repaint', () => {
        const cr = spline.get_context();
        if (!cr)
            return;
        try {
            const [surfaceW, surfaceH] = spline.get_surface_size();
            const actorW = spline.width || surfaceW;
            const actorH = spline.height || surfaceH;
            cr.setOperator(Cairo.Operator.CLEAR);
            cr.paint();
            cr.setOperator(Cairo.Operator.OVER);
            if (actorW > 0 && actorH > 0)
                cr.scale(surfaceW / actorW, surfaceH / actorH);
            for (const path of paths) {
                const points = path.points;
                if (!points || points.length < 2)
                    continue;
                const rgba = path.rgba ?? [1, 0.55, 0.15, 0.95];
                cr.setSourceRGBA(rgba[0], rgba[1], rgba[2], rgba[3]);
                cr.setLineWidth(path.width ?? 3);
                cr.moveTo(points[0].x, points[0].y);
                for (let i = 1; i < points.length; i++)
                    cr.lineTo(points[i].x, points[i].y);
                cr.stroke();
                if (path.current) {
                    cr.arc(path.current.x, path.current.y, (path.width ?? 3) > 2 ? 5 : 3.5, 0, Math.PI * 2);
                    cr.fill();
                }
            }
        } finally {
            cr.$dispose();
        }
    });
    parent.add_child(spline);
    parent.add_child(label);
    try {
        label.clutter_text.single_line_mode = false;
    } catch {
        // the label still shows one line
    }

    function place(actor, x, y) {
        actor.set_position(Math.round(x), Math.round(y));
    }

    function raise() {
        parent.set_child_above_sibling(spline, null);
        parent.set_child_above_sibling(label, null);
    }

    return {
        setReadout(text, x, y) {
            label.text = text;
            label.visible = true;
            place(label, x, y);
            raise();
        },
        hideReadout() {
            label.visible = false;
        },
        setSplines(next) {
            const lists = (next ?? []).filter(path => path?.points?.length >= 2);
            if (!lists.length) {
                paths = [];
                spline.visible = false;
                return;
            }
            let minX = Infinity;
            let minY = Infinity;
            let maxX = -Infinity;
            let maxY = -Infinity;
            for (const path of lists) {
                for (const point of path.points) {
                    if (!Number.isFinite(point.x) || !Number.isFinite(point.y))
                        continue;
                    minX = Math.min(minX, point.x);
                    minY = Math.min(minY, point.y);
                    maxX = Math.max(maxX, point.x);
                    maxY = Math.max(maxY, point.y);
                }
            }
            if (!Number.isFinite(minX) || !Number.isFinite(maxX)) {
                paths = [];
                spline.visible = false;
                return;
            }
            const pad = 8;
            const width = Math.max(1, Math.ceil(maxX - minX + pad * 2));
            const height = Math.max(1, Math.ceil(maxY - minY + pad * 2));
            paths = lists.map(path => ({
                points: path.points.map(point => ({
                    x: point.x - minX + pad,
                    y: point.y - minY + pad,
                })),
                current: path.current && Number.isFinite(path.current.x) ? {
                    x: path.current.x - minX + pad,
                    y: path.current.y - minY + pad,
                } : null,
            }));
            place(spline, minX - pad, minY - pad);
            spline.set_size(width, height);
            spline.visible = true;
            spline.queue_repaint();
            raise();
        },
        clearSpline() {
            paths = [];
            spline.visible = false;
        },
        destroy() {
            label.destroy();
            spline.destroy();
        },
    };
}
