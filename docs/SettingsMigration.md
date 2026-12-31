# Settings migration map

GSettings schema remains authoritative. No dock key is renamed.

## Totals

| | Count |
|---|---|
| Schema keys | 107 |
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
| `custom-themes` | as | [] | — | Appearance → My themes (versioned JSON records) |
| `active-custom-theme` | s | empty | — | Appearance → selected copy ID |
| `corner-radius` | i | 18 | Appearance (gated by theme≠gnome) | Base value for custom themes except GNOME |
| `opacity` | d | 0.72 | Appearance (gated) | Base value for opacity or Mavericks tint |
| `hide-tooltip` | b | false | Appearance | General |
| `max-zoom` | d | 1.8 | Magnification | Appearance |
| `effect-width` | i | 280 | Magnification | Appearance |
| `envelope-omega` | d | 18 | Magnification | Appearance |
| `genie-duration` | i | 450 | Minimize | Base duration in ms; copies store their own timing |
| `genie-minimize` | s | GenieLike | Minimize | Animations → Minimize (base or copy ID) |
| `genie-unminimize` | s | GenieLike | Minimize | Animations → Restore (base or copy ID) |
| `custom-animations` | as | [] | — | Animations → My animations (versioned JSON records) |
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
| `running-indicator` | s | dot | Launchers | Appearance |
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
| `folder-preview` | s | native | Folders | Applications (fading-stack family; `native` = 2 × 2) |
| `custom-folder-icons` | as | [] | Folders | Named fading-stack copies |
| `active-folder-icon` | s | '' | Folders | Selected custom folder icon |
| `folder-open-style` | s | native | Folders | Opening library (`cloud` = free desktop) |
| `custom-folder-opens` | as | [] | — | Named opening copies |
| `active-folder-open` | s | empty | — | Selected custom opening |
| `folder-cloud-size` | i | 56 | Folders (cloud) | Desktop icon size |
| `folder-cloud-columns` | i | 5 | Folders (cloud) | Desktop columns |
| `folder-cloud-snap` | b | false | Folders (cloud) | Snap desktop icons to the grid |
| `folder-cloud-labels` | b | true | Folders (cloud) | Show desktop app names |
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
| `folder-cloud-layouts` | JSON desktop offsets for the cloud open style |
| `preferred-monitor` | Legacy index; connector string is the UI |
| `running-apps-exclusions` | Runtime list |
| `shortcut` | Accel array; UI edits `shortcut-text` |
| `app-hotkey-1`…`10` | Shell keybindings |
| `app-shift-hotkey-1`…`10` | Shell keybindings |
| `app-ctrl-hotkey-1`…`10` | Shell keybindings |

## Dependencies preserved

- `theme === 'gnome'` → native background, no custom fill or radius. Built-ins retain the existing scalar settings; per-theme editors only change copies.
- `genie-renderer` GPU path → hide tile spins; clear hardware status on change
- `folder-open-style === 'native'` → disable folder-stack-duration; folder-open-magnify still applies to the native dialog
- `debug-mode` → gate debug toggles
- `genie-freeze-frame` subtitle from power-profile watch
- `classic`, `warp` and missing IDs resolve to `GenieLike`. Deleting a custom animation restores its base for every direction using it.
