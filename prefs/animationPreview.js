import Adw from 'gi://Adw';
import Cairo from 'cairo';
import Gtk from 'gi://Gtk';

import {buildAnimation} from '../src/animationLibrary.js';

/** Draw a representative window using the actual .anim evaluator, including
 * source-pixel offsets. GTK only plays on request, never in a background loop. */
export function animationPreview(base, values, large, direction, _) {
    const area = new Gtk.DrawingArea({
        content_width: 144, content_height: large ? 185 : 92, hexpand: true,
    });
    const widget = new Gtk.Overlay({child: area, overflow: Gtk.Overflow.HIDDEN, css_classes: ['card']});
    let formula = buildAnimation(base, values.duration, values);
    let progress = null;
    let playback = null;
    const play = () => {
        if (!area.mapped)
            return;
        playback?.pause();
        const role = direction();
        const target = Adw.CallbackAnimationTarget.new(p => {
            progress = p;
            area.queue_draw();
        });
        playback = Adw.TimedAnimation.new(area, 0, 1, formula.duration, target);
        playback.easing = Adw.Easing.LINEAR;
        playback.reverse = role === 2;
        playback.repeat_count = role === 0 ? 2 : 1;
        playback.alternate = role === 0;
        playback.connect('done', () => {
            progress = null;
            area.queue_draw();
        });
        playback.play();
    };
    area.connect('unmap', () => {
        playback?.pause();
        playback = null;
        progress = null;
    });
    if (large) {
        const replay = new Gtk.Button({
            icon_name: 'media-playback-start-symbolic', tooltip_text: _('Play preview'),
            halign: Gtk.Align.END, valign: Gtk.Align.START, margin_top: 10, margin_end: 10,
            css_classes: ['circular', 'osd'],
        });
        replay.connect('clicked', play);
        widget.add_overlay(replay);
    }
    area.set_draw_func((_area, cr, w, h) => {
        const sky = new Cairo.LinearGradient(0, 0, w, h);
        sky.addColorStopRGB(0, 0.10, 0.23, 0.43);
        sky.addColorStopRGB(0.7, 0.25, 0.52, 0.69);
        sky.addColorStopRGB(1, 0.49, 0.68, 0.77);
        cr.setSource(sky);
        cr.paint();
        const factor = Math.min(w / 1400, h / 820);
        cr.translate((w - 1400 * factor) / 2 + 110 * factor, (h - 820 * factor) / 2 + 115 * factor);
        cr.scale(factor, factor);
        const input = {
            width: 680, height: 445, frameX: 0, frameY: 0, frameW: 1, frameH: 1,
            slotX: 1040, slotY: 570, slotWidth: 126, slotHeight: 82,
        };
        const at = (p, tx, ty) => formula.evaluate({...input, progress: p, tx, ty});
        cr.setLineWidth(1.4 / factor);
        cr.setSourceRGBA(1, 1, 1, 0.58);
        cr.setDash([3 / factor, 3 / factor], 0);
        for (let i = 0; i <= 40; i++) {
            const point = at(i / 40, 0.5, 0.5);
            cr.lineTo(point.x, point.y);
        }
        cr.stroke();
        cr.setDash([], 0);
        const windowAt = (p, alpha) => {
            const rows = formula.affine ? 1 : 20;
            const outline = bottom => {
                for (let i = 0; i <= rows; i++) {
                    const right = at(p, 1, bottom * i / rows);
                    cr.lineTo(right.x, right.y);
                }
                for (let i = rows; i >= 0; i--) {
                    const left = at(p, 0, bottom * i / rows);
                    cr.lineTo(left.x, left.y);
                }
                cr.closePath();
            };
            outline(1);
            cr.setSourceRGBA(0.85, 0.94, 1, alpha);
            cr.fillPreserve();
            cr.setSourceRGBA(1, 1, 1, Math.min(1, alpha + 0.24));
            cr.stroke();
            outline(0.19);
            cr.setSourceRGBA(0.10, 0.28, 0.56, alpha);
            cr.fill();
        };
        windowAt(0, 0.27);
        windowAt(1, 0.62);
        windowAt(progress ?? 0.51, 0.96);
    });
    return {
        widget, play,
        update(next) {
            formula = buildAnimation(base, next.duration, next);
            area.queue_draw();
            play();
        },
    };
}
