# Fluidity

Fluidity is the scene, motion and actor framework. Its directory is `engine/`, which names its role; Fluidity is its name. `fluidityName` in `engine/index.js` is that name.

Feature code imports `engine/index.js`. Actor writes import `engine/adapters/`. Other `engine/` modules are internal.

World rectangles are stage logical pixels `{x, y, width, height}`. They may be negative. `geometry` passed to an object must be a signal or a derived value.

## Scene

```js
import {createScene} from './engine/index.js';

const scene = createScene();
const barWidth = scene.signal(520);
const barRect = scene.derived(() => ({
    x: 300, y: 1040, width: barWidth.get(), height: 72,
}));
const bar = scene.createObject({
    id: 'background',
    kind: 'surface',
    geometry: barRect,
    motion: 'spring',
    mesh: {controls: [4, 4], subdivisions: 1},
});
barWidth.set(700);
scene.runUntilSettled();
scene.getWorldRect(bar);
```

`scene.signal`, `scene.derived`, and `scene.transaction` behave as before. A transaction notifies subscribers once. A cycle throws `reactive cycle`.

`scene.createObject(spec)` → `{id, kind, content, style, motion, worldRect, presented, mesh}`. `worldRect` is the live target. `presented` is a signal of the current world rectangle, which children read.

`scene.getWorldRect`, `scene.getWorldVertices`, and `scene.getRenderVertices` return copies of the presentation. A 4×4 grid with subdivision `s` yields `(3s+1)²` samples.

`scene.createScalar({id, motion, target, value, speed, spring, min, max})` integrates a number on `scene.step`. `motion` is `'spring'`, `'linear'`, or `'ease'`. The handle has `value`, `setTarget`, `setPaused`, `setSpring`, `setSpeed`, `playEase`, `cancel`, `subscribe(fn)`, and `presented`.

`scene.needsFrame` is true while a scalar or object is still integrating. `scene.step(dt)` does nothing when it is false. `dt` is capped at 1/30s.

`scene.bind(object, {geometry, motion, settle})` retargets an existing object. `settle: {mode: 'rigid', epsilonPx, velocityEpsilonPxPerSec}` springs once, then later target changes copy immediately.

`scene.destroy`, `scene.destroyScalar`, and `scene.dispose` drop subscriptions.

## IconSlot

```js
import {createDockLayout} from './src/dock/layout/dockLayout.js';
import {createContent} from './src/dock/layout/slot.js';

const layout = createDockLayout(scene, {iconSize: 48, spacing: 8});
layout.setChrome({
    monitor: {x: 0, y: 0, width: 1920, height: 1080},
    iconSize: 48,
    spacing: 8,
});
const slot = layout.createSlot({id: 'app:files', restWidth: 48, insert: 'right'});
slot.setMainContent(createContent('icon', 'app:files'));
slot.moveMainToCorner();
slot.showWindow(createContent('window', 'app:files'));
slot.getWorldRect();
slot.getWorldVertices();
slot.getWorldEdges();
slot.getWorldAnchor('center');
slot.restoreWindow();
layout.removeSlot(slot.id);
```

Every dock item is an `IconSlot`. `main` fills the slot. `corner` is `cornerWorldRect` of the slot using `{visible, alignX, alignY, scale}`. Moving content changes `container` and keeps `content.id`.

`layout.sync([{id, restWidth}])` reorders and updates widths. Existing ids are the same objects. `layout.worldRectFor(id)` is the magnified, slid world rectangle, or null. `layout.restRectFor(id)` is the unmagnified slot. `layout.allocationRect()` is the dock box without slide or magnification.

`layout.setPointer`, `setEffectWidth`, `setMaxScale`, `setEnvelopeTarget`, and `setEnvelopeOmega` drive magnification. The envelope spring is `criticalSpring(omega)`.

`layout.slideTo({to, duration, delay, onComplete})` eases the dock downward in seconds. `layout.cancelSlide()` leaves the current offset. World rectangles include that offset.

`layout.setReflow(true)` springs each slot's rest x toward the layout. Magnification stays rigid on the moving rest positions. `setReflow(false)` snaps rest x to the layout. `reflowSettled()` is true when those springs have arrived. `targetRectFor(id)` is the magnified world target, including a rest x that is still moving. `reflowSpring()` is the spring used for that slide and for a drop flight.

`layout.startSlotBounce(id)` / `stopSlotBounce(id)` hop a slot while an app launches; the hop finishes its current cycle before it stops. `layout.startSlotWiggle(id)` swings a slot ±15° twice over 0.5 s and then destroys its scalar. It returns false while a wiggle is already running. `layout.wiggleAngleFor(id)` is the current Z angle in degrees, 0 when idle. The slot rectangle does not change. The lift, the angle, the duration, the swing count and the reflow spring are dock decisions and live in `src/dock/layout/feel.js`, not in the engine.

`scene.bind(object, {geometry, motion, spring})` applies `spring` on top of `DEFAULT_SPRING`. A scalar's `place(value)` jumps and stops; `settled` is true when it is no longer integrating.

`publish({monitor, iconSize, spacing, slotWidths})` remains for index-keyed slots `dock-slot-0`, `dock-slot-1`, …

## Grab

`heldRect(rect, from, to)` moves a world rectangle so the point under `from` stays under `to`. The size does not change. It does not read an actor transform.

Dragging is three scene calls. They work for any object. The caller decides what the object shows.

```js
const pointer = scene.signal({x: 12, y: 20});
const item = scene.adopt('item', {x: 0, y: 0, width: 40, height: 40});
scene.apply(item, pointer);          // the point under the pointer stays under it
pointer.set({x: 80, y: 20});         // item moved by the same amount, same size

const place = scene.signal({x: 200, y: 8, width: 48, height: 48});
scene.snap(item, place);             // springs from where it is; place may move
scene.runUntilSettled();
```

`adopt(id, rect)` creates an object whose first picture is `rect`, so something that started outside the scene (a file, a window, an icon from elsewhere) does not jump when it joins. `apply(object, pointer)` holds it. `pointer` is a live `{x, y}`. Calling apply does not move the object. `snap(object, target, {spring})` springs it onto a live rectangle from its current picture and velocity. A later change to `target` retargets the same spring. `snap` does not move the object on the call. Both drop the previous hold. `destroy` drops it too.

## Motion

`DEFAULT_SPRING` is stiffness 280, damping 34, mass 1. `criticalSpring(omega)` is the critically damped envelope. Linear scalars move at `speed` units per second and keep their position when the target reverses. Ease scalars use ease-out quadratic.

`easeInOut(progress, start = 0, end = 1)` maps an increasing interval to a clamped symmetric cubic with zero slope at either end. `interpolate(from, to, progress)` samples two numbers or two world rectangles at clamped progress. Both are pure functions exported by `engine/index.js`. Use a linear scalar to drive multiple values in either direction, reading both endpoints live:

```js
const phase = scene.createScalar({id: 'expand', motion: 'linear', speed: 4});
const bounds = scene.derived(() =>
    interpolate(compact.get(), expanded.get(), easeInOut(phase.presented.get())));
phase.setTarget(1); // 250 ms from zero; setTarget(0) retraces the same path
```

## Deform and presentation

`compileAnimation(source, id)` parses a formula into an expression tree. The CPU path runs closures built from that tree (no `eval` or `new Function`), and the same tree is printed as GLSL. Each name may be assigned once. The dock supplies validated preset parameters, evaluates two corners for affine movement, or uses the compiled mesh and fragment shader paths for deformation. `insetRect(rect, fracW, fracH)` is the thumbnail box inside a slot.

`slotPresentation(rest, presented)` and `backgroundPresentation(restDock, presented)`, in `src/dock/layout/present.js`, are the scale and translation the adapters apply. They are dock decisions, not engine code, and they do not run a second animation. The dock's strip geometry and padding live in `src/dock/layout/strip.js`, and the magnification math in `src/dock/layout/magnify.js`.

Mesh helpers remain `gridFromRect`, `sampleGrid`, `resampleGrid`, and `tessellate`.

## Adapters

- `applyActorBox(actor, rect)` — allocation position and size
- `applyOpacity(actor, alpha)` in `actorBox.js` — normalized alpha clamped to 0…1 and rounded to Clutter's byte range without unmapping the actor. `applyVisible` uses its two endpoints.
- `applyPose(actor, pose)` — scale about a pivot, then translate. The dock chooses the pivot and the scale.
- `applySlide(actor, offset)` — a vertical translation
- `applyRotation(actor, degrees)` — Z rotation
- `placeActor(actor, rect)` — position and size, with scale and pivot reset
- `restoreIcon(icon, size, zoom)` — full size, centered, no translation
- `placeClone`, `applyCloneIdentity`, `applyClonePose` — clone placement. The frame-to-slot mapping is the minimize effect's decision, computed in `src/dock/windows` and passed in as a pose. A non-finite rect or pose is not written (`placeClone` returns `false`); actors that are not allocated yet report NaN positions, and Clutter asserts on NaN allocations. The next scene apply after allocation places the clone.
- `attachFrameClock({Clutter, actor, onFrame, needed})` — the one timeline
- `new PaintedRegion(actor, stageRoot)` in `paintedRegion.js` — Shell 51 GPU input for an effect on `actor`. Pass the untransformed stage-space UI root for clipped damage. `setRegion(source, destination)` declares the world rectangles to repaint together. Call `sample(paintContext)` in `vfunc_paint_target` before drawing; it returns `{texture, uv}` (texture offset and scale) or null before a valid paint. Only complete view paints refresh the texture; offscreen paints reuse it. `destroy()` disconnects stage and grab listeners and releases the buffer.
- `hideWindowActor(actor)` / `showWindowActor(actor)` — real `Meta.WindowActor` visibility while its clone is shown; `restoreHiddenWindowActors()` shows every actor still hidden and is called from `disable()`
- `holdWindowUpdates(actor) → boolean` in `gnomeWindows.js` — keep the current compositor buffer and geometry on the same actor with one refcounted Mutter `freeze()`. Repeating the request does not add holds. Returns false when unsupported. This is not a snapshot and cannot recover an earlier buffer.
- `releaseWindowUpdates(actor) → boolean` — balance the adapter's hold with `thaw()` and request redraw. Returns false if there was no hold. Actor destruction forgets the hold; `releaseAllWindowUpdates()` is the disable safety net.
- `applyWindowActorPresentation(actor, rect|null)` — temporary world-space placement via `placeActor`. Pass `null` to clear only this override (scale, pivot and translation reset). Does not change freeze holds on the actor. `clearAllWindowPresentations()` is the disable safety net.
- `requestWindowRedraw(actor)` — queue a compositor repaint unless held. This does not force the client to submit new pixels.

## Not on this facade

- `registerPreset` and `registerContentAdapter`
- a screenshot fallback for minimized windows
- stack-fan layout
- applying `style` objects to St widgets
