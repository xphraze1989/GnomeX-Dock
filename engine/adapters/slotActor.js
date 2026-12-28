/**
 * Primitive actor writes shared by the dock's slot effects. Each function
 * applies numbers it is given. The dock decides those numbers: the
 * magnification pivot, the background stretch, the corner placement and
 * the wiggle all live in src/dock, not here.
 */

import Clutter from 'gi://Clutter';
import Graphene from 'gi://Graphene';

/** Scale about a pivot, then translate. Pivot coordinates are 0..1. */
export function applyPose(actor, pose) {
    if (!actor || !pose)
        return;
    actor.pivot_point = new Graphene.Point({x: pose.pivotX, y: pose.pivotY});
    actor.set_scale(pose.scaleX, pose.scaleY);
    actor.translation_x = pose.translationX;
    actor.translation_y = pose.translationY;
}

/** Vertical offset. The dock's autohide slide. */
export function applySlide(actor, offset) {
    if (!actor)
        return;
    actor.translation_y = offset;
}

/** Z rotation in degrees. */
export function applyRotation(actor, degrees) {
    if (!actor)
        return;
    const angle = Number.isFinite(degrees) ? degrees : 0;
    if (angle === 0 && actor.rotation_angle_z === 0)
        return;
    actor.rotation_angle_z = angle;
}

/** Move and size an actor to a rectangle, resetting any scale or pivot. */
export function placeActor(actor, rect) {
    if (!actor || !rect)
        return;
    actor.set_pivot_point(0, 0);
    actor.set_scale(1, 1);
    actor.set_position(rect.x, rect.y);
    actor.set_size(rect.width, rect.height);
}

/**
 * Put an icon back into its slot: full size, centered, no translation.
 * `size` is the slot edge and `zoom` the largest scale the icon must
 * stay sharp at.
 */
export function restoreIcon(icon, size, zoom) {
    if (!icon)
        return;
    const edge = Math.max(1, size);
    icon.set_scale(1, 1);
    icon.set_pivot_point(0.5, 0.5);
    icon.translation_x = 0;
    icon.translation_y = 0;
    // The icon was positioned in stage coordinates while docked. Back in
    // the slot those numbers sit outside it and it clips away.
    icon.set_position(0, 0);
    icon.x_align = Clutter.ActorAlign.CENTER;
    icon.y_align = Clutter.ActorAlign.CENTER;
    icon.icon_size = Math.max(1, Math.round(edge * (zoom || 1)));
    icon.set_size(edge, edge);
}
