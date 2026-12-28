/**
 * Applies a world-space rect to a Clutter/St actor.
 * This is the actor write for dock chrome size and position.
 */

export function applyActorBox(actor, rect) {
    if (!actor || !rect)
        return;
    actor.set_position(rect.x, rect.y);
    actor.set_size(rect.width, rect.height);
}

/** Rest size a box-layout child must occupy. The parent still places it. */
export function applyRestSize(actor, width, height) {
    if (!actor)
        return;
    actor.set_size(width, height);
}

/** Stage rect for a drag-flight icon. The glyph tracks the rect. */
export function applySizedIcon(box, icon, rect) {
    if (!box || !rect)
        return;
    box.set_position(rect.x, rect.y);
    box.set_size(rect.width, rect.height);
    if (icon)
        icon.icon_size = Math.max(1, Math.round(Math.max(rect.width, rect.height)));
}

/** Normalized alpha. Keep the actor allocated even when fully transparent. */
export function applyOpacity(actor, alpha) {
    if (!actor || !Number.isFinite(alpha))
        return;
    const value = Math.round(Math.min(1, Math.max(0, alpha)) * 255);
    if (actor.opacity !== value)
        actor.opacity = value;
}

/** Hide a slot actor without removing it from the box layout. */
export function applyVisible(actor, visible) {
    applyOpacity(actor, visible ? 1 : 0);
}
