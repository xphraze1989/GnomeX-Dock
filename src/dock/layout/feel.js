/**
 * How the dock feels. These numbers used to live in the engine; they are
 * product decisions, so the dock owns them. The engine only integrates
 * whatever values it is given.
 */

/** Launch hop, as a fraction of the slot height. */
export const BOUNCE_LIFT = 0.3;

/** Urgent-app wiggle: two full swings of ±15° over half a second. */
export const WIGGLE_DEGREES = 15;
export const WIGGLE_SECONDS = 0.5;
export const WIGGLE_SWINGS = 2;

/** Critically damped slide while a drag opens or closes a slot. */
export const REFLOW_SPRING = Object.freeze({
    stiffness: 420,
    damping: 41,
    mass: 1,
    positionEpsilon: 0.5,
    velocityEpsilon: 6,
});

/** New icon/window slots grow from width 0 over this many seconds. */
export const INSERT_SECONDS = 0.22;

/**
 * Width of a slot while a window is docked into it. `q` runs from 0
 * (closed) to 1 (window docked). `from` is the width at q = 0: the icon
 * size when a window docks into an existing app slot, or 0 when the slot
 * itself is being created.
 */
export function dockedRestWidth(from, slotW, q) {
    const e = smoothstep(q);
    return from + (slotW - from) * e;
}

/** Corner icon scale while a window is docked. `from` is the scale at q = 0. */
export const CORNER_ICON_SCALE = 0.5;

export function cornerScaleFor(q, from = 1) {
    const e = smoothstep(q);
    return from + (CORNER_ICON_SCALE - from) * e;
}

function smoothstep(t) {
    const x = Math.min(1, Math.max(0, t));
    return x * x * (3 - 2 * x);
}

/** Wiggle angle in degrees for progress 0..1. Zero at both ends. */
export function wiggleAngle(progress) {
    if (!(progress > 0) || progress >= 1)
        return 0;
    return WIGGLE_DEGREES * Math.sin(progress * WIGGLE_SWINGS * 2 * Math.PI);
}
