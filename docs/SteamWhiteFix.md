# Steam white frame on minimize

GnomeX handles the Steam client directly. No second extension is needed.
The [referenced workaround](https://github.com/kodefabrik/steam-cef-repaint)
cycles minimize/restore after a workspace switch. That would undo an
intentional minimize, and repainting a white buffer alone cannot recover the
previous frame.

For normal Steam XWayland windows, the existing clone keeps the last
compositor frame during minimize, while docked, and through the return
animation. The adapter releases the hold and requests a repaint on restore.
This means a static Steam thumbnail, not a screenshot or a second window.
Refocusing also queues a redraw. The dock cannot force CEF to submit a fresh
frame if the client was already blank.

Run `python3 test/gnome/steam.py` with Shell 51, XWayland, a C compiler and
libX11 development headers. This uses a disposable test client. For a real
client check, minimize Steam from Store and Library, restore from the dock and
Alt-Tab, and check that both views still scroll.

## Original report

To fix the issue where the Steam client (Chromium Embedded Framework/CEF) window completely freezes or turns into a blank white screen upon minimizing, restoring, or switching virtual workspaces in GNOME, you can install a lightweight GNOME Shell extension built specifically to address this bug.

The Solution: steam-cef-repaint

The rendering glitch occurs because Steam's internal web browser fails to trigger a redraw when GNOME updates its window states. A community developer created a GNOME extension called steam-cef-repaint that forces the Steam window to redraw immediately upon being unminimized or brought back into focus.