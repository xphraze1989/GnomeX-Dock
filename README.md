<p align="center">
  <img src="docs/media/logo.png" width="112" alt="GnomeX Dock logo">
</p>

<h1 align="center">GnomeX Dock</h1>

<p align="center">
  A macOS-inspired dock for GNOME Shell on Wayland.<br>
  Pointer-tracked magnification, live magic-lamp minimize, and app stacks.
</p>

<p align="center">
  <img src="docs/media/banner.jpg" alt="GnomeX Dock on the desktop, with magnification and a calculator window preview">
</p>

## See it in action

Click the preview to watch the demo on YouTube.

<p align="center">
  <a href="https://www.youtube.com/watch?v=vVIgsPFyuyQ">
    <img src="docs/media/demo.jpg" alt="Watch GnomeX Dock in operation on YouTube">
  </a>
</p>

<p align="center">
  <a href="https://www.youtube.com/watch?v=vVIgsPFyuyQ">GnomeX Dock Update</a> — 2:19 demo of the dock running on the desktop.
</p>

## Features

- **Pointer-tracked magnification** — raised-cosine (Hann) curve that follows the cursor, with eased enter and leave
- **Magic-lamp minimize** — one live window clone from flight through the docked thumbnail to restore
- **Autohide / intellihide** — pressure barrier or dwell reveal, four intellihide modes
- **Multi-monitor** — one dock per monitor, preferred connector
- **Overview integration** — replaces the stock overview dash; Show Apps opens the app grid
- **Click / scroll actions** — focus, minimize, cycle, previews, app spread, quit
- **Window previews and app spread** — thumbnail popup; overview filtered to one app
- **Workspace / monitor isolation**
- **Trash and mounts** — trash and mounted volumes as dock items
- **Unity badges and hotkeys** — LauncherEntry counters and progress; Super+1–0
- **App folders and stacks** — pin a folder from Show Apps, then open it as a native folder or a straight or curved stack
- **Drag and drop** — reorder, pin, group, and move apps between the dock, stacks, and Show Apps

Look, zoom, and lamp behaviour are GnomeX’s own. Behavioural features follow dash2dock-motion without adopting its chrome or magnification engine.

## Screenshots

### Magnification

The bulge is centered on the pointer. Icons scale from the bottom edge, and the bar stretches with the same layout.

<p align="center">
  <img src="docs/media/magnify.jpg" alt="Dock magnification with Chrome enlarged under the pointer">
</p>

### Magic-lamp minimize

Minimize, the docked thumbnail, and restore share one window clone. The destination is the live slot, so the window follows if the dock zooms or reflows mid-flight.

<p align="center">
  <img src="docs/media/minimize.jpg" alt="A file manager window folding into the dock with the magic-lamp effect">
</p>

### App stacks

Open a pinned folder as a curved stack with app names. Drag an app into a dock gap to pin it, or onto another app to group them.

<p align="center">
  <img src="docs/media/stacks.jpg" alt="A curved app stack fanning out above the dock">
</p>

## Requirements

- GNOME Shell 47–51 (developed on Fedora, Wayland)
- Disable other docks, including dash2dock-motion, while using this one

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

Appearance, magnification, minimize, visibility, behaviour, launchers, monitors, and shortcuts all live in the prefs window.

## Folders and stacks

Drag a folder from Show Apps to pin it. In **Preferences → Folders**, choose GNOME's 2×2 preview or a fading stack, then open as a native folder or a straight or curved stack with app names. Right-click → Remove from Dock to return it to Show Apps.

Drag from a straight or curved stack into a dock gap to pin an app, or onto another app to group them. Drop on a folder to append, or hold over it until it opens and choose a row. You can also drag a dock app directly into an open stack. Escape, or dropping outside the dock and stacks, cancels.

To reorder a stack, drag an app to a new position or use Ctrl+↑/↓ on the focused app. Scroll or use Page Up/Down to turn pages. When dragging into a folder, hold over the page indicator to turn the page. The bottom app is the front of the folded stack.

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

## Architecture

GNOME Shell calls `enable()` and `disable()` in `extension.js`; there is no `main()`. `enable()` creates one `DockManager`, which owns everything else. Folders follow that ownership: a class lives one folder below its owner, and code shared by two branches sits in their common parent.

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
  services/               session-bus listeners
  dock/                   Dock: one per monitor; scene, frame loop, applyScene
    input/                clicks, scroll, menus, tooltips, stacks
    drag/                 reorder, pin, drop
    visibility/           autohide, intellihide, edge reveal
    windows/              minimize / restore
```

`make test` runs the architecture guard, which also rejects imports between sibling folders and any `engine/` import of `src/`.

See `docs/ARCHITECTURE.md` and `docs/MIGRATION.md`. The implemented engine facade is `engine/API.md`.

## License

GPL-3.0-or-later. See `LICENSE`.
