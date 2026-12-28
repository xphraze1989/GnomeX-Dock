/**
 * Unity LauncherEntry remote model — owns com.canonical.Unity on the session bus.
 */

import Gio from 'gi://Gio';

const ENTRY_DEFAULTS = Object.freeze({
    count: 0,
    'count-visible': false,
    progress: 0,
    'progress-visible': false,
    urgent: false,
    quicklist: null,
});

function normalizeAppId(appUri) {
    if (!appUri || typeof appUri !== 'string')
        return null;
    return appUri.replace(/^\w+:\/\//, '');
}

function emptyEntry() {
    return {
        count: ENTRY_DEFAULTS.count,
        'count-visible': ENTRY_DEFAULTS['count-visible'],
        progress: ENTRY_DEFAULTS.progress,
        'progress-visible': ENTRY_DEFAULTS['progress-visible'],
        urgent: ENTRY_DEFAULTS.urgent,
        quicklist: ENTRY_DEFAULTS.quicklist,
    };
}

export class LauncherAPI {
    constructor() {
        /** @type {Map<string, object>} */
        this._entries = new Map();
        this._unityBusId = 0;
        this._updateSubId = 0;
        this._nameOwnerSubId = 0;
        /** sender → Map(appId → entry props) for cleanup on name loss */
        this._bySender = new Map();

        this._updateSubId = Gio.DBus.session.signal_subscribe(
            null,
            'com.canonical.Unity.LauncherEntry',
            'Update',
            null,
            null,
            Gio.DBusSignalFlags.NONE,
            (_connection, senderName, _objectPath, _iface, _signal, parameters) => {
                const [appUri, properties] = parameters.deep_unpack();
                this._onUpdate(senderName, appUri, properties);
            });

        this._nameOwnerSubId = Gio.DBus.session.signal_subscribe(
            'org.freedesktop.DBus',
            'org.freedesktop.DBus',
            'NameOwnerChanged',
            '/org/freedesktop/DBus',
            null,
            Gio.DBusSignalFlags.NONE,
            (_connection, _sender, _objectPath, _iface, _signal, parameters) => {
                const [, before, after] = parameters.deep_unpack();
                this._onNameOwnerChanged(before, after);
            });

        this._unityBusId = Gio.DBus.session.own_name(
            'com.canonical.Unity',
            Gio.BusNameOwnerFlags.ALLOW_REPLACEMENT | Gio.BusNameOwnerFlags.REPLACE,
            null,
            () => {
                this._unityBusId = 0;
            });
    }

    /**
     * @param {string} appId desktop id (with or without .desktop)
     * @returns {object}
     */
    getEntry(appId) {
        if (!appId)
            return emptyEntry();
        const direct = this._entries.get(appId);
        if (direct)
            return direct;
        if (!appId.endsWith('.desktop')) {
            const withDesktop = this._entries.get(`${appId}.desktop`);
            if (withDesktop)
                return withDesktop;
        }
        return this._entries.get(appId) ?? emptyEntry();
    }

    _onUpdate(senderName, appUri, properties) {
        if (!senderName)
            return;

        const appId = normalizeAppId(appUri);
        if (!appId)
            return;

        let senderMap = this._bySender.get(senderName);
        if (!senderMap) {
            senderMap = new Map();
            this._bySender.set(senderName, senderMap);
        }

        let remote = senderMap.get(appId);
        if (!remote) {
            remote = emptyEntry();
            senderMap.set(appId, remote);
        }

        for (const name of Object.keys(properties)) {
            try {
                remote[name] = properties[name].unpack();
            } catch {
                // ignore unpack failures for unexpected variants
            }
        }

        const entry = {...emptyEntry(), ...remote};
        this._entries.set(appId, entry);
    }

    _onNameOwnerChanged(before, after) {
        if (!before || !this._bySender.has(before))
            return;

        const remoteMap = this._bySender.get(before);
        this._bySender.delete(before);

        if (after && !this._bySender.has(after)) {
            this._bySender.set(after, remoteMap);
            return;
        }

        for (const appId of remoteMap.keys())
            this._entries.delete(appId);
    }

    destroy() {
        if (this._updateSubId) {
            Gio.DBus.session.signal_unsubscribe(this._updateSubId);
            this._updateSubId = 0;
        }
        if (this._nameOwnerSubId) {
            Gio.DBus.session.signal_unsubscribe(this._nameOwnerSubId);
            this._nameOwnerSubId = 0;
        }
        if (this._unityBusId) {
            Gio.DBus.session.unown_name(this._unityBusId);
            this._unityBusId = 0;
        }
        this._entries.clear();
        this._bySender.clear();
    }
}
