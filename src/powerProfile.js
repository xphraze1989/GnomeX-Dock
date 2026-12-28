/**
 * Reads the desktop power profile (power-saver, balanced, performance).
 * The service is power-profiles-daemon on the system bus.
 *
 * The proxy is created asynchronously so a slow or missing daemon never
 * blocks the compositor. stopPowerProfile() drops every reference; the
 * shell calls it from disable() and prefs from its window close.
 */

import Gio from 'gi://Gio';

const BUS_NAME = 'net.hadess.PowerProfiles';
const OBJECT_PATH = '/net/hadess/PowerProfiles';
const INTERFACE = 'net.hadess.PowerProfiles';

let _proxy = null;
let _proxyChangedId = 0;
let _cancellable = null;
let _profile = 'unknown';
const _listeners = new Set();

/**
 * Start watching (once) and add an optional listener.
 * @returns {() => void} removes this listener only
 */
export function watchPowerProfile(onChange) {
    if (onChange)
        _listeners.add(onChange);
    if (!_proxy && !_cancellable)
        _connect();
    return () => _listeners.delete(onChange);
}

export function stopPowerProfile() {
    _cancellable?.cancel();
    _cancellable = null;
    if (_proxy && _proxyChangedId)
        _proxy.disconnect(_proxyChangedId);
    _proxyChangedId = 0;
    _proxy = null;
    _listeners.clear();
    _profile = 'unknown';
}

export function powerProfile() {
    return _profile;
}

export function isPowerSaver() {
    return _profile === 'power-saver';
}

function _connect() {
    const cancellable = new Gio.Cancellable();
    _cancellable = cancellable;
    Gio.DBusProxy.new_for_bus(
        Gio.BusType.SYSTEM,
        Gio.DBusProxyFlags.NONE,
        null,
        BUS_NAME,
        OBJECT_PATH,
        INTERFACE,
        cancellable,
        (_source, result) => {
            if (cancellable.is_cancelled())
                return;
            _cancellable = null;
            try {
                _proxy = Gio.DBusProxy.new_for_bus_finish(result);
            } catch (e) {
                console.error('GnomeX Dock: power profile unavailable', e);
                return;
            }
            _proxyChangedId = _proxy.connect('g-properties-changed', () => {
                _read();
                _emit();
            });
            _read();
            _emit();
        });
}

function _read() {
    const unpacked = _proxy?.get_cached_property('ActiveProfile')?.unpack();
    _profile = typeof unpacked === 'string' && unpacked ? unpacked : 'unknown';
}

function _emit() {
    for (const listener of _listeners) {
        try {
            listener(_profile);
        } catch (e) {
            console.error('GnomeX Dock: power profile listener failed', e);
        }
    }
}
