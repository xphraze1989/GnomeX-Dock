# YouTube description

Draft for an unpublished demo. GnomeX Dock is still in progress and not released. Paste everything under the line.

---

GnomeX Dock — work in progress

A macOS-style dock for GNOME Shell 47–50, running as one extension on Wayland. This is a demo of how the motion works. It is not a finished release.

One scene, one clock

Each monitor has its own dock, and that dock is one scene. Icons, the bar, the autohide slide, and the zoom amount are positions in the same pixel space as the rest of the desktop. The dock decides which apps are shown and what a click does. It does not run its own animations.

While something is moving, the compositor ticks a single clock:

1. Read the pointer.
2. Step a few numbers: how far the zoom has opened, how far the dock has slid, how far a window has flown toward its slot, and where icons are sliding when the row reflows.
3. Recalculate every slot rectangle from those numbers.
4. Hand GNOME a scale and a translation.

When the pointer has left and every motion has settled, the clock stops. An idle dock is not animating.

How the zoom stays on the cursor

The bulge is a raised cosine (a Hann curve) centered on the pointer. The peak is only under the cursor. There is no flat max-zoom band.

Icons do not each animate their own zoom. One spring eases a single amount from 0 to 1 as the pointer enters, and back to 0 as it leaves. That spring is critically damped, so it settles without bouncing. The shape itself is a formula of the pointer position, so the bulge follows the cursor directly. The bar stretches from the same layout. Each icon scales from its bottom edge, which is an ordinary GPU transform.

How a window becomes a thumbnail

Minimize, the docked thumbnail, and restore are the same clone of the real window. One progress value runs from 0 (the window on the desktop) to 1 (the slot). Turn it around halfway and it continues from the current value. There is no second actor and no restart.

Between 0 and 1, Clutter bends a mesh over that clone. The bottom rows lead and the top rows follow, with a small sideways bow. At both ends the bend is exactly zero, so switching the mesh off does not pop. Once the window is sitting in the slot, the mesh is gone and the clone is only scaled and moved. Redraws stay clipped to the thumbnail.

The destination is the live slot, read again every frame. If the dock zooms, slides, or reflows while the window is in the air, the window follows the slot it is actually going to.

Why this stays light

Most frames are a short pass of arithmetic and a handful of actor properties. Scale and translation are what the GPU already does for every window.

The expensive part is the mesh, and it exists only while a window is in flight. A docked thumbnail does not keep an offscreen deform effect.

There is one clock per dock, tied to the compositor, not one timeline per icon. It shuts off when nothing needs a frame. A slow frame is clamped, so one hitch cannot throw the springs across the screen.

Springs keep their current position and speed when the target moves. A moving slot does not start a new animation on top of the old one.

What is used for what

GJS is the extension language.

Clutter is the stage: the frame clock, actor scale and translation, the window clone, and the deform effect used during the flight.

St is the dock's own widgets and icons.

Meta (Mutter) is the real window the clone is taken from.

Graphene supplies the pivot point for scaling.

The motion math is a small integrator inside the extension. motion.dev was considered and left out. Its spring samples a fixed start and end, and the published package is a browser build. This dock needs a target that can move while the motion is already running, on GNOME's own frame clock.

---

Tags. YouTube’s limit is 500 characters for the whole field. Paste this line:

GnomeX, GNOME, GNOME Shell, GNOME extension, Linux dock, Linux desktop, Wayland, Fedora, macOS dock, dock magnification, icon zoom, genie effect, magic lamp, minimize animation, window animation, spring animation, Clutter, Mutter, GJS, Dash to Dock, autohide, open source
