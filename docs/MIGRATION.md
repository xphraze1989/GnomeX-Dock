# GnomeX Dock migration

`[x]` is implemented and covered by Node tests or the architecture check. `[ ]` is still on the old path. `[?]` needs a GNOME Wayland session.

This checkout is not a git repository. Old `src` and `engine` copies were moved to `../GnomeX-archive/`. `reference/` is third-party material and stays in the tree.

## Checklist

- [x] Signals, derived values, transactions, world rectangles, 4×4 mesh
- [x] One `IconSlot` class with main and corner containers
- [x] Persistent slots across reorder; removal disposes bindings
- [x] Content identity preserved when moving between containers
- [x] Parent motion updates child world rectangles, including an offscreen slide
- [x] Magnification writes slot targets; the envelope uses `criticalSpring`
- [x] One frame clock (`engine/adapters/frameClock.js`)
- [x] Autohide slide is an engine ease; world y includes the offset
- [x] Genie progress is a linear scalar; the lamp formula is `lampVertex`
- [x] `slotRectForKey` returns the live slot world rect or null
- [x] Urgent-app wiggle is an engine slot motion (`startSlotWiggle`, `applySlotWiggle`); no feature timer
- [x] Real window-actor hide/show lives in `engine/adapters/gnomeWindows.js`; disable restores only those actors
- [x] Window-clone adapter skips non-finite poses (unallocated actors report NaN)
- [x] `dock.js` and `visibility.js` split into helpers that are advanced by the one frame loop (see `docs/ARCHITECTURE.md`)
- [x] Architecture baseline reduced from 32 call sites to 18
- [x] Native launcher folders use Shell's tile and dialog, with the slot hit actor as zoom source. `python3 test/gnome/folders.py` exercises drag, click, zoom width, edits, launch, unpin and teardown in headless Shell 51.
- [x] Native preview textures follow maximum zoom. `--blur` additionally verifies Blur my Shell 78 discovers the dock dialog, maps its Vapor Glass surface and releases it on unpin.
- [x] Pinned app folders offer independent native or fading previews and native, straight or curved opening styles. Headless Shell 51 tests exercise actor reuse, changing styles, keyboard and pointer input, reversal, paging, activation, unpin during motion and disable while open, with and without Blur my Shell.
- [x] Straight and curved stacks highlight hovered apps and save drag or Ctrl+↑/↓ moves to the GNOME folder. Headless Shell 51 tests cover cross-page moves, cancellation, persistence and disable during a drag, with and without Blur my Shell.
- [x] App stacks and dock slots share `DockDrag` and Fluidity's grab/landing path. `python3 test/gnome/folders.py --transfers` on Shell 51, with and without `--blur`, covers moving both ways, stack-to-stack, hover opening, Show Apps to a later page, Escape, final-member grouping and native membership after disable.
- [ ] File/stack fan (`actor.ease` in `src/dock/input/stack.js`)
- [ ] Preview popover geometry
- [ ] Icon rest size still requested on the widget for `St.BoxLayout`
- [ ] Theme style is still written in `Dock._applyTheme`
- [?] Enable, disable, hover magnification, and minimize of GTK, Qt, and browser windows. A headless Shell 51 run covered enable/disable/re-enable and minimize/restore of a GTK 4 window (gnome-calculator) with no errors. Hover, Qt, browser, and real-GPU output are still unverified.
- [?] Idle CPU on a logged-in session

## This slice

Dock items are `IconSlot`s keyed by app, window, file, folder, stack, location, or show-apps. Reordering keeps the same slot object and reuses the existing icon actor when the key is unchanged. The background, envelope, and autohide offset are values in that scene.

The magnifier no longer owns a timeline or calls `set_scale`. It publishes the pointer. The clock steps the scene and adapters apply the pose.

Minimized windows bind their flight progress to `trackLinear`. The clone's transforms go through `engine/adapters/windowClone.js`. The deformation samples `lampVertex`, and the target is `insetRect` of the slot's current world rectangle.

## ENGINE API GAP

ENGINE API GAP (resolved for live reflection): `engine/adapters/paintedRegion.js` samples the current view on the GPU during paint. A window-group clone missed workspace gestures and the launcher. `test/gnome/shelf.py` checks consecutive workspace frames, both overview states, partial damage and idle; `test/gnome/steam.py` checks moving windows and thumbnail updates.

ENGINE API GAP: the icon's rest size is still applied with `set_size` so the box layout can allocate; the magnified world rectangle is then expressed as scale and translation. Replacing the box with positions taken only from slot rectangles would remove that write. Not done here because a box-layout allocation is what hit-testing and drag-and-drop index use, and it was not exercised in a Shell session.

ENGINE API GAP (resolved for app folders): the existing linear scalar could reverse but lacked shared ease-in-out sampling, live rectangle interpolation and fractional opacity. `easeInOut`, `interpolate` and `applyOpacity` supply these on the existing clock; covered by `test/interpolation.test.js` and `test/folderStack.test.js`.

ENGINE API GAP: file stack fans still call `actor.ease`. They should be slots whose open positions are derived targets. Left in place so the fan does not lose its timed stagger before that layout exists.

ENGINE API GAP: `Clutter.Clone` still cannot promise that a minimized Wayland client submits frames. The adapter keeps the clone and does not substitute a screenshot.

ENGINE API GAP (resolved for Steam on XWayland): a redraw cannot recover the buffer before minimize. `gnomeWindows.js` holds that buffer on the original actor until restore or teardown. `python3 test/gnome/steam.py` verified the thumbnail pixels, reversal, game exclusion, disable, re-enable and close with controlled clients on Shell 51. Actual Steam/CEF and other Shell versions still need live testing.

## motion.dev

Not imported. Envelope motion is `criticalSpring(omega)` on the same integrator as `engine/motion/spring.js`. Genie progress is linear. Autohide is ease-out quadratic over the existing duration.

## Verification

Ran: `make test` (includes preferences and architecture), ESLint, and schema dry-run.

Target is GNOME Shell 51 only.
