# GnomeX Dock

A modern macOS-inspired dock for GNOME Shell 47–51 with:

- **Pointer-tracked magnification** — raised-cosine (Hann) curve, no max-zoom dead zone, eased enter/leave only
- **Magic-lamp minimize** — one `WindowProxy` object from flight through docked state to restore
- **Autohide / intellihide** — pressure barrier or dwell reveal, four intellihide modes
- **Multi-monitor** — one dock per monitor, preferred connector
- **Overview integration** — replaces the stock overview dash; show-apps opens the app grid
- **Click / scroll actions** — focus, minimize, cycle, previews, app spread, quit
- **Window previews & app spread** — thumbnail popup; overview filtered to one app
- **Workspace / monitor isolation**
- **Trash & mounts** — trash and mounted volumes as dock items
- **Unity badges & hotkeys** — LauncherEntry counters/progress; Super+1–0
- **App folders** — drag a folder from Show Apps to pin it. In **Preferences → Folders**, choose GNOME's 2×2 preview or a fading stack, then open as a native folder or a straight or curved stack with app names. Right-click → Remove from Dock to return it to Show Apps.
- **Move apps** — drag from a straight or curved stack into a dock gap to pin an app, or onto another app to group them. Drop on a folder to append, or hold over it until it opens and choose a row. You can also drag a dock app directly into an open stack. Escape or dropping outside the dock and stacks cancels.
- **Reorder a stack** — drag an app to a new position or use Ctrl+↑/↓ on the focused app. Scroll or use Page Up/Down to turn pages. When dragging into a folder, hold over the page indicator to turn the page. The bottom app is the front of the folded stack.
- **Stacks & DnD** — fan-open file stacks and filesystem folders

Look, zoom, and lamp behaviour are GnomeX’s own. Behavioural features follow dash2dock-motion without adopting its chrome or magnification engine.

## Requirements

- GNOME Shell 47–51 (developed on Fedora, Wayland)
- Disable other docks (including dash2dock-motion) while using this one

## Install

```bash
make install
```

On Wayland, log out and back in, then:

```bash
make enable
```

Preferences:

```bash
gnome-extensions prefs gnomex-dock@gnomex
```

## Develop

```bash
make test      # engine, intellihide rules, adapters, architecture guard (Node)
python3 test/gnome/folders.py  # native folders and app stacks in an isolated headless Shell 51
python3 test/gnome/folders.py --blur  # also stage the user's Blur my Shell 78 and test Vapor Glass
python3 test/gnome/folders.py --transfers  # dock, stack and Show Apps drag gestures; accepts --blur
make lint      # ESLint 9
make pack      # dist/gnomex-dock@gnomex.shell-extension.zip for extensions.gnome.org
make pot       # po/gnomex-dock.pot
make install
```

## License

GPL-3.0-or-later. See `LICENSE`.

## Architecture

GNOME Shell calls `enable()` and `disable()` in `extension.js`; there is no
`main()`. `enable()` creates one `DockManager`, which owns everything else.
Folders follow that ownership: a class lives one folder below its owner,
and code shared by two branches sits in their common parent.

```text
extension.js              enable() / disable()
prefs.js                  preferences window (separate GTK process)
engine/                   Fluidity: scene, springs, meshes; adapters write actors
src/
  dockManager.js          DockManager: docks, minimize hooks, subsystems
  settings.js  items.js   GSettings wrapper; dock item model
  powerProfile.js         power-saver state (shell and prefs)
  animationLibrary.js     .anim presets (shell and prefs)
  shell/                  GNOME Shell integration
    overview.js           stock dash replacement
    appSpread.js          overview filtered to one app
    isolation.js          workspace/monitor isolation
    hotkeys.js            Super+N and overlay
    shellPatch.js         inject/restore helpers
  services/               session-bus listeners
    launcherAPI.js        Unity LauncherEntry badges and progress
    notificationsMonitor.js
    locations.js          trash and mounts
  dock/
    dock.js               Dock: one per monitor; scene, frame loop, applyScene
    dockItem.js  dockItems.js  magnifier.js  dockDebug.js  debugStats.js
    input/                DockInput: clicks, scroll, menus, tooltips
      appActions.js  launchFeedback.js  windowPreviews.js  itemMenu.js  stack.js
      folderStack.js  folderStack/  app-folder launches, previews and layout
    drag/                 DockDrag: reorder, pin, drop
      dnd.js  dropZone.js  folderTargets.js
    visibility/           VisibilityController: autohide, intellihide, edge reveal
      intellihide.js  intellihideRules.js  edgeReveal.js  dingMargins.js
    windows/              DockedWindowManager and WindowProxy: minimize/restore
      windowGeometry.js  restorePlan.js
```

`make test` runs the architecture guard, which also rejects imports between
sibling folders and any `engine/` import of `src/`.

See `docs/ARCHITECTURE.md` and `docs/MIGRATION.md`. The implemented engine facade is `engine/API.md`.

## Settings

Appearance, magnification, minimize, visibility, behaviour (clicks/isolation), launchers, monitors, and shortcuts — all in the prefs window.
