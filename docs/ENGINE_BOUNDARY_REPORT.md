# Engine boundary report

Status: analysis only. Nothing in the code was changed for this report.

## 1. What you mean, restated

The engine is meant to be a general framework that sits between product code and GNOME. It should know about scenes, values, motion, meshes and actors. It should not know that a dock exists.

The dock is one program written *using* the engine. A panel, a launcher, an overview effect or something that is not a dock at all should be expressible with the same engine and without editing it.

The test for any line of code in `engine/` is: "Would this line still make sense if the product were not a dock?" If the answer is no, the line is product code and belongs in `src/`.

That is the reading used below.

## 2. How it is

### 2.1 The public API names the product

`engine/index.js` is the facade that everything in `src/` imports. Its first exports are:

```js
export {createScene} from './scene.js';
export {createDockLayout} from './dockLayout.js';
export {IconSlot, createContent} from './iconSlot.js';
export {layoutDockStrip, DOCK_PADDING_X, DOCK_PADDING_Y, DOCK_MARGIN_BOTTOM} from './layout.js';
```

`createScene` is framework. The next three lines are the dock. The documented API in `engine/API.md` confirms this: its second section is titled "IconSlot" and the example is `layout.createSlot({id: 'app:files', ...})`, `slot.showWindow(...)` and `slot.restoreWindow()`. The official description of the framework includes pinning apps and showing windows.

So the boundary is not merely leaky inside one file. The contract published to feature code *is* a dock API.

### 2.2 What the engine actually contains

3,604 lines across 18 files. Read against the test in section 1:

| File | Lines | Verdict |
|------|------:|---------|
| `reactive.js` | 230 | Framework. Signals, derived values, transactions, cycle detection. |
| `scene.js` | 618 | Framework. Objects, anchors, bindings, scalar motion, the frame step, mesh sync. |
| `motion/spring.js` | 171 | Mixed. The integrators (`stepSpringScalar`, `stepLinearScalar`, `stepEaseScalar`, `stepBounce`, `criticalSpring`, `DEFAULT_SPRING`) are framework. `SLOT_BOUNCE_LIFT` (0.3), `SLOT_WIGGLE_DEGREES` (15), `SLOT_WIGGLE_SECONDS` (0.5), `SLOT_WIGGLE_SWINGS` (2) and `wiggleAngle()` are the dock's launch hop and urgent-app shake, constants chosen for this product. |
| `mesh.js` | 119 | Framework. Grids, resampling, tessellation. |
| `geometry.js` | 159 | Mixed. `rectContains`, `unionRects`, `stageToParent`, `worldEdges`, `worldAnchor`, `childWorldRect`, `insetRect`, `smoothstep` are framework. `slotAtPoint`, `magnifiedSlotRect`, `cornerWorldRect`, `dockedRestWidth`, `cornerScaleFor`, `CORNER_ICON_SCALE` describe dock slots and the corner badge. |
| `anim/compile.js` | 444 | Framework. Compiles the `.anim` language to closures and GLSL. |
| `deform.js` | 391 | Effect library. Genie and warp formulas, named after the minimize effect. Reusable, but it is a catalog of effects rather than machinery, and only the dock consumes it. |
| `magnify.js` | 81 | Effect, dock-shaped. Raised-cosine scaling of a horizontal row of elements anchored under the pointer. Nothing in it says "dock", but no other widget wants exactly this. |
| `present.js` | 30 | Dock presentation. `slotPresentation` assumes magnification pivots on the bottom edge; `backgroundPresentation` scales a bar horizontally only. |
| `layout.js` | 79 | Dock product. `layoutDockStrip` computes one bottom-centered bar on one monitor, with the dock's padding and margin baked in as `DOCK_PADDING_X = 14`, `DOCK_PADDING_Y = 8`, `DOCK_MARGIN_BOTTOM = 0`. |
| `iconSlot.js` | 234 | Dock product. See 2.4. |
| `dockLayout.js` | 528 | Dock product. See 2.3. |
| `adapters/actorBox.js` | 35 | Framework-level adapter. Writes a rectangle, a size, visibility. |
| `adapters/frameClock.js` | 56 | Framework-level adapter. One timeline, sleeps when idle. |
| `adapters/debugOverlay.js` | 138 | Neutral. |
| `adapters/gnomeWindows.js` | 48 | GNOME integration. Hides and restores `Meta.WindowActor`s. Not dock-specific, but specific to animating real windows. |
| `adapters/windowClone.js` | 76 | GNOME integration. Places a clone from a rect, an affine, or a pose. |
| `adapters/slotActor.js` | 110 | Dock product in the adapter layer: magnified slot scale, background stretch, autohide slide, corner icon placement, wiggle rotation, restoring a dock icon. |

Roughly 1,450 lines are framework, 250 are GNOME window integration, and about 1,050 are the dock described from inside the engine. The rest is the effect catalog.

### 2.3 `dockLayout.js` is a dock, not a layout engine

`createDockLayout(scene, {iconSize, spacing})` returns an object that already is the dock's behaviour:

- **Chrome.** A `monitor` rectangle, `iconSize`, `spacing`, and a background object created internally with `id: 'dock-background'`, `kind: 'surface'`, `style: {className: 'gnomex-dock-background'}`. The engine names a stylesheet class.
- **Placement policy.** Slots in a row, bottom of the monitor, centered, padded by `DOCK_PADDING_X`, through `layoutDockStrip`.
- **Magnification policy.** Pointer x, effect width, max scale, and an envelope spring fixed at `criticalSpring(18)`, fed through `layoutFrame`.
- **Autohide.** `slideTo`, `cancelSlide`, `slideOffset`: one vertical ease called "slide".
- **Reflow.** Per-slot horizontal springs (`REFLOW_SPRING`, stiffness 420, damping 41) while dragging opens or closes a gap.
- **Launch feedback.** `startSlotBounce` and `stopSlotBounce`, with the rule that a hop finishes its current cycle before stopping.
- **Urgency.** `startSlotWiggle`: two swings of ±15° over half a second.
- **Hit testing.** `captureRect` (the tall band across the dock, gaps included) and `slotAtPoint`.
- **Identity policy.** `publish()` invents ids `dock-slot-0`, `dock-slot-1`, and so on.

Every one of those is a product decision: a number or a rule somebody chose because of how this dock should feel. They are reasonable decisions. They are in the wrong layer. The dock cannot change its padding, its bounce height, its wiggle angle or its magnification response without editing the engine, and nothing that is not a dock can reuse `createDockLayout`.

### 2.4 `IconSlot` encodes dock semantics

`IconSlot` (`iconSlot.js`) is not a generic container. It has exactly two children, `main` and `corner`, and it knows what they mean:

- `showWindow(source)` moves whatever is in `main` to the corner when it is not a window, then puts the window in `main`.
- `restoreWindow()` does the reverse and releases the window content.
- `moveMainToCorner()` exists for the minimize animation.
- `setCorner({visible, alignX, alignY, scale})` is the badge/thumbnail overlay.

`src/dock/windows/dockedWindow.js` uses this directly: `createContent('window', key)` followed by `this._dock.slotFor(key)?.showWindow(entry.content)`. The rule "while a window is minimized into a slot, its icon shrinks into the corner" is a dock feature, and it is implemented inside the engine. A generic engine would offer a parent object and child objects with derived geometry, and the dock would write that rule itself.

### 2.5 The dock consumes the engine as a dock

`src/dock/dock.js` creates the scene and then immediately hands control over:

```js
this._scene = createScene();
this._dockLayout = createDockLayout(this._scene, {iconSize, spacing});
```

After that, `Dock` mostly forwards. `positionDock()` calls `setChrome` and `sync`. `applyScene()` reads back `allocationRect`, `slideOffset`, `backgroundWorld`, `restRectFor`, `worldRectFor`, `wiggleAngleFor` and `captureRect`, and writes them to actors. The dock does not assemble its layout out of engine parts; it asks the engine for a dock and renders whatever comes back.

The same is true of the adapters it calls: `applyMagnifiedSlot`, `applyBackgroundStretch`, `applySlide`, `applySlotWiggle`, `applyCornerIcon`. Five of the six functions in `engine/adapters/slotActor.js` exist for one product behaviour each.

### 2.6 Where the engine is genuinely general

This matters because the framework you described already exists, underneath the dock code.

`scene.js` plus `reactive.js` is a real scene framework and it knows nothing about docks:

- `signal`, `derived`, `transaction` — reactive values with batched updates and cycle detection.
- `createObject({id, geometry, motion, mesh})` — a visual object whose geometry is a live value, with rigid or spring follow and velocity kept across retargets.
- `createAnchor`, `bind(object, {geometry, motion, spring, settle})` — live relationships between objects.
- `createScalar({motion, target, speed, spring})` — a single animated number: spring, linear, ease, or bounce.
- `step(dt)`, `needsFrame`, `runUntilSettled` — one integrator, idle when nothing moves.
- `getWorldRect`, `getWorldVertices`, `getRenderVertices` — presentation, in world pixels.
- `destroy`, `dispose` — teardown of subscriptions.

`mesh.js`, the spring integrators, `anim/compile.js`, and the plain adapters (`actorBox`, `frameClock`, `windowClone`, `gnomeWindows`) match the same description. `engine/API.md` lines 7–41 document exactly this, and that part of the document is the API you are asking for.

### 2.7 How this happened

The engine contract (`.cursor/rules/gnomex-engine-contract.mdc`) asks for both things at once. Section 5 shows a generic `createObject` with a bar example, which is the framework. Section 6 then specifies "live dock slots" with `dock.insertSlot`, magnification, autohide and clearance, and section 9 makes genie, wobble and collection expansion into engine presets. The implementation followed the second instruction: the dock's behaviour was built once, centrally, inside `engine/`, instead of being built by the dock on top of the generic scene. `dockLayout.js` is what you get when "there must be only one layout solver" is read as "the layout solver knows what a dock is".

## 3. How it should be

### 3.1 The rule

`engine/` exports mechanisms with no product vocabulary. After the split, searching `engine/` for `dock`, `icon`, `slot`, `magnify`, `wiggle`, `bounce` and `autohide` should find nothing.

Product vocabulary lives in `src/`. The dock gets its behaviour by combining generic operations, and it owns the numbers that define how it feels.

### 3.2 What the framework keeps

Unchanged in role, only cleaned of dock terms:

- **Values:** `signal`, `derived`, `transaction`.
- **Scene:** `createObject`, `createAnchor`, `bind`, `destroy`, `getWorldRect`, `getWorldVertices`, `getRenderVertices`, `step`, `needsFrame`.
- **Scalars:** spring, linear, ease and bounce motion, `playEase`, `place`, `setPaused`, `setSpring`. The bounce integrator stays; the dock's hop height and timing leave.
- **Mesh:** grid construction, sampling, resampling, tessellation.
- **Geometry:** rectangles, containment, unions, anchors, edges, child rectangles expressed as fractions of a parent. Generic hit testing (point in which rectangle) as a plain function.
- **Animation compiler:** `compileAnimation`, GLSL emission.
- **Adapters:** writing a rectangle to an actor, writing a translation, a scale, a rotation and an opacity, the frame clock, clone placement, hiding and restoring a `Meta.WindowActor`. Each adapter should perform one primitive actor write, not one product effect.

### 3.3 What moves into the dock

All of it is already isolated, which is what makes the move realistic. Suggested home: `src/dock/layout/`, since it is the dock's own layout layer.

| Moves out of `engine/` | Becomes |
|---|---|
| `dockLayout.js` | `src/dock/layout/dockLayout.js`, written against the public facade only |
| `layout.js` | the dock's strip geometry, with padding and margin coming from dock config instead of constants |
| `iconSlot.js` | the dock's slot object. `showWindow` / `restoreWindow` become dock code in `src/dock/windows/` |
| `present.js` | the dock's mapping from rectangles to scale and translation |
| `magnify.js` | the dock's magnification math |
| `SLOT_BOUNCE_LIFT`, `SLOT_WIGGLE_*`, `wiggleAngle` | dock constants next to the launch feedback and urgency code |
| `slotAtPoint`, `magnifiedSlotRect`, `cornerWorldRect`, `dockedRestWidth`, `cornerScaleFor` | dock geometry |
| `adapters/slotActor.js` | dock rendering, built on primitive adapter writes |

`deform.js` is the one judgement call. The formulas are reusable effects, but today they only serve the dock's minimize. Leaving them in the engine is defensible if the engine is explicitly "framework plus an effect catalog". Moving them next to `src/dock/windows/` is defensible too, since nothing else uses them. I'd move them with the window code and promote a formula back into the engine the day a second feature needs it.

### 3.4 What the dock code would look like

Today the dock asks the engine for a finished dock. Instead it would declare the same behaviour in dock code, roughly:

```js
const scene = createScene();

const slide = scene.createScalar({id: 'slide', motion: 'ease', value: 0});
const envelope = scene.createScalar({
    id: 'magnify-envelope', motion: 'spring', value: 0, min: 0, max: 1,
    spring: criticalSpring(18),
});

const backgroundRect = scene.derived(() => dockBackground(monitor.get(), slots, slide.value));
const background = scene.createObject({
    id: 'background', kind: 'surface', geometry: backgroundRect, motion: 'rigid',
});

function addSlot(id, restWidth) {
    const restX = scene.createScalar({id: `${id}/x`, motion: 'spring', spring: REFLOW_SPRING});
    const geometry = scene.derived(() => placeSlot(id, restX.value, envelope.value, slide.value));
    return scene.createObject({id, geometry, motion: 'rigid'});
}
```

The functions `dockBackground` and `placeSlot` are ordinary dock code, free to encode bottom centering, padding, the Hann magnification and the bounce lift. The engine calls underneath — `createScalar`, `derived`, `createObject` — are the same ones any other widget would use.

This is more code in `src/` than the current forwarding calls. That is the point: the decisions become visible where the product lives, and they become changeable without touching the framework.

### 3.5 What the facade looks like after

`engine/index.js` would export `createScene`, the geometry primitives, the spring helpers, mesh helpers, the animation compiler and `deform` only if it stays. It would no longer export `createDockLayout`, `IconSlot`, `createContent`, `layoutDockStrip`, the `DOCK_*` constants, `slotPresentation`, `backgroundPresentation`, `dockedRestWidth`, `cornerScaleFor` or `SLOT_WIGGLE_*`.

`engine/API.md` would lose the "IconSlot" section entirely. Its examples should be a bar and a moving rectangle, never an app id.

### 3.6 The dependency rule

One direction only: `src/` imports `engine/`. `engine/` imports nothing from `src/`, knows no class names from the stylesheet, and contains no product constants. The architecture guard already rejects `engine/` importing `src/`; it could grow a check for the banned vocabulary so the boundary can't silently regress.

## 4. What the move takes

The split is mechanical rather than a redesign. `dockLayout.js` only uses `scene.signal`, `scene.derived`, `scene.createScalar`, `scene.createObject`, `scene.transaction`, `scene.destroyScalar` and `scene.getWorldRect`, all of which are already on the public facade. `iconSlot.js` uses the same set. So the files can move out and import the facade like any feature code; the engine does not need new capabilities first.

The work is:

1. Move the files listed in 3.3 into `src/dock/layout/` and `src/dock/windows/`, and point their imports at `engine/index.js` and the primitive adapters.
2. Trim `engine/index.js` and rewrite the "IconSlot" part of `engine/API.md`.
3. Update the callers. There are few: `src/dock/dock.js`, `src/dock/windows/dockedWindow.js`, `src/dock/input/launchFeedback.js`, plus the tests `engine.test.js`, `sceneGraph.test.js` and `magnify.test.js`.
4. Decide where `deform.js` lives.
5. Extend the architecture guard with the vocabulary check.

No behaviour has to change. The same functions would run in the same order and produce the same rectangles; only their address changes, from "inside the framework" to "dock code that uses the framework".

## 5. Bottom line

Your reading is right, and the code confirms it precisely. The engine contains a real, dock-agnostic framework — the scene, the reactive values, the integrators, the mesh and the actor adapters — and then, layered on top of it and exported through the same facade, a complete dock: placement, chrome, magnification, autohide, reflow, launch bounce, urgency wiggle, corner badges and the window-in-slot rule. `dockLayout.js` is the center of that, but `iconSlot.js`, `layout.js`, `present.js`, `magnify.js`, parts of `geometry.js` and `motion/spring.js`, and `adapters/slotActor.js` are the same problem.

The intended shape is already latent in the code. The dock currently calls `createDockLayout` and renders the result; it should instead call `createScene`, `createScalar`, `derived` and `createObject`, and own everything about how a dock looks and moves.
