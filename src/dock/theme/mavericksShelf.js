import Clutter from 'gi://Clutter';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {PaintedRegion} from '../../../engine/adapters/paintedRegion.js';
import {applyPose} from '../../../engine/adapters/slotActor.js';
import {rgb} from '../../appearance.js';
import {createShelfGlassEffect} from './shelfGlassEffect.js';

/** The dock layers stay live in the shader's first texture. The second
 * samples what Shell actually painted, including transitions and overview. */
export class MavericksShelf {
    constructor(background, layers) {
        this._background = background;
        this._layers = layers;
    }

    attach(appearance, metrics) {
        this.metrics = metrics;
        const bg = this._background;
        if (!this._glass) {
            try {
                this._glass = createShelfGlassEffect();
            } catch (e) {
                console.error('GnomeX Dock: shelf shader unavailable', e);
                const {front, opacity, cornerRadius} = appearance;
                bg.set_style(`background-color: rgba(${rgb(front)},${opacity}); border-radius: ${cornerRadius}px;`);
                return;
            }
            this._layout = bg.layout_manager;
            bg.layout_manager = new Clutter.FixedLayout();
            // Keep the texture at the rest allocation even when the outer
            // icons magnify beyond it. The surface itself stretches with them.
            bg.clip_to_allocation = true;
            bg.set_style('');
            bg.add_effect(this._glass.effect);
            this._inputs = this._layers.map(source => {
                const input = new Clutter.Clone({source, reactive: false});
                bg.add_child(input);
                return input;
            });
            this._glass.effect.region = new PaintedRegion(bg, Main.uiGroup);
        }
        this._glass.setMaterial(appearance, metrics);
    }

    sync(allocation, glass, {height, fraction}) {
        if (!this._glass || !(glass.width > 0) || !(height > 0))
            return;
        // Undo the host's horizontal stretch for the input only. This maps
        // every sampled column back to the same stage x as its source icon.
        const scaleX = allocation.width / glass.width;
        const translationX = (allocation.x - glass.x) * scaleX;
        if (scaleX !== this._scale || translationX !== this._offset) {
            const pose = {
                pivotX: 0, pivotY: 0, scaleX, scaleY: 1, translationX,
                translationY: 0,
            };
            for (const input of this._inputs)
                applyPose(input, pose);
            this._scale = scaleX;
            this._offset = translationX;
        }
        const {back, front, lip} = this.metrics;
        const {x, width} = glass;
        const y = glass.y + back;
        this._glass.effect.region.setRegion({x, y: y - height, width, height},
            {x, y, width, height: front - back + lip});
        this._glass.setProjection(glass.width, fraction);
    }

    detach() {
        this.metrics = null;
        if (!this._glass)
            return;
        this._glass.effect.region.destroy();
        this._glass.effect.region = null;
        for (const input of this._inputs)
            input.destroy();
        this._inputs = null;
        const bg = this._background;
        bg.remove_effect(this._glass.effect);
        bg.clip_to_allocation = false;
        bg.layout_manager = this._layout;
        this._layout = null;
        this._glass = null;
        this._scale = this._offset = null;
    }
}
