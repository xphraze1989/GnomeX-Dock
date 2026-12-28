/**
 * Loads animations/*.anim from the extension directory.
 * The shell and the preferences window both read this folder.
 */

import Gio from 'gi://Gio';

import {compileAnimation} from '../engine/index.js';

let _byId = new Map();

export function loadAnimationLibrary(rootPath) {
    const next = new Map();
    const dir = Gio.File.new_for_path(`${rootPath}/animations`);
    let enumerator = null;
    try {
        enumerator = dir.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
    } catch (e) {
        console.error('GnomeX Dock: no animations folder', e);
        _byId = next;
        return;
    }
    while (true) {
        let info = null;
        try {
            info = enumerator.next_file(null);
        } catch (e) {
            console.error('GnomeX Dock: animation folder read failed', e);
            break;
        }
        if (!info)
            break;
        const filename = info.get_name();
        if (!filename.endsWith('.anim'))
            continue;
        const id = filename.slice(0, -5);
        const file = dir.get_child(filename);
        try {
            const [, bytes] = file.load_contents(null);
            const text = typeof bytes === 'string'
                ? bytes
                : new TextDecoder().decode(bytes);
            next.set(id, compileAnimation(text, id));
        } catch (e) {
            console.error(`GnomeX Dock: ${filename} was not loaded`, e);
        }
    }
    try {
        enumerator.close(null);
    } catch {
        // already closed
    }
    _byId = next;
}

export function animationById(id) {
    return _byId.get(id) ?? _byId.get('classic') ?? null;
}

export function animationsForRole(role) {
    return [..._byId.values()]
        .filter(anim => anim.roles.includes(role))
        .sort((a, b) => a.name.localeCompare(b.name));
}
