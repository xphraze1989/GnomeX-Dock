/**
 * Per-app notification counts from the shell message tray.
 */

import Gio from 'gi://Gio';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

export class NotificationsMonitor {
    /**
     * @param {object} opts
     * @param {import('../settings.js').Settings} opts.settings
     */
    constructor({settings}) {
        this.settings = settings;
        this._bannerSettings = new Gio.Settings({
            schema_id: 'org.gnome.desktop.notifications',
        });

        /** @type {Record<string, number>} */
        this._appNotifications = Object.create(null);
        this._settingsIds = [];
        this._sourceIds = [];
        this._notificationIds = [];
        this._isEnabled = false;

        this._settingsIds.push([
            this.settings.settings,
            this.settings.settings.connect(
                'changed::show-icons-notifications-counter',
                () => this._updateState()),
        ]);
        this._settingsIds.push([
            this._bannerSettings,
            this._bannerSettings.connect('changed::show-banners',
                () => this._updateState()),
        ]);

        this._updateState();
    }

    get enabled() {
        return this._isEnabled;
    }

    get dndMode() {
        return !this._bannerSettings.get_boolean('show-banners');
    }

    /**
     * @param {string} appId
     * @returns {number}
     */
    getAppNotificationsCount(appId) {
        if (!appId)
            return 0;
        return this._appNotifications[appId] ?? 0;
    }

    _computeEnabled() {
        return this.settings.getBoolean('show-icons-notifications-counter') &&
            this._bannerSettings.get_boolean('show-banners');
    }

    _updateState() {
        const next = this._computeEnabled();
        if (next !== this._isEnabled) {
            this._isEnabled = next;
            this._disconnectSources();
            if (this._isEnabled) {
                this._sourceIds.push(
                    Main.messageTray.connect('source-added',
                        () => this._checkNotifications()));
                this._sourceIds.push(
                    Main.messageTray.connect('source-removed',
                        () => this._checkNotifications()));
            }
        }
        this._checkNotifications();
    }

    _disconnectSources() {
        for (const id of this._sourceIds) {
            try {
                Main.messageTray.disconnect(id);
            } catch {
                // ignore
            }
        }
        this._sourceIds = [];
    }

    _disconnectNotifications() {
        for (const [obj, id] of this._notificationIds) {
            try {
                obj.disconnect(id);
            } catch {
                // ignore
            }
        }
        this._notificationIds = [];
    }

    _checkNotifications() {
        this._appNotifications = Object.create(null);
        this._disconnectNotifications();

        if (!this._isEnabled)
            return;

        const sources = Main.messageTray.getSources?.() ?? [];
        for (const source of sources) {
            this._notificationIds.push([
                source,
                source.connect('notification-added', () => this._checkNotifications()),
            ]);

            const notifications = source.notifications ?? [];
            for (const notification of notifications) {
                const app = notification.source?.app ??
                    notification.source?._app ??
                    source.app ??
                    source._app;
                const appId = app?.get_id?.() ?? app?.id ?? app?._appId;
                if (!appId)
                    continue;

                if (notification.resident) {
                    if (notification.acknowledged)
                        continue;
                    this._notificationIds.push([
                        notification,
                        notification.connect('notify::acknowledged',
                            () => this._checkNotifications()),
                    ]);
                }

                this._notificationIds.push([
                    notification,
                    notification.connect('destroy', () => this._checkNotifications()),
                ]);

                this._appNotifications[appId] =
                    (this._appNotifications[appId] ?? 0) + 1;
            }
        }
    }

    destroy() {
        this._disconnectNotifications();
        this._disconnectSources();
        for (const [obj, id] of this._settingsIds) {
            try {
                obj.disconnect(id);
            } catch {
                // ignore
            }
        }
        this._settingsIds = [];
        this._appNotifications = Object.create(null);
        this._bannerSettings = null;
        this.settings = null;
        this._isEnabled = false;
    }
}
