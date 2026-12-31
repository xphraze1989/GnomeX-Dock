import Clutter from 'gi://Clutter';
import St from 'gi://St';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {applyActorBox, applyOpacity} from '../../../../engine/adapters/actorBox.js';
import {applyPose} from '../../../../engine/adapters/slotActor.js';

function pose(actor, travel) {
    const t = Math.min(1, Math.max(0, travel));
    const scale = 0.94 + 0.06 * t;
    applyPose(actor, {
        pivotX: 0.5, pivotY: 1, scaleX: scale, scaleY: scale,
        translationX: 0, translationY: 0,
    });
}

function blurActor(host) {
    try {
        return global.blur_my_shell?._popup?.surfaces.get(host)?.actor ?? null;
    } catch {
        return null;
    }
}

/** One desktop field whose glass follows the icon hull. */
export function createCloudChrome({name, metrics, tidy}) {
    const {scale, caption} = metrics;
    const actor = new St.Widget({
        style_class: 'gnomex-cloud-desktop bms-popup-blur-target',
        layout_manager: new Clutter.FixedLayout(),
        reactive: true,
    });
    pose(actor, 0);
    const title = new St.Label({text: name, style_class: 'gnomex-cloud-title'});
    const cleanup = new St.Button({
        style_class: 'gnomex-cloud-action', can_focus: true, track_hover: true,
        accessible_name: _('Clean up'), child: new St.Icon({icon_name: 'view-grid-symbolic', icon_size: 15}),
    });
    actor.add_child(title);
    actor.add_child(cleanup);
    cleanup.connect('clicked', tidy);
    const side = 26 * scale;
    let panel = {width: 0, height: 0};
    const placeChrome = () => {
        applyActorBox(cleanup, {
            x: panel.width - 16 * scale - side, y: (caption - side) / 2,
            width: side, height: side,
        });
        applyActorBox(title, {
            x: 16 * scale, y: (caption - title.get_preferred_height(-1)[1]) / 2,
            width: Math.max(0, panel.width - (metrics.pages > 1 ? 132 : 56) * scale),
            height: title.get_preferred_height(-1)[1],
        });
    };
    actor.connect('style-changed', placeChrome);
    return {
        actor,
        cleanup,
        mounted() {
            placeChrome();
            global.blur_my_shell?._popup?.queue_try_blur?.(actor);
        },
        apply(travel, interactive, next = panel) {
            const resized = next.width !== panel.width || next.height !== panel.height ||
                next.x !== panel.x || next.y !== panel.y;
            panel = next;
            applyActorBox(actor, panel);
            if (resized) {
                placeChrome();
                global.blur_my_shell?._popup?.queue_try_blur?.(actor);
            }
            const shown = travel <= 0 ? 0 : Math.min(1, travel / 0.42);
            pose(actor, shown);
            const opacity = Math.min(1, travel * 1.55);
            applyOpacity(actor, opacity);
            const blur = blurActor(actor);
            if (blur) {
                if (resized)
                    applyActorBox(blur, panel);
                pose(blur, shown);
                applyOpacity(blur, opacity);
            }
            cleanup.reactive = interactive;
        },
        destroy() {
            actor.destroy();
        },
    };
}
