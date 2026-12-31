/** One layer model for GTK swatches, pinned folders and the opening flight.
 * Keep 'native' and 'stacked' as the persisted IDs from older versions.
 * Every base is a fading-stack layout; 2 × 2 is the grid member of that family. */
import {childWorldRect} from '../engine/index.js';

export const FOLDER_ICONS = Object.freeze({
    pile: {name: 'Pile', spread: 18, fade: 34},
    stacked: {name: 'Cascade', spread: 30, fade: 34},
    rise: {name: 'Rise', spread: 40, fade: 26},
    fan: {name: 'Fan', spread: 52, fade: 16},
    native: {name: '2 × 2', spread: 12, fade: 18, plate: true},
    diamond: {name: 'Diamond', spread: 14, fade: 12, plate: true},
});

export const FOLDER_KEYS = ['folder-preview', 'custom-folder-icons', 'active-folder-icon',
    'folder-open-style', 'custom-folder-opens', 'active-folder-open', 'folder-open-magnify',
    'folder-stack-duration', 'folder-cloud-layouts', 'folder-cloud-size', 'folder-cloud-columns',
    'folder-cloud-snap', 'folder-cloud-labels'];

export const ICON_LIMITS = {layers: [1, 4, 1], spread: [0, 60, 1], fade: [0, 75, 1], size: [55, 100, 1]};

export function readFolderIcon(raw) {
    try {
        const item = JSON.parse(raw);
        if (item?.v === 1 && typeof item.base === 'string' && Object.hasOwn(FOLDER_ICONS, item.base) &&
            typeof item.id === 'string' && item.id && typeof item.name === 'string' && item.name.trim() &&
            item.values && typeof item.values === 'object' && !Array.isArray(item.values))
            return item;
    } catch {
        // Skip malformed entries without dropping them on the next save.
    }
    return null;
}

export function folderIcon(base, overrides = {}) {
    const spec = FOLDER_ICONS[base] ?? FOLDER_ICONS.native;
    const id = FOLDER_ICONS[base] ? base : 'native';
    const result = {base: id, layers: 4, spread: spec.spread, fade: spec.fade, size: 100,
        plate: !!spec.plate, flip: false};
    for (const [key, [min, max]] of Object.entries(ICON_LIMITS)) {
        const value = overrides[key];
        if (Number.isInteger(value) && value >= min && value <= max)
            result[key] = value;
    }
    for (const key of ['flip', 'plate']) {
        if (typeof overrides[key] === 'boolean')
            result[key] = overrides[key];
    }
    return result;
}

export function selectedFolderIcon(settings) {
    const stored = settings.get_string('folder-preview');
    const base = Object.hasOwn(FOLDER_ICONS, stored) ? stored : 'native';
    const id = settings.get_string('active-folder-icon');
    const item = id && settings.get_strv('custom-folder-icons').map(readFolderIcon)
        .find(copy => copy?.id === id && copy.base === base);
    return folderIcon(base, item?.values);
}

/** Index zero is the front app. Hidden layers still have an origin for
 * opening, but never paint over the four visible apps in the folded tile. */
export function pileLayer(slot, index, count, look = folderIcon('stacked'), rtl = false) {
    const n = Math.max(1, Math.min(count, look.layers));
    const i = Math.min(index, n - 1);
    const rank = n > 1 ? i / (n - 1) : 0;
    const spread = look.spread / 100;
    let x = 0.5, y = 0.5, edge = 1;
    if (n > 1) {
        switch (look.base) {
        case 'native':
            x = 0.25 + (i % 2) * 0.5;
            y = 0.25 + Math.floor(i / 2) * 0.5;
            edge = 0.5 * (1 - spread * 0.85);
            break;
        case 'diamond':
            edge = 0.46 * (1 - spread * 0.7);
            x = [0.5, 0.22, 0.78, 0.5][i] ?? 0.5;
            y = [0.78, 0.5, 0.5, 0.22][i] ?? 0.5;
            break;
        case 'fan':
            edge = 1 - spread;
            x += (rank - 0.5) * spread;
            y += (0.42 - Math.sin(Math.PI * rank) * 0.84) * spread;
            break;
        case 'pile':
            edge = 0.9 - spread * 0.18;
            x += (rank - 0.5) * spread * 0.22;
            y -= (rank - 0.5) * spread * 0.28;
            break;
        case 'rise':
            edge = 1 - spread * 0.72;
            y -= (rank - 0.5) * spread;
            break;
        default:
            edge = 1 - spread;
            x += (rank - 0.5) * spread;
            y -= (rank - 0.5) * spread;
        }
    }
    const scale = look.size / 100;
    edge *= scale;
    x = 0.5 + (x - 0.5) * scale * (rtl !== look.flip ? -1 : 1);
    y = 0.5 + (y - 0.5) * scale * (look.base === 'rise' && look.flip ? -1 : 1);
    const u = Math.max(0, Math.min(1 - edge, x - edge / 2));
    const v = Math.max(0, Math.min(1 - edge, y - edge / 2));
    return {
        rect: childWorldRect(slot, {u, v, w: edge, h: edge}),
        alpha: index < n ? (1 - look.fade / 100) ** index : 0,
    };
}
