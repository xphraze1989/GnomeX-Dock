/**
 * The launcher's own app folders (org.gnome.desktop.app-folders).
 * A dock group of apps is one of these folders, not a second list.
 */

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {extractMember, folderOrder, insertMember} from './appFolders/order.js';

const PARENT_SCHEMA = 'org.gnome.desktop.app-folders';
const FOLDER_SCHEMA = 'org.gnome.desktop.app-folders.folder';

function parentSettings() {
    return new Gio.Settings({schema_id: PARENT_SCHEMA});
}

export function appFolderSettings(id) {
    const parent = parentSettings();
    return new Gio.Settings({
        schema_id: FOLDER_SCHEMA,
        path: `${parent.path}folders/${id}/`,
    });
}

export function readAppFolder(id) {
    try {
        const settings = appFolderSettings(id);
        const name = settings.get_string('name') || 'Folder';
        const apps = settings.get_strv('apps').filter(Boolean);
        return {id, name, apps};
    } catch {
        return {id, name: 'Folder', apps: []};
    }
}

function stageNewFolder(parent, appIds, name) {
    const id = GLib.uuid_string_random();
    const settings = appFolderSettings(id);
    settings.delay();
    if (!settings.set_string('name', name || 'Folder') ||
        !settings.set_boolean('translate', false) ||
        !settings.set_strv('apps', [...new Set(appIds.filter(Boolean))]) ||
        !parent.set_strv('folder-children', [...parent.get_strv('folder-children'), id]))
        return null;
    return {id, settings};
}

export function createAppFolder(appIds, name) {
    const parent = parentSettings();
    parent.delay();
    const created = stageNewFolder(parent, appIds, name);
    if (!created)
        throw new Error('Launcher folder settings are read-only');
    created.settings.apply();
    parent.apply();
    return created.id;
}

export function addAppsToFolder(id, appIds) {
    const settings = appFolderSettings(id);
    const apps = settings.get_strv('apps');
    let changed = false;
    for (const appId of appIds) {
        if (appId && !apps.includes(appId)) {
            apps.push(appId);
            changed = true;
        }
    }
    if (changed)
        settings.set_strv('apps', apps);
    return apps;
}

/** One native folder edit per completed drop, never during pointer motion. */
export function reorderFolderApps(id, visible, next) {
    const settings = appFolderSettings(id);
    if (!settings.is_writable('apps') || !global.settings.is_writable('app-picker-layout'))
        return false;
    const order = folderOrder(settings.get_strv('apps'), visible, next);
    return order !== null && settings.set_strv('apps', order);
}

/** Stage both sides before touching the live folder views. Each settings
 * instance is private to this edit, so a rejected drop publishes nothing. */
export function prepareFolderMove(appId, from, to, index, group) {
    if (!global.settings.is_writable('app-picker-layout') || (from && from.id === to?.id))
        return null;
    const parent = parentSettings();
    parent.delay();
    const children = parent.get_strv('folder-children');
    const edits = [];
    for (const folder of [to, from]) {
        if (!folder)
            continue;
        if (!children.includes(folder.id))
            return null;
        const settings = appFolderSettings(folder.id);
        const stored = settings.get_strv('apps');
        const excluded = settings.get_strv('excluded-apps');
        const categories = settings.get_strv('categories');
        const next = folder === to
            ? insertMember(stored, excluded, folder.apps, appId, index)
            : extractMember(stored, excluded, folder.apps, appId, categories.length > 0);
        if (!next)
            return null;
        settings.delay();
        if (!settings.set_strv('apps', next.apps) ||
            (next.excluded.length !== excluded.length && !settings.set_strv('excluded-apps', next.excluded)))
            return null;
        edits.push(settings);
        // Never delete a category rule or a temporarily invisible member.
        if (folder === from && !next.apps.length && !categories.length) {
            if (!parent.set_strv('folder-children', children.filter(id => id !== from.id)))
                return null;
        }
    }
    // Grouping the last app removes one folder and creates another. Both
    // changes must use the same staged folder-children list.
    let created;
    if (group) {
        created = stageNewFolder(parent, [group.id, appId], group.name);
        if (!created)
            return null;
        edits.unshift(created.settings);
    }
    edits.push(parent);
    return {createdId: created?.id, apply: () => edits.forEach(settings => settings.apply())};
}

/** Hide a folder from the launcher. Its apps are not deleted. */
export function removeAppFolder(id) {
    const parent = parentSettings();
    const children = parent.get_strv('folder-children').filter(folderId => folderId !== id);
    parent.set_strv('folder-children', children);
}
