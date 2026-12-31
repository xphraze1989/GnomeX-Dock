/**
 * One background owner per dock. The actor stays put for layout and Shell
 * integration; only the active renderer may style it or supply extra layers.
 */
import {BASE_THEMES, rgb} from '../appearance.js';
import {reflectionRange, shelfMetrics} from './layout/strip.js';
import {MavericksShelf} from './theme/mavericksShelf.js';

const BACKGROUND_CLASS = {
    native: 'dash-background',
    css: 'gnomex-dock-background',
    shelf: 'gnomex-shelf-background',
};

// Blur my Shell 81 discovers new dashes, but doesn't prune an existing
// surface when its host stops being a dash. Use its own per-dock teardown:
// it also disconnects deferred updates, removes style overrides and releases
// the pipeline. Never disable blur globally or destroy a foreign actor.
function releaseDashBlur(actor, background) {
    const blur = global.blur_my_shell?._dash_to_dock_blur;
    if (!blur)
        return;
    try {
        blur.pending_docks?.get?.(actor)?.destroy?.();
        if (Array.isArray(blur.dashes)) {
            for (const surface of [...blur.dashes]) {
                if (surface.dash === actor && surface.dash_background === background)
                    surface.remove_dash_blur?.();
            }
        }
    } catch (error) {
        console.warn('GnomeX Dock: could not release the native dash blur', error);
    }
}

export class DockTheme {
    constructor(actor, background, reflectionLayers) {
        this._actor = actor;
        this._background = background;
        this._shelf = new MavericksShelf(background, reflectionLayers);
        this._renderer = null;
        this._name = null;
    }

    get metrics() {
        return this._shelf.metrics;
    }

    apply({theme, appearance}) {
        const spec = BASE_THEMES[theme];
        const changed = this._renderer !== spec.renderer;
        if (changed)
            this._leaveRenderer();
        if (theme !== this._name) {
            if (this._name)
                this._actor.remove_style_class_name(`theme-${this._name}`);
            this._actor.add_style_class_name(`theme-${theme}`);
            this._name = theme;
        }
        const bg = this._background;
        if (changed) {
            this._renderer = spec.renderer;
            bg.add_style_class_name(BACKGROUND_CLASS[this._renderer]);
            bg.show();
        }
        switch (this._renderer) {
        case 'native':
            if (changed) {
                bg.set_style('padding: 0; margin: 0;');
                this._actor.set_style('padding: 0;');
                this._actor._background = bg;
                this._actor.name = 'dash';
                this._discover = true;
            }
            break;
        case 'shelf':
            this._appearance = appearance;
            this._shelf.attach(appearance, shelfMetrics(appearance.iconSize, appearance));
            break;
        case 'css': {
            const {fill, opacity, cornerRadius, border, borderAlpha, borderWidth, shadow} = appearance;
            bg.set_style(`background-color: rgba(${rgb(fill)},${opacity}); border-radius: ${cornerRadius}px; ` +
                `border: ${borderWidth}px solid rgba(${rgb(border)},${borderAlpha / 100}); ` +
                `box-shadow: 0 8px 28px rgba(0,0,0,${shadow / 100});`);
            break;
        }
        }
    }

    sync(allocation, glass, monitorHeight, progress) {
        if (this._renderer === 'shelf') {
            const {front, back} = this.metrics;
            this._shelf.sync(allocation, glass, reflectionRange(front - back, monitorHeight, progress, this._appearance));
        }
        if (this._discover && this._background.width > 1 && this._actor.get_parent()) {
            this._discover = false;
            const blur = global.blur_my_shell?._dash_to_dock_blur;
            if (blur?.enabled)
                blur.queue_discovery?.();
        }
    }

    _leaveRenderer() {
        if (!this._renderer)
            return;
        if (this._renderer === 'native') {
            // Withdraw the discovery target before teardown emits child-removed.
            this._discover = false;
            this._actor.name = 'gnomex-dock';
            this._actor._background = null;
            releaseDashBlur(this._actor, this._background);
            this._actor.set_style('');
        } else if (this._renderer === 'shelf') {
            this._shelf.detach();
        }
        this._background.remove_style_class_name(BACKGROUND_CLASS[this._renderer]);
        this._background.set_style('');
        this._renderer = null;
    }

    destroy() {
        this._leaveRenderer();
        if (this._name)
            this._actor.remove_style_class_name(`theme-${this._name}`);
        this._name = null;
    }
}
