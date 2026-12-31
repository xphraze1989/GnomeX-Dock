/**
 * Per-monitor dock: one background, persistent IconSlots, magnification
 * and autohide as scene scalars. Slot world rectangles include both.
 */

import {criticalSpring, rectContains, scaledFromBottom, slotAtPoint, unionRects} from '../../../engine/index.js';
import {IconSlot, createContent} from './slot.js';
import {PADDING_X, PADDING_Y, dockStrip} from './strip.js';
import {layoutFrame} from './magnify.js';
import {BOUNCE_LIFT, REFLOW_SPRING, WIGGLE_SECONDS, wiggleAngle} from './feel.js';

function shiftY(rect, dy) {
    return {...rect, y: rect.y + dy};
}

export function createDockLayout(scene, {iconSize, spacing}) {
    const monitor = scene.signal({x: 0, y: 0, width: 0, height: 0});
    const iconSizeSig = scene.signal(iconSize);
    const spacingSig = scene.signal(spacing);
    const paddingXSig = scene.signal(PADDING_X);
    const paddingTopSig = scene.signal(PADDING_Y);
    const paddingBottomSig = scene.signal(PADDING_Y);
    const footInset = scene.signal(0);
    const order = scene.signal([]);
    const epoch = scene.signal(0);
    const pointerX = scene.signal(0);
    const effectWidth = scene.signal(0);
    const maxScale = scene.signal(1);
    const envelopeTarget = scene.signal(0);
    const envelope = scene.createScalar({
        id: 'magnify-envelope',
        motion: 'spring',
        target: envelopeTarget,
        value: 0,
        min: 0,
        max: 1,
        spring: criticalSpring(18),
    });
    const marginBottomSig = scene.signal(0);
    const slideTarget = scene.signal(0);
    const slide = scene.createScalar({
        id: 'dock-slide',
        motion: 'ease',
        target: slideTarget,
        value: 0,
    });

    /** @type {Map<string, IconSlot>} */
    const slots = new Map();
    /** @type {Map<string, ReturnType<scene.createScalar>>} */
    const restX = new Map();
    let reflowOn = false;

    function idealStrip() {
        const ids = order.get();
        const widths = [];
        const used = [];
        for (const id of ids) {
            const slot = slots.get(id);
            if (!slot)
                continue;
            widths.push(slot.restWidth.get());
            used.push(id);
        }
        const rest = dockStrip({
            monitor: monitor.get(),
            iconSize: iconSizeSig.get(),
            spacing: spacingSig.get(),
            slotWidths: widths,
            paddingX: paddingXSig.get(),
            paddingTop: paddingTopSig.get(),
            paddingBottom: paddingBottomSig.get(),
            marginBottom: marginBottomSig.get(),
        });
        return {rest, used};
    }

    function trackRestX(id, x) {
        let handle = restX.get(id);
        if (!handle) {
            handle = scene.createScalar({
                id: `${id}/rest-x`,
                motion: 'spring',
                value: x,
                spring: REFLOW_SPRING,
            });
            restX.set(id, handle);
            return;
        }
        if (reflowOn)
            handle.setTarget(x);
        else
            handle.place(x);
    }

    function syncRestTargets() {
        const {rest, used} = idealStrip();
        for (let i = 0; i < used.length; i++)
            trackRestX(used[i], rest.slots[i].x);
    }

    const frame = scene.derived(() => {
        epoch.get();
        const {rest, used} = idealStrip();
        const shown = rest.slots.map((rect, index) => {
            if (!reflowOn)
                return rect;
            const x = restX.get(used[index])?.presented.get();
            if (x == null || !Number.isFinite(x))
                return rect;
            return {...rect, x};
        });
        const elements = shown.map(rect => ({
            p1: rect.x,
            p2: rect.x + rect.width,
            center: rect.x + rect.width / 2,
        }));
        const mag = layoutFrame(
            elements,
            pointerX.get(),
            effectWidth.get(),
            envelope.presented.get(),
            maxScale.get());
        const slideY = slide.presented.get();
        const inset = footInset.get();
        const worldSlots = shown.map((rect, index) => {
            const scale = mag.scales[index] ?? 1;
            const placed = shiftY(
                scaledFromBottom(rect, scale, mag.centers[index]),
                slideY + inset * (scale - 1));
            const bounce = slots.get(used[index])?._bounce;
            const lift = bounce ? bounce.presented.get() : 0;
            if (!(lift > 0))
                return placed;
            return {...placed, y: placed.y - lift * BOUNCE_LIFT * placed.height};
        });
        const byId = {};
        used.forEach((id, index) => {
            byId[id] = worldSlots[index];
        });

        let background = shiftY(rest.dock, slideY);
        if (mag.bounds.length > 1) {
            const n = mag.bounds.length - 1;
            const restL = mag.bounds[0];
            const restR = mag.bounds[n];
            const magL = mag.newBounds[0] + mag.shift;
            const magR = mag.newBounds[n] + mag.shift;
            const padding = paddingXSig.get();
            const restBg = (restR - restL) + padding * 2;
            const magBg = (magR - magL) + padding * 2;
            if (restBg > 0) {
                background = {
                    x: magL - padding,
                    y: rest.dock.y + slideY,
                    width: magBg,
                    height: rest.dock.height,
                };
            }
        }
        return {
            rest,
            slots: worldSlots,
            byId,
            background,
            ids: used,
        };
    });

    const allocation = scene.derived(() => frame.get().rest.dock);
    const backgroundRect = scene.derived(() => frame.get().background);
    const background = scene.createObject({
        id: 'dock-background',
        kind: 'surface',
        content: {type: 'st-widget'},
        style: {className: 'gnomex-dock-background'},
        geometry: backgroundRect,
        motion: 'rigid',
        mesh: {controls: [4, 4], subdivisions: 1},
    });

    function geometryFor(id) {
        return scene.derived(() => {
            const found = frame.get().byId[id];
            if (found)
                return found;
            const width = slots.get(id)?.restWidth.get() ?? iconSizeSig.get();
            return {
                x: monitor.get().x,
                y: monitor.get().y,
                width,
                height: iconSizeSig.get(),
            };
        });
    }

    function makeSlot(id, restWidth) {
        const geometry = geometryFor(id);
        const slot = new IconSlot(scene, {id, geometry});
        slot.sourceGeometry = geometry;
        slot.setRestWidth(restWidth);
        slot.setMainContent(createContent('icon', id));
        slots.set(id, slot);
        return slot;
    }

    function destroySlot(id) {
        const slot = slots.get(id);
        if (!slot)
            return;
        const bounce = slot._bounce;
        slot._bounce = null;
        if (bounce)
            scene.destroyScalar(bounce);
        stopSlotWiggle(slot);
        const slideX = restX.get(id);
        restX.delete(id);
        if (slideX)
            scene.destroyScalar(slideX);
        slots.delete(id);
        const geometry = slot.sourceGeometry;
        slot.remove();
        geometry?.dispose();
    }

    function startSlotBounce(id) {
        const slot = slots.get(id);
        if (!slot || slot._bounce)
            return false;
        slot._bounce = scene.createScalar({
            id: `${id}/bounce`,
            motion: 'bounce',
            value: 0,
            speed: 2,
        });
        bump();
        return true;
    }

    function stopSlotBounce(id) {
        const slot = slots.get(id);
        const bounce = slot?._bounce;
        if (!bounce || slot._bounceStopping)
            return;
        slot._bounceStopping = true;
        const done = () => {
            slot._bounceStopping = false;
            if (slot._bounce === bounce)
                slot._bounce = null;
            scene.destroyScalar(bounce);
            bump();
        };
        // A fast launch used to cut the hop in the air. Let the first
        // rise and fall finish, then settle.
        if (bounce.phase < Math.PI) {
            bounce.finishAfterCycle(done);
            return;
        }
        bounce.playEase({
            to: 0,
            duration: 0.12,
            onComplete: done,
        });
    }

    /**
     * Rotation only; the slot rectangle does not change. A wiggle that is
     * already running is not restarted.
     */
    function startSlotWiggle(id) {
        const slot = slots.get(id);
        if (!slot || slot._wiggle)
            return false;
        const target = scene.signal(0);
        const progress = scene.createScalar({
            id: `${id}/wiggle`,
            motion: 'linear',
            value: 0,
            speed: 1 / WIGGLE_SECONDS,
            target,
        });
        slot._wiggle = {progress, target};
        progress.subscribe((_value, settled) => {
            if (settled)
                stopSlotWiggle(slot);
        });
        // A linear scalar starts settled; moving its target starts it.
        target.set(1);
        return true;
    }

    function stopSlotWiggle(slot) {
        const wiggle = slot?._wiggle;
        if (!wiggle)
            return;
        slot._wiggle = null;
        scene.destroyScalar(wiggle.progress);
        wiggle.target.dispose();
    }

    function bump() {
        epoch.set(epoch.get() + 1);
    }

    function applyEntries(entries) {
        const ids = entries.map(entry => entry.id);
        for (const id of [...slots.keys()]) {
            if (!ids.includes(id))
                destroySlot(id);
        }
        for (const entry of entries) {
            const slot = slots.get(entry.id);
            if (slot)
                slot.setRestWidth(entry.restWidth);
            else
                makeSlot(entry.id, entry.restWidth);
        }
        order.set(ids);
        bump();
        syncRestTargets();
    }

    function createSlot({id, restWidth, insert = 'right'}) {
        if (!id)
            throw new Error('createSlot requires an id');
        let created = slots.get(id);
        const width = restWidth ?? iconSizeSig.get();
        scene.transaction(() => {
            if (!created)
                created = makeSlot(id, width);
            else
                created.setRestWidth(width);
            const next = order.get().filter(existing => existing !== id);
            if (insert === 'left')
                next.unshift(id);
            else if (Number.isInteger(insert))
                next.splice(Math.max(0, Math.min(next.length, insert)), 0, id);
            else
                next.push(id);
            order.set(next);
            bump();
            syncRestTargets();
        });
        return created;
    }

    function removeSlot(id) {
        scene.transaction(() => {
            destroySlot(id);
            order.set(order.get().filter(existing => existing !== id));
            bump();
            syncRestTargets();
        });
    }

    function sync(entries) {
        scene.transaction(() => applyEntries(entries));
    }

    function publish(input) {
        const widths = input.slotWidths ?? [];
        scene.transaction(() => {
            setChromeNow(input);
            applyEntries(widths.map((restWidth, index) => ({
                id: `dock-slot-${index}`,
                restWidth,
            })));
        });
    }

    function setChromeNow(input) {
        monitor.set({
            x: input.monitor.x,
            y: input.monitor.y,
            width: input.monitor.width,
            height: input.monitor.height,
        });
        iconSizeSig.set(input.iconSize);
        spacingSig.set(input.spacing);
        if (input.paddingX != null)
            paddingXSig.set(Math.max(0, input.paddingX));
        if (input.paddingTop != null)
            paddingTopSig.set(Math.max(0, input.paddingTop));
        if (input.paddingBottom != null)
            paddingBottomSig.set(Math.max(0, input.paddingBottom));
        if (input.footInset != null)
            footInset.set(Math.max(0, input.footInset));
        if (input.marginBottom != null)
            marginBottomSig.set(Math.max(0, input.marginBottom));
        syncRestTargets();
    }

    function setChrome(input) {
        scene.transaction(() => setChromeNow(input));
    }

    function slotByIndex(index) {
        const id = frame.get().ids[index];
        return id ? slots.get(id) ?? null : null;
    }

    return {
        background,
        /** Rest allocation, without magnification or autohide slide. */
        dockRect: allocation,
        /** Rest strip. World positions of slots are on each IconSlot. */
        layout: scene.derived(() => frame.get().rest),
        frame,
        publish,
        createSlot,
        removeSlot,
        sync,
        setChrome,
        slotById(id) {
            return slots.get(id) ?? null;
        },
        slotAnchor(index) {
            return slotByIndex(index);
        },
        slotRect(index) {
            const slot = slotByIndex(index);
            return slot ? slot.getWorldRect() : null;
        },
        worldRectFor(id) {
            const slot = slots.get(id);
            return slot ? slot.getWorldRect() : null;
        },
        restRectFor(id) {
            const view = frame.get();
            const index = view.ids.indexOf(id);
            if (index < 0)
                return null;
            return {...view.rest.slots[index]};
        },
        allocationRect() {
            return {...allocation.get()};
        },
        backgroundWorld() {
            return scene.getWorldRect(background);
        },
        slideOffset() {
            return slide.value;
        },
        /** Tall band across the dock, including the gaps between magnified icons. */
        captureRect() {
            const view = frame.get();
            const slideY = slide.value;
            const onScreen = {
                ...view.rest.dock,
                y: view.rest.dock.y + slideY,
            };
            return unionRects([onScreen, view.background, ...view.slots]);
        },
        /** Magnified slot under a stage point, or null when the point is in a gap. */
        slotAtPoint(x, y) {
            const view = frame.get();
            return slotAtPoint(
                view.ids.map((id, index) => ({id, rect: view.slots[index]})),
                x,
                y);
        },
        pointerInside(x, y) {
            return rectContains(this.captureRect(), x, y);
        },
        envelope() {
            return envelope.value;
        },
        setPointer(x) {
            pointerX.set(x);
        },
        setEffectWidth(width) {
            effectWidth.set(width);
        },
        setMaxScale(scale) {
            maxScale.set(scale);
        },
        setEnvelopeTarget(value) {
            envelopeTarget.set(value);
        },
        setEnvelopeOmega(omega) {
            envelope.setSpring(criticalSpring(omega));
        },
        setEnvelopePaused(paused) {
            envelope.setPaused(paused);
        },
        slideTo({to, duration = 0, delay = 0, onComplete = null}) {
            slide.playEase({to, duration, delay, onComplete});
        },
        cancelSlide() {
            slide.cancel();
        },
        slotsInOrder() {
            return frame.get().ids.map(id => slots.get(id)).filter(Boolean);
        },
        startSlotBounce,
        stopSlotBounce,
        startSlotWiggle,
        /** Z rotation in degrees; 0 when the slot is not wiggling. */
        wiggleAngleFor(id) {
            const wiggle = slots.get(id)?._wiggle;
            return wiggle ? wiggleAngle(wiggle.progress.value) : 0;
        },
        /**
         * While on, slot rest x springs toward the layout. Magnification
         * stays rigid on top of that moving rest position.
         */
        setReflow(active) {
            if (reflowOn === !!active)
                return;
            reflowOn = !!active;
            if (!reflowOn) {
                const {rest, used} = idealStrip();
                for (let i = 0; i < used.length; i++)
                    restX.get(used[i])?.place(rest.slots[i].x);
            } else {
                syncRestTargets();
            }
            bump();
        },
        /** Retarget rest-x springs after a slot width change (insert / dock). */
        refreshRestTargets() {
            syncRestTargets();
            bump();
        },
        reflowSettled() {
            if (!reflowOn)
                return true;
            for (const handle of restX.values()) {
                if (!handle.settled)
                    return false;
            }
            return true;
        },
        reflowSpring() {
            return {...REFLOW_SPRING};
        },
        /** Magnified world target, including a reflow that is still moving. */
        targetRectFor(id) {
            const rect = frame.get().byId[id];
            return rect ? {...rect} : null;
        },
    };
}
