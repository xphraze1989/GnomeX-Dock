/**
 * Drag and drop: app-grid icons, files/folders, dock reorder, stack merge.
 */

import * as DND from 'resource:///org/gnome/shell/ui/dnd.js';

import {ItemKind} from '../../items.js';

/**
 * Enable/disable drag start on a Shell draggable across Shell versions.
 *
 * GNOME 49+ starts drags from an St.DndStartGesture action attached to the
 * actor; disabling that action is the only reliable way to block a drag.
 * (50 exposes it as `startGesture`; 49 only has the private field.)
 * GNOME 47/48 handle button events directly and expose `fakeRelease()`.
 */
export function setDragInhibited(draggable, inhibited) {
    if (!draggable)
        return;
    draggable.inhibit = !!inhibited;
    const gesture = draggable.startGesture ?? draggable._dndGesture;
    if (gesture)
        gesture.enabled = !inhibited;
}

/**
 * Make a dock item actor a drag source for reorder / stack.
 * Short clicks should not start a drag — use a high timeout threshold.
 */
export function makeDraggable(actor, {
    getIndex,
    onBegin,
    onEnd,
    getDragActor,
}) {
    // 500ms before drag engages so normal clicks / thumbnail restores win.
    const draggable = DND.makeDraggable(actor, {timeoutThreshold: 500});

    let dragIndex = null;
    let proxy = null;
    let cancelled = null;

    const releaseProxy = () => {
        if (cancelled)
            DND.removeDragMonitor(cancelled);
        cancelled = null;
        proxy = null;
    };
    actor.connect('destroy', releaseProxy);

    const finish = () => {
        // Escape can emit both drag-cancelled and drag-end for one grab.
        if (dragIndex === null)
            return;
        const index = dragIndex;
        dragIndex = null;
        onEnd?.(index);
    };

    draggable.connect('drag-begin', () => {
        if (draggable.inhibit) {
            // Pre-49 fallback: the drag should not have started; release it.
            try {
                draggable.fakeRelease?.();
            } catch {
                // ignore
            }
            return;
        }
        dragIndex = getIndex();
        const gesture = draggable.startGesture ?? draggable._dndGesture;
        const coords = gesture?.get_point_begin_event?.()?.get_coords();
        onBegin?.(dragIndex, coords ? {x: coords[0], y: coords[1]} : null);
    });

    draggable.connect('drag-end', () => {
        releaseProxy();
        finish();
    });

    // Some Shell versions emit drag-cancelled instead of drag-end.
    try {
        draggable.connect('drag-cancelled', () => {
            // Shell 51 can process button-up as a second drop during its
            // Escape snap-back. Ignore only this cancelled Shell proxy.
            if (proxy && !cancelled) {
                cancelled = {
                    dragDrop: ({dropActor}) => dropActor === proxy
                        ? DND.DragDropResult.FAILURE : DND.DragDropResult.CONTINUE,
                };
                DND.addDragMonitor(cancelled);
            }
            finish();
        });
    } catch {
        // signal may not exist
    }

    const delegate = {
        // Shell 51 only tracks source destruction when this hook exists.
        // Grouping or moving into a folder removes the hit before drag-end.
        getDragActorSource: () => actor,
        getDragActor() {
            proxy = getDragActor();
            proxy.connect('destroy', releaseProxy);
            return proxy;
        },
        gnomexDockIndex() {
            return getIndex();
        },
        gnomexIsDockItem: true,
        handleDragOver(_source, _actor, _x, _y, _time) {
            return DND.DragMotionResult.CONTINUE;
        },
        acceptDrop(_source, _actor, _x, _y, _time) {
            return false;
        },
    };
    actor._delegate = delegate;

    return draggable;
}

/**
 * Extract an app id or uri list from a DND source.
 */
export function describeDropSource(source) {
    if (!source)
        return null;

    const dest = source._delegate ?? source;

    if (dest.gnomexIsDockItem)
        return {type: 'dock-item', index: dest.gnomexDockIndex()};

    const app = dest.app ?? source.app ?? source._app ?? dest._app;
    if (app && typeof app.get_id === 'function')
        return {type: 'app', id: app.get_id()};

    if (typeof dest.get_app === 'function') {
        const app = dest.get_app();
        if (app)
            return {type: 'app', id: app.get_id()};
    }

    if (dest.appId || source.appId)
        return {type: 'app', id: dest.appId || source.appId};

    // A launcher folder: it has a folder id and the apps inside it, and no app.
    if (!dest.app && dest.id && typeof dest.getAppIds === 'function')
        return {type: 'app-folder', id: dest.id};

    if (dest.shellWorkspaceLaunch || dest.file || dest.files) {
        const uris = [];
        if (dest.file)
            uris.push(dest.file.get_uri?.() ?? dest.file);
        if (dest.files) {
            for (const f of dest.files)
                uris.push(f.get_uri?.() ?? f);
        }
        if (uris.length)
            return {type: 'uris', uris};
    }

    if (typeof dest.get_uris === 'function') {
        const uris = dest.get_uris();
        if (uris?.length)
            return {type: 'uris', uris};
    }

    if (typeof dest.getDropData === 'function') {
        try {
            const data = dest.getDropData('text/uri-list');
            if (data) {
                const uris = String(data).split('\n').map(s => s.trim()).filter(s => s && !s.startsWith('#'));
                if (uris.length)
                    return {type: 'uris', uris};
            }
        } catch {
            // ignore
        }
    }

    if (dest.metaWindow)
        return {type: 'window', window: dest.metaWindow};

    return null;
}

export {DND, ItemKind};
