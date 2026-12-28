/**
 * One semi-implicit damped spring for every engine channel.
 * A target change keeps the current value and velocity.
 * scene.step is the only clock; dt is capped at 1/30s.
 *
 * motion.dev was checked as an optional math source and left out.
 * Its spring() samples a fixed endpoint pair, and the published package
 * is a browser build (WAAPI, window, document). A GNOME extension loads
 * the sources copied by `make install`, which does not vendor that package.
 */

export const DEFAULT_SPRING = {
    stiffness: 280,
    damping: 34,
    mass: 1,
    positionEpsilon: 0.5,
    velocityEpsilon: 2,
};

const MAX_DT = 1 / 30;
const MAX_SPEED = 20000;

const CHANNELS = ['x', 'y', 'width', 'height'];
const VELOCITY = {x: 'vx', y: 'vy', width: 'vw', height: 'vh'};

function clamp(value, lo, hi) {
    return Math.min(hi, Math.max(lo, value));
}

/**
 * Critically damped spring matching the magnifier envelope:
 * acceleration = -omega² (x - target) - 2 omega v.
 */
export function criticalSpring(omega, overrides = {}) {
    const w = Number.isFinite(omega) ? omega : 0;
    return {
        stiffness: w * w,
        damping: 2 * w,
        mass: 1,
        positionEpsilon: 0.002,
        velocityEpsilon: 0.02,
        ...overrides,
    };
}

/**
 * Advance one scalar. Does not snap unless `snap` is set; rect channels
 * snap together only when every channel has settled.
 * @returns {{pos: number, vel: number, settled: boolean}}
 */
export function stepSpringScalar(pos, vel, goal, dt, preset = DEFAULT_SPRING, {
    snap = true,
    min = null,
    max = null,
} = {}) {
    const h = Math.min(Math.max(dt, 0), MAX_DT);
    if (!(h > 0))
        return {pos, vel, settled: false};

    const mass = preset.mass || 1;
    let accel = (-preset.stiffness * (pos - goal) - preset.damping * vel) / mass;
    if (!Number.isFinite(accel))
        accel = 0;
    vel = clamp(vel + accel * h, -MAX_SPEED, MAX_SPEED);
    pos += vel * h;
    if (!Number.isFinite(pos) || !Number.isFinite(vel)) {
        pos = goal;
        vel = 0;
    }
    if (min != null && pos < min) {
        pos = min;
        if (vel < 0)
            vel = 0;
    }
    if (max != null && pos > max) {
        pos = max;
        if (vel > 0)
            vel = 0;
    }
    const settled = Math.abs(pos - goal) < preset.positionEpsilon &&
        Math.abs(vel) < preset.velocityEpsilon;
    if (settled && snap) {
        pos = goal;
        vel = 0;
    }
    return {pos, vel, settled};
}

/** One hop of abs(sin) per `hopsPerSec`. `lift` is 0 at rest and 1 at the peak. */
export function stepBounce(phase, dt, hopsPerSec = 2) {
    const h = Math.min(Math.max(dt, 0), 1 / 30);
    const next = phase + h * hopsPerSec * Math.PI;
    return {phase: next, lift: Math.abs(Math.sin(next))};
}

export function stepLinearScalar(pos, goal, dt, speed) {
    const h = Math.min(Math.max(dt, 0), MAX_DT);
    if (!(h > 0))
        return {pos, settled: false};
    const rate = Math.max(0, speed) * h;
    const delta = goal - pos;
    if (Math.abs(delta) <= rate) {
        return {pos: goal, settled: true};
    }
    return {pos: pos + Math.sign(delta) * rate, settled: false};
}

/** Symmetric cubic with zero slope at both ends of the chosen interval. */
export function easeInOut(progress, start = 0, end = 1) {
    if (!(end > start))
        throw new RangeError('easeInOut requires a positive interval');
    const t = clamp((progress - start) / (end - start), 0, 1);
    return t * t * (3 - 2 * t);
}

/**
 * Eased scalar from `from` toward `goal`.
 * `elapsed` and `delay` / `duration` are seconds.
 * @param {'out'|'in'|'in-out'} [curve] default ease-out quadratic
 * @returns {{pos: number, elapsed: number, settled: boolean}}
 */
export function stepEaseScalar(from, goal, elapsed, dt, duration, delay, curve = 'out') {
    const h = Math.min(Math.max(dt, 0), MAX_DT);
    const nextElapsed = elapsed + (h > 0 ? h : 0);
    if (nextElapsed < delay)
        return {pos: from, elapsed: nextElapsed, settled: false};
    if (!(duration > 0))
        return {pos: goal, elapsed: nextElapsed, settled: true};
    const t = Math.min(1, (nextElapsed - delay) / duration);
    let eased;
    if (curve === 'in')
        eased = t * t;
    else if (curve === 'in-out')
        eased = t * t * (3 - 2 * t);
    else
        eased = 1 - (1 - t) * (1 - t);
    const pos = from + (goal - from) * eased;
    return {pos, elapsed: nextElapsed, settled: t >= 1};
}

/**
 * Advance one world rect. Mutates `state` in place.
 * `state` holds x, y, width, height and vx, vy, vw, vh.
 * @returns {boolean} settled
 */
export function stepSpringChannels(state, target, dt, preset = DEFAULT_SPRING) {
    const h = Math.min(Math.max(dt, 0), MAX_DT);
    if (!(h > 0))
        return false;

    let settled = true;
    for (const key of CHANNELS) {
        const vk = VELOCITY[key];
        const next = stepSpringScalar(state[key], state[vk], target[key], h, preset, {
            snap: false,
            min: key === 'width' || key === 'height' ? 0 : null,
        });
        state[key] = next.pos;
        state[vk] = next.vel;
        if (!next.settled)
            settled = false;
    }

    if (settled) {
        for (const key of CHANNELS) {
            state[key] = target[key];
            state[VELOCITY[key]] = 0;
        }
    }
    return settled;
}
