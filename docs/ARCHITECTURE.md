# GnomeX Dock architecture

GnomeX Dock is one GNOME Shell extension (`gnomex-dock@gnomex`, Shell 51). The running product is `extension.js` plus `src/`. `dash2dock-physics/` is a separate extension prototype. `reference/dash2dock-motion/` is reference material. Neither is imported by the live dock.

## Entry point and folders

There is no `main()`. GNOME Shell imports `extension.js` and calls `enable()` and `disable()`. `enable()` creates one `DockManager` (`src/dockManager.js`), which creates one `Dock` per monitor and the shell and session-bus subsystems. `prefs.js` is a separate GTK process.

`src/` folders follow that ownership. A class lives one folder below its owner (`DockInput` in `src/dock/input/`, owned by `Dock` in `src/dock/`), and a file used by two branches sits in their common parent (`items.js`, `powerProfile.js`, `animationLibrary.js` in `src/`). A file may import from its own folder, a parent folder, or a folder below it, never from a sibling branch. `engine/` is Fluidity, the scene and motion framework, and it sits next to `src/` as a library: anything may import its facade, and it imports nothing from `src/`. `scripts/check-architecture.mjs` enforces both rules.

| Folder | Contents |
|--------|----------|
| `src/` | `DockManager`, settings, item model, shared helpers |
| `src/shell/` | GNOME Shell integration: overview, app spread, isolation, hotkeys, `MethodInjections` |
| `src/services/` | Session-bus listeners: Unity badges, notifications, trash and mounts |
| `src/dock/` | `Dock`, icon actors, magnifier, debug overlay |
| `src/dock/input/` | `DockInput` and what it opens: actions, launch feedback, menus, stacks, previews |
| `src/dock/drag/` | `DockDrag` and the drag-and-drop helpers |
| `src/dock/visibility/` | `VisibilityController`, intellihide, edge reveal, DING margins |
| `src/dock/windows/` | `DockedWindowManager`, `WindowProxy`, restore planning |

## Modules

One `Dock` per monitor. `src/dock/dock.js` owns the actor tree, the scene and frame clock, `_onFrame`, and `applyScene` (the only per-frame actor writer, through `engine/adapters/`). Its helpers never run their own frame loop; `Dock` calls them in a fixed order.

| File | Owns | Called from |
|------|------|-------------|
| `src/dock/drag/dockDrag.js` | Drag gap, drop delegates, drop flight (an engine object bound to the slot's live rect) | `tick()` in `_onFrame`, `applyFlight()` in `applyScene` |
| `src/dock/input/dockInput.js` | Slot hit actors, click/scroll actions, item menu, stack popup, previews, tooltip | event handlers; `placeTooltip()` in `applyScene` |
| `src/dock/input/launchFeedback.js` | When a launch bounce ends (window appeared, or 8 s cap); the bounce is an engine slot motion | `DockInput.activate` |
| `src/dock/dockItems.js` | Slot keys, visible-item filter, icon/name, badges, running-window watches | `Dock._rebuildItems` |
| `src/dock/dockDebug.js` | Debug-mode FPS readout and spline overlay | `_onFrame` |
| `src/dock/visibility/visibility.js` | Show/hide state machine (autohide, intellihide, manual hide, overview) | `Dock`, settings, overview signals |
| `src/dock/visibility/intellihide.js` / `intellihideRules.js` | Window tracking and debounced overlap; the pure mode table | `VisibilityController` |
| `src/dock/visibility/edgeReveal.js` | Pressure barrier and pointer dwell at the bottom edge | `VisibilityController` (`arm`/`disarm`/`reconfigure`) |
| `src/dock/visibility/dingMargins.js` | Reserving the dock height in Desktop Icons NG | `VisibilityController` |

Helpers read the dock through its public getters (`config`, `extension`, `itemActors`, `layout`, `scene`, `drag`, `captureActor`) and methods (`applyScene`, `positionDock`, `syncPointerTarget`, `setMagnifyHover`, `setMagnifyPaused`, `setClockHold`, `interestingWindows`, `activateItemAt`). Nothing outside `dock.js` touches `Dock` fields that start with `_`.

Teardown order in `Dock.destroy()` matters: unsubscribe from the model first (docked-window teardown edits the model), then helpers, visibility, docked windows, magnifier, signal handlers, and only then the actors.

## Scene

One scene per dock. World coordinates are GNOME stage logical pixels. They may be negative and may lie off the monitor. Workspace filtering stays in `src/shell/isolation.js` and does not move those rectangles.

```text
Scene
├── background          rigid 4×4 surface
├── magnify-envelope    critical spring, 0..1
├── dock-slide          ease-out quad, autohide offset
└── IconSlot            one class for every item, in src/dock/layout/slot.js
    ├── main            full slot rectangle
    └── corner          alignment, scale, visibility from the slot
```

`src/` decides which items exist, click behavior, and when a window should minimize. It does not measure icon allocations to place a window. `slotRectForKey` returns the slot's world rectangle, or null when that slot is not in the scene.

A child rectangle is derived from its parent's presentation. Sliding the dock adds the same offset to every slot, so a hidden dock still reports the offscreen position.

## Frame

`engine/adapters/frameClock.js` is the only timeline. Each frame:

1. The magnifier publishes the pointer, effect width, and peak scale.
2. `scene.step` integrates the envelope, the autohide ease, and genie progress.
3. Derived slot rectangles update from that step.
4. Adapters write the dock allocation, slide, background stretch, slot scale, and corner icon.

When nothing is hovered, held, or integrating, the clock stops. `needsFrame` is false and `step` does no work.

Magnification changes slot rectangles. Main and corner containers copy those rectangles. A window that has settled with `settle.mode: 'rigid'` stays rigid while the pointer moves.

## Window flight

Genie progress is a linear scalar on the same clock (`1000 / genieDuration` units per second). Reversing the target continues from the current value. The lamp mesh is `lampVertex` in `src/dock/windows/deform.js`. `WindowProxy` reads the thumbnail rectangle from the live slot each sync. A missing slot does not invent a dock position; the vertex stays on the window box.

The clone is still a `Clutter.Clone` of `Meta.WindowActor`. It shows whatever the compositor last submitted. It does not make a minimized Wayland client keep drawing. That limit stays in the window adapter. `animations/*.anim` is the formula for a bend. The CPU mesh evaluates it on the sample grid. The GPU shader runs that same formula once per pixel of a single rectangle. `genie-renderer` chooses which runs. `auto` uses the GPU shader.

`DockManager` identifies normal, taskbar-visible Steam client windows on
XWayland by WM class, not title. Only for these sources, `DockedWindowManager`
asks the GNOME adapter to hold the pre-minimize buffer through the outward
flight, parked thumbnail and return. This prevents a white replacement frame
without swapping the clone or re-minimizing Steam. The preview is deliberately
static until restore. Focus requests a compositor redraw, not a client restart.

## Pinned app folder presentations

`DockInput` reads the native `FolderView` in display order. Preview and opening
style are independent. The default is GNOME's grid and dialog. `FolderPreview`
can layer up to four peak-resolution textures inside the same `FolderIcon`,
so the drag clone and native dialog still use that tile.

`FolderStack` is the optional straight or curved launcher, not a native dialog
or a Blur my Shell surface. It moves the preview actors into a modal layer
and returns them on close. `folderStack/layout.js` derives each page from the
live slot and a reversible Fluidity scalar. Magnification pauses while choosing;
`Dock.applyScene` commits the rows and no extra clock runs.

`DockDrag` handles both Shell drag delegates and pointer events from a
`FolderStack` that already holds a modal grab. A `StackRow` lends its glyph
and live anchor to the same `scene.apply` / `scene.snap` flight as a dock
icon. `FolderTargets` samples dwell on the dock clock. A hovered folder opens
as a temporary, non-modal insertion stack; its pager accepts pointer dwell
even while Shell owns keyboard input. Rows take priority over the dock band.
The destination is a live row or slot, not the release coordinates.

Gaps and reordering are previews. Escape or an outside release restores the
source without writing settings. `ItemModel.reorderAppFolder` saves a local
move; `moveFolderApp` stages the affected native folder edits and reconciles
pins and favorites on release. Filtered IDs and category rules survive.
Extracted category apps are excluded until returned, and only genuinely empty
static folders are deleted. Unpin or disable disposes the pages and releases
the grab. Shell's native folder dialog keeps its own interactions.

## Still outside the scene

- The older file stack fan and fallback (`src/dock/input/stack.js`) still call `actor.ease`.
- Preview popovers size their own thumbnail bin.
- The icon widget's rest size is still set so `St.BoxLayout` can allocate it. The magnified pose is the slot adapter's scale and translation, using the same bottom-center pivot as before.
- `dash2dock-physics` remains a 5×5 prototype and is not imported.

## Private GNOME Shell API

`src/shell/launcherFolders.js` connects a pinned `app-folder:<id>` to Shell's
`FolderIcon`, `FolderView` and `AppFolderDialog`. Each monitor needs its own
native tile for the same settings path. Shell destroys the original grid actor
after a drop. Filtering `AppDisplay._loadApps` **after** membership resolution
keeps both the tile and its members out of the drawer without deleting the
folder or changing favorites. The last slot's removal restores the grid entry.

The grid's returned items and its `_folderIcons` registry serve different
purposes. Keep the native dock tiles in the registry until destruction so
Blur my Shell can discover their dialogs, apply its selected pipeline and
clean it up. GnomeX does not own any blur effects. When `BaseIcon` replaces
its preview, the dock requests subicon textures for peak magnification;
Shell still chooses membership, cell sizes, order and theme.

`controls.dash` exposes the real dock actor with `showAppsButton`, so other
extensions can observe actor signals. The layout manager keeps the hidden
stock dash. On Shell 51 a pre-created folder dialog can retain a `changed::name`
listener after its entry is destroyed; disconnect that listener on disposal
of the outgoing grid or dock dialog, not on ordinary close.

The native dialog lives in `Main.uiGroup` so it can open outside the overview.
Its `_source` is the slot hit actor: unlike an icon with a scaled parent, its
allocation already includes magnification. Shell owns the modal grab, zoom and
dismissal; the dock supplies the monitor and keeps the slot onscreen. This is
stock Shell UI, not an extension animation loop. If the private folder API is
unavailable the drawer is left untouched and the old stack popup is available.

Every method patch goes through `MethodInjections` in `src/shell/shellPatch.js`, which wraps GNOME's `InjectionManager`. It skips (and logs) a patch whose target method is missing on the running shell, and `restoreAll()` undoes everything in `disable()`. All names below were checked against GNOME Shell 51.

| Used | Where | Why there is no public API |
|------|-------|---------------------------|
| `Workspace` / `WorkspaceThumbnail` `._isOverviewWindow` (patched) | `appSpread.js` | Filter the overview to one app |
| `SearchController._shouldTriggerSearch` (≤ 50) / `._onTextChanged` (51) (patched) | `appSpread.js` | Keep typing from leaving the app spread |
| `ControlsManagerLayout.vfunc_allocate` (patched) | `overview.js` | Leave room for the dock in the overview |
| `AppDisplay._loadApps` (patched), `_folderIcons`, `_items`, `_redisplayWorkId`, `FolderView._redisplay`, `AppFolderDialog._source` | `launcherFolders.js` | Native folder pinning and zoom from a live slot |
| `Shell.App.prototype.activate` (patched) | `isolation.js` | Activate on this workspace/monitor when isolated |
| `Main.overview._overview.controls` | `overview.js` | Relayout after the dash is hidden |
| `Main.layoutManager._startingUp` | `overview.js` | Skip the startup overview animation |
| `Main.wm._workspaceSwitcherPopup` | `dockInput.js` | Reuse GNOME's own switcher popup on dock scroll |
| `PressureBarrier._reset()` / `._isTriggered` | `edgeReveal.js` | Re-arm the barrier for the next hide |
| `extensionManager.lookup(uuid).stateObj.DesktopIconsUsableArea` | `dingMargins.js` | DING's margin interface |

## Disable and recovery

`disable()` destroys the manager, then calls `releaseAllWindowUpdates()`, `clearAllWindowPresentations()`, and `restoreHiddenWindowActors()` (`engine/adapters/gnomeWindows.js`). These release only the adapter's own freezes and show only actors the dock hid, including after partial teardown.

## Verification

Unit tests run in Node or bun (`make test`). Headless GNOME Shell 51 runs (private D-Bus session, temporary settings and extension directory) cover enable/disable, minimize/restore, folders, and Steam white-frame holds. Not covered there: pointer magnification, physical Chromebook touch, and GPU genie output on real hardware. Those need a live session. `metadata.json` targets Shell 51 only. The public API is `engine/API.md`.
