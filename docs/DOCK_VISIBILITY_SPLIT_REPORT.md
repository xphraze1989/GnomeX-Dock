# Why `dock.js` and `visibility.js` Are Large, and How to Split Them

Reviewed: 2026-11-07. Line numbers refer to the files as of this date.

## Status — split done (2026-11-07)

The split below has been carried out. The current module map is in `docs/ARCHITECTURE.md` under "Modules".

| File | Lines | Was |
|------|------:|-----|
| `src/dock.js` | 826 | 1911 |
| `src/dockDrag.js` | 495 | drag gap, drop delegates, drop flight |
| `src/dockInput.js` | 374 | slot hits, clicks, scroll, menu, stack, previews, tooltip |
| `src/dockItems.js` | 260 | slot keys, visible items, icons, badges, running watches |
| `src/launchFeedback.js` | 117 | launch bounce end conditions |
| `src/dockDebug.js` | 91 | FPS readout, spline overlay |
| `src/visibility.js` | 333 | 1030 |
| `src/intellihide.js` + `intellihideRules.js` | 242 + 51 | overlap tracking; pure mode table (tested) |
| `src/edgeReveal.js` | 336 | pressure barrier, dwell, pointer watch |
| `src/dingMargins.js` | 51 | DING margins |

How it differs from the plan below:
- `_wiggle` became an engine slot motion (`dockLayout.startSlotWiggle`, `applySlotWiggle`) instead of a preset file.
- The frame order is kept: `DockDrag.tick()` runs where the drag and flight steps were, and `applyFlight()` / `placeTooltip()` run at their old points in `applyScene`.
- `magnifier.js`, `itemMenu.js` and `dockManager.js` now use public dock members (`layout`, `config`, `extension`, `applyScene`, `positionDock`, `setMagnifyHover`, `setMagnifyPaused`, `setClockHold`, `activateItemAt`).
- Bugs found while splitting, all present before the split:
  - Super+1…0 did nothing. It emitted a `clicked` signal that nothing listened to.
  - "Remove from Dock" removed by visible index, so it removed the wrong item when Show Apps was at the start or items were hidden.
  - The `genie-hardware-status` filter never matched, because the callback read the `Gio.Settings` object as the key. Every minimize/restore therefore reloaded settings and rebuilt every dock.
  - A destroyed dock kept its settings handler.
  - `destroy()` disconnected the capture actor's signals after destroying it, which produced GJS criticals on every disable and dock rebuild.
  - Enabling with a window already minimized wrote NaN clone transforms. The window-clone adapter now skips non-finite poses.
  - The debug FPS readout never received the raw frame delta.

| File | Lines | Classes | Methods | Tests |
|------|------:|---------|--------:|-------|
| `src/dock.js` | 1911 | `Dock` + `slotKeyForItem()` | ~95 | none |
| `src/visibility.js` | 1030 | `VisibilityController` + 3 helpers | ~40 | none |

Short answer: both files are large because each class does several unrelated jobs, not
because one job is complicated.

- `Dock` is the per-monitor dock. It also handles drag-and-drop, item population,
  click/scroll/menu input, launch feedback, running indicators, tooltips, the debug FPS readout,
  and the slot API that `src/dockedWindow.js` uses.
- `VisibilityController` contains four independent features behind one `update()`:
  the show/hide state machine, intellihide window-overlap detection, edge reveal
  (pressure barrier or pointer dwell), and Desktop Icons NG (DING) margin publishing.

Both can be split along seams that already exist in the code. `visibility.js` even has
section comments at those seams. No behaviour needs to change.

---

## 1. What `src/dock.js` consists of

| # | Responsibility | Lines | ≈ Size | Called from outside? |
|---|----------------|-------|-------:|----------------------|
| A | Imports, `slotKeyForItem()` | 1–78 | 80 | `slotKeyForItem` is exported |
| B | Constructor: builds the actor tree, chrome, capture band, subsystems, ~15 signal connections | 89–267 | 180 | — |
| C | Settings, theme, `destroy()` | 269–383 | 115 | `onSettingsChanged` (dockManager) |
| D | Scene and frame clock: `_initScene`, `_clockNeeded`, `ensureClock`, magnify hover/pause/hold, `_onFrame` | 390–486 | 95 | `ensureClock`, `nudgeDockedClones`, `_setMagnify*`, `_setClockHold` (magnifier, dockedWindow, dockManager) |
| E | Debug FPS readout and spline | 488–536 | 50 | `showDebugSpline` (dockedWindow) |
| F | Engine pass-throughs: `slideTo`, `cancelSlide`, `trackLinear`, `releaseLinear`, `slotFor`, `createSlot` | 538–581 | 45 | visibility, dockedWindow |
| G | Layout and apply: `_positionDock`, `_applyScene` | 583–645 | 65 | — |
| H | Launch bounce: watches a launching app until its window appears | 647–741 | 95 | — |
| I | Pointer: `pointerInside`, `_syncPointerTarget` | 743–758 | 15 | visibility, engine |
| J | Item list: `_visibleItems`, `_interestingWindows`, `_rebuildItems`, `_createItemActor` | 760–884 | 125 | — |
| K | Per-slot input: hit actor, click/press/scroll/hover, draggable | 886–952 | 65 | — |
| L | **Drag-and-drop**: drop delegates, drag gap, spacer, drop flight, `acceptDrop`, `setDropHighlight`, `indexAtLocalX` | 954–1301, 1783–1846 | **410** | `acceptDrop` (dnd.js) |
| M | Running-app/window watching and indicators | 1303–1398, 1718–1743 | 120 | — |
| N | Icon population and badges, `_wiggle` | 1400–1498 | 100 | — |
| O | Actions: click, icon scroll, dock scroll / workspace switch, show-apps | 1500–1646 | 145 | — |
| P | Popups: previews, context menu, stack, tooltip | 1648–1765 | 120 | — |
| Q | Hotkey overlay | 1767–1778 | 12 | `showHotkeyOverlay` (dockManager) |
| R | Window-slot API for minimize/restore: `ensureSlotForWindow`, `slotRectForKey`, `setSlotState`, `clearSlot`, … | 1848–1910 | 65 | dockedWindow |

About 216 lines are comments or blank, and there are 27 `try/catch` blocks.

### Findings in `dock.js`

- **Drag-and-drop is the largest single block (about 410 lines, 21% of the file).** It is
  spread over two places (L) and owns its own state (`_drag`, `_dragSpacer`, `_flight`, `_reflow`).
- **Several files reach into `Dock` internals.** `magnifier.js` uses `_dockLayout`,
  `_setMagnifyHover`, `_setMagnifyPaused`, and `_setClockHold`. `itemMenu.js` and
  `dockManager.js` use `_cfg` and `_itemActors`. That means the "private" API is
  already shared across files, and a split must turn it into a named interface rather than add more of it.
- **Dead code:**
  - `indexAtLocalX()` has no callers.
  - `thumbRectFor()` has no callers.
  - `_dropHighlight` is written but never read.
- **Engine-contract violation:** `_wiggle()` (N) is a 50 ms `GLib.timeout_add` animation.
  It belongs in `engine/animations/` as a preset, and is also a timer leak (see
  `docs/GNOME_GUIDELINES_REVIEW.md`).
- **Several modules handle the same events.**
  - `monitors-changed` is handled by `DockManager` (which recreates the docks), by `Dock` (repositions), and by `VisibilityController`.
  - `window-created` is handled in `DockManager`, `Dock` (twice: running watch and launch bounce), and `VisibilityController`.
  - This is not wrong, but it shows that `Dock` does window tracking that a shared tracker could own.

## 2. What `src/visibility.js` consists of

| # | Responsibility | Lines | ≈ Size |
|---|----------------|-------|-------:|
| A | `watchPointer()`: cursor-tracker or polling helper | 12–73 | 62 |
| B | Constants, ignore lists, `rectsOverlap()`, `supportsPressureBarriers()` | 75–124 | 50 |
| C | Constructor: 12 signal connections, initial sync | 126–221 | 95 |
| D | Public API: `state`, `requestShow`, `setIgnoreHover`, **`update()`** (the policy decision) | 223–314 | 92 |
| E | `destroy()` | 316–369 | 54 |
| F | **State machine**: hover, `_show`, `_hide`, `_animateIn/Out` (delegate to `dock.slideTo`) | 371–485 | 115 |
| G | **Intellihide**: static box, debounced overlap check, four filter modes, per-window signals | 487–694 | 208 |
| H | **Edge reveal**: pressure barrier, `Meta.Barrier`, dwell pointer watch and timeout | 696–939 | 244 |
| I | **DING margins**: find Desktop Icons NG and publish bottom margin | 941–1004 | 64 |
| J | Helpers `_connect`, `_clearTimeout` | 1006–1029 | 24 |

About 174 lines are comments or blank, and there are 43 `try/catch` blocks.

### Findings in `visibility.js`

- **About 25% is defensive boilerplate.**
  - This 6-line block is copied 11 times (about 65 lines):

    ```js
    let cfg; try { cfg = this._getCfg() ?? {}; } catch { cfg = {}; }
    ```

  - Most of the 43 `try { … } catch { // ignore }` blocks wrap calls that cannot throw in supported shells.
  - One `_cfg()` helper and fewer catches would remove roughly 150–200 lines without any split.
- **The four features only meet in `update()`.** Intellihide produces one boolean (`_overlap`).
  Edge reveal produces one action (`_show()`). DING margins only read the dock height.
  The coupling is narrow, which makes the split low-risk.
- **Dead code:**
  - `_hideTimeoutId` is cleared but never set.
  - `src/dockManager.js` imports `VisibilityController` but never uses it.
- **Untested:** `_filterInteresting()` (the intellihide modes) and the `update()` decision table
  are pure logic that is easy to test, but neither has tests. Splitting would make them testable in Node,
  like `appActions.js` already is.
- **Private Shell APIs** are used here: `_pressureBarrier._reset()`, `_isTriggered`, and `Main.extensionManager.lookup(...).stateObj`.
  After a split they would sit in one small file, which is easier to version-gate.

---

## 3. Can they be split? Yes. Proposed layout

The repo already has a working pattern: a small class built with `{dock, getSettings}` that
owns its own state and has a `destroy()`. `Magnifier`, `DockedWindowManager`, and
`VisibilityController` all work this way. Use the same pattern, not prototype mixins:
`Object.assign(Dock.prototype, …)` would hide where methods come from.

### 3.1 `src/dock.js` → five files

| New file | Takes over | ≈ Lines | Interface it needs from `Dock` |
|----------|------------|--------:|--------------------------------|
| `src/dock.js` (kept) | A–G, I, Q, R: actor tree, lifecycle, settings/theme, scene + clock, `_positionDock`, `_applyScene`, public slot API | ~650 | — |
| `src/dockDrag.js` → `DockDragController` | L: drag gap, spacer, external drags, drop flight, `acceptDrop` | ~400 | `itemActors`, `model`, `dockLayout`, `scene`, `positionDock()`, `applyScene()`, `ensureClock()`, `setReflow()` |
| `src/dockItems.js` → `DockItemPresenter` | J, M, N: visible-item filtering, rebuild, icon population, badges, running watch and indicators | ~330 | `iconBox`, `model`, `cfg`, `dockedWindows`, `positionDock()` |
| `src/dockInput.js` → `DockInput` | K, O, P: hit actors, click/scroll decisions, workspace scroll, menus, stacks, previews, tooltips | ~350 | `itemActors`, `dockLayout`, `visibility`, `actionRunner`, `uiGroup` |
| `src/launchFeedback.js` → `LaunchBounceWatcher` | H: watch an app until its window appears, then stop the slot bounce | ~95 | `dockLayout.startSlotBounce/stopSlotBounce`, `ensureClock()` |

The debug FPS readout (E, about 50 lines) moves next to the overlay, either into
`src/debugStats.js` or into a caller of `engine/adapters/debugOverlay.js`.

`_wiggle()` is deleted and replaced by an engine preset. It must not move into a new file
unchanged, because that would only relocate an architecture violation.

Shared state that must become explicit:

- `_drag` and `_flight` are read by `_clockNeeded()`, `_onFrame()`, `_layoutEntries()`,
  `_applyScene()`, and `pointerInside()`. `DockDragController` should expose `active`,
  `draggedActor`, `layoutEntries(visible)`, `tick()`, and `needsFrame` instead of the raw objects.
- `_interestingWindows(app)` is used by items, input, and running indicators.
  Keep it on `Dock`, or move it to `appActions.js` next to `filterInterestingWindows`.
- Replace the private uses by `magnifier.js`, `itemMenu.js`, and `dockManager.js`
  (`_dockLayout`, `_setMagnify*`, `_setClockHold`, `_cfg`, `_itemActors`) with public
  getters and methods in the same change.

### 3.2 `src/visibility.js` → four files

| New file | Takes over | ≈ Lines | Contract with the controller |
|----------|------------|--------:|------------------------------|
| `src/visibility.js` (kept) | B (constants), C–F, J: state machine, `update()`, `requestShow` | ~300 (~250 after the cfg helper) | — |
| `src/intellihide.js` → `IntellihideMonitor` | G + `IGNORE_APPS`, `HANDLED_WINDOW_TYPES`, `rectsOverlap` | ~220 | `new IntellihideMonitor({monitorIndex, getDockBox, getCfg, onOverlapChanged})` |
| `src/edgeReveal.js` → `EdgeReveal` | A, H, `supportsPressureBarriers` | ~280 | `new EdgeReveal({monitorIndex, getCfg, isDockHovered, onReveal})` with `arm()` when hidden and `disarm()` when shown |
| `src/dingMargins.js` | I | ~60 | `setDingMargins(uuid, monitorIndex, height \| null)` |

The mode decision inside `_filterInteresting()` should become a pure function
(`windowCountsForIntellihide(mode, facts)`) so it can be tested in Node with plain objects.
This follows the existing `decideAction()` pattern in `appActions.js`.

### 3.3 Estimated result

| File | Before | After |
|------|-------:|------:|
| `src/dock.js` | 1911 | ~650 |
| `src/visibility.js` | 1030 | ~250–300 |
| Largest new file | — | ~400 (`dockDrag.js`) |

The total line count drops a little, mainly from removing dead code, `_wiggle`, and the
duplicated cfg blocks. No new abstractions are added.

---

## 4. Suggested order (each step leaves the extension runnable)

1. **Clean up first, no moves.** Remove the dead code (`indexAtLocalX`, `thumbRectFor`,
   `_dropHighlight`, `_hideTimeoutId`, the unused import). Add a `_cfg()` helper in
   `visibility.js`. Fix the untracked timeouts. This step makes the following diffs much smaller.
2. **`src/dingMargins.js` and `src/launchFeedback.js`.** These are the smallest and most
   isolated pieces, and they show that the helper pattern works.
3. **`src/intellihide.js`.** Add Node tests for the extracted mode function.
4. **`src/edgeReveal.js`.** This needs a live check of pressure and dwell reveal on Wayland.
5. **`src/dockDrag.js`.** This is the largest move. First make the private uses by other files public.
6. **`src/dockItems.js`, then `src/dockInput.js`.**
7. Update the module table in `README.md` and `docs/ARCHITECTURE.md`.

## 5. Risks

- **Ordering inside `_onFrame()` and `_applyScene()` must not change.** Drag gap, flight tick,
  reflow settle, magnifier sample, scene step, apply. The engine contract requires one
  coherent frame. The helpers expose `tick()` or `needsFrame`, and `Dock` calls them in the
  current order. The helpers must not get their own frame callbacks or timers.
- **Teardown order:** `Dock.destroy()` currently ends the flight and the drag before it destroys
  the scene. Each helper's `destroy()` must be called at the same point.
- **Tests:** neither file has tests today, so a regression in a moved piece would go unnoticed.
  Steps 3 and 4 add tests. Drag-and-drop, menus, and reveal still need a manual check in a real GNOME
  Wayland session after each step.
