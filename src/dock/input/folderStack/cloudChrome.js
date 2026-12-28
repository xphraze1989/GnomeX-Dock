/**
 * Cartoon cloud chrome: one Blur my Shell glass surface, clipped to a cloud
 * silhouette. BMS parents its blur to Main.uiGroup (not our chrome), so the
 * SDF mask is applied to the blur actor itself as well as our glass host.
 */

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';

import {applyActorBox, applyOpacity} from '../../../../engine/adapters/actorBox.js';
import {cloudPuffs} from './cloudLayout.js';
import {CLOUD_ICON_SLOTS, createCloudShaderEffect} from './cloudShader.js';

const BMS_TARGET = 'bms-popup-blur-target';
const BMS_INSTANT = 'bms-redraw-blur-instant';

function clamp01(n) {
    return Math.min(1, Math.max(0, n));
}

function bmsAvailable() {
    try {
        return !!global.blur_my_shell?._popup;
    } catch {
        return false;
    }
}

/**
 * @param {Clutter.Actor} actor
 */
export function notifyCloudBlur(actor) {
    try {
        global.blur_my_shell?._popup?.queue_try_blur?.(actor);
    } catch {
        // BMS optional
    }
}

/** Softmin of circles in content UV — mirrors the mask shader for hit tests. */
function cloudDistance(u, v, seed, icons, iconR) {
    const s = ((seed * 0.0013) % 1) * 2 - 1;
    const circles = [
        [0.50 + s * 0.008, 0.60, 0.32],
        [0.27 - s * 0.01, 0.58, 0.26],
        [0.73 + s * 0.01, 0.58, 0.26],
        [0.38, 0.42, 0.23],
        [0.62, 0.40, 0.25],
        [0.50, 0.32, 0.19],
        [0.50, 0.70, 0.28],
    ];
    const smin = (a, b, k) => {
        const h = Math.min(1, Math.max(0, 0.5 + 0.5 * (b - a) / k));
        return (b * (1 - h) + a * h) - k * h * (1 - h);
    };
    let d = Infinity;
    for (const [cx, cy, r] of circles) {
        const dist = Math.hypot(u - cx, v - cy) - r;
        d = d === Infinity ? dist : smin(d, dist, 0.11);
    }
    const r = Math.max(iconR, 0.08);
    for (const icon of icons) {
        if (!icon)
            continue;
        const dist = Math.hypot(u - icon.u, v - icon.v) - r;
        d = smin(d, dist, 0.10);
    }
    return d;
}

/**
 * @param {{seed?: number}} [opts]
 */
export function createCloudChrome({seed = 0} = {}) {
    const useBms = bmsAvailable();
    const seedValue = Number(seed) || 0;

    const actor = new St.Widget({
        style_class: 'gnomex-folder-cloud',
        reactive: false,
        layout_manager: new Clutter.FixedLayout(),
        style: 'background-color: transparent;',
        opacity: 0,
    });

    try {
        actor.set_offscreen_redirect(Clutter.OffscreenRedirect.ALWAYS);
    } catch {
        try {
            actor.offscreen_redirect = Clutter.OffscreenRedirect.ALWAYS;
        } catch {
            // ignore
        }
    }

    const glass = new St.Widget({
        style_class: useBms
            ? `gnomex-folder-cloud-glass ${BMS_TARGET} ${BMS_INSTANT}`
            : 'gnomex-folder-cloud-glass',
        reactive: true,
        layout_manager: new Clutter.FixedLayout(),
    });
    actor.add_child(glass);

    // Mask for our host (glass / fallback). Separate instance for the BMS blur
    // actor that lives on Main.uiGroup.
    const hostMask = createCloudShaderEffect();
    const blurMask = createCloudShaderEffect();
    let useHostMask = !hostMask.failed && !!hostMask.effect;
    if (useHostMask) {
        try {
            actor.add_effect(hostMask.effect);
        } catch (e) {
            console.error('GnomeX Dock: could not attach folder cloud mask', e);
            useHostMask = false;
            hostMask.failed = true;
        }
    }

    /** @type {Clutter.Actor|null} */
    let blurActor = null;
    let blurMasked = false;
    let blurPoll = 0;

    /** @type {St.Widget[]} */
    let lobes = [];
    if (!useHostMask) {
        lobes = cloudPuffs(seedValue).map(puff => {
            const lobe = new St.Widget({
                style_class: 'gnomex-folder-cloud-lobe',
                reactive: false,
            });
            lobe._puff = puff;
            glass.add_child(lobe);
            return lobe;
        });
    }

    /** @type {{u:number,v:number}[]} */
    let lastIcons = [];
    let lastIconR = 0.12;
    /** @type {{x:number,y:number,width:number,height:number}|null} */
    let lastContent = null;
    let lastAlpha = 1;
    let ready = true;

    function detachBlurMask() {
        if (blurPoll) {
            GLib.source_remove(blurPoll);
            blurPoll = 0;
        }
        if (blurActor && blurMask.effect && blurMasked) {
            try {
                blurActor.remove_effect(blurMask.effect);
            } catch {
                // ignore
            }
        }
        blurActor = null;
        blurMasked = false;
    }

    function findBmsBlurActor() {
        try {
            return global.blur_my_shell?._popup?.surfaces?.get?.(glass)?.actor ?? null;
        } catch {
            return null;
        }
    }

    function attachBlurMask() {
        if (!useBms || blurMask.failed || !blurMask.effect)
            return true;
        const next = findBmsBlurActor();
        if (!next)
            return false;
        if (next === blurActor && blurMasked)
            return true;
        if (blurActor && blurActor !== next && blurMasked) {
            try {
                blurActor.remove_effect(blurMask.effect);
            } catch {
                // ignore
            }
            blurMasked = false;
        }
        blurActor = next;
        try {
            blurActor.add_effect(blurMask.effect);
            blurMasked = true;
            pushMaskParams();
            return true;
        } catch (e) {
            console.error('GnomeX Dock: could not mask folder cloud BMS blur', e);
            blurMasked = false;
            return false;
        }
    }

    function ensureBlurMask() {
        if (!useBms)
            return;
        if (attachBlurMask())
            return;
        if (blurPoll)
            return;
        let tries = 0;
        blurPoll = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 50, () => {
            tries++;
            if (attachBlurMask() || tries > 40) {
                blurPoll = 0;
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    function pushMaskParams() {
        const content = lastContent;
        if (!content || !(content.width > 1) || !(content.height > 1))
            return;
        const alpha = lastAlpha;
        const iconParams = {
            seed: seedValue,
            opacity: alpha,
            iconR: lastIconR,
            icons: lastIcons,
        };
        // Blur actor is sized to the glass/content box — UVs are 0..1.
        if (blurMasked) {
            blurMask.applyParams({
                width: content.width,
                height: content.height,
                content: {u0: 0, v0: 0, du: 1, dv: 1},
                ...iconParams,
            });
        }
    }

    return {
        actor,
        get failed() {
            return false;
        },
        get ready() {
            return ready;
        },
        get useBms() {
            return useBms;
        },

        /**
         * Stage-space hit test against the cloud silhouette (not the AABB).
         * @param {number} stageX
         * @param {number} stageY
         */
        hitTest(stageX, stageY) {
            if (!lastContent || !(lastContent.width > 1) || !(lastContent.height > 1))
                return false;
            const u = (stageX - lastContent.x) / lastContent.width;
            const v = (stageY - lastContent.y) / lastContent.height;
            if (u < -0.05 || u > 1.05 || v < -0.05 || v > 1.05)
                return false;
            return cloudDistance(u, v, seedValue, lastIcons, lastIconR) <= 0.02;
        },

        /**
         * @param {{x:number,y:number,width:number,height:number}} rect
         */
        prepare(rect) {
            if (rect?.width > 1 && rect?.height > 1)
                applyActorBox(actor, rect);
            applyOpacity(actor, 0);
            ready = true;
            ensureBlurMask();
        },

        prepareBackdrop(rect, _hideActors = []) {
            this.prepare(rect);
        },

        /**
         * Call after the chrome is on stage so BMS can create the blur surface.
         */
        bindBlur() {
            ensureBlurMask();
        },

        /**
         * @param {{x:number,y:number,width:number,height:number}} rect  paint (stage)
         * @param {number} chromeAlpha
         * @param {boolean} _reactive
         * @param {{
         *   content?: {x:number,y:number,width:number,height:number},
         *   icons?: {x:number,y:number,width:number,height:number}[],
         *   iconSize?: number,
         *   progress?: number,
         *   scale?: number,
         *   pivot?: {x:number,y:number},
         * }} [opts]
         */
        apply(rect, chromeAlpha, _reactive, opts = {}) {
            applyActorBox(actor, rect);
            actor.reactive = false;

            const alpha = clamp01(chromeAlpha);
            lastAlpha = alpha;
            const scale = clamp01(opts.scale ?? alpha);
            if (!ready || alpha < 0.001 || scale < 0.001) {
                applyOpacity(actor, 0);
                try {
                    actor.set_scale(1, 1);
                    if (blurActor)
                        blurActor.set_scale(1, 1);
                } catch {
                    // ignore
                }
                return;
            }
            applyOpacity(actor, 1);

            const {x, y, width: w, height: h} = rect;
            if (!(w > 1 && h > 1))
                return;

            const content = opts.content && opts.content.width > 1
                ? opts.content
                : rect;
            lastContent = content;

            // Scale the finished silhouette from the folder (same travel as icons).
            const pivot = opts.pivot ?? {
                x: x + w / 2,
                y: y + h,
            };
            try {
                actor.set_pivot_point(
                    clamp01((pivot.x - x) / w),
                    clamp01((pivot.y - y) / h));
                actor.set_scale(scale, scale);
            } catch {
                // ignore
            }

            applyActorBox(glass, {
                x: content.x - x,
                y: content.y - y,
                width: content.width,
                height: content.height,
            });
            glass.reactive = scale > 0.85;
            applyOpacity(glass, 1);

            // BMS blur lives on uiGroup — mirror the same pivot/scale.
            if (blurActor && content.width > 1 && content.height > 1) {
                try {
                    blurActor.set_pivot_point(
                        clamp01((pivot.x - content.x) / content.width),
                        clamp01((pivot.y - content.y) / content.height));
                    blurActor.set_scale(scale, scale);
                } catch {
                    // ignore
                }
            }

            const iconSize = Math.max(1, opts.iconSize ?? 48);
            lastIconR = Math.min(0.28, (iconSize * 0.85) /
                Math.min(content.width, content.height));
            lastIcons = [];
            for (const box of (opts.icons ?? []).slice(0, CLOUD_ICON_SLOTS)) {
                if (!box)
                    continue;
                lastIcons.push({
                    u: (box.x + box.width / 2 - content.x) / content.width,
                    v: (box.y + box.height / 2 - content.y) / content.height,
                });
            }

            if (useHostMask) {
                hostMask.applyParams({
                    width: w,
                    height: h,
                    content: {
                        u0: (content.x - x) / w,
                        v0: (content.y - y) / h,
                        du: content.width / w,
                        dv: content.height / h,
                    },
                    seed: seedValue,
                    opacity: alpha,
                    iconR: lastIconR,
                    icons: lastIcons,
                });
            } else {
                for (const lobe of lobes) {
                    const puff = lobe._puff;
                    const rw = Math.max(28, puff.ru * content.width * 2);
                    const rh = Math.max(28, puff.rv * content.height * 2);
                    applyActorBox(lobe, {
                        x: puff.u * content.width - rw / 2,
                        y: puff.v * content.height - rh / 2,
                        width: rw,
                        height: rh,
                    });
                    applyOpacity(lobe, alpha);
                }
            }

            if (!blurMasked)
                ensureBlurMask();
            else
                pushMaskParams();
        },

        destroy() {
            try {
                actor.set_scale(1, 1);
                if (blurActor)
                    blurActor.set_scale(1, 1);
            } catch {
                // ignore
            }
            detachBlurMask();
            try {
                if (useHostMask && hostMask.effect)
                    actor.remove_effect(hostMask.effect);
            } catch {
                // ignore
            }
            actor.destroy();
        },
    };
}
