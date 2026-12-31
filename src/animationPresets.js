/** Window animation choices are shared by the GTK editor and Shell.
 * Saved copies contain bounded numbers, never user-provided shader code. */
import {compileAnimation} from '../engine/index.js';

export const DEFAULT_ANIMATION = 'GenieLike';
export const ANIMATION_KEYS = ['genie-minimize', 'genie-unminimize'];
export const ANIMATION_SETTINGS = [...ANIMATION_KEYS, 'custom-animations', 'genie-duration'];

export const BASE_ANIMATIONS = Object.freeze({
    GenieLike: {name: 'GenieLike', file: 'GenieLike', values: {
        rowDelay: 0.21, staggerExponent: 1, horizontalLead: 1, initialDipPixels: -40,
        approachHeightPixels: 220, travelExponent: 1.5, shrinkExponent: 1,
    }},
    Glide: {name: 'Glide', file: 'Glide', values: {easing: 0.8, travelExponent: 1}},
    Arc: {name: 'Arc', file: 'Glide', values: {easing: 0.9, travelExponent: 1, liftPixels: 120}},
});
for (const spec of Object.values(BASE_ANIMATIONS)) {
    Object.freeze(spec.values);
    Object.freeze(spec);
}

export const ANIMATION_LIMITS = {
    duration: [150, 1200, 10],
    rowDelay: [0, 0.45, 0.01],
    staggerExponent: [0.5, 2, 0.05],
    horizontalLead: [0, 1, 0.05],
    initialDipPixels: [-160, 100, 5],
    approachHeightPixels: [0, 350, 5],
    travelExponent: [0.5, 2.5, 0.05],
    shrinkExponent: [0.5, 2.5, 0.05],
    easing: [0, 1, 0.05],
    liftPixels: [0, 360, 5],
};

export function animationValues(base, duration, overrides = {}) {
    const values = {duration, ...BASE_ANIMATIONS[base].values};
    for (const key of Object.keys(values)) {
        const [min, max, step] = ANIMATION_LIMITS[key];
        const value = overrides?.[key];
        if (Number.isFinite(value) && value >= min && value <= max &&
            (step < 1 || Number.isInteger(value)))
            values[key] = Number(value.toFixed(2));
    }
    return values;
}

export function readAnimation(raw) {
    try {
        const item = JSON.parse(raw);
        if (item?.v === 1 && typeof item.base === 'string' && Object.hasOwn(BASE_ANIMATIONS, item.base) &&
            typeof item.id === 'string' && item.id && !Object.hasOwn(BASE_ANIMATIONS, item.id) &&
            typeof item.name === 'string' && item.name.trim() &&
            item.values && typeof item.values === 'object' && !Array.isArray(item.values))
            return item;
    } catch {
        // Preserve unreadable records; one bad copy must not break minimizing.
    }
    return null;
}

export function animationChoice(id, copies) {
    const copy = copies.find(item => item.id === id);
    // Retired classic/warp IDs and missing copies resolve identically in
    // the settings window and on the desktop.
    return copy ?? {base: Object.hasOwn(BASE_ANIMATIONS, id) ? id : DEFAULT_ANIMATION};
}

export function compilePreset(source, base, duration, overrides) {
    const values = animationValues(base, duration, overrides);
    // Only replace numeric constants declared by the selected formula.
    // CPU evaluation, preview and GLSL all use the same compiled expression.
    const configured = source.replace(/^(\w+) = -?\d+(?:\.\d+)?$/gm, (line, key) =>
        Object.hasOwn(BASE_ANIMATIONS[base].values, key) ? `${key} = ${values[key]}` : line);
    return {...compileAnimation(configured, base), name: BASE_ANIMATIONS[base].name,
        duration: values.duration, affine: BASE_ANIMATIONS[base].file === 'Glide'};
}

/** Two corners fully describe a non-warping flight. Apply the resulting
 * transform to the live clone, without an offscreen shader or a mesh. */
export function affinePose(animation, width, height, frame, slot, progress) {
    const input = {
        width, height, progress, tx: 0, ty: 0,
        frameX: frame.x, frameY: frame.y, frameW: frame.w, frameH: frame.h,
        slotX: slot.x, slotY: slot.y, slotWidth: slot.width, slotHeight: slot.height,
    };
    const start = animation.evaluate(input);
    const end = animation.evaluate({...input, tx: 1, ty: 1});
    return {tx: start.x, ty: start.y, sx: (end.x - start.x) / width, sy: (end.y - start.y) / height};
}
