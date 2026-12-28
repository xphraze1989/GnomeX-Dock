/**
 * Trash and removable/network mount items for the dock.
 */

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

import * as ShellMountOperation from 'resource:///org/gnome/shell/ui/shellMountOperation.js';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {makeLocationItem} from '../items.js';

const TRASH_URI = 'trash:///';
const TRASH_DEBOUNCE_MS = 1000;

const NautilusFileOperations2Iface = `
<node>
  <interface name="org.gnome.Nautilus.FileOperations2">
    <method name="EmptyTrash">
      <arg type="b" name="ask_confirmation" direction="in"/>
      <arg type="a{sv}" name="platform_data" direction="in"/>
    </method>
  </interface>
</node>`;

const NautilusFileOperations2Proxy =
    Gio.DBusProxy.makeProxyWrapper(NautilusFileOperations2Iface);

function nautilusPlatformData(timestamp = global.get_current_time()) {
    return {
        'parent-handle': new GLib.Variant('s', ''),
        'timestamp': new GLib.Variant('u', timestamp),
        'window-position': new GLib.Variant('s', 'center'),
    };
}

function emptyTrash() {
    const proxy = new NautilusFileOperations2Proxy(
        Gio.DBus.session,
        'org.gnome.Nautilus',
        '/org/gnome/Nautilus/FileOperations2',
        (_p, error) => {
            if (error)
                console.error('GnomeX Dock: Nautilus FileOperations2 error', error);
        });
    proxy.EmptyTrashRemote(true, nautilusPlatformData(), (_p, error) => {
        if (error)
            console.error('GnomeX Dock: EmptyTrash failed', error);
    });
}

function mountOpFor(source) {
    try {
        if (!ShellMountOperation?.ShellMountOperation)
            return null;
        const op = new ShellMountOperation.ShellMountOperation(source);
        return op.mountOp ?? op;
    } catch {
        return null;
    }
}

export class LocationsManager {
    /**
     * @param {object} opts
     * @param {import('../settings.js').Settings} opts.settings
     * @param {import('../items.js').ItemModel} opts.model
     * @param {import('../dockManager.js').DockManager} opts.manager
     */
    constructor({settings, model, manager}) {
        this.settings = settings;
        this.model = model;
        this.manager = manager;

        this._enabled = false;
        this._trashMonitor = null;
        this._trashMonitorId = 0;
        this._trashDebounceId = 0;
        this._trashCount = 0;
        this._volumeMonitor = null;
        this._volumeSignalIds = [];
        this._cancellable = null;
    }

    enable() {
        if (this._enabled)
            return;
        this._enabled = true;
        this._cancellable = new Gio.Cancellable();
        this.update();
    }

    update() {
        if (!this._enabled)
            return;

        this._teardownTrash();
        this._teardownMounts();

        const showTrash = this.settings.getBoolean('show-trash');
        const showMounts = this.settings.getBoolean('show-mounts');

        if (showTrash)
            this._setupTrash();
        if (showMounts)
            this._setupMounts();

        this._publish();
    }

    _publish() {
        const items = [];
        if (this.settings.getBoolean('show-mounts'))
            items.push(...this._buildMountItems());
        if (this.settings.getBoolean('show-trash'))
            items.push(this._buildTrashItem());
        this.model?.setLocationItems?.(items);
    }

    _buildTrashItem() {
        const empty = this._trashCount === 0;
        const actions = [];
        if (!empty) {
            actions.push({
                id: 'empty-trash',
                label: _('Empty Trash'),
                run: () => emptyTrash(),
            });
        }
        return makeLocationItem({
            id: 'trash',
            name: _('Trash'),
            uri: TRASH_URI,
            iconName: empty ? 'user-trash' : 'user-trash-full',
            empty,
            itemCount: this._trashCount,
            actions,
        });
    }

    _setupTrash() {
        try {
            const file = Gio.File.new_for_uri(TRASH_URI);
            this._trashMonitor = file.monitor_directory(
                Gio.FileMonitorFlags.NONE, this._cancellable);
            this._trashMonitorId = this._trashMonitor.connect('changed', () =>
                this._scheduleTrashRefresh());
            this._refreshTrashCount();
        } catch (e) {
            console.error('GnomeX Dock: cannot monitor trash', e);
            this._trashMonitor = null;
        }
    }

    _scheduleTrashRefresh() {
        if (this._trashDebounceId) {
            GLib.source_remove(this._trashDebounceId);
            this._trashDebounceId = 0;
        }
        this._trashDebounceId = GLib.timeout_add(
            GLib.PRIORITY_DEFAULT,
            TRASH_DEBOUNCE_MS,
            () => {
                this._trashDebounceId = 0;
                this._refreshTrashCount();
                this._publish();
                return GLib.SOURCE_REMOVE;
            });
    }

    _refreshTrashCount() {
        try {
            const file = Gio.File.new_for_uri(TRASH_URI);
            const info = file.query_info(
                Gio.FILE_ATTRIBUTE_TRASH_ITEM_COUNT,
                Gio.FileQueryInfoFlags.NONE,
                null);
            this._trashCount = info.get_attribute_uint32(
                Gio.FILE_ATTRIBUTE_TRASH_ITEM_COUNT);
        } catch {
            this._trashCount = 0;
        }
    }

    _teardownTrash() {
        if (this._trashDebounceId) {
            GLib.source_remove(this._trashDebounceId);
            this._trashDebounceId = 0;
        }
        if (this._trashMonitor && this._trashMonitorId) {
            try {
                this._trashMonitor.disconnect(this._trashMonitorId);
            } catch {
                // ignore
            }
        }
        this._trashMonitorId = 0;
        this._trashMonitor = null;
    }

    _setupMounts() {
        this._volumeMonitor = Gio.VolumeMonitor.get();
        const vm = this._volumeMonitor;
        const refresh = () => this._publish();

        this._volumeSignalIds = [
            vm.connect('volume-added', refresh),
            vm.connect('volume-removed', refresh),
            vm.connect('volume-changed', refresh),
            vm.connect('mount-added', refresh),
            vm.connect('mount-removed', refresh),
            vm.connect('mount-changed', refresh),
        ];
    }

    _teardownMounts() {
        if (this._volumeMonitor) {
            for (const id of this._volumeSignalIds) {
                try {
                    this._volumeMonitor.disconnect(id);
                } catch {
                    // ignore
                }
            }
        }
        this._volumeSignalIds = [];
        this._volumeMonitor = null;
    }

    _buildMountItems() {
        const onlyMounted = this.settings.getBoolean('show-mounts-only-mounted');
        const showNetwork = this.settings.getBoolean('show-mounts-network');
        const vm = this._volumeMonitor ?? Gio.VolumeMonitor.get();
        const items = [];

        for (const volume of vm.get_volumes()) {
            const classId = volume.get_identifier('class');
            if (!showNetwork && classId === 'network')
                continue;

            const mount = volume.get_mount();
            if (mount) {
                if (mount.is_shadowed())
                    continue;
                if (!mount.can_eject() && !mount.can_unmount())
                    continue;
            } else {
                if (onlyMounted)
                    continue;
                if (!volume.can_mount() && !volume.can_eject())
                    continue;
            }

            items.push(this._makeVolumeItem(volume, mount));
        }

        return items;
    }

    _makeVolumeItem(volume, mount) {
        const uuid = volume.get_identifier('uuid') ||
            volume.get_identifier('unix-device') ||
            volume.get_name() ||
            'volume';
        const uri = mount?.get_root?.()?.get_uri?.() ?? null;
        const icon = volume.get_icon?.() ??
            Gio.ThemedIcon.new('drive-removable-media');
        const actions = [];

        if (!mount && volume.can_mount()) {
            actions.push({
                id: 'mount',
                label: _('Mount'),
                run: () => this._mountVolume(volume),
            });
        }
        if (mount?.can_unmount?.()) {
            actions.push({
                id: 'unmount',
                label: _('Unmount'),
                run: () => this._unmountMount(mount),
            });
        }
        if (mount?.can_eject?.() || volume.can_eject()) {
            actions.push({
                id: 'eject',
                label: _('Eject'),
                run: () => {
                    if (mount?.can_eject?.())
                        this._ejectMount(mount);
                    else
                        this._ejectVolume(volume);
                },
            });
        }

        return makeLocationItem({
            id: `mount:${uuid}`,
            name: volume.get_name() || 'Volume',
            uri,
            icon,
            iconName: 'drive-removable-media',
            volume,
            mount,
            actions,
        });
    }

    _mountVolume(volume) {
        const op = mountOpFor(volume);
        volume.mount(Gio.MountMountFlags.NONE, op, this._cancellable, (_v, res) => {
            try {
                volume.mount_finish(res);
            } catch (e) {
                if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                    console.error('GnomeX Dock: mount failed', e);
            }
            this._publish();
        });
    }

    _unmountMount(mount) {
        const op = mountOpFor(mount);
        mount.unmount_with_operation(
            Gio.MountUnmountFlags.NONE, op, this._cancellable, (_m, res) => {
                try {
                    mount.unmount_with_operation_finish(res);
                } catch (e) {
                    if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                        console.error('GnomeX Dock: unmount failed', e);
                }
                this._publish();
            });
    }

    _ejectMount(mount) {
        const op = mountOpFor(mount);
        mount.eject_with_operation(
            Gio.MountUnmountFlags.NONE, op, this._cancellable, (_m, res) => {
                try {
                    mount.eject_with_operation_finish(res);
                } catch (e) {
                    if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                        console.error('GnomeX Dock: eject failed', e);
                }
                this._publish();
            });
    }

    _ejectVolume(volume) {
        const op = mountOpFor(volume);
        volume.eject_with_operation(
            Gio.MountUnmountFlags.NONE, op, this._cancellable, (_v, res) => {
                try {
                    volume.eject_with_operation_finish(res);
                } catch (e) {
                    if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                        console.error('GnomeX Dock: eject volume failed', e);
                }
                this._publish();
            });
    }

    destroy() {
        this._teardownTrash();
        this._teardownMounts();
        this._cancellable?.cancel();
        this._cancellable = null;
        this.model?.setLocationItems?.([]);
        this._enabled = false;
        this.model = null;
        this.manager = null;
        this.settings = null;
    }
}
