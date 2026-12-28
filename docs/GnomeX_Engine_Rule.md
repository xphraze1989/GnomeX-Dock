# GnomeX Dock — Non-Negotiable Engine Contract

Status: architecture contract and target API for MIGRATING AN EXISTING GJS GNOME Shell extension, not a statement that this API is already implemented. Follow it for every edit. Read the repository before deciding what to change. Preserve working functionality.

## 0. Mission and priorities

GnomeX Dock is ONE GNOME Shell extension on Wayland, not a combination of extensions. Its dock, windows, icons, stacks, backgrounds, hover, Genie/Wobbly effects, drag-and-drop, autohide, monitor placement, and theme transitions must behave as ONE coherent, reactive scene.

Priority order:
1. Correctness and preservation of existing user-visible behavior.
2. One source of truth for geometry and animation; no duplicate implementation.
3. Interruption safety and visual continuity, including retargeting during motion.
4. Low CPU/GPU overhead, low power consumption, GNOME Shell stability.
5. Extensibility and maintainability.

Never implement an isolated feature with its own animation loop, transition, spatial geometry cache, or actor-manipulation code merely because it is quicker. **High-level code describes WHAT; the engine decides HOW.**

## 1. Absolute ownership boundary

`engine/` is an internal protected subsystem and the ONLY authority for:
- Visual object identity, lifetime, rendering state and world geometry.
- Mutable values, computed/derived values, dependencies and transactions.
- Layout anchors, live targets, constraints, and coordinate transforms.
- Animation timing, springs, keyframes, easing, interruption/retargeting, and settling.
- 4x4 (or NxM) control grids, mesh deformation, resampling, and render subdivisions.
- Applying object geometry/visual style to GNOME actor/content adapters.
- Animation frame scheduling, batching, invalidation, and performance accounting.

Dock feature code owns only PRODUCT INTENT: slot ordering, favorites, launcher actions, collections, grouping policy, window commands, DnD semantics, themes/preferences, and user interactions. Feature code must express visual behavior through exported engine interfaces; it must not compute per-frame motion.

**Only `engine/adapters/` may write Clutter/St actor transforms, size, position, opacity or attach effects as part of animation.** For GNOME-owned windows, all special handling of `Meta.Window` / `Meta.WindowActor`, visibility, minimize effects, and live-source acquisition belongs in `engine/adapters/gnomeWindows.js` or a similarly explicit module. Adapter code must not own independent animations.

Input listeners may read GNOME pointer/window events, but publish values into the engine; they must not drive the visual state directly.

### Protected-engine policy
- Before modifying a file under `engine/`, inspect the documented public API and call sites. State the specific missing capability or bug in a concise `ENGINE API GAP` note.
- Reuse or extend the existing implementation. **Never silently create a second engine, spring solver, binding implementation, mesh converter, scheduler, or render adapter.**
- Engine changes require (a) one implementation, (b) public API documentation update, (c) focused regression tests, and (d) migration of affected callers.
- Do not modify core engine internals during ordinary dock-feature work unless the change is explicitly part of an agreed engine migration or is required to fix an audited API gap.
- No direct imports of engine-private modules in feature code; import only the public facade (`engine/index.js`, adjusted once to actual repo conventions).
- Do not create throwaway wrappers that merely hide duplicated actor animation code outside the engine.

## 2. Source of truth and reactive dataflow

All visual configuration is declared via `Signal<T>`, `Derived<T>`, immutable constants, or references to scene objects. The engine tracks dependencies automatically. No manual `notifyWidthChanged()` calls, redundant geometry variables, or per-feature observer webs.

- `signal.set(v)` changes an authoritative value.
- `derived(() => ...)` computes from reactive dependencies; invalidates on changes and detects/report cycles.
- Values are batched in a scene transaction, dependencies are recomputed in topological order, and committed to the renderer coherently.
- A derived value may feed another derived value, including complete rectangles and vertex-grid values.
- `worldRect` is a **single cohesive reactive value** `{x, y, width, height}`. Avoid cross-frame mixtures of old and new `x`/`width`.
- Layout targets are object references / reactive anchors, not snapshots of coordinates.
- Signal subscriptions must be disposed with their owning object. No abandoned subscriptions or detached actors.
- If a value changes while animation is running, the existing motion retargets from its CURRENT state (including velocity) rather than restarting.

No custom property listeners that manually tween an object are allowed outside the engine.

## 3. Coordinate contract

Every PUBLIC position, rectangle, control vertex and pointer location uses **world-space GNOME stage logical pixels**. `x` increases right; `y` increases down. Coordinates may be negative and may lie outside monitor bounds. This also applies when the dock hides: objects return their true offscreen world coordinates, not clamped values or fake on-screen positions.

- Do not expose dock-local, parent-local, framebuffer-pixel, UV, CSS-pixel or scaled-monitor coordinates through the feature API.
- Local coordinates, transforms, normalized UVs and per-monitor mapping may exist INSIDE geometry and adapter code for performance. They are converted at the API boundary, not banned internally.
- Pixel ratios and fractional monitor scaling are renderer concerns. Avoid rounding until rasterization where applicable.
- Multiple physical monitors share stage geometry. Workspaces are a separate identity/visibility dimension, NOT assumed to be adjacent screens in physical 2D space.
- On monitor/workarea changes, recalculate actual target geometry; do not reset live object identities or their motion unnecessarily.

## 4. Universal scene objects and content adapters

Everything visual is registered as a `VisualObject`: launcher icons, GNOME-provided window content, dock background, collection popover, tooltips, indicators, hover highlight, drag previews. Nonvisual slots/anchors may be lighter-weight scene nodes.

A visual object has: stable ID, kind, content source, style, world geometry, optional control mesh, motion state, current constraints/bindings, layer/z-order, interaction metadata, and explicit disposal.

Content sources MUST be interchangeable:
- `StActorSource`, `IconSource`, `ImageSource`, `ColorSource`, `LiveWindowSource` (names are target contracts, not assumed existing APIs).
- The same motion and geometry API applies to GNOME-provided live window content and extension-created graphics.
- Do not replace live window content with a screenshot partway through an animation, or visually hand it to a second independently positioned actor.
- Logical identity can stay continuous even if the GNOME adapter must use different presentation actors, provided the source content and geometry remain seamless and no frame jumps.
- Do not claim every genuinely minimized Wayland client will keep submitting frames. Prototype/measure real minimization, cloning and virtual minimization; isolate compositor limitations in the window adapter; document fallback honestly.
- Do not reparent/modify GNOME-owned actors recklessly. Preserve focus, input handling, overview/Alt-Tab semantics where feasible; cleanly restore original state on disable/error.

## 5. Public engine API: DESIGN CONTRACT (implement/adapt once)

Below is the desired facade. These methods are **pseudocode targets, not existing GJS or Motion APIs**. First map existing implementations; choose and document one consistent exported API; do not implement variations throughout the repository.

```js
const width = engine.signal(520);
const dockY = engine.signal(1040);
const dockRect = engine.derived(() => ({
  x: 300, y: dockY.get(), width: width.get(), height: 74,
}));

const bar = engine.createObject({
  id: 'dock-background',
  kind: 'surface',
  content: { type: 'st-widget' },
  style: { className: 'gnomex-bar', radius: 18, opacity: 0.9 },
  geometry: dockRect,
  motion: 'bar-spring',
  mesh: { controls: [4, 4], subdivisions: 1 },
});

width.set(680); // engine observes, solves, animates, applies — no manual handler
```

Required concepts and intended operations:
- `signal(value)` -> `{get(), set(value), subscribe(fn), dispose()}`.
- `derived(() => value)` -> readonly tracked value, automatic invalidation.
- `transaction(() => updates)` -> atomic batch, one coherent commit.
- `createObject(descriptor)` -> stable visual object handle.
- `createAnchor({id, geometry})` -> lightweight target node/slot geometry.
- `bind(object, {geometry: anchor.worldRect, motion, deform, ...})` -> persistent live relationship.
- `animate(object, {target, preset, ...})` -> optional one-shot transition, returning cancellable handle/completion notification.
- `setValue(signal, value)` or `.set()` -> retargets without forced restart.
- `destroy(object)` / `dispose()` -> removes bindings, sources, actor effects, listeners and buffers safely.
- `registerPreset(name, descriptor)` -> shared animation/deformation specification.
- `registerContentAdapter(kind, implementation)` -> one controlled extension point for GNOME sources.
- `getWorldRect(object)` / `getWorldVertices(object)` -> WORLD-space presentation data (including offscreen).

Avoid creating multiple aliases for the same operation. Include working examples and exact signatures in `engine/API.md` after the audit; maintain this as the authoritative implemented API.

## 6. Live dock slots; constraints; layout

The dock feature owns slot ORDER and insertion policy. Slots themselves must be scene anchors created through the engine. A new slot starts a layout transaction. Neighbor slots and targets reposition through the same solver.

Example target design:

```js
const slot = dock.insertSlot({ item: windowObject, side: 'right' });
engine.bind(windowObject, {
  geometry: slot.worldRect, // REFERENCE, not coordinates captured now
  motion: 'damped-spring',
  deform: 'genie',
  clearance: dock.safeRegion,
  settle: { mode: 'rigid', epsilonPx: 0.5 },
});
```

Rules:
- Evaluate slot layout first, live anchors second, constraints third, dynamics fourth, then render ALL dependent objects in one scene commit.
- A slot can move due to pointer magnification, another minimization, autohide, collection expansion, or manual drag DURING a window animation. The window MUST track the moving target without jump, restart, or different final destination.
- Layout solver is deterministic and independent of animation classes.
- Constraint dependencies may not have accidental cycles. Explicit feedback systems, if ever required, need bounded iterative solving and tests.
- Clearance/obstacle avoidance is a path constraint. If the window intersects the dock initially, it may first shift clear of it INSIDE the same movement and deformation, without a separately timed one-off animation.
- Collections use the same object/anchor/layout framework as ordinary slots; no isolated collection tween code.
- Once docked, a window follows slot changes via rigid transforms; mesh elasticity is disabled until explicitly activated for a new motion.

## 7. Motion solver and interruption semantics

One central scheduler and one motion backend provide standard motion behavior:
- Spring with stiffness, damping, mass, initial velocity, bounded `dt`, settle thresholds; overdamped/critically damped options.
- Time-based ease, interpolation, and optional exact-duration keyframes.
- Declarative reusable presets (genie, spring, rigid, wobble, fold, collection expansion), not per-feature loops.
- Changing the target preserves current geometry and velocity unless an explicit `teleport`/hard-reset operation is requested.
- Mid-flight restore reverses/retargets the current presentation. Repeated minimize/restore must not flash, snap, or create ghost actors.
- Distinguish approximate `settleTimeMs` for a physical spring from exact `durationMs` for time-based motion. Avoid ambiguous duration units.
- Settled motion leaves zero active physics/timers while maintaining reactive bindings. On new target movement, rigid or spring response activates according to the binding policy.
- Animated state advances on compositor-driven frames; no busy loops or timer polling.

The engine is asynchronous FROM THE CALLER'S VIEW (commands return immediately and progress over frames); that does NOT mean a worker thread, a separate daemon, promises that block GNOME Shell, or a second event loop.

## 8. 4×4 mesh and cross-resolution vertex mapping

Default deformable objects have **4 columns × 4 rows = 16 ADDRESSABLE CONTROL VERTICES**; alternative control lattices such as 2×2, 3×4 or larger are permitted.

- `controlGrid[c,r]` is a stable addressable vertex with world position/target/velocity and normalized rest UV. Public vertices are world-space; internal solver coordinates may be local.
- Rendering subdivision is independent of simulation lattice resolution. Use interpolated samples between controls; don't simulate every tessellated render vertex.
- A 4×4 lattice has 3×3 control intervals. If subdivision is `s` segments per interval, the resulting regular render mesh has `(3*s + 1)^2` vertices and `2*(3*s)^2` triangles, prior to any optimization.
- When mapping 2×2 -> 4×4, adapt via interpolation of the lower-resolution deformation field in normalized UV coordinates, preserving corners and affine mappings. Prefer a tested bilinear baseline, then optional higher-order smooth interpolation. Never make up missing vertices or silently discard control points.
- Resampling is centralized in `MeshEngine`; animation presets may choose a documented mapping policy. No individual animation implements its own 2x2-to-4x4 code.
- Prevent severe foldovers, invalid widths/heights, NaNs, and extreme deformation from destabilizing the compositor.
- Only enable deforming shaders/effects when needed; settled rigid actors use low-cost transforms.
- Prototype GNOME-specific deformation with documented `Clutter.DeformEffect` only after confirming what the installed version exposes to GJS; offscreen rendering and CPU/GPU costs must be measured.

## 9. Animation presets are DATA, not new engines

Keep shared presets under `engine/animations/`. A preset provides solver params, deformation parameters, target interpretation, collision policies, and completion policy. No timers, actor references, imports of dock feature modules, event listeners or side effects in the preset.

```js
export const geniePreset = {
  motion: {
    solver: 'spring', stiffness: 280, damping: 34, mass: 1,
    settleTimeMs: 400, preserveVelocity: true,
  },
  deformation: {
    model: 'guided-genie', controls: [4, 4], subdivisions: 6,
    strength: 1, terminalMode: 'rigid',
  },
  target: { kind: 'live-anchor', retarget: 'continuous' },
  completion: { positionEpsilonPx: 0.5, velocityEpsilonPxPerSec: 2 },
};
```

The sample is a DESIRED ENGINE SCHEMA; reconcile it with existing code once and document the chosen schema, do not randomly reimplement this literal object in every feature.

## 10. One frame transaction and low-power policy

One coordinator owns frame updates, ideally backed by a GNOME `Clutter.Timeline` or another verified frame-clock-linked scheduling mechanism suitable for the target GNOME versions. Never create one timeline per icon as a design default.

Frame pipeline:
1. Collect input/events and mark invalidated reactive values.
2. Recompute derived values and dock layout in dependency order.
3. Resolve live anchor references and constraints.
4. Advance active motion/16-point physics (bounded time step).
5. Update deformation / renderer data only for dirty objects.
6. Apply all output to GNOME actors in one coherent frame transaction.
7. Sleep when all animation and layout changes settle.

Rules:
- No `setInterval`, ad hoc `GLib.timeout_add`, or unrelated `actor.ease()` for VISUAL MOTION outside engine. Timeouts for non-animation functions are allowed if documented.
- Pointer hover uses rigid transform/scale unless an animation explicitly requests deformation.
- No permanent 60 FPS work when idle. A live window content repaint should not automatically trigger physics calculations for all icons.
- Cache reusable geometry/materials judiciously; minimize offscreen passes, JS allocations per frame, texture duplication and GL resource churn.
- Add debug counters for active animated objects, scene invalidations, engine-frame CPU time, dropped/slow frames, and live-source updates. Compare idle CPU before/after migration.
- Battery mode must alter presentation costs without silently breaking geometry semantics.

## 11. Motion third-party library integration

Motion (`motion.dev`) is a REFERENCE and an OPTIONAL MATH PROVIDER, not a dependency to force in at all costs.

- Investigate `spring()` generator, pure numerical interpolation/easing, and reactive-value concepts; test with the EXACT installed GJS runtime.
- Do not import browser DOM, `window`, `document`, Web Animations API, `requestAnimationFrame` scheduler, CSS renderer or browser-only packages into GNOME Shell.
- Motion's low-level `spring({keyframes:[start,end]}).next(elapsedMs)` samples a FIXED-endpoint spring; it alone does NOT provide continuously moving targets with velocity continuity. Our engine must own dynamic targets and velocity state.
- Third-party math lives behind ONE `engine/motion/solverAdapter.js` (or documented equivalent). Only the engine frame clock advances it. Never maintain a separate Motion animation scheduler or DOM renderer.
- Before shipping any dependency: verify environment compatibility, bundle size, source licensing, version/pinning, GJS module format, determinism, cold-start and steady-state benchmarks. If unsuitable, implement one tested minimal spring solver INSIDE `engine/motion/` — never scattered replacements.
- Avoid vendoring/copying entire libraries or modifying licenses without a documented need.

References to review when evaluating implementation: https://motion.dev/docs/spring , https://motion.dev/docs/spring-value , https://motion.dev/docs/motion-value , https://motion.dev/docs/frame .

## 12. Appearance / CSS description

Product code may supply a declarative `style` object, symbolic theme class or stylesheet selector. The adapter converts supported properties into St widget styles, GNOME Shell stylesheet rules or appropriate Clutter actor visual properties.

- Browser CSS is NOT the native GJS rendering API; do not assume DOM `element.style`, `CSSStyleSheet`, browser CSS variables or arbitrary CSS properties exist in Shell.
- Styling can react to signals (width, radius, opacity, blur preference), but those values remain engine-owned when they affect presentation.
- Application-owned `St.Widget` styling and compositor-owned window content go through separate adapters but share the SAME high-level object/geometry/motion contract.
- Do not introduce separate timers for shadows, blur, background widths or hover effects.

## 13. GNOME integration and safety

- Discover the repository's GNOME targets (`metadata.json`), shell version, current APIs and existing extension hooks before editing.
- `Meta`, `Clutter`, `St`, `Shell` and relevant GNOME imports are permitted ONLY in integration/adapters, application entrypoint, and narrow input/lifecycle modules; no GI calls in pure solver/math modules.
- Prefer documented public APIs; if GNOME Shell private internals must be overridden, isolate and version-gate them, preserve originals, and restore them in `disable()`.
- Handle Wayland window lifecycle, mapped/unmapped, minimize/unminimize, animations, focus, alt-tab/overview interactions and compositor clone/source lifetime carefully.
- `Clutter.Clone` may show the source actor's content, but does not guarantee a genuinely minimized Wayland app continues producing frames. No fake claim or assumed universal trick to force clients to render.
- No native memory access hacks, patched Mutter source, private custom DBus service, or new always-on external process without explicit architectural approval.
- Never corrupt or permanently hide windows if extension is disabled/crashes. Provide a recovery path and diagnostics.
- `disable()` must disconnect signals, cancel engine timelines, remove actors/effects, undo overrides, and restore GNOME UI/window state.

## 14. No forbidden feature-local mechanisms

Outside `engine/`, these are ARCHITECTURE VIOLATIONS when used for visual animation/geometry:
- `actor.ease(...)`, per-feature `Clutter.Timeline` / `Clutter.PropertyTransition` / `GLib.timeout_add` frame loops.
- Direct actor `set_position`, `set_size`, scale, translation, opacity or effect updates to animate/reposition something.
- Independent spring integrators, `requestAnimationFrame`/browser animation code, custom tweens, easing math, or hand-built vertex interpolation.
- Caching a target `x,y` at animation start as the sole destination when the target object may move.
- Creating screenshot/thumbnail handoffs to hide inability to share content during window animation.
- New modules named `*AnimationController*`, `*TweenManager*`, `*SlotMotion*`, or equivalents that reproduce engine responsibilities in feature code.

Allow static adapter initialization or GNOME layout reads when strictly required, but put any resulting visual state under engine ownership. Avoid overly broad mechanical bans that would stop normal input, accessibility or nonvisual operations. Every exception must state the reason in a comment and an architecture audit note.

## 15. Existing project migration: NO REWRITE BLINDLY

You are adapting the existing GnomeX Dock repository. The existing codebase is the truth about current functionality; the rule is the TARGET architecture.

MANDATORY PHASES:
1. INVENTORY: Read files, metadata, current interfaces, all animations/geometry writers, window lifecycle handlers, styles, DnD, preferences, existing tests. Document current working behavior and version assumptions.
2. ARCHITECTURE MAP: Catalog duplicates and classify each mechanism as feature policy, engine core, GNOME adapter, or dead code. Identify implementation/test gaps and unsafe hacks.
3. BASELINE: Capture build/lint/test results, GNOME enable/disable safety, and a manual behavioral checklist. Make a git checkpoint/branch when possible; do not discard user changes.
4. CONTRACT: Implement/freeze the minimal engine facade and `engine/API.md` from the repository's reusable pieces. Stabilize signals/derived/layout/frame scheduler before migrating animations.
5. MIGRATE VERTICALLY: Convert ONE complete slice (recommended dock background width + a slot movement). Verify its reactive live target path end-to-end. Next icon hover/reflow, slot insertion, window minimize/restore, collection, DnD, autohide, themes.
6. DELETE DUPLICATES: Remove old pathways only when the replacement passes parity tests. No two simultaneously active animation systems for the same object.
7. ENFORCE: Add automated architecture guard, engine unit tests and GNOME smoke tests; document deliberate exceptions.
8. REPORT: List migrated modules, what remains, verified behavior, known compositor limitations, performance deltas, and any changed assumptions.

Never replace the entire project with a skeleton, remove complex behavior just to make tests pass, invent APIs without implementing them, or claim success based only on lint passing. When the codebase differs from this specification, adapt in small audited steps rather than silently imposing a fictional architecture.

## 16. Required automated tests and acceptance criteria

Pure engine tests (can run in Node or GJS when available; GNOME Shell integration must still be tested in the real environment):
- Reactive dependency propagation: changing `barWidth` automatically and atomically updates background and slot layout.
- Derived graph updates once per batch; cycles rejected; subscriptions cleaned on object destroy.
- World-space correctness across monitors, fractional scale, negative/offscreen dock positions, workspaces treated separately.
- Live-target interruption: change slot destination every frame; object remains continuous in geometry AND velocity and reaches the latest target.
- Insert/reorder slot while window is traveling; no old-target landing or jump.
- Minimize->restore->minimize during motion; no duplicate actors, abrupt resets or stuck states.
- Collision/clearance path for windows overlapping the dock.
- 2x2->4x4 mapping preserves corners, affine transforms and smooth boundaries; independent render subdivision does not change physics state.
- Rigid-on-settle behavior during pointer magnification; no unwanted wobble.
- Same high-level transition interface works with IconSource and LiveWindowSource.
- Teardown/re-enable restores window visibility/hooks and has no timers/listeners/effects left behind.
- Idle performance: no running frame pump when motion is settled; benchmark weaker machines and battery behavior.

Integration tests must cover at least GNOME supported by project's current `metadata.json`, and representative GTK, Qt and browser Wayland windows. Real live updates while minimized are a FEATURE TO PROVE, not a claim to assume.

Add a static `scripts/check-architecture` guard: identify direct animation APIs outside whitelisted engine adapter modules, duplicate engine implementations, unwanted browser imports, and mismatched public API imports. Fail CI on violations, with documented justified exceptions. Architecture rules are instructions; tests/guards are actual enforcement.

## 17. Agent workflow and quality gate

BEFORE ANY CHANGE:
- Read `engine/API.md` if it exists, current architecture docs and all relevant call sites.
- Search the full repo for existing functionality to reuse.
- State the exact ownership boundary: what is high-level intent vs. engine mechanism vs. GNOME adapter.
- Propose a compact migration/change plan with target files, tests, compatibility risks.

WHILE CHANGING:
- Use one canonical public API, no private engine imports from feature code.
- Keep changes incremental and behavior-preserving; run targeted tests.
- If a missing capability is found, write `ENGINE API GAP: <needed behavior>; existing implementations searched; proposed one engine-level extension; tests` and fix it centrally.
- Keep the project runnable after each completed migration slice when feasible.

AFTER CHANGING:
- Run lint/build/tests and relevant GNOME smoke tests possible in this environment.
- Confirm no new secondary scheduler, direct feature-level actor animation or hardcoded target geometry.
- Explain what was actually tested versus what requires a live GNOME Wayland session.
- Update `engine/API.md`, `docs/ARCHITECTURE.md` and the migration checklist as appropriate.

**Final standard: a feature should be describable declaratively in high-level dock code. If it needs feature-specific interpolation or GNOME actor animation, the engine boundary has been violated.**
