/**
 * Scene: objects, live geometry bindings, and one step() for motion.
 * Presentation rects and control vertices are world-space logical pixels.
 */

import {createReactive} from './reactive.js';
import {
    DEFAULT_SPRING,
    stepSpringChannels,
    stepSpringScalar,
    stepLinearScalar,
    stepEaseScalar,
    stepBounce,
} from './motion/spring.js';
import {gridFromRect, tessellate} from './mesh.js';
import {heldRect} from './geometry.js';

function copyRect(rect) {
    if (!rect ||
        !Number.isFinite(rect.x) || !Number.isFinite(rect.y) ||
        !Number.isFinite(rect.width) || !Number.isFinite(rect.height) ||
        rect.width < 0 || rect.height < 0) {
        throw new Error('world rect must be finite {x, y, width, height}');
    }
    return {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
    };
}

function zeroVelocity() {
    return {vx: 0, vy: 0, vw: 0, vh: 0};
}

function speed(velocity) {
    return Math.max(
        Math.abs(velocity.vx),
        Math.abs(velocity.vy),
        Math.abs(velocity.vw),
        Math.abs(velocity.vh));
}

function rectWithin(a, b, epsilon) {
    return Math.abs(a.x - b.x) < epsilon &&
        Math.abs(a.y - b.y) < epsilon &&
        Math.abs(a.width - b.width) < epsilon &&
        Math.abs(a.height - b.height) < epsilon;
}

function isLive(value) {
    return !!value && typeof value.get === 'function';
}

function meshSpecOf(mesh, fallback) {
    const controls = mesh?.controls ?? fallback;
    if (!Array.isArray(controls) || controls.length !== 2)
        throw new Error('mesh.controls must be [columns, rows]');
    const [cols, rows] = controls;
    if (!Number.isInteger(cols) || cols < 1 || !Number.isInteger(rows) || rows < 1)
        throw new Error('mesh.controls must be positive integers');
    const subdivisions = mesh?.subdivisions ?? 1;
    if (!Number.isInteger(subdivisions) || subdivisions < 1)
        throw new Error('mesh.subdivisions must be a positive integer');
    return {controls: [cols, rows], subdivisions};
}

function springOf(spec) {
    const settle = spec.settle ?? {};
    const custom = spec.spring ?? {};
    return {
        ...DEFAULT_SPRING,
        ...custom,
        positionEpsilon: custom.positionEpsilon ?? settle.epsilonPx ?? DEFAULT_SPRING.positionEpsilon,
        velocityEpsilon: custom.velocityEpsilon ?? settle.velocityEpsilonPxPerSec ?? DEFAULT_SPRING.velocityEpsilon,
    };
}

export function createScene() {
    const reactive = createReactive();
    const objects = new Map();
    const scalars = new Map();
    // Geometry created by apply(), owned here so snap and destroy can drop it.
    const holds = new Map();
    const signals = new Set();
    const deriveds = new Set();
    let disposed = false;
    let integratedSteps = 0;
    let invalidations = 0;

    function assertLiveScene() {
        if (disposed)
            throw new Error('scene disposed');
    }

    function signal(initial) {
        assertLiveScene();
        const sig = reactive.signal(initial);
        signals.add(sig);
        const dispose = sig.dispose.bind(sig);
        sig.dispose = () => {
            dispose();
            signals.delete(sig);
        };
        return sig;
    }

    function derived(fn) {
        assertLiveScene();
        const value = reactive.derived(fn);
        deriveds.add(value);
        const dispose = value.dispose.bind(value);
        value.dispose = () => {
            dispose();
            deriveds.delete(value);
        };
        return value;
    }

    function syncMesh(record) {
        const [cols, rows] = record.meshSpec.controls;
        record.grid = gridFromRect(record.presentation, cols, rows);
    }

    function publishPresented(record) {
        record.presented.set(copyRect(record.presentation));
    }

    function retarget(record) {
        const next = copyRect(record.source.get());
        record.target = next;
        invalidations++;
        if (record.presentation == null || record.follow === 'rigid') {
            record.presentation = copyRect(next);
            record.velocity = zeroVelocity();
            record.settled = true;
            syncMesh(record);
            publishPresented(record);
            return;
        }
        const moving = speed(record.velocity) >= record.spring.velocityEpsilon;
        const atTarget = rectWithin(
            record.presentation, next, record.spring.positionEpsilon);
        record.settled = atTarget && !moving;
        if (record.settled) {
            record.presentation = copyRect(next);
            record.velocity = zeroVelocity();
            if (record.settle?.mode === 'rigid')
                record.follow = 'rigid';
        }
        syncMesh(record);
        publishPresented(record);
    }

    function watch(record) {
        record.unsub?.();
        record.unsub = record.source.subscribe(() => retarget(record));
        retarget(record);
    }

    function createObject(spec) {
        assertLiveScene();
        if (!spec?.id)
            throw new Error('createObject requires an id');
        if (objects.has(spec.id))
            throw new Error(`duplicate scene object id ${spec.id}`);
        if (!isLive(spec.geometry))
            throw new Error('geometry must be a live signal or derived');
        const motion = spec.motion ?? 'rigid';
        if (motion !== 'rigid' && motion !== 'spring')
            throw new Error(`unknown motion ${motion}`);
        const meshSpec = meshSpecOf(spec.mesh, [4, 4]);
        const record = {
            id: spec.id,
            kind: spec.kind ?? 'surface',
            content: spec.content ?? null,
            style: spec.style ?? null,
            motion,
            follow: motion === 'rigid' ? 'rigid' : 'spring',
            settle: spec.settle ?? null,
            spring: springOf(spec),
            meshSpec,
            source: spec.geometry,
            presentation: null,
            velocity: zeroVelocity(),
            target: null,
            settled: true,
            grid: null,
            unsub: null,
            handle: null,
            presented: signal(null),
        };
        const handle = {
            id: record.id,
            kind: record.kind,
            content: record.content,
            style: record.style,
            get motion() {
                return record.motion;
            },
            get worldRect() {
                return record.source;
            },
            get presented() {
                return record.presented;
            },
            mesh: {
                controls: [...meshSpec.controls],
                subdivisions: meshSpec.subdivisions,
            },
        };
        record.handle = handle;
        objects.set(record.id, record);
        watch(record);
        return handle;
    }

    function createAnchor(spec) {
        return createObject({
            id: spec.id,
            kind: 'anchor',
            geometry: spec.geometry,
            motion: 'rigid',
            mesh: spec.mesh ?? {controls: [2, 2], subdivisions: 1},
        });
    }

    function bind(handle, spec = {}) {
        assertLiveScene();
        const record = objects.get(handle?.id);
        if (!record || record.handle !== handle)
            throw new Error('bind target is not in this scene');
        const releasing = spec.geometry && record.ownedSource && spec.geometry !== record.ownedSource
            ? record.ownedSource
            : null;
        if (releasing)
            record.ownedSource = null;
        if (spec.geometry) {
            if (!isLive(spec.geometry))
                throw new Error('bind geometry must be a live signal or derived');
            record.source = spec.geometry;
        }
        if (spec.motion) {
            if (spec.motion !== 'rigid' && spec.motion !== 'spring')
                throw new Error(`unknown motion ${spec.motion}`);
            record.motion = spec.motion;
            record.follow = spec.motion === 'rigid' ? 'rigid' : 'spring';
        }
        if (spec.settle)
            record.settle = spec.settle;
        record.spring = springOf({
            spring: spec.spring,
            settle: spec.settle ?? record.settle,
        });
        watch(record);
        releasing?.dispose();
        return handle;
    }

    function dropHold(record) {
        const held = holds.get(record.id);
        if (!held)
            return;
        holds.delete(record.id);
        held.dispose();
    }

    function destroy(handle) {
        const record = objects.get(handle?.id);
        if (!record || record.handle !== handle)
            return;
        record.unsub?.();
        record.unsub = null;
        dropHold(record);
        record.ownedSource?.dispose();
        record.ownedSource = null;
        record.presented?.dispose();
        objects.delete(record.id);
    }

    /**
     * An object that is already showing `rect`. For a picture that started
     * outside the scene: a file, a window, an icon from somewhere else.
     * The first presentation is that rectangle, so nothing jumps.
     */
    function adopt(id, rect) {
        const geometry = signal(copyRect(rect));
        const handle = createObject({
            id,
            kind: 'surface',
            geometry,
            motion: 'rigid',
            mesh: {controls: [2, 2], subdivisions: 1},
        });
        objects.get(id).ownedSource = geometry;
        return handle;
    }

    /**
     * Keep the point of `handle` that is under `pointer` under `pointer`.
     * `pointer` is a live `{x, y}`. The object does not move on this call.
     */
    function apply(handle, pointer) {
        assertLiveScene();
        const record = recordOf(handle);
        if (!record)
            throw new Error('apply target is not in this scene');
        if (!isLive(pointer))
            throw new Error('apply pointer must be a live {x, y}');
        const at = pointer.get();
        if (!at || !Number.isFinite(at.x) || !Number.isFinite(at.y))
            throw new Error('apply pointer must be {x, y}');
        const anchor = record.presentation
            ? copyRect(record.presentation)
            : copyRect(record.source.get());
        const from = {x: at.x, y: at.y};
        const geometry = derived(() => heldRect(anchor, from, pointer.get()) ?? anchor);
        const previous = holds.get(record.id);
        holds.set(record.id, geometry);
        bind(handle, {geometry, motion: 'rigid'});
        previous?.dispose();
        return handle;
    }

    /**
     * Spring `handle` onto a live rectangle, from wherever it is now.
     * A moving target is followed. The object is not moved on this call.
     */
    function snap(handle, target, spec = {}) {
        assertLiveScene();
        const record = recordOf(handle);
        if (!record)
            throw new Error('snap target is not in this scene');
        if (!isLive(target))
            throw new Error('snap target must be a live rectangle');
        bind(handle, {
            geometry: target,
            motion: 'spring',
            spring: spec.spring,
            // A hold settles rigid. Snap has to spring again from here.
            settle: {mode: 'spring'},
        });
        dropHold(record);
        return handle;
    }

    function scalarActive(record) {
        return !record.settled && !record.paused;
    }

    function emitScalar(record) {
        record.presented.set(record.pos);
        for (const fn of [...record.listeners])
            fn(record.pos, record.settled);
        if (record.settled && record.onComplete) {
            const done = record.onComplete;
            record.onComplete = null;
            done();
        }
    }

    function createScalar(spec) {
        assertLiveScene();
        if (!spec?.id)
            throw new Error('createScalar requires an id');
        if (scalars.has(spec.id) || objects.has(spec.id))
            throw new Error(`duplicate scene object id ${spec.id}`);
        const motion = spec.motion ?? 'spring';
        if (motion !== 'spring' && motion !== 'linear' && motion !== 'ease' && motion !== 'bounce')
            throw new Error(`unknown scalar motion ${motion}`);
        const target = spec.target ?? signal(spec.value ?? 0);
        const initial = Number.isFinite(spec.value) ? spec.value : target.get();
        const record = {
            id: spec.id,
            motion,
            target,
            pos: initial,
            vel: 0,
            phase: 0,
            finishAfterCycle: false,
            settled: motion !== 'bounce',
            paused: false,
            spring: {...DEFAULT_SPRING, ...(spec.spring ?? {})},
            speed: spec.speed ?? 0,
            min: spec.min ?? null,
            max: spec.max ?? null,
            from: initial,
            elapsed: 0,
            duration: 0,
            delay: 0,
            onComplete: null,
            listeners: new Set(),
            presented: signal(initial),
            unsub: null,
        };
        function retarget() {
            const goal = record.target.get();
            if (record.motion === 'ease') {
                record.from = record.pos;
                record.elapsed = 0;
            }
            const atRest = record.pos === goal &&
                (record.motion !== 'spring' || Math.abs(record.vel) < record.spring.velocityEpsilon);
            record.settled = !!atRest;
            if (record.settled)
                record.vel = 0;
        }
        record.unsub = target.subscribe(() => retarget());
        const handle = {
            id: record.id,
            get value() {
                return record.pos;
            },
            get phase() {
                return record.phase;
            },
            presented: record.presented,
            setTarget(next) {
                assertLiveScene();
                target.set(next);
            },
            /** Jump to a value and stop. Used when reflow is off. */
            place(value) {
                assertLiveScene();
                record.motion = 'spring';
                record.pos = value;
                record.vel = 0;
                record.settled = true;
                record.onComplete = null;
                if (target.get() !== value)
                    target.set(value);
                emitScalar(record);
            },
            get settled() {
                return record.settled;
            },
            setPaused(paused) {
                record.paused = !!paused;
                if (!record.paused)
                    retarget();
            },
            setSpring(preset) {
                record.spring = {...record.spring, ...preset};
            },
            setSpeed(speed) {
                record.speed = speed;
            },
            playEase({to, duration = 0, delay = 0, onComplete = null, curve = 'out'}) {
                assertLiveScene();
                record.motion = 'ease';
                record.from = record.pos;
                record.elapsed = 0;
                record.duration = Math.max(0, duration);
                record.delay = Math.max(0, delay);
                record.easeCurve = curve === 'in' || curve === 'in-out' ? curve : 'out';
                record.onComplete = onComplete;
                record.settled = false;
                if (record.duration === 0 && record.delay === 0) {
                    record.pos = to;
                    record.settled = true;
                    target.set(to);
                    emitScalar(record);
                    return;
                }
                target.set(to);
                if (record.settled)
                    record.settled = record.pos === to;
            },
            finishAfterCycle(onComplete = null) {
                record.onComplete = onComplete;
                record.finishAfterCycle = true;
                record.settled = false;
                if (record.phase >= Math.PI) {
                    record.pos = 0;
                    record.settled = true;
                    emitScalar(record);
                }
            },
            cancel() {
                record.onComplete = null;
                record.settled = true;
                record.vel = 0;
            },
            subscribe(fn) {
                record.listeners.add(fn);
                return () => record.listeners.delete(fn);
            },
        };
        scalars.set(record.id, record);
        return handle;
    }

    function destroyScalar(handle) {
        const record = scalars.get(handle?.id);
        if (!record)
            return;
        record.unsub?.();
        record.onComplete = null;
        record.listeners.clear();
        record.presented.dispose();
        scalars.delete(record.id);
    }

    function recordOf(handle) {
        const record = objects.get(handle?.id);
        if (!record || record.handle !== handle)
            return null;
        return record;
    }

    function anyActive() {
        for (const record of scalars.values()) {
            if (scalarActive(record))
                return true;
        }
        for (const record of objects.values()) {
            if (!record.settled)
                return true;
        }
        return false;
    }

    function integrateScalar(record, h) {
        if (record.paused || record.settled)
            return;
        const goal = record.target.get();
        if (record.motion === 'linear') {
            const next = stepLinearScalar(record.pos, goal, h, record.speed);
            record.pos = next.pos;
            record.settled = next.settled;
        } else if (record.motion === 'ease') {
            const next = stepEaseScalar(
                record.from, goal, record.elapsed, h, record.duration, record.delay,
                record.easeCurve ?? 'out');
            record.pos = next.pos;
            record.elapsed = next.elapsed;
            record.settled = next.settled;
            if (record.settled)
                record.pos = goal;
        } else if (record.motion === 'bounce') {
            const next = stepBounce(record.phase, h, record.speed || 2);
            if (record.finishAfterCycle && next.phase >= Math.PI) {
                record.phase = Math.PI;
                record.pos = 0;
                record.settled = true;
            } else {
                record.phase = next.phase;
                record.pos = next.lift;
                record.settled = false;
            }
        } else {
            const next = stepSpringScalar(
                record.pos, record.vel, goal, h, record.spring, {
                    snap: true,
                    min: record.min,
                    max: record.max,
                });
            record.pos = next.pos;
            record.vel = next.vel;
            record.settled = next.settled;
        }
        emitScalar(record);
    }

    function step(dt) {
        assertLiveScene();
        if (!anyActive())
            return;
        const h = Math.min(Math.max(dt, 0), 1 / 30);
        if (!(h > 0))
            return;
        integratedSteps++;
        for (const record of [...scalars.values()])
            integrateScalar(record, h);
        for (const record of [...objects.values()]) {
            if (record.settled)
                continue;
            record.target = copyRect(record.source.get());
            const state = {
                x: record.presentation.x,
                y: record.presentation.y,
                width: record.presentation.width,
                height: record.presentation.height,
                vx: record.velocity.vx,
                vy: record.velocity.vy,
                vw: record.velocity.vw,
                vh: record.velocity.vh,
            };
            const settled = stepSpringChannels(state, record.target, h, record.spring);
            record.presentation = {
                x: state.x,
                y: state.y,
                width: state.width,
                height: state.height,
            };
            record.velocity = {
                vx: state.vx,
                vy: state.vy,
                vw: state.vw,
                vh: state.vh,
            };
            record.settled = settled;
            if (settled && record.settle?.mode === 'rigid')
                record.follow = 'rigid';
            syncMesh(record);
            publishPresented(record);
        }
    }

    function runUntilSettled(dt = 1 / 60, maxSteps = 600) {
        let steps = 0;
        while (anyActive() && steps < maxSteps) {
            step(dt);
            steps++;
        }
        return steps;
    }

    function getWorldRect(handle) {
        const record = recordOf(handle);
        if (!record?.presentation)
            return null;
        return copyRect(record.presentation);
    }

    function getWorldVertices(handle) {
        const record = recordOf(handle);
        if (!record?.grid)
            return null;
        return record.grid.vertices.map(v => ({
            c: v.c,
            r: v.r,
            u: v.u,
            v: v.v,
            x: v.x,
            y: v.y,
        }));
    }

    function getRenderVertices(handle) {
        const record = recordOf(handle);
        if (!record?.grid)
            return null;
        return tessellate(record.grid, record.meshSpec.subdivisions);
    }

    function diagnostics() {
        const activeIds = [];
        for (const record of scalars.values()) {
            if (scalarActive(record))
                activeIds.push(record.id);
        }
        for (const record of objects.values()) {
            if (!record.settled)
                activeIds.push(record.id);
        }
        return {
            needsFrame: activeIds.length > 0,
            objects: objects.size,
            activeMotion: activeIds.length,
            activeIds,
            steps: integratedSteps,
            invalidations,
        };
    }

    function dispose() {
        if (disposed)
            return;
        disposed = true;
        for (const record of [...scalars.values()])
            destroyScalar({id: record.id});
        for (const record of [...objects.values()])
            destroy(record.handle);
        for (const value of [...deriveds])
            value.dispose();
        for (const sig of [...signals])
            sig.dispose();
    }

    return {
        signal,
        derived,
        transaction(fn) {
            assertLiveScene();
            return reactive.transaction(fn);
        },
        createObject,
        createAnchor,
        adopt,
        apply,
        snap,
        createScalar,
        bind,
        destroy,
        destroyScalar,
        step,
        runUntilSettled,
        getWorldRect,
        getWorldVertices,
        getRenderVertices,
        diagnostics,
        dispose,
        get needsFrame() {
            return anyActive();
        },
    };
}
