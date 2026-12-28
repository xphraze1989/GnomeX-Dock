/**
 * One-shot row changes, such as pinning an app, can spring the other
 * icons aside. Slot presence (open and close) uses the same reflow via
 * `Dock._animateSlotPresence` while width springs between 0 and icon size.
 * Do not enable reflow while a docked window's width is already changing
 * every frame (genie open): that spring and the width update move the
 * same icons and the window jerks.
 */

/** Spring the current row aside for whatever `change` does to the model. */
export function withSlidingRow(dock, change) {
    dock.drag?.holdReflow();
    return change();
}
