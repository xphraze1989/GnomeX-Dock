/** Opening styles for pinned folders. Built-ins seed from the existing
 * duration, magnify and cloud keys so older installs keep their choices. */
export const FOLDER_OPENS = Object.freeze({
    native: {name: 'GNOME folder'},
    straight: {name: 'Straight stack'},
    curved: {name: 'Curved stack'},
    cloud: {name: 'Cloud'},
});

export const OPEN_KEYS = ['folder-open-style', 'custom-folder-opens', 'active-folder-open',
    'folder-open-magnify', 'folder-stack-duration', 'folder-cloud-size', 'folder-cloud-columns',
    'folder-cloud-snap', 'folder-cloud-labels'];

export const OPEN_LIMITS = {
    duration: [100, 1000, 10], spacing: [8, 28, 1], curve: [0, 28, 1],
    size: [32, 88, 4], columns: [3, 8, 1], padding: [8, 36, 1],
};

const MAGNIFY = ['collapse', 'hold'];

function clampInt(value, [min, max], fallback) {
    return Number.isInteger(value) && value >= min && value <= max ? value : fallback;
}

export function readFolderOpen(raw) {
    try {
        const item = JSON.parse(raw);
        if (item?.v === 1 && typeof item.base === 'string' && Object.hasOwn(FOLDER_OPENS, item.base) &&
            typeof item.id === 'string' && item.id && typeof item.name === 'string' && item.name.trim() &&
            item.values && typeof item.values === 'object' && !Array.isArray(item.values))
            return item;
    } catch {
        // Skip malformed entries without dropping them on the next save.
    }
    return null;
}

/** Built-in values follow the live schema keys. Copies keep their own. */
export function folderOpen(base, settings, overrides = {}) {
    const id = Object.hasOwn(FOLDER_OPENS, base) ? base : 'native';
    const result = {
        base: id,
        duration: settings.get_int('folder-stack-duration'),
        magnify: settings.get_string('folder-open-magnify'),
        spacing: 14,
        curve: id === 'curved' ? 14 : 0,
        labels: id === 'cloud' ? settings.get_boolean('folder-cloud-labels') : true,
        size: settings.get_int('folder-cloud-size'),
        columns: settings.get_int('folder-cloud-columns'),
        snap: settings.get_boolean('folder-cloud-snap'),
        padding: 20,
    };
    result.duration = clampInt(overrides.duration, OPEN_LIMITS.duration, result.duration);
    result.spacing = clampInt(overrides.spacing, OPEN_LIMITS.spacing, result.spacing);
    result.curve = clampInt(overrides.curve, OPEN_LIMITS.curve, result.curve);
    result.size = clampInt(overrides.size, OPEN_LIMITS.size, result.size);
    result.columns = clampInt(overrides.columns, OPEN_LIMITS.columns, result.columns);
    result.padding = clampInt(overrides.padding, OPEN_LIMITS.padding, result.padding);
    if (MAGNIFY.includes(overrides.magnify))
        result.magnify = overrides.magnify;
    else if (!MAGNIFY.includes(result.magnify))
        result.magnify = 'collapse';
    for (const key of ['labels', 'snap']) {
        if (typeof overrides[key] === 'boolean')
            result[key] = overrides[key];
    }
    return result;
}

export function selectedFolderOpen(settings) {
    const stored = settings.get_string('folder-open-style');
    const base = Object.hasOwn(FOLDER_OPENS, stored) ? stored : 'native';
    const id = settings.get_string('active-folder-open');
    const item = id && settings.get_strv('custom-folder-opens').map(readFolderOpen)
        .find(copy => copy?.id === id && copy.base === base);
    return folderOpen(base, settings, item?.values);
}
