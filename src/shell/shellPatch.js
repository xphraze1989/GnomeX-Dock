/**
 * Inject-and-restore helpers for GNOME Shell internals.
 *
 * Every monkey-patch goes through here so disable() can restore everything
 * without hunting scattered originals. The storage is GNOME's own
 * InjectionManager; this class only adds per-call restore handles.
 */

import {InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';

export class MethodInjections {
    constructor() {
        this._manager = new InjectionManager();
    }

    /**
     * Replace obj[name] with wrapper. wrapper runs with the instance as
     * `this` and receives the unbound original first; call it with
     * `original.call(this, ...args)`.
     * Shell internals change between releases; a method missing on this
     * shell is skipped with a warning instead of being wrapped.
     * @returns {Function} restore handle
     */
    inject(obj, name, wrapper) {
        if (typeof obj?.[name] !== 'function') {
            console.warn(`GnomeX Dock: ${obj?.constructor?.name ?? 'object'}.${name} ` +
                'is not on this GNOME Shell; skipping that patch');
            return () => {};
        }
        this._manager.overrideMethod(obj, name, original => function (...args) {
            return wrapper.call(this, original, ...args);
        });
        let restored = false;
        return () => {
            if (restored)
                return;
            restored = true;
            this._manager.restoreMethod(obj, name);
        };
    }

    restoreAll() {
        this._manager.clear();
    }

    destroy() {
        this.restoreAll();
    }
}

/**
 * Track GObject signal connections for bulk disconnect.
 */
export class SignalTracker {
    constructor() {
        this._ids = [];
    }

    connect(obj, signal, cb) {
        const id = obj.connect(signal, cb);
        this._ids.push([obj, id]);
        return id;
    }

    disconnectAll() {
        for (const [obj, id] of this._ids) {
            try {
                obj.disconnect(id);
            } catch {
                // ignore
            }
        }
        this._ids = [];
    }

    destroy() {
        this.disconnectAll();
    }
}
