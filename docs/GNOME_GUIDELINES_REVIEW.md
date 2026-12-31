# GNOME Extensions Guidelines Review

Reviewed: 2026-11-07, against the
[EGO review guidelines](https://gjs.guide/extensions/review-guidelines/review-guidelines.html)
and the GJS extension guides for GNOME 45+ (ESM).

Scope: `extension.js`, `prefs.js`, `metadata.json`, `schemas/`, `stylesheet.css`,
`src/`, `engine/`, `animations/`, `Makefile`. `reference/` is third-party material
and was not reviewed.

Legend: **FAIL** = a reviewer is likely to reject it; **WARN** = likely to be
questioned or a best-practice gap; **OK** = conforms.

## Status — 2026-11-07, after the fix pass

Every item in sections 1 and 2 is addressed. The pre-change `src` copy is in `../GnomeX-archive/GnomeX-old-snapshots-2026-12-13.tar.gz`.
One item needs your input: `metadata.json` no longer has a `url`. The old one
(`github.com/gnomex/gnomex-dock`) returned 404, so add the real repository URL before
submitting. Whether `gnomex` is the right UUID namespace is also your call.

| Item | Fix |
|------|-----|
| Untracked sources | Wiggle is an engine slot motion (`dockLayout.startSlotWiggle`); menu-hover and item-menu idle IDs are stored and removed |
| Removed `Meta.later_add` (Mutter 51) | `global.compositor.get_laters()` in `windowPreviews.js` and `dockManager.js` |
| Power-profile proxy | Async `new_for_bus` with a cancellable; `stopPowerProfile()` on disable and prefs close |
| `gschemas.compiled`, extra files | `make pack` (`gnome-extensions pack`, runtime files and `CHANGELOG.md`) and a whitelisting `make install` |
| `version` | Removed; `version-name: "1.3.1"` |
| `new Function` | Closure evaluator over the parsed tree; guard rule `dynamic_code` with a zero baseline |
| `gnome-shell --version` spawn | `Config.PACKAGE_VERSION` |
| Prefs handlers | Collected and disconnected on `close-request` |
| Private internals | Listed in `docs/ARCHITECTURE.md`; every patch skips itself if the method is missing |
| `MethodInjections` | Now a thin wrapper over `InjectionManager` |
| Window opacity on disable | Only actors the dock hid are restored (`engine/adapters/gnomeWindows.js`) |
| gettext | Shell and prefs strings use `_()` / `ngettext`; `make pot` writes `po/gnomex-dock.pot` |
| Logging | Error paths only; a frame that keeps throwing logs once, then every 600th time |
| `LICENSE` | Notice plus full GPL-3.0 text |
| File size, ESLint | `dock.js` 1911 → ~830 lines, `visibility.js` 1030 → ~330; `eslint.config.js`, `make lint` |

---

## 1. Must fix before submitting to extensions.gnome.org

- [x] **FAIL: main loop sources whose IDs are not kept, so `disable()` cannot remove them.**
  The guideline is that every `GLib.timeout_add` / `GLib.idle_add` source must be
  removed in `disable()`.
  - `src/dock.js` `_wiggle()`: a 50 ms repeating timeout that runs for up to 3 s. The ID is discarded (`void id`).
    It also touches `actor` after the dock may have been destroyed. (This is also a visual animation outside
    `engine/`, which breaks the engine contract.)
  - `src/dock.js` `_openMenu` path (~line 1684): a 300 ms one-shot that re-enables hover, ID not stored.
  - `src/itemMenu.js` ~line 168: an `idle_add` that positions the menu, ID not stored.
  - Fix: store each ID on the owner, and `GLib.source_remove()` it in `destroy()`.

- [x] **FAIL: the module-level D-Bus proxy in `src/powerProfile.js` outlives `disable()`.**
  `_proxy`, its `g-properties-changed` handler, and `_listeners` live at module scope.
  Nothing disconnects or releases them, so they survive disable and are reused on the next enable.
  The guidelines forbid state that persists past `disable()`.
  Fix: add `unwatchPowerProfile()` that disconnects the handler, clears `_listeners`, and nulls `_proxy`.
  Call it from `DockManager.destroy()`.
  Prefs should do the same on window `close-request`.

- [x] **WARN→FAIL: a synchronous system-bus call during `enable()`.**
  `Gio.DBusProxy.new_for_bus_sync(SYSTEM, …)` in `watchPowerProfile()` blocks the
  compositor if `power-profiles-daemon` is slow or missing. Reviewers flag blocking
  I/O in the shell process. Use `Gio.DBusProxy.new_for_bus()` (async) instead.

- [x] **FAIL: `schemas/gschemas.compiled` must not ship.**
  For GNOME 44 and later, EGO compiles schemas itself, and including the compiled
  file is a rejection reason. It is already in `.gitignore`, but `make install`
  copies it, and a zip made from the working tree would include it.

- [x] **FAIL: unnecessary files in the package.**
  `make install` rsyncs everything except a few folders, so `Makefile`, `docs/`,
  `scripts/`, `.gitignore`, and `README.md` end up in the extension directory.
  Fix: add a `make pack` target based on
  `gnome-extensions pack --extra-source=src --extra-source=engine --extra-source=animations --schema=…`.
  Ship only runtime files plus `LICENSE`.

- [x] **WARN: `"version": 1` in `metadata.json`.**
  EGO sets `version` itself. Remove it, and use `"version-name"` for a human-readable version.

- [ ] **WARN: check that `url` (`https://github.com/gnomex/gnomex-dock`) is real.**
  Reviewers open it. A placeholder URL gets the submission questioned.

## 2. Likely to be questioned by a reviewer (justify or change)

- [x] **WARN: `new Function(...)` in `engine/anim/compile.js`.**
  This is dynamic code generation, and it runs in both the shell and prefs. The input is
  parsed into an AST with whitelisted inputs and functions before the JS is emitted,
  and it is only loaded from the extension's own `animations/` folder. That makes it
  defensible, but reviewers treat `eval`-like code with suspicion.
  Either explain this in the submission notes or replace it with a small AST interpreter or closure tree.
  The parser already produces the AST, so the replacement is cheap.

- [x] **WARN: `GLib.spawn_command_line_sync('gnome-shell --version')` in `prefs.js`.**
  This spawns a subprocess just to read the version, which reviewers question. Prefs can
  `import * as Config from 'resource:///org/gnome/Shell/Extensions/js/misc/config.js'`
  and read `Config.PACKAGE_VERSION`, the same way `src/windowPreviews.js` does in the shell.

- [x] **WARN: prefs signal handlers are never disconnected.**
  About 15 `settings.connect('changed::…')` calls in `prefs.js` are never disconnected.
  The prefs window is a separate process, so this is not a shell leak. Still, the
  recommended pattern is to disconnect them on the window's `close-request`
  (and to stop the power-profile watch, see above).

- [x] **WARN: use of GNOME Shell private internals.** These are allowed, but each one should
  be version-gated and fail gracefully, and the submission should mention them:
  - `Main.overview._overview` (`src/overview.js:35`, `:98`)
  - `Main.layoutManager._startingUp` (`src/overview.js:367`)
  - `Main.wm._workspaceSwitcherPopup` (`src/dock.js:1619–1625`)
  - Method injections in `src/overview.js:332`, `src/isolation.js:95`, `src/appSpread.js:238`
  - Direct writes to `Main.sessionMode.hasOverview` and `Main.overview.searchEntry.opacity`/`reactive`.
    These are restored in `destroy()`, which is good.

- [x] **WARN: `MethodInjections` in `src/shellPatch.js` duplicates `InjectionManager`.**
  GNOME 45+ ships `InjectionManager` in `resource:///org/gnome/shell/extensions/extension.js`.
  The custom helper restores originals correctly. Reviewers prefer the stock one because
  they don't have to audit it.

- [x] **WARN: `_recoverWindowActors()` in `extension.js` forces `opacity = 255` on every window actor.**
  As a crash-recovery path it is reasonable. However, it can override opacity that another
  extension or the shell set on purpose. Restrict it to actors this extension changed,
  for example by tracking them in `DockedWindowManager`.

- [x] **WARN: `gettext-domain` is declared, but no strings are translatable.**
  No `_()` calls and no `po/` folder exist, and all prefs labels are literal English.
  Either wrap the strings with `this.gettext` / `gettext` from the extension module,
  or remove `gettext-domain` from `metadata.json` and the schema.

- [x] **WARN: logging volume.** There are about 35 `console.*` calls. They are all on
  error paths, which is acceptable. Make sure nothing logs per frame or per hover
  outside `debug-mode`.

- [x] **WARN: `LICENSE` holds only the GPL-3.0 notice, not the full text.**
  GPL-3.0-or-later is compatible with GNOME Shell (GPL-2.0-or-later), so the licence
  choice is fine. Ship the complete licence text anyway.

## 3. Conforms

- **OK: ESM entry points.** `extension.js` default-exports a subclass of `Extension` with
  `enable()`/`disable()`. `prefs.js` default-exports a subclass of `ExtensionPreferences`.
  Imports use `gi://` and `resource:///`, the correct style for 45+.
- **OK: no work in the constructor or at module scope** in `extension.js`. Settings and
  `DockManager` are created in `enable()` and destroyed and nulled in `disable()`.
- **OK: no deprecated modules.** There is no `imports.lang`, `Mainloop`, `ByteArray`, or `ExtensionUtils`.
- **OK: library separation.** `prefs.js` uses only Adw/Gtk/Gio/GLib. Its transitive
  imports (`src/animationLibrary.js`, `src/powerProfile.js`, `engine/index.js`) pull in no
  Clutter/St/Meta/Shell, because `engine/` only imports `gi://` inside `engine/adapters/`.
  The shell side imports no Gtk/Gdk/Adw.
- **OK: GSettings schema.** The ID `org.gnome.shell.extensions.gnomex-dock` and path
  `/org/gnome/shell/extensions/gnomex-dock/` match the naming rule. The file name matches
  the ID, and `settings-schema` in `metadata.json` matches.
- **OK: `shell-version`** `["51"]` — GNOME Shell 51 only.
- **OK: keybindings.** `Main.wm.addKeybinding` calls in `src/hotkeys.js` are paired with `removeKeybinding`.
- **OK: chrome.** The dock actor is added with `Main.layoutManager.addChrome` and removed with
  `removeChrome` in `Dock.destroy()`. Reparented running indicators are destroyed with their item.
- **OK: signals and timeouts in the main subsystems.** `Dock`, `DockManager`,
  `VisibilityController`, `LocationsManager`, `FileManager1`, `AppActions`, and `OverviewIntegration`
  store their signal and source IDs and release them in `destroy()`. The pointer watcher is
  removed as well.
- **OK: stylesheet.** Every selector is namespaced `.gnomex-*`, and no stock Shell classes are restyled.
- **OK: no binaries, no minified or obfuscated code, no telemetry, no network access.**
  URIs open through `Gio.AppInfo.launch_default_for_uri_async`, which is the right API.
- **OK: no `unlock-dialog` session mode.** The extension is correctly disabled on the lock screen.

## 4. Code structure notes (not EGO rules)

- The layering is clear: `extension.js` → `src/dockManager.js` → per-monitor `src/dock.js`
  plus subsystems, and the pure `engine/` sits behind `engine/index.js`, with GI writes
  in `engine/adapters/`. This is easy for a reviewer to follow.
- `src/dock.js` (1911 lines) and `src/visibility.js` (1030 lines) are large. Reviewers read
  every line, so splitting `dock.js` along existing seams would make review faster.
  Candidate seams are launch-bounce/flight, tooltips/menus, and running indicators.
- There are many `try { … } catch { // ignore }` blocks. They are defensive in `destroy()` paths,
  but they also hide real bugs. Reviewers sometimes ask for at least a `console.debug` in non-teardown paths.
- There is no ESLint config. GNOME publishes `eslint-config` for extensions, and running it would
  catch unused variables such as `void h` in `src/itemMenu.js`.
