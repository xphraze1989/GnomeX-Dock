/** Shared by GTK preferences and Shell. Only named copies are writable.
 * The original settings seed the built-ins, including on existing installs. */
export const BASE_THEMES = Object.freeze({
    'dark-glass': {name: 'Dark glass', renderer: 'css', fill: '#1e1e20', border: '#ffffff', borderAlpha: 12, shadow: 35},
    'light-glass': {name: 'Light glass', renderer: 'css', fill: '#f5f5f7', border: '#000000', borderAlpha: 8, shadow: 18},
    'solid': {name: 'Solid', renderer: 'css', fill: '#282828', border: '#ffffff', borderAlpha: 6, shadow: 35},
    'gnome': {name: 'GNOME', renderer: 'native'},
    'mavericks-light': {name: 'Mavericks Light', renderer: 'shelf', rear: '#707f8f', front: '#f5faff', lipColor: '#75828f', mirror: 49},
    'mavericks-dark': {name: 'Mavericks Dark', renderer: 'shelf', rear: '#0e131a', front: '#4d5561', lipColor: '#171b20', mirror: 62},
});
for (const theme of Object.values(BASE_THEMES))
    Object.freeze(theme);

// Min, max and step are also the editor's adjustment limits.
export const LIMITS = {
    iconSize: [24, 96, 1], iconSpacing: [0, 32, 1],
    paddingX: [0, 64, 1], paddingY: [0, 40, 1],
    opacity: [0.2, 1, 0.01], cornerRadius: [0, 40, 1],
    borderWidth: [0, 6, 1], borderAlpha: [0, 100, 1], shadow: [0, 100, 1],
    apron: [12, 45, 1], overlap: [12, 60, 1], lip: [4, 20, 0.1], inset: [5, 90, 1],
    reach: [1, 8, 0.1], overviewReach: [0, 60, 0.1],
    mirror: [0, 100, 1], softness: [0, 3, 0.05], glint: [0, 100, 1],
    contact: [0, 100, 1], perspective: [0, 100, 1],
};
export const INDICATORS = ['dot', 'dots', 'line', 'none'];

/** A material edit must not restart layout, hover or autohide. */
export function changesDockLayout(previous, next) {
    if (BASE_THEMES[previous.theme].renderer !== BASE_THEMES[next.theme].renderer)
        return true;
    return ['iconSize', 'iconSpacing', 'paddingX', 'paddingY', 'apron', 'overlap', 'lip', 'inset']
        .some(key => previous.appearance[key] !== next.appearance[key]);
}

export function baseAppearance(base, settings) {
    const spec = BASE_THEMES[base];
    const values = {
        iconSize: settings.get_int('icon-size'),
        iconSpacing: settings.get_int('icon-spacing'),
        runningIndicator: settings.get_string('running-indicator'),
    };
    if (spec.renderer !== 'native') {
        Object.assign(values, {
            opacity: settings.get_double('opacity'),
            cornerRadius: settings.get_int('corner-radius'),
        });
    }
    if (spec.renderer === 'shelf') {
        return {...values, rear: spec.rear, front: spec.front, lipColor: spec.lipColor,
            apron: 24, overlap: 31, lip: 8.3, inset: 43, reach: 4, overviewReach: 100 / 3,
            mirror: spec.mirror, softness: 1, glint: 52, contact: 34, perspective: 28};
    }
    if (spec.renderer === 'css') {
        Object.assign(values, {fill: spec.fill, border: spec.border, borderWidth: 1,
            borderAlpha: spec.borderAlpha, shadow: spec.shadow});
    }
    return {...values, paddingX: 14, paddingY: 8};
}

export function resolveAppearance(base, settings, overrides = {}) {
    const values = baseAppearance(base, settings);
    for (const key of Object.keys(values)) {
        const value = overrides?.[key];
        // Icon size, spacing and the running mark are dock-wide, not theme copies.
        if (key === 'iconSize' || key === 'iconSpacing' || key === 'runningIndicator')
            continue;
        if (LIMITS[key]) {
            const [min, max, step] = LIMITS[key];
            if (Number.isFinite(value) && value >= min && value <= max &&
                (step !== 1 || Number.isInteger(value)))
                values[key] = value;
        } else if (typeof value === 'string' && /^#[a-f0-9]{6}$/i.test(value)) {
            values[key] = value;
        }
    }
    return values;
}

export function rgb(hex) {
    return [1, 3, 5].map(i => Number.parseInt(hex.slice(i, i + 2), 16));
}

export function readTheme(raw) {
    try {
        const item = JSON.parse(raw);
        if (item?.v === 1 && Object.hasOwn(BASE_THEMES, item.base) &&
            typeof item.id === 'string' && item.id && typeof item.name === 'string' &&
            item.name.trim() && item.values && typeof item.values === 'object' && !Array.isArray(item.values))
            return item;
    } catch {
        // One broken entry must not hide the rest or be lost on the next save.
    }
    return null;
}

export function selectedAppearance(settings) {
    const theme = settings.get_string('theme');
    const id = settings.get_string('active-custom-theme');
    const copy = id && settings.get_strv('custom-themes').map(readTheme)
        .find(item => item?.id === id && item.base === theme);
    const appearance = resolveAppearance(theme, settings, copy?.values);
    const {iconSize, iconSpacing, runningIndicator} = appearance;
    return {theme, appearance, iconSize, iconSpacing, runningIndicator};
}
