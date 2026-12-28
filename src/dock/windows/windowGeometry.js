/**
 * Window corners for a minimize flight.
 * The buffer rect is the actor. The frame rect is the visible window
 * inside that buffer. Both are read once, when minimize is requested.
 */

export function frameInBuffer(buffer, frame) {
    if (!buffer || !frame || !(buffer.width > 0) || !(buffer.height > 0))
        return {x: 0, y: 0, w: 1, h: 1};
    return {
        x: (frame.x - buffer.x) / buffer.width,
        y: (frame.y - buffer.y) / buffer.height,
        w: Math.max(1e-3, frame.width / buffer.width),
        h: Math.max(1e-3, frame.height / buffer.height),
    };
}

export function captureWindowGeometry(metaWindow) {
    if (!metaWindow)
        return null;
    let buffer = null;
    let frame = null;
    try {
        buffer = metaWindow.get_buffer_rect();
    } catch {
        buffer = null;
    }
    try {
        frame = metaWindow.get_frame_rect();
    } catch {
        frame = null;
    }
    if (!buffer || !(buffer.width > 0) || !(buffer.height > 0))
        return null;
    return {
        x: buffer.x,
        y: buffer.y,
        width: buffer.width,
        height: buffer.height,
        frame: frameInBuffer(buffer, frame),
    };
}
