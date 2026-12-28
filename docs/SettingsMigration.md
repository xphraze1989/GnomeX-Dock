# Settings migration map

GSettings schema remains authoritative. No dock key is renamed.

## Totals

| | Count |
|---|---|
| Schema keys | 105 |
| Editable prefs bindings (before) | 69 |
| Runtime-only (no editable UI) | 36 |
| Prefs pages (before) | 11 flat Adw pages |

## Enums

| Enum | Choices |
|---|---|
| `Theme` | `dark-glass`, `light-glass`, `solid`, `gnome`, `mavericks-light`, `mavericks-dark` |
| `clickAction` | `skip`, `minimize`, `launch`, `cycle-windows`, `minimize-or-overview`, `previews`, `minimize-or-previews`, `focus-or-previews`, `focus-or-appspread`, `focus-minimize-or-previews`, `focus-minimize-or-appspread`, `quit` |
| `scrollAction` | `do-nothing`, `cycle-windows`, `switch-workspace` |
| `intellihide-mode` | `ALL_WINDOWS`, `FOCUS_APPLICATION_WINDOWS`, `MAXIMIZED_WINDOWS`, `ALWAYS_ON_TOP` |

## Before → after navigation

| Before page | After section → page |
|---|---|
| Appearance | Desktop & Dock → Appearance |
| Magnification | Desktop & Dock → Animations |
| Minimize | Desktop & Dock → Animations (+ System → Performance for hardware/freeze) |
| Visibility | Desktop & Dock → Dock behavior |
| Behaviour | Desktop & Dock → Dock behavior |
| Launchers | Split: General / Applications / Widgets |
| Folders | Desktop & Dock → Applications |
| Monitors | Desktop & Dock → General |
| Shortcuts | Input & Productivity → Gestures & shortcuts |
| Debug | System → Advanced |
| About | System → About |

## Editable bindings preserved

| Key | Type | Default | Before | After |
|---|---|---|---|---|
| `icon-size` | i | 48 | Appearance | Appearance |
| `icon-spacing` | i | 8 | Appearance | Appearance |
| `theme` | Theme | dark-glass | Appearance | Appearance |
| `corner-radius` | i | 18 | Appearance (gated by theme≠gnome) | Appearance |
| `opacity` | d | 0.72 | Appearance (gated) | Appearance |
| `hide-tooltip` | b | false | Appearance | General |
| `max-zoom` | d | 1.8 | Magnification | Animations |
| `effect-width` | i | 280 | Magnification | Animations |
| `envelope-omega` | d | 18 | Magnification | Animations |
| `genie-duration` | i | 450 | Minimize | Animations |
| `genie-minimize` | s | classic | Minimize | Animations |
| `genie-unminimize` | s | classic | Minimize | Animations |
| `genie-renderer` | s | auto | Minimize | Performance |
| `genie-freeze-frame` | b | true | Minimize | Performance |
| `genie-tiles-x` | i | 1 | Minimize (CPU only) | Performance |
| `genie-tiles-y` | i | 8 | Minimize (CPU only) | Performance |
| `dock-fixed` | b | true | Visibility | Dock behavior |
| `autohide` | b | true | Visibility | Dock behavior |
| `intellihide` | b | true | Visibility | Dock behavior |
| `intellihide-mode` | enum | FOCUS_APPLICATION_WINDOWS | Visibility | Dock behavior |
| `require-pressure-to-show` | b | true | Visibility | Dock behavior |
| `pressure-threshold` | d | 100 | Visibility | Dock behavior |
| `autohide-in-fullscreen` | b | false | Visibility | Dock behavior |
| `show-dock-urgent-notify` | b | true | Visibility | Dock behavior |
| `animation-time` | d | 0.2 | Visibility | Animations |
| `show-delay` | d | 0.25 | Visibility | Animations |
| `hide-delay` | d | 0.20 | Visibility | Animations |
| `manualhide` | b | false | Visibility | Dock behavior |
| `click-action` | enum | focus-minimize-or-previews | Behaviour | Dock behavior |
| `shift-click-action` | enum | minimize | Behaviour | Dock behavior |
| `middle-click-action` | enum | launch | Behaviour | Dock behavior |
| `shift-middle-click-action` | enum | launch | Behaviour | Dock behavior |
| `scroll-action` | enum | do-nothing | Behaviour | Dock behavior / Gestures |
| `show-windows-preview` | b | true | Behaviour | Dock behavior |
| `default-windows-preview-to-open` | b | false | Behaviour | Dock behavior |
| `preview-size-scale` | d | 0 | Behaviour | Dock behavior |
| `isolate-workspaces` | b | false | Behaviour | Dock behavior |
| `workspace-agnostic-urgent-windows` | b | true | Behaviour | Dock behavior |
| `isolate-monitors` | b | false | Behaviour | Dock behavior |
| `dance-urgent-applications` | b | true | Behaviour | Dock behavior |
| `scroll-to-focused-application` | b | true | Behaviour | General |
| `show-favorites` | b | true | Launchers | Applications |
| `show-running` | b | true | Launchers | Applications |
| `running-indicator` | s | dot | Launchers | Applications |
| `show-show-apps-button` | b | true | Launchers | Applications |
| `show-apps-at-top` | b | false | Launchers | Applications |
| `show-trash` | b | true | Launchers | Widgets |
| `show-mounts` | b | false | Launchers | Widgets |
| `show-mounts-only-mounted` | b | true | Launchers | Widgets |
| `show-mounts-network` | b | false | Launchers | Widgets |
| `isolate-locations` | b | true | Launchers | Widgets |
| `show-icons-emblems` | b | true | Launchers | Appearance |
| `show-icons-notifications-counter` | b | true | Launchers | Appearance |
| `application-counter-overrides-notifications` | b | true | Launchers | Appearance |
| `disable-overview-on-startup` | b | false | Launchers | General |
| `folder-preview` | s | native | Folders | Applications |
| `folder-open-style` | s | native | Folders | Applications (`cloud` = freeform) |
| `folder-stack-duration` | i | 320 | Folders (gated) | Applications |
| `folder-open-magnify` | s | collapse | Folders (gated) | Applications (`collapse` = macOS) |
| `multi-monitor` | b | false | Monitors | General |
| `preferred-monitor-by-connector` | s | primary | Monitors | General |
| `hot-keys` | b | true | Shortcuts | Gestures & shortcuts |
| `hotkeys-overlay` | b | true | Shortcuts | Gestures & shortcuts |
| `hotkeys-show-dock` | b | true | Shortcuts | Gestures & shortcuts |
| `shortcut-text` | s | \<Super\>q | Shortcuts | Gestures & shortcuts |
| `shortcut-timeout` | d | 2 | Shortcuts | Gestures & shortcuts |
| `debug-mode` | b | false | Debug | Advanced |
| `debug-spline` | b | false | Debug (gated) | Advanced |
| `debug-slowmo` | b | false | Debug (gated) | Advanced |
| `debug-fps` | b | false | Debug (gated) | Advanced |

## Runtime-only keys (preserved, no editable UI unless noted)

| Key | Notes |
|---|---|
| `genie-hardware-status` | Dock-written status; shown as Hardware subtitle |
| `live-docked-windows` | Experimental; remains runtime-only |
| `pinned-items` | Written by dock DnD |
| `folder-cloud-layouts` | JSON freeform offsets for cloud open style |
| `preferred-monitor` | Legacy index; connector string is the UI |
| `running-apps-exclusions` | Runtime list |
| `shortcut` | Accel array; UI edits `shortcut-text` |
| `app-hotkey-1`…`10` | Shell keybindings |
| `app-shift-hotkey-1`…`10` | Shell keybindings |
| `app-ctrl-hotkey-1`…`10` | Shell keybindings |

## Dependencies preserved

- `theme === 'gnome'` → disable corner-radius / opacity
- `genie-renderer` GPU path → hide tile spins; clear hardware status on change
- `folder-open-style === 'native'` → disable folder-stack-duration and folder-open-magnify (straight / curved / cloud keep them)
- `debug-mode` → gate debug toggles
- `genie-freeze-frame` subtitle from power-profile watch
- Animation library drives genie minimize/unminimize choices
