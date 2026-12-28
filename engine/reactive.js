/**
 * Signal / derived graph. One flush per transaction.
 * GI-free so Node can test it.
 */

function sameValue(a, b) {
    if (Object.is(a, b))
        return true;
    if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null)
        return false;
    if (Array.isArray(a) || Array.isArray(b)) {
        if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length)
            return false;
        for (let i = 0; i < a.length; i++) {
            if (!sameValue(a[i], b[i]))
                return false;
        }
        return true;
    }
    const aKeys = Object.keys(a);
    const bKeys = Object.keys(b);
    if (aKeys.length !== bKeys.length)
        return false;
    for (const key of aKeys) {
        if (!Object.prototype.hasOwnProperty.call(b, key) || !sameValue(a[key], b[key]))
            return false;
    }
    return true;
}

export function createReactive() {
    let owner = null;
    const stack = [];
    let depth = 0;
    let flushing = false;
    let again = false;
    const pending = new Set();
    const pendingSignals = new Set();

    function flush() {
        if (depth > 0)
            return;
        if (flushing) {
            again = true;
            return;
        }
        flushing = true;
        try {
            let rounds = 0;
            do {
                again = false;
                const notifyDerived = [];
                const notifySignals = [...pendingSignals];
                pendingSignals.clear();
                let guard = 0;
                while (pending.size > 0) {
                    if (++guard > 10000)
                        throw new Error('reactive flush did not settle');
                    const item = pending.values().next().value;
                    pending.delete(item);
                    if (!item._alive)
                        continue;
                    const prev = item._value;
                    const had = item._hasValue;
                    item._recompute();
                    if (item._alive && (!had || !sameValue(prev, item._value)))
                        notifyDerived.push(item);
                }
                for (const sig of notifySignals) {
                    if (sig._alive)
                        sig._emit();
                }
                for (const item of notifyDerived) {
                    if (item._alive)
                        item._emit();
                }
                if (++rounds > 100)
                    throw new Error('reactive flush re-entered too many times');
            } while (again || pending.size > 0 || pendingSignals.size > 0);
        } finally {
            flushing = false;
        }
    }

    function signal(initial) {
        const dependents = new Set();
        const subs = new Set();
        const sig = {
            _alive: true,
            _value: initial,
            _dependents: dependents,
            get() {
                if (!sig._alive)
                    throw new Error('disposed signal');
                if (owner) {
                    owner._deps.add(sig);
                    dependents.add(owner);
                }
                return sig._value;
            },
            set(next) {
                if (!sig._alive)
                    throw new Error('disposed signal');
                if (sameValue(sig._value, next))
                    return;
                sig._value = next;
                pendingSignals.add(sig);
                for (const dep of [...dependents])
                    dep._mark();
                flush();
            },
            subscribe(fn) {
                if (!sig._alive)
                    throw new Error('disposed signal');
                subs.add(fn);
                return () => subs.delete(fn);
            },
            dispose() {
                if (!sig._alive)
                    return;
                sig._alive = false;
                subs.clear();
                dependents.clear();
                pendingSignals.delete(sig);
            },
            _emit() {
                const value = sig._value;
                for (const fn of [...subs])
                    fn(value);
            },
        };
        return sig;
    }

    function derived(fn) {
        const item = {
            _alive: true,
            _deps: new Set(),
            _dependents: new Set(),
            _subs: new Set(),
            _dirty: true,
            _hasValue: false,
            _value: undefined,
            _fn: fn,
            get() {
                if (!item._alive)
                    throw new Error('disposed derived');
                if (stack.includes(item))
                    throw new Error('reactive cycle');
                if (item._dirty)
                    item._recompute();
                if (owner) {
                    owner._deps.add(item);
                    item._dependents.add(owner);
                }
                return item._value;
            },
            subscribe(fn) {
                if (!item._alive)
                    throw new Error('disposed derived');
                item._subs.add(fn);
                // Track dependencies before the first external read, or a
                // later signal change has no edge to this subscriber.
                if (item._dirty)
                    item._recompute();
                return () => item._subs.delete(fn);
            },
            dispose() {
                if (!item._alive)
                    return;
                item._alive = false;
                for (const dep of item._deps)
                    dep._dependents.delete(item);
                item._deps.clear();
                item._subs.clear();
                item._dependents.clear();
                pending.delete(item);
            },
            _mark() {
                if (!item._alive)
                    return;
                const wasDirty = item._dirty;
                item._dirty = true;
                pending.add(item);
                if (wasDirty)
                    return;
                for (const dep of [...item._dependents])
                    dep._mark();
            },
            _recompute() {
                for (const dep of item._deps)
                    dep._dependents.delete(item);
                item._deps = new Set();
                const prevOwner = owner;
                stack.push(item);
                owner = item;
                try {
                    item._value = fn();
                    item._dirty = false;
                    item._hasValue = true;
                    pending.delete(item);
                } finally {
                    owner = prevOwner;
                    stack.pop();
                }
                for (const dep of item._deps)
                    dep._dependents.add(item);
            },
            _emit() {
                const value = item._value;
                for (const sub of [...item._subs])
                    sub(value);
            },
        };
        return item;
    }

    function transaction(fn) {
        depth++;
        try {
            return fn();
        } finally {
            depth--;
            if (depth === 0)
                flush();
        }
    }

    return {signal, derived, transaction};
}
