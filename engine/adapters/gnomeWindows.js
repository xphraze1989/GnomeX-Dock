/**
 * Visibility and update holds on GNOME-owned window actors.
 *
 * The lamp hides the real Meta.WindowActor while its clone is on screen.
 * Every actor hidden here is remembered, so disable() (or a crash path)
 * can show exactly those windows again without touching opacity that the
 * shell or another extension set.
 */

/** actor -> 'destroy' handler id */
const hidden = new Map();
const held = new Map();
/** actor -> 'destroy' handler id for temporary presentation overrides */
const presentation = new Map();

/** Invalidate an existing surface. This does not force a client to draw. */
export function requestWindowRedraw(actor) {
    if (!actor || held.has(actor))
        return;
    try {
        actor.queue_redraw?.();
    } catch {
        // The actor may have gone away during the visibility change.
    }
}

/** Keep the compositor's current buffer, without copying it or replacing the
 * actor. Mutter's freeze count is shared with Shell, so own at most one. */
export function holdWindowUpdates(actor) {
    if (held.has(actor))
        return true;
    if (typeof actor?.freeze !== 'function' || typeof actor.thaw !== 'function' || actor.is_destroyed?.())
        return false;
    const id = actor.connect('destroy', () => held.delete(actor));
    try {
        actor.freeze();
        held.set(actor, id);
        return true;
    } catch (e) {
        actor.disconnect(id);
        console.warn('Could not hold window updates', e);
        return false;
    }
}

/** Balance only our own hold. Thaw can synchronously notify the owner. */
export function releaseWindowUpdates(actor) {
    const id = held.get(actor);
    if (id === undefined)
        return false;
    held.delete(actor);
    try {
        actor.disconnect(id);
    } catch {
        // Losing a signal connection must not strand a live source frozen.
    }
    try {
        actor.thaw();
        requestWindowRedraw(actor);
    } catch (e) {
        console.error('Could not resume window updates', e);
        return false;
    }
    return true;
}

export function releaseAllWindowUpdates() {
    for (const actor of [...held.keys()])
        releaseWindowUpdates(actor);
}

function resetPresentationTransform(actor) {
    if (!actor)
        return;
    try {
        actor.set_pivot_point(0, 0);
        actor.set_scale(1, 1);
        actor.translation_x = 0;
        actor.translation_y = 0;
    } catch {
        // Actor may be gone during teardown.
    }
}

function forgetPresentation(actor) {
    const id = presentation.get(actor);
    if (id === undefined)
        return;
    presentation.delete(actor);
    try {
        actor.disconnect(id);
    } catch {
        // ignore
    }
}

/**
 * Temporarily position a window actor for animated geometry. Does not
 * change freeze holds. Pass null to clear only our transform override.
 */
export function applyWindowActorPresentation(actor, rect) {
    if (!actor || actor.is_destroyed?.())
        return;
    if (rect === null || rect === undefined) {
        forgetPresentation(actor);
        resetPresentationTransform(actor);
        return;
    }
    if (!presentation.has(actor)) {
        const id = actor.connect('destroy', () => presentation.delete(actor));
        presentation.set(actor, id);
    }
    actor.set_pivot_point?.(0, 0);
    actor.set_scale?.(1, 1);
    actor.translation_x = 0;
    actor.translation_y = 0;
    actor.set_position(rect.x, rect.y);
    actor.set_size(rect.width, rect.height);
}

/** Clear every temporary presentation transform. Leaves freeze holds alone. */
export function clearAllWindowPresentations() {
    for (const actor of [...presentation.keys()])
        applyWindowActorPresentation(actor, null);
}

export function windowPresentationCount() {
    return presentation.size;
}

export function hideWindowActor(actor) {
    if (!actor || hidden.has(actor))
        return;
    actor.opacity = 0;
    hidden.set(actor, actor.connect('destroy', () => hidden.delete(actor)));
}

export function showWindowActor(actor) {
    if (!actor)
        return;
    const destroyId = hidden.get(actor);
    if (destroyId !== undefined) {
        hidden.delete(actor);
        actor.disconnect(destroyId);
    }
    actor.opacity = 255;
}

/** Show every actor this extension hid. Returns how many were restored. */
export function restoreHiddenWindowActors() {
    let restored = 0;
    for (const actor of [...hidden.keys()]) {
        try {
            showWindowActor(actor);
            restored++;
        } catch (e) {
            hidden.delete(actor);
            console.error('GnomeX Dock: window recovery failed', e);
        }
    }
    return restored;
}

export function hiddenWindowActorCount() {
    return hidden.size;
}
