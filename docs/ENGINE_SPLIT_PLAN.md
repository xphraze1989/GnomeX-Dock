# Engine split plan

Status: the split described here has been done. The pre-split copies are in `../GnomeX-archive/GnomeX-old-snapshots-2026-12-13.tar.gz`, not in this folder.

The rule being implemented: `engine/` is a framework that knows nothing about the dock, and the dock is built by composing that framework. See `docs/ENGINE_BOUNDARY_REPORT.md` for the analysis and `.cursor/rules/gnomex-engine-contract.mdc` sections 0, 1 and 2 for the contract.

## 0. Why this is not a file move

Moving `dockLayout.js` into `src/` would only change its address. It would still be a dock hardcoded as one object: padding, bounce height, wiggle angle, magnification response, autohide and the window-in-slot rule would remain constants buried inside it, and the dock would still ask the engine for a finished dock instead of building one.

The real defect is visible in how little of the generic framework the dock uses today. Across all of `src/`:

- `scene.createObject` is called once, `scene.createScalar` once, `scene.bind` once, all in `src/dock/drag/dockDrag.js` for the drop flight.
- `scene.signal`, `scene.derived` and `scene.transaction` are used a handful of times, in `dock.js` and `dockDrag.js`.
- Everything else the dock does visually goes through `createDockLayout`, `IconSlot.showWindow`, `createContent` and the dock-specific adapters.

So the work is to turn the dock into a client of `createObject`, `createScalar`, `derived` and `bind`, and to pull the product decisions out of the engine as named, editable dock code.

## 1. Sorting

Every engine file, judged by whether it would still make sense if the product were not a dock.

### Stays in the engine, unchanged in role

| File | What it is |
|------|------------|
| `reactive.js` | Signals, derived values, transactions, cycle detection. |
| `scene.js` | Objects, anchors, bindings, scalar motion, the frame step, mesh sync. |
| `motion/spring.js` (integrators) | `stepSpringScalar`, `stepLinearScalar`, `stepEaseScalar`, `stepBounce`, `criticalSpring`, `DEFAULT_SPRING`. |
| `mesh.js` | Grids, resampling, tessellation. |
| `geometry.js` (generic part) | `rectContains`, `unionRects`, `stageToParent`, `worldEdges`, `worldAnchor`, `childWorldRect`, `insetRect`, `smoothstep`. |
| `anim/compile.js` | The `.anim` compiler: closures and GLSL. |
| `adapters/actorBox.js` | Primitive writes: a rectangle, a size, visibility. |
| `adapters/frameClock.js` | The one timeline. Sleeps when idle. |
| `adapters/debugOverlay.js` | Neutral debug drawing. |
| `adapters/windowClone.js` | Primitive clone placement from a rect, an affine, or a pose. |
| `adapters/gnomeWindows.js` | Hiding and restoring a `Meta.WindowActor`. GNOME-specific, not dock-specific. |

### Stays, but dock vocabulary is removed

These are generic mechanisms wearing dock names. They stay, renamed or split.

| What | Where it is now | What happens |
|------|-----------------|--------------|
| `slotAtPoint` | `geometry.js` | Rename to a generic "first rectangle containing a point". The dock passes its slot rectangles. |
| `magnifiedSlotRect` | `geometry.js` | Generic: a rectangle scaled about its bottom centre toward a new horizontal centre. The bottom-centre pivot is the one assumption to make explicit in the name and parameters. |
| `cornerWorldRect` | `geometry.js` | Generic: a child rectangle aligned to a corner of its parent at a given scale. |
| `dockedRestWidth`, `cornerScaleFor`, `CORNER_ICON_SCALE` | `geometry.js` | These three are genuinely dock policy (how wide a slot gets while a window is docked, how small the corner icon is). They move to dock code, not renamed. |
| `SLOT_BOUNCE_LIFT`, `SLOT_WIGGLE_DEGREES`, `SLOT_WIGGLE_SECONDS`, `SLOT_WIGGLE_SWINGS`, `wiggleAngle` | `motion/spring.js` | The bounce integrator stays. The lift fraction, the angle, the duration and the swing count move to dock constants. `wiggleAngle` is a two-line shaping function; it moves with them. |

### Leaves the engine

| File | Lines | Belongs to | Why it is dock behaviour |
|------|------:|------------|--------------------------|
| `dockLayout.js` | 528 | the dock's layout | A finished dock: background, placement, magnification, autohide, reflow, bounce, wiggle, hit testing. |
| `layout.js` | 79 | the dock's layout | One bottom-centered bar. `DOCK_PADDING_X = 14`, `DOCK_PADDING_Y = 8`, `DOCK_MARGIN_BOTTOM = 0` are product constants. |
| `iconSlot.js` | 234 | the dock's slots | `showWindow`, `restoreWindow`, `moveMainToCorner`: the rule that a minimized window takes the slot and the icon shrinks to the corner. |
| `present.js` | 30 | the dock's rendering | Magnification pivots on the bottom edge; the background stretches horizontally only. |
| `magnify.js` | 81 | the dock's magnification | The raised-cosine response. Only the dock wants exactly this. |
| `adapters/slotActor.js` | 110 | the dock's rendering | One function per product effect: magnified slot, background stretch, autohide slide, corner icon, wiggle, icon restore. |

### Judgement calls

- **`deform.js`** (391 lines) is a catalog of two minimize effects, genie and warp, and only the dock's window code uses it. It moves to `src/dock/windows/` with the window animation. A formula moves back into the engine only when a second feature needs it, which is the contract's rule.
- **`clamp` in `magnify.js`** is generic but trivial. It moves along with `magnify.js`; nothing else imports it.

## 2. The product decisions to surface

These are the values and rules currently hardcoded inside the engine. After the split each one is a named constant or a function in dock code, so changing how the dock feels means editing the dock.

From `layout.js`: `DOCK_PADDING_X` 14, `DOCK_PADDING_Y` 8, `DOCK_MARGIN_BOTTOM` 0, and the policy "one bar, bottom of the monitor, horizontally centered, slots in a single row".

From `dockLayout.js`: the magnification envelope spring `criticalSpring(18)`; the reflow spring, stiffness 420 and damping 41; the autohide slide as a single vertical ease; the launch hop finishing its current cycle before it may stop; the background growing to enclose the magnified icons; the capture band being the union of the dock, the background and every slot.

From `motion/spring.js`: bounce lift `0.3` of the slot height, wiggle `±15°`, two swings, over `0.5 s`.

From `iconSlot.js`: the corner alignment and `CORNER_ICON_SCALE` 0.5, the docked slot width, and the content rule "a window replaces the icon, and the icon moves to the corner until the window restores".

From `present.js`: magnification keeps the bottom edge fixed, and the background scales in width only.

None of these numbers need to change during the split. They need to stop being anonymous.

## 3. Target shape

```text
engine/                         framework, no product vocabulary
  reactive.js  scene.js  mesh.js
  geometry.js                   rectangles and transforms, generic names only
  motion/spring.js              integrators only
  anim/compile.js
  adapters/                     one primitive actor write each
    actorBox.js  frameClock.js  debugOverlay.js
    windowClone.js  gnomeWindows.js

src/dock/
  layout/                       the dock, built on the framework
    dockLayout.js               composes scene primitives (see below)
    strip.js                    bottom-centered bar, padding from dock config
    magnify.js                  raised-cosine response
    present.js                  bottom-edge pivot, horizontal background stretch
    slot.js                     the slot object, including the window/corner rule
    feel.js                     bounce, wiggle and reflow constants
  windows/
    deform.js                   genie and warp, moved from engine/
    dockedWindow.js  windowProxy.js  windowGeometry.js  restorePlan.js
```

`dockLayout.js` stops being a self-contained dock and becomes dock code that composes the framework. The same behaviour, expressed the way the contract requires:

```js
const scene = createScene();

const slide = scene.createScalar({id: 'slide', motion: 'ease', value: 0});
const envelope = scene.createScalar({
    id: 'magnify', motion: 'spring', value: 0, min: 0, max: 1,
    spring: criticalSpring(ENVELOPE_OMEGA),
});

const backgroundRect = scene.derived(() => dockBackground({
    monitor: monitor.get(), slots, slide: slide.value, envelope: envelope.value,
}));
scene.createObject({id: 'background', geometry: backgroundRect, motion: 'rigid'});
```

`dockBackground`, the strip placement and the slot geometry are plain functions in `src/dock/layout/`. They may run every frame; they are derived values, which the contract explicitly allows. They may not integrate a spring or write to an actor.

### Adapters

`engine/adapters/slotActor.js` dissolves. Its six functions each bundle a product decision with an actor write. The decisions (bottom-edge pivot, horizontal stretch, corner alignment, wiggle rotation) move into `src/dock/layout/present.js`. The writes that remain are primitive: set a translation, set a scale, set a pivot, set a rotation. If `actorBox.js` cannot express one of those, that is a named gap (section 6), fixed once in the adapter layer, not copied per effect.

## 4. Call sites to migrate

Few files are affected, which is what keeps this tractable.

| Caller | Uses | After |
|--------|------|-------|
| `src/dock/dock.js` | `createScene`, `createDockLayout`, and reads back `allocationRect`, `slideOffset`, `backgroundWorld`, `restRectFor`, `worldRectFor`, `wiggleAngleFor`, `captureRect` | Builds the layout from `src/dock/layout/`. The read-back methods stay, but as methods of the dock's own layout object. |
| `src/dock/windows/dockedWindow.js` | `createContent`, `insetRect`, `genieUsesGpu`, `hideWindowActor`, `showWindowActor` | `insetRect` and the window-actor helpers stay in the engine. `createContent` is replaced by the dock's slot object. |
| `src/dock/windows/windowProxy.js` | `ROW_LAG`, `BOTTOM_ARRIVES`, `offscreenFboOffset`, `interpolatedAffine`, `frameAffine`, `gpuShaderSource`, `compileAnimation`, plus the clone adapters | `compileAnimation` and the clone adapters stay. The deform constants and formulas come from `src/dock/windows/deform.js`. |
| `src/dock/drag/dockDrag.js` | `scene.signal`, `createObject`, `derived`, `bind` | Already correct. No change expected. |
| `src/dock/input/launchFeedback.js` | the slot bounce | Calls the dock layout's bounce instead of an engine one. |

Imports of engine internals must end there too. `test/animation.test.js` imports `engine/anim/compile.js` and `engine/deform.js` directly, and `test/magnify.test.js` imports `engine/magnify.js` directly. Tests of framework code import the facade. Tests of dock code import the dock modules.

## 5. Sequence

Each step leaves the extension working and the tests green. Behaviour does not change in any of them; only the address and the shape of the code do.

1. **Extract the constants.** Create `src/dock/layout/feel.js` and move the bounce, wiggle and reflow numbers there. `dockLayout.js` and `spring.js` import them from the dock side temporarily. Nothing else changes. This is the smallest step that removes product constants from the engine.
2. **Move the pure functions.** `magnify.js`, `present.js`, `layout.js` and the three dock functions in `geometry.js` move into `src/dock/layout/` and import nothing from engine internals. Their tests move with them.
3. **Move `deform.js`** to `src/dock/windows/` and repoint `windowProxy.js` and `animation.test.js`.
4. **Done.** `dockLayout.js` moved to `src/dock/layout/` unchanged in behaviour. It was already written entirely in public scene primitives (`signal`, `derived`, `createScalar`, `createObject`, `transaction`, `destroyScalar`, `getWorldRect`), so the composition the plan asked for was already there and no rewrite was needed. `createDockLayout` left the engine facade. The layout imports `IconSlot` from `engine/iconSlot.js` directly, which the guard baselines as one `private_engine_import` until step 5 moves `IconSlot` next to it. The dock layout tests moved out of `test/engine.test.js` into `test/dockLayout.test.js`, leaving that file testing only the framework. The two gaps in section 6 stay open.
5. **Done.** `IconSlot` and `createContent` live in `src/dock/layout/slot.js` and left the engine facade. `showWindow` and `restoreWindow` are unchanged and stay dock behaviour. `dockedWindow.js` no longer imports the slot module: the slot grew `adoptWindow(key)`, which builds the content object itself, so the window code reaches the slot through `dock.slotFor` instead of a cross-folder import. `childWorldRect`, which the slot uses and the facade had never exported, is now on the facade. The step-4 `private_engine_import` exception is removed.
6. **Done.** `engine/adapters/slotActor.js` no longer imports the dock. It writes numbers it is given: `applyPose`, `applySlide`, `applyRotation`, `placeActor`, `restoreIcon`. The dock computes them. `applyScene` turns `slotPresentation` and `backgroundPresentation` into poses, and the bottom-centre magnification pivot and the left-edge background pivot are chosen in `dock.js`. The corner icon's size moves with it. `applyCornerIcon` had no caller and is gone. The step-2 `engine_imports_feature` exception for this file is removed. `windowClone.js` still imports `frameAffine`; that one remains for step 7.
7. **Done.** `engine/index.js` exports only the framework: the scene, generic geometry, mesh, springs and the animation compiler. Nothing in `engine/` imports `src/` anymore. `applyCloneAffine` is gone; the minimize effect computes the frame-to-slot pose itself and the adapter only applies it. The last two `engine_imports_feature` exceptions are removed, leaving the 18 that predate the split. `engine/API.md` describes the primitive adapter writes. One gap remains, in section 6.
8. **Done.** `scripts/check-architecture.mjs` flags product vocabulary in `engine/`: an exported name containing dock, icon, slot, magnif, autohide, wiggle, genie or warp, or a `genie_`/`warp_` shader token. `bounce` is excluded because it is a generic motion type. Four files are baselined and the counts may only fall: `geometry.js` (`slotAtPoint`), `actorBox.js` (`applySizedIcon`), `slotActor.js` (`restoreIcon`), and `anim/compile.js` (the `genie_*` uniforms, 26 lines). A planted export failed the check.

## 6. Known gaps

Two things the framework does not express cleanly today, both to be resolved during step 4 rather than designed around.

- **Per-slot rest position.** `dockLayout.js` keeps a `Map` of scalars beside the scene, one per slot, to spring the rest x during a drag. The framework has no per-object way to say "this component of the geometry is sprung and that one is rigid". The rebuild should try expressing each slot's x as its own scalar feeding a derived rectangle. If a scalar cannot be created and destroyed with the slot cleanly, that is an `ENGINE API GAP` to fix once in `scene.js`.
- **Invalidation.** The layout bumps an `epoch` signal to force the derived frame to recompute. If the rebuilt derivation does not recompute on its own when a slot's rest width changes, the gap is in what the derived graph can observe, and it gets fixed in `reactive.js` rather than copied.
- **Shader uniform names.** `engine/anim/compile.js` emits GLSL uniforms named `genie_progress`, `genie_slot`, `genie_frame` and so on. Those names are the wire format shared with `src/dock/windows/windowProxy.js`, which sets them. Renaming them is a behaviour change to a live shader and belongs in its own pass, not this split. `slotAtPoint` and `cornerWorldRect` in `engine/geometry.js` are generic but dock-named; renaming is cosmetic.

## 7. Verification

- `make test` and `make lint` after every step. The layout, magnification, deform and scene tests must pass without modification other than their import paths.
- The headless shell smoke run (enable, minimize, restore, restore mid-flight, settings churn, disable while docked, re-enable, hotkey) after steps 4, 5 and 7.
- A live session is still required for magnification feel, drag reflow, autohide, the launch bounce and the wiggle, since no test covers those visually.
- The architecture guard reports zero product-vocabulary hits in `engine/` at the end.

## 8. What this plan does not do

- No change to how the dock looks, moves, or behaves.
- No new framework features beyond a gap found during steps 4 and 6.
- No reorganization of `src/` beyond the new `src/dock/layout/` folder. The existing folder structure already follows the ownership rule.
- The two snapshot folders stay until the split is finished and verified, then they are deleted.
