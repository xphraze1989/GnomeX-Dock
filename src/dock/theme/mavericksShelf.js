/**
 * Mavericks angled glass shelf: GPU trapezoid floor (45° sides) + thin lip,
 * plus full-size icon reflections clipped strictly to the shelf floor.
 */

import Clutter from 'gi://Clutter';

import {applyActorBox, applyOpacity} from '../../../engine/adapters/actorBox.js';
import {applyPose, placeActor} from '../../../engine/adapters/slotActor.js';
import {BackdropCapture} from './backdropCapture.js';
import {createShelfGlassEffect, shelfParams} from './shelfGlassEffect.js';

const REFLECTION_OPACITY = 0.45;
/** Match layout/strip.js (no cross-folder import). */
const SHELF_PAD_TOP = 6;
const ICON_OVERLAP = 10;
const LIP_PX = 6;

export function isMavericksTheme(theme) {
    return theme === 'mavericks-light' || theme === 'mavericks-dark';
}

export class MavericksShelf {
    /**
     * @param {{
     *   actor: Clutter.Actor,
     *   background: Clutter.Actor,
     *   captureActor?: Clutter.Actor|null,
     * }} hosts
     */
    constructor(hosts) {
        this._hosts = hosts;
        this._variant = 'dark';
        this._opacity = 0.72;
        this._cornerRadius = 18;
        this._capture = new BackdropCapture();
        this._effect = null;
        this._shelf = null;
        this._layer = null;
        /** @type {Map<string, Clutter.Clone>} */
        this._clones = new Map();
        this._attached = false;
        this._forceCapture = false;
        this._lastContent = null;
        this._size = {width: 1, height: 1};
        this._iconBottomFrac = 0.55;
        this._lipFrac = 0.08;
        this._sideInset = 0;
        this._floorTop = 0;
    }

    get attached() {
        return this._attached;
    }

    /**
     * @param {'light'|'dark'} variant
     * @param {{opacity?: number, cornerRadius?: number}} [look]
     */
    attach(variant, look = {}) {
        if (this._attached && this._variant === variant) {
            this._opacity = look.opacity ?? this._opacity;
            this._cornerRadius = look.cornerRadius ?? this._cornerRadius;
            this._pushParams();
            return;
        }
        this.detach();
        this._variant = variant === 'light' ? 'light' : 'dark';
        this._opacity = look.opacity ?? 0.72;
        this._cornerRadius = look.cornerRadius ?? 18;

        const bg = this._hosts.background;
        if (!bg)
            return;

        try {
            bg.set_content?.(null);
        } catch {
            // content API absent
        }

        this._shelf = createShelfGlassEffect();
        this._effect = this._shelf.effect;
        if (this._effect && !this._shelf.failed) {
            bg.set_style('background-color: transparent; border: none; box-shadow: none;');
            bg.add_effect(this._effect);
        } else {
            this._effect = null;
            const fill = this._variant === 'light'
                ? `rgba(245,245,247,${this._opacity})`
                : `rgba(30,30,32,${this._opacity})`;
            bg.set_style(
                `background-color: ${fill}; border-radius: ${this._cornerRadius}px;`);
        }

        this._layer = new Clutter.Actor({
            name: 'gnomex-shelf-reflections',
            reactive: false,
            layout_manager: new Clutter.FixedLayout(),
        });
        this._layer.clip_to_allocation = true;
        const parent = this._hosts.actor;
        if (parent)
            parent.insert_child_above(this._layer, bg);

        this._attached = true;
        this._forceCapture = true;
        this._pushParams();
    }

    detach() {
        if (!this._attached && !this._effect && !this._layer)
            return;

        for (const clone of this._clones.values()) {
            try {
                clone.destroy();
            } catch {
                // already gone
            }
        }
        this._clones.clear();

        if (this._layer) {
            try {
                this._layer.destroy();
            } catch {
                // already gone
            }
            this._layer = null;
        }

        const bg = this._hosts.background;
        if (this._effect && bg) {
            try {
                bg.remove_effect(this._effect);
            } catch {
                // effect already cleared
            }
        }
        this._effect = null;
        this._shelf = null;
        this._lastContent = null;
        try {
            bg?.set_content?.(null);
        } catch {
            // ignore
        }

        this._attached = false;
    }

    destroy() {
        this.detach();
        this._capture.destroy();
    }

    /**
     * @param {{
     *   allocation: {x:number,y:number,width:number,height:number},
     *   slide: number,
     *   iconSize: number,
     *   itemActors: object[],
     *   worldRectFor: (id: string) => ({x:number,y:number,width:number,height:number}|null),
     * }} scene
     */
    sync(scene) {
        if (!this._attached || !scene?.allocation)
            return;

        const {allocation, slide = 0, iconSize = 48} = scene;
        this._size = {
            width: Math.max(1, allocation.width),
            height: Math.max(1, allocation.height),
        };

        const lipFrac = Math.min(0.2, Math.max(0.04, LIP_PX / this._size.height));
        this._lipFrac = lipFrac;
        // Shelf floor starts 10px up into the icons (icons sit onto the shelf).
        const iconBottomPx = Math.max(
            0,
            SHELF_PAD_TOP + iconSize - ICON_OVERLAP);
        this._iconBottomFrac = Math.min(
            0.92,
            Math.max(0.08, iconBottomPx / this._size.height));

        const floorTop = this._iconBottomFrac * this._size.height;
        const lipH = lipFrac * this._size.height;
        const floorH = Math.max(4, this._size.height - floorTop - lipH);
        // 45°: side inset at the back equals floor depth in px.
        const sideInset = Math.min(floorH, Math.floor(this._size.width / 2) - 4);
        this._sideInset = sideInset;
        this._floorTop = floorTop;

        if (this._layer) {
            // Clip to the narrow back of the trapezoid so mirrors never leave the shelf.
            applyActorBox(this._layer, {
                x: sideInset,
                y: floorTop,
                width: Math.max(4, this._size.width - sideInset * 2),
                height: floorH,
            });
        }

        const stageRect = {
            x: allocation.x,
            y: allocation.y + slide,
            width: this._size.width,
            height: this._size.height,
        };
        const hide = [
            this._hosts.background,
            this._layer,
            this._hosts.captureActor,
        ].filter(Boolean);
        const force = this._forceCapture;
        this._forceCapture = false;
        this._capture.request(stageRect, hide, {force});

        const content = this._capture.content;
        const bg = this._hosts.background;
        if (content && content !== this._lastContent && bg) {
            try {
                bg.set_content(content);
                this._lastContent = content;
            } catch (e) {
                console.error('GnomeX Dock: shelf content bind failed', e);
            }
        }

        this._pushParams();
        this._syncReflections(scene);
    }

    _pushParams() {
        if (!this._shelf || this._shelf.failed)
            return;
        const params = shelfParams(this._variant, this._opacity, this._cornerRadius);
        const insetBack = this._size.width > 1
            ? this._sideInset / this._size.width
            : 0;
        this._shelf.applyParams(params, this._size, {
            iconBottomFrac: this._iconBottomFrac,
            lipFrac: this._lipFrac,
            insetBack,
        });
        try {
            this._hosts.background?.queue_redraw?.();
        } catch {
            // ignore
        }
    }

    _syncReflections(scene) {
        if (!this._layer)
            return;

        const seen = new Set();
        const allocation = scene.allocation;
        const sideInset = this._sideInset;

        for (const actor of scene.itemActors ?? []) {
            const id = actor?._slotKey;
            if (!id || actor.opacity < 8)
                continue;
            const world = scene.worldRectFor?.(id);
            if (!world || !(world.width > 2) || !(world.height > 2))
                continue;

            const source = actor.iconActor ?? actor.magnifyActor;
            if (!source)
                continue;

            seen.add(id);
            let clone = this._clones.get(id);
            if (!clone || clone.source !== source) {
                if (clone) {
                    try {
                        clone.destroy();
                    } catch {
                        // ignore
                    }
                }
                clone = new Clutter.Clone({
                    source,
                    reactive: false,
                });
                this._layer.add_child(clone);
                this._clones.set(id, clone);
            }

            // Full icon size at the icon bottoms; layer clip keeps it on the shelf.
            const localX = world.x - allocation.x - sideInset;
            placeActor(clone, {
                x: localX,
                y: ICON_OVERLAP,
                width: world.width,
                height: world.height,
            });
            applyPose(clone, {
                pivotX: 0.5,
                pivotY: 0.5,
                scaleX: 1,
                scaleY: -1,
                translationX: 0,
                translationY: 0,
            });
            applyOpacity(clone, REFLECTION_OPACITY);
            clone.show();
        }

        for (const [id, clone] of this._clones) {
            if (seen.has(id))
                continue;
            this._clones.delete(id);
            try {
                clone.destroy();
            } catch {
                // ignore
            }
        }
    }
}
