/**
 * Loads animations/*.anim from the extension directory.
 * The shell and the preferences window both read this folder.
 */

import Gio from 'gi://Gio';

import {BASE_ANIMATIONS, DEFAULT_ANIMATION, animationChoice, compilePreset, readAnimation} from './animationPresets.js';

const sources = new Map();
const compiled = new Map();

export function loadAnimationLibrary(rootPath) {
    sources.clear();
    compiled.clear();
    const dir = Gio.File.new_for_path(`${rootPath}/animations`);
    for (const {file} of Object.values(BASE_ANIMATIONS)) {
        if (sources.has(file))
            continue;
        try {
            const [, bytes] = dir.get_child(`${file}.anim`).load_contents(null);
            sources.set(file, new TextDecoder().decode(bytes));
        } catch (e) {
            console.error(`GnomeX Dock: ${file}.anim was not loaded`, e);
        }
    }
}

export function buildAnimation(base, duration, values) {
    const source = sources.get(BASE_ANIMATIONS[base].file);
    return compilePreset(source, base, duration, values);
}

/** Keep the latest version per direction. Active flights retain their own
 * immutable choice until they settle, even if the editor changes it. */
export function windowAnimation(cfg, restoring) {
    const id = restoring ? cfg.genieUnminimize : cfg.genieMinimize;
    const {base, values} = animationChoice(id, cfg.customAnimations.map(readAnimation).filter(Boolean));
    const key = JSON.stringify([base, cfg.genieDuration, values]);
    for (const previous of compiled.values()) {
        if (previous.key === key) {
            compiled.set(restoring, previous);
            return previous.animation;
        }
    }
    try {
        const animation = buildAnimation(base, cfg.genieDuration, values);
        compiled.set(restoring, {key, animation});
        return animation;
    } catch (error) {
        console.error(`GnomeX Dock: could not load ${base}`, error);
        return base !== DEFAULT_ANIMATION && sources.has(DEFAULT_ANIMATION)
            ? buildAnimation(DEFAULT_ANIMATION, cfg.genieDuration) : null;
    }
}
