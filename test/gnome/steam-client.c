/* A controlled XWayland client: red initially, white on iconify, alternating
 * green and blue on restore. Runs only in the disposable test session. */
#include <X11/Xlib.h>
#include <X11/Xutil.h>
#include <stdio.h>
#include <string.h>

int main(int argc, char **argv) {
    Display *display = XOpenDisplay(NULL);
    if (!display)
        return 1;
    Window win = XCreateSimpleWindow(display, DefaultRootWindow(display),
                                     100, 100, 640, 400, 0, 0, 0xff0000);
    XClassHint hint = {"steamwebhelper", argc > 1 ? argv[1] : "steam"};
    XSetClassHint(display, win, &hint);
    XStoreName(display, win, "GnomeX repaint test");
    XSelectInput(display, win, PropertyChangeMask);
    Atom state = XInternAtom(display, "WM_STATE", False);
    XMapWindow(display, win);
    int minimized = 0;
    int restored = 0;
    for (;;) {
        XEvent event;
        XNextEvent(display, &event);
        if (event.type != PropertyNotify || event.xproperty.atom != state)
            continue;
        Atom type;
        int format;
        unsigned long count, extra;
        unsigned char *data = NULL;
        XGetWindowProperty(display, win, state, 0, 2, False, state,
                           &type, &format, &count, &extra, &data);
        if (!data)
            continue;
        int hidden = count && ((long *)data)[0] == IconicState;
        XFree(data);
        if (hidden == minimized)
            continue;
        minimized = hidden;
        // Vary the restored color so a leaked freeze can't pass as a repaint.
        if (!minimized)
            restored++;
        unsigned long color = minimized ? 0xffffff : (restored % 2 ? 0x00ff00 : 0x0000ff);
        XSetWindowBackground(display, win, color);
        XClearWindow(display, win);
        XSync(display, False);
        fprintf(stderr, "GNOMEX CLIENT: %s\n", minimized ? "white" : (restored % 2 ? "green" : "blue"));
        // The live control can repaint again after the minimize flight ends.
        if (minimized && !strcmp(hint.res_class, "steam_app_570") && getchar() == 'r') {
            XSetWindowBackground(display, win, 0xff0000);
            XClearWindow(display, win);
            XSync(display, False);
        }
    }
}
