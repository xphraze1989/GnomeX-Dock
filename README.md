<p align="center">
  <img src="docs/media/logo.png" width="112" alt="GnomeX Dock logo">
</p>

<h1 align="center">GnomeX Dock</h1>

<p align="center">
  A macOS-inspired dock for GNOME Shell on Wayland.<br>
  Mavericks glass shelves, custom themes, pointer-tracked magnification, and app folders.
</p>

<p align="center">
  <img src="docs/media/banner.jpg" alt="GnomeX Dock with the Mavericks shelf theme reflecting the desktop">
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
- **Mavericks Light and Dark** — angled glass shelves reflect the wallpaper, windows, icons and minimized thumbnails
- **Window animations** — GenieLike, Glide and Arc keep one live window clone from minimize through the docked thumbnail to restore
- **Autohide / intellihide** — pressure barrier or dwell reveal, four intellihide modes
- **Multi-monitor** — one dock per monitor, preferred connector
- **Overview integration** — replaces the stock overview dash; Show Apps opens the app grid
- **Click / scroll actions** — focus, minimize, cycle, previews, app spread, quit
- **Window previews and app spread** — thumbnail popup; overview filtered to one app
- **Workspace / monitor isolation**
- **Trash and mounts** — trash and mounted volumes as dock items
- **Unity badges and hotkeys** — LauncherEntry counters and progress; Super+1–0
- **Custom themes** — Dark glass, Light glass, Solid, GNOME, Mavericks Light and Mavericks Dark, plus named copies you can edit
- **App folders and stacks** — fading-stack dock icons, then GNOME folder, straight stack, curved stack, or Cloud
- **Drag and drop** — reorder, pin, group, and move apps between the dock, stacks, and Show Apps

Look, zoom, and lamp behaviour are GnomeX’s own. Behavioural features follow dash2dock-motion without adopting its chrome or magnification engine.

## Mavericks shelf

Mavericks Light and Dark sit on an angled glass shelf. The wallpaper, windows, icons and minimized thumbnails reflect in the glass. Lower **Glass tint strength** for a stronger reflection.

<p align="center">
  <img src="docs/media/shelf-detail.jpg" alt="Close-up of icons and reflections on the Mavericks shelf">
</p>

Built-in themes are Dark glass, Light glass, Solid, GNOME, Mavericks Light and Mavericks Dark. In **Appearance**, select a theme, click **Customize…**, name your copy and choose **Save & Customize**. Edits apply live and save automatically. Select a row under **My themes** to switch, or use its edit, duplicate and delete buttons.

GNOME keeps the system background; flat themes expose fill, borders and shadows. Mavericks adds glass colors, shelf geometry, reflections and highlights. Set **Overview reach** to zero to keep the desktop reflection scale throughout Overview and Show Apps.

Icon size, spacing, the running indicator, and hover zoom live at the bottom of **Appearance**. They apply to every theme.

## Magnification

The bulge is centered on the pointer. Icons scale from the bottom edge, and the bar stretches with the same layout.

<p align="center">
  <img src="docs/media/magnify.jpg" alt="Dock magnification with Chrome enlarged under the pointer">
</p>

## Window animations

GenieLike, Glide and Arc share one live window clone from minimize through the docked thumbnail to restore. The destination is the live slot, so the window follows if the dock zooms or reflows mid-flight.

<p align="center">
  <img src="docs/media/minimize.jpg" alt="A file manager window folding into the dock">
</p>

In **Animations**, choose **Both**, **Minimize** or **Restore**, then select a preset. **GenieLike** bends the window, **Glide** moves and scales it in a straight line, and **Arc** lifts it along a curved path. Glide and Arc keep the window rectangular.

Select **Customize…** to save a named copy. Edit its timing, easing or path and use Play to preview it. Changes save automatically and apply on the next flight. **My animations** supports editing, duplicating and deleting copies. Autohide timing stays independent.

## Folders and stacks

Open a pinned folder above the dock. The GNOME folder, stacks and Cloud all use the same shelf and theme.

<p align="center">
  <img src="docs/media/folder-shelf.jpg" alt="CraftApps folder open above the Mavericks shelf">
</p>

<table>
<tr>
<td valign="top">

Drag one dock app onto another to create a GNOME folder, or drag an existing folder from Show Apps to pin it. In **Preferences → Folders**, pick a fading-stack layout for the dock icon — Pile, Cascade, Rise, Fan, 2 × 2 or Diamond — then customize a copy. The same library chooses how the folder opens: GNOME folder, straight stack, curved stack, or Cloud.

On Cloud, drag an icon anywhere on the field; drop it on another icon to swap. Snap to grid is optional. Click outside or press Escape to close.

**Hover zoom while open** defaults to Collapse like macOS: opening a folder drops the dock to rest size while you browse or drag. Keep magnified freezes the zoom that was under the pointer.

Drag from a stack into a dock gap to pin an app, or onto another app to group them. Drop on a folder to append, or hold over it until it opens. To reorder a stack, drag an app or use Ctrl+↑/↓. Scroll or Page Up/Down to turn pages. The bottom app is the front of the folded stack.

</td>
<td valign="top" width="250">

<img src="docs/media/stack-dock.jpg" width="240" alt="A curved app stack opening above the dock">

</td>
</tr>
</table>

## Settings

Appearance, Animations and Folders use the same library: pick a built-in preset, then save a named copy and customize it.

<p align="center">
  <img src="docs/media/settings.jpg" alt="Animations and Folders pages in GnomeX Dock settings">
</p>

Appearance, magnification, minimize, visibility, behaviour, launchers, monitors, and shortcuts all live in the prefs window. **About** has a **Release notes** button that opens the notes from `CHANGELOG.md`. Right-click any dock item or an empty part of the dock and choose **GnomeX Dock Settings**.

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

## Develop

```bash
make test      # engine, intellihide rules, adapters, architecture guard (Node)
python3 test/gnome/shelf.py --output /tmp/gnomex-shelf  # render both variants, check reflections and idle
python3 test/gnome/shelf.py --blur  # switch all six themes with an isolated copy of Blur my Shell
python3 test/gnome/shelf.py --preferences  # native theme and animation libraries
python3 test/gnome/steam.py  # live window flights, interruptions and thumbnail repaints
python3 test/gnome/shelf.py --interaction --blur  # stress Edge Highlight and click dock context menus
python3 test/gnome/folders.py  # native folders and app stacks in an isolated headless Shell 51
python3 test/gnome/folders.py --group  # group magnified dock pins, click the folder, return it to Show Apps
python3 test/gnome/folders.py --blur  # also stage the user's Blur my Shell 78 and test Vapor Glass
python3 test/gnome/folders.py --transfers  # dock, stack and Show Apps drag gestures; accepts --blur
python3 test/gnome/folders.py --cloud  # fading-stack presets and the mini desktop; accepts --blur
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
