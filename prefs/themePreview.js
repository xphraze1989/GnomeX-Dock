import Cairo from 'cairo';
import Gtk from 'gi://Gtk';

import {BASE_THEMES, rgb} from '../src/appearance.js';

// Preferences render a swatch only; the real reflection lives in Shell.
export function themePreview(base, values, large = false) {
    const shelf = BASE_THEMES[base].renderer === 'shelf';
    const art = new Gtk.DrawingArea({content_width: 144, content_height: large ? 126 : 80, hexpand: true});
    const overlay = new Gtk.Overlay({child: art, overflow: Gtk.Overflow.HIDDEN, css_classes: ['card']});
    const icons = new Gtk.Box({
        halign: Gtk.Align.CENTER, valign: Gtk.Align.CENTER,
    });
    const apps = ['Nautilus', 'Calendar', 'Weather', 'Calculator'];
    if (large)
        apps.push('TextEditor', 'Settings');
    const images = apps.map(name => new Gtk.Image({icon_name: `org.gnome.${name}`}));
    for (const image of images)
        icons.append(image);
    overlay.add_overlay(icons);
    let size, width;
    const update = look => {
        values = look;
        size = large ? Math.round(22 + values.iconSize * 0.35) : 24;
        icons.spacing = large ? Math.round(values.iconSpacing * 0.6) : 5;
        icons.margin_bottom = shelf ? Math.round(size * 0.23) : 0;
        width = images.length * size + (images.length - 1) * icons.spacing;
        for (const image of images)
            image.pixel_size = size;
        art.queue_draw();
    };
    update(values);
    art.set_draw_func((_area, cr, w, h) => {
        const color = hex => rgb(hex).map(c => c / 255);
        const sky = new Cairo.LinearGradient(0, 0, w, h);
        sky.addColorStopRGB(0, 0.18, 0.35, 0.55);
        sky.addColorStopRGB(0.6, 0.47, 0.63, 0.77);
        sky.addColorStopRGB(1, 0.90, 0.77, 0.67);
        cr.setSource(sky);
        cr.paint();
        cr.moveTo(0, h * 0.8);
        cr.curveTo(w * 0.35, h, w * 0.56, 0, w, h * 0.38);
        cr.lineTo(w, h);
        cr.lineTo(0, h);
        cr.setSourceRGBA(0.10, 0.18, 0.35, 0.36);
        cr.fill();
        const compression = Math.min(1, (w - 6) / (width + size * 1.25));
        cr.translate(w / 2, h / 2);
        cr.scale(compression, compression);
        if (shelf) {
            const half = Math.min((w - 4) / 2, width / 2 + size * (values.inset / 100 + 0.08));
            const inset = size * values.inset / 100;
            const back = size * (0.4 - values.overlap / 100);
            const front = size * (0.4 + values.apron / 100);
            const lip = Math.max(2, size * values.lip / 100);
            cr.rectangle(-half, front, 2 * half, lip);
            cr.setSourceRGB(...color(values.lipColor));
            cr.fill();
            cr.rectangle(-half, front + lip - 1, 2 * half, 1);
            cr.setSourceRGBA(1, 1, 1, 0.38 * values.glint / 100);
            cr.fill();
            const floor = new Cairo.LinearGradient(0, back, 0, front);
            floor.addColorStopRGBA(0, ...color(values.rear), 0.45 + values.opacity * 0.55);
            floor.addColorStopRGBA(1, ...color(values.front), 0.45 + values.opacity * 0.55);
            cr.moveTo(-half, front);
            cr.lineTo(-half + inset, back);
            cr.lineTo(half - inset, back);
            cr.lineTo(half, front);
            cr.closePath();
            cr.setSource(floor);
            cr.fillPreserve();
            cr.setSourceRGBA(1, 1, 1, values.glint / 100);
            cr.setLineWidth(1);
            cr.stroke();
        } else {
            const half = Math.min((w - 6) / 2, width / 2 + 3 + values.paddingX / 2);
            const v = size / 2 + 3 + values.paddingY / 2;
            const r = Math.min(v, (values.cornerRadius ?? 32) / 2);
            for (let i = 0; i < 4; i++) {
                cr.arc((i === 0 || i === 3 ? 1 : -1) * (half - r),
                    (i < 2 ? 1 : -1) * (v - r), r, i * Math.PI / 2, (i + 1) * Math.PI / 2);
            }
            cr.closePath();
            cr.setSourceRGBA(...color(values.fill ?? '#25252b'), values.opacity ?? 0.92);
            cr.fillPreserve();
            cr.setSourceRGBA(...color(values.border ?? '#ffffff'), (values.borderAlpha ?? 12) / 100);
            cr.setLineWidth(Math.max(0.1, (values.borderWidth ?? 1) / 2));
            cr.stroke();
        }
    });
    return {widget: overlay, update};
}
