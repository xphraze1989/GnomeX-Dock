/**
 * Drag and drop on the dock: reorder, pin apps, add URIs.
 *
 * Owns the drag gap (an extra layout entry). The picture being carried is a
 * scene object: apply() holds it on the pointer, snap() springs it onto the
 * slot it was dropped on. Both are Fluidity. This module only decides what
 * is being carried and where it may land.
 */

import Clutter from 'gi://Clutter';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';

import {ItemKind, resolveApp} from '../../items.js';
import {heldRect} from '../../../engine/index.js';
import {makeDraggable, setDragInhibited, describeDropSource, DND} from './dnd.js';
import {placeInRow} from './dropZone.js';
import {FolderTargets} from './folderTargets.js';
import {applyActorBox, applyRestSize, applySizedIcon, applyVisible} from '../../../engine/adapters/actorBox.js';

const DRAG_GAP_ID = 'drag-gap';
const FLIGHT_LANDED_PX = 1.25;

function stageRect(actor) {
    if (!actor)
        return null;
    try {
        const [x, y] = actor.get_transformed_position();
        const [width, height] = actor.get_transformed_size();
        if (width > 1 && height > 1)
            return {x, y, width, height};
    } catch {
        // actor is already gone
    }
    return null;
}

function iconBox(actor, width, height, appId = null) {
    const box = new St.Widget({
        reactive: false,
        layout_manager: new Clutter.BinLayout(),
    });
    if (actor?.appFolder?.visible) {
        // A FolderIcon is a themed widget, not a GIcon. The clone fills
        // the same engine-owned carry rectangle during reorder and landing.
        box.add_child(new Clutter.Clone({source: actor.appFolder}));
        return {box, icon: null};
    }
    const icon = new St.Icon({
        gicon: actor?.iconActor?.gicon ?? (appId ? resolveApp(appId)?.app_info.get_icon() : null),
        icon_size: Math.round(Math.max(width, height)),
        x_align: Clutter.ActorAlign.FILL,
        y_align: Clutter.ActorAlign.FILL,
    });
    box.add_child(icon);
    return {box, icon};
}

export class DockDrag {
    /** @param {import('../dock.js').Dock} dock */
    constructor(dock, openStack) {
        this._dock = dock;
        this._folders = new FolderTargets(openStack);
        const endExternal = () => {
            if (this._drag && !this._drag.actor && !this._drag.modal)
                this.finish();
        };
        Main.overview.connectObject('item-drag-end', endExternal,
            'item-drag-cancelled', endExternal, dock.actor);
        this._drag = null;
        this._carry = null;
        this._pointer = null;
        this._accepted = false;
        this._reflow = false;
        this._spacer = null;
    }

    get active() {
        return !!this._drag;
    }

    /** The dock icon being dragged, or null for an external drag. */
    get draggedActor() {
        return this._drag?.actor ?? null;
    }

    get needsFrame() {
        return !!this._drag || !!this._carry;
    }

    /** Magnification follows the pointer while an icon is held or landing. */
    get wantsMagnify() {
        return !!(this._drag?.actor || this._carry);
    }

    /** Per-frame drag and landing bookkeeping, before the scene steps. */
    tick() {
        const layout = this._dock.layout;
        if (this._drag?.actor && !this._drag.opened)
            this._openGap();
        if (this._drag && !this._drag.modal) {
            const [x, y] = global.get_pointer();
            this.updateDrag(x, y);
        }
        if (this._drag)
            this._folders.tick(this._drag, this._carry);
        this._tickCarry();
        if (!this._drag && !this._carry && this._reflow && layout?.reflowSettled())
            this._setReflow(false);
    }

    /** Slot entries for the engine layout, with the gap where the drop would land. */
    layoutEntries(iconSize) {
        const dragged = this._drag?.actor;
        const visible = this._dock.itemActors.filter(actor => actor !== dragged && actor._slotKey);
        const entries = [];
        const grouping = !!this._drag?.into;
        const gapAt = this._drag && !grouping ? this._drag.visibleIndex : -1;
        for (let i = 0; i < visible.length; i++) {
            if (this._drag && !grouping && i === gapAt)
                entries.push({id: DRAG_GAP_ID, restWidth: this._drag.restWidth});
            // 0 is a real width (slot inserting). Never coerce with `||`.
            const width = visible[i].restWidth;
            entries.push({
                id: visible[i]._slotKey,
                restWidth: Number.isFinite(width) ? width : iconSize,
            });
        }
        if (this._drag && !grouping && gapAt >= visible.length)
            entries.push({id: DRAG_GAP_ID, restWidth: this._drag.restWidth});
        return entries;
    }

    /** Present the carried picture; runs inside Dock.applyScene. */
    applyFlight() {
        this._placeCarry();
    }

    appAt(x, y) {
        const key = this._dock.layout.slotAtPoint(x, y);
        return this._dock.itemActors.find(actor => actor._slotKey === key &&
            actor._item.kind === ItemKind.APP && !actor.isDocked);
    }

    /** A stack already owns a modal grab. Feed those events into the same
     * session as the Shell delegate, without acquiring a second grab. */
    beginStackDrag(modal, {row, actor, start}) {
        if (this.active)
            return null;
        if (actor) {
            if (!this._dock.itemActors.includes(actor))
                return null;
            this._beginIconDrag(actor, start);
        } else {
            this._beginExternalDrag();
            this._drag.member = row;
            this._drag.desc = {type: 'app', id: row.app.get_id()};
            this._beginCarry(row.place.presented.get(), null, start, row);
        }
        this._drag.modal = modal;
        return this._pointer;
    }

    pageDestination(delta) {
        return this._folders.page(this._drag, delta);
    }

    updateDrag(x, y) {
        const drag = this._drag;
        if (!drag)
            return;
        if (this._carry?.holding)
            this._pointer.set({x, y});
        const app = this._movingKind() === ItemKind.APP;
        drag.destination = app ? this._folders.pick(drag, x, y) : null;
        const overStack = drag.destination || this._folders.stack?.containsDrop(x, y);
        drag.inBand = !overStack && this._dock.layout.pointerInside(x, y);
        if (drag.inBand) {
            this._updatePlace(x);
            this._folders.hover(drag, app ? drag.into : null);
        } else if (overStack) {
            // Preserve the dock layout while travelling up the open stack.
            this._setPlace({index: -1, into: null});
        } else if (drag.modal || drag.actor) {
            this._folders.hover(drag, null);
            if (drag.modal)
                this._setPlace({index: -1, into: null});
            else
                this._updatePlace(x);
        } else {
            this.finish();
        }
    }

    endStackDrag(commit) {
        const drag = this._drag;
        if (!drag?.modal)
            return 'cancel';
        const local = drag.destination?.local;
        if (commit && !local && (drag.destination || drag.inBand) &&
            this._acceptBandDrop(drag.actor?._hit?._delegate, null))
            return 'moved';
        this.finish();
        if (drag.member) {
            const {box} = this._carry;
            this._carry = null;
            drag.member.carried = false;
            Main.uiGroup.remove_child(box);
            Shell.util_set_hidden_from_pick?.(box, false);
            drag.modal.returnGlyph(drag.member);
        } else {
            this._land(drag.actor, null);
        }
        return commit && local ? 'local' : 'cancel';
    }

    /** Make a slot's hit actor draggable and a drop target. */
    attachSlot(actor, hit) {
        actor._draggable = makeDraggable(hit, {
            getIndex: () => this._dock.model.items.indexOf(actor._item),
            getDragActor: () => this._makeGrabIcon(actor),
            onBegin: (_index, start) => this._beginIconDrag(actor, start),
            onEnd: () => {
                if (this._destroyed)
                    return;
                const actor = this._carry?.actor ?? null;
                const accepted = this._accepted;
                this.finish();
                // A cancelled hold springs back onto its slot. Ending it
                // here would pop the picture back.
                if (!accepted && actor)
                    this._land(actor, null);
                else if (!accepted)
                    this._endCarry();
                this._accepted = false;
                this._dock.syncPointerTarget();
            },
        });
        if (actor.isDocked)
            setDragInhibited(actor._draggable, true);
        this.setDropDelegate(hit);
    }

    /** Reorder, pin, or group. The middle half of an icon groups with it. */
    setDropDelegate(target) {
        const prev = target._delegate ?? {};
        target._delegate = {
            ...prev,
            handleDragOver: source => this._handleDragOver(source),
            acceptDrop: (source, dragActor) => this._acceptBandDrop(source, dragActor),
            leaveDrag: () => this._setDropHighlight(-1),
        };
    }

    finish(keepStack = null) {
        const drag = this._drag;
        if (!drag)
            return;
        this._drag = null;
        this._folders.clear(drag, keepStack);
        if (!drag.actor && !this._spacer && !drag.into)
            return;
        this._spacer?.destroy();
        this._spacer = null;
        this._setHitLive(drag.actor?._hit, true);
        this._markGroup(null);
        if (drag.actor)
            this._restoreIconBoxOrder();
        this._dock.positionDock();
        if (this._reflow)
            this._dock.ensureClock();
    }

    destroy() {
        this._destroyed = true;
        if (this._drag?.modal)
            this.endStackDrag(false);
        this._endCarry();
        this.finish();
        this._pointer?.dispose();
        this._pointer = null;
    }

    // —— drag ————————————————————————————————————————————————

    _handleDragOver(source) {
        const desc = describeDropSource(source);
        if (!desc || (desc.type !== 'dock-item' && desc.type !== 'app' &&
            desc.type !== 'app-folder' && desc.type !== 'uris'))
            return DND.DragMotionResult.NO_DROP;
        if (desc.type !== 'dock-item')
            this._beginExternalDrag();
        if (this._drag) {
            this._drag.desc = desc;
            const [x, y] = global.get_pointer();
            this.updateDrag(x, y);
        }
        return DND.DragMotionResult.MOVE_DROP;
    }

    _acceptBandDrop(source, dragActor) {
        const [x, y] = global.get_pointer();
        if (this._drag && !this._drag.modal)
            this.updateDrag(x, y);
        const valid = this._drag
            ? this._drag.destination || this._drag.inBand
            : this._dock.layout.pointerInside(x, y);
        if (!valid)
            return false;
        const intoItem = this._drag?.into?._item ?? null;
        const onto = intoItem ? this._dock.model.items.indexOf(intoItem) : -1;
        const visibleIndex = this._drag
            ? this._drag.visibleIndex
            : this._visibleIndexAtStageX(x);
        const index = this._modelIndexForInsert(visibleIndex);
        const dockActor = this._drag?.actor ?? null;
        const release = this._carry
            ? this._dock.scene?.getWorldRect(this._carry.object)
            : (stageRect(dragActor) ?? this._drag?.grab ?? null);
        if (this._movingKind() === ItemKind.APP &&
            (this._drag.member || this._drag.destination || this._drag.into?.folderPreview))
            return this._transferApp(index, release);
        this._accepted = true;
        this.finish();
        if (onto >= 0) {
            const grouped = this._groupDrop(source, onto);
            if (grouped) {
                const item = this._dock.model.items[grouped.index];
                const actor = this._dock.itemActors.find(candidate => candidate._item === item);
                this._land(actor ?? null, release);
                return true;
            }
        }
        if (!this._acceptDrop(source, index)) {
            this._accepted = false;
            this._endCarry();
            return false;
        }
        let actor = this._actorForDrop(dockActor, source);
        if (!actor) {
            const desc = describeDropSource(source);
            if (desc?.type === 'app-folder') {
                actor = this._dock.itemActors.find(candidate =>
                    candidate._item?.kind === ItemKind.APP_FOLDER &&
                    candidate._item.id === desc.id);
            }
        }
        this._land(actor, release);
        return true;
    }

    _transferApp(dockIndex, release) {
        const drag = this._drag;
        const appId = drag.actor?._item.id ?? drag.desc.id;
        const from = drag.member ? drag.modal.preview.membership : null;
        const stack = drag.destination?.stack;
        const to = (stack?.preview ?? drag.into?.folderPreview)?.membership;
        if (from && (from.id === to?.id || !from.apps.includes(appId)))
            return false;
        const onto = to ? null : drag.into?._item;
        const index = drag.destination?.index ?? to?.apps.length ?? dockIndex;
        const temporary = stack && stack === this._folders.stack ? stack : null;
        this.finish(stack);
        let item;
        const save = () => {
            item = this._dock.model.moveFolderApp(appId, {from, to, index, onto});
            return !!item;
        };
        if (!(stack ? stack.receive(appId, index, save) : save())) {
            stack?.showInsertion(-1);
            temporary?.close();
            return false;
        }
        this._accepted = true;
        const actor = this._dock.itemActors.find(candidate => candidate._item === item);
        const row = stack?.rowFor(appId);
        if (!this._carry && release)
            this._beginCarry(release, null, null, null, appId);
        this._land(actor, release, row, temporary);
        if (row)
            stack.apply();
        return true;
    }

    _acceptDrop(source, index) {
        const desc = describeDropSource(source);
        if (!desc)
            return false;
        const model = this._dock.model;
        if (desc.type === 'dock-item') {
            const from = desc.index;
            if (from < 0)
                return false;
            let to = index;
            if (to > from)
                to -= 1;
            if (to !== from)
                model.moveItem(from, to);
            return true;
        }
        if (desc.type === 'app') {
            const existing = model.items.findIndex(item =>
                item.kind === ItemKind.APP && item.id === desc.id);
            model.pinApp(desc.id, index);
            if (existing >= 0) {
                let to = index;
                if (to > existing)
                    to -= 1;
                if (to !== existing)
                    model.moveItem(existing, to);
            }
            try {
                AppFavorites.getAppFavorites().addFavorite(desc.id);
            } catch {
                // ignore
            }
            return true;
        }
        if (desc.type === 'uris') {
            for (const uri of desc.uris)
                model.addUri(uri, index);
            return true;
        }
        if (desc.type === 'app-folder') {
            const existing = model.items.findIndex(item =>
                item.kind === ItemKind.APP_FOLDER && item.id === desc.id);
            if (existing >= 0) {
                let to = index;
                if (to > existing)
                    to -= 1;
                if (to !== existing)
                    model.moveItem(existing, to);
            } else {
                model.pinAppFolder(desc.id, index);
            }
            return true;
        }
        return false;
    }

    _groupDrop(source, onto) {
        const desc = describeDropSource(source);
        const model = this._dock.model;
        if (!desc || onto < 0)
            return null;
        if (desc.type === 'dock-item')
            return model.groupInto(desc.index, onto);
        if (desc.type === 'app')
            return model.absorbApp(desc.id, onto);
        if (desc.type === 'app-folder')
            return model.absorbAppFolder(desc.id, onto);
        if (desc.type === 'uris')
            return model.absorbUris(desc.uris, onto);
        return null;
    }

    _setDropHighlight(index) {
        this._dock.itemActors.forEach((a, i) => {
            if (i === index)
                a.add_style_class_name('drop-target');
            else
                a.remove_style_class_name('drop-target');
        });
    }

    _visibleIndexAtStageX(x) {
        const actors = this._dock.itemActors;
        const layout = this._dock.layout;
        for (let i = 0; i < actors.length; i++) {
            const actor = actors[i];
            const rect = actor._slotKey ? layout?.worldRectFor(actor._slotKey) : null;
            const left = rect ? rect.x : 0;
            const width = rect?.width || actor.width || this._dock.config.iconSize;
            if (x < left + width / 2)
                return i;
        }
        return actors.length;
    }

    _modelIndexForInsert(visibleIndex) {
        const items = this._dock.model.items;
        const actors = this._dock.itemActors.filter(actor => actor !== this._drag?.actor);
        if (visibleIndex >= actors.length)
            return items.length;
        const item = actors[visibleIndex]?._item;
        if (!item)
            return items.length;
        const index = items.indexOf(item);
        return index < 0 ? items.length : index;
    }

    /**
     * The rectangle on screen, from the scene. An actor's transformed
     * position is the other measurement, and it is wrong until that actor
     * has been painted again after the dock was hidden.
     */
    _presentedRect(actor) {
        const world = actor?._slotKey
            ? this._dock.layout?.worldRectFor(actor._slotKey)
            : null;
        if (world && world.width > 1 && world.height > 1)
            return {x: world.x, y: world.y, width: world.width, height: world.height};
        return stageRect(actor?.magnifyActor ?? actor);
    }

    _makeGrabIcon(actor) {
        const iconSize = this._dock.config.iconSize;
        const grab = this._drag?.grab ?? this._presentedRect(actor);
        const width = grab?.width || actor.restWidth || iconSize;
        const height = grab?.height || iconSize;
        const {box} = iconBox(actor, width, height);
        const rect = {x: grab?.x ?? 0, y: grab?.y ?? 0, width, height};
        const origin = {x: rect.x, y: rect.y};
        // heldRect(rect, origin, origin) is rect. The shell then tracks
        // heldRect(rect, press, pointer) from this origin.
        const placed = grab ? heldRect(rect, origin, origin) : null;
        if (placed)
            applyActorBox(box, placed);
        else
            applyRestSize(box, width, height);
        // The visible picture is the scene object. This actor only exists
        // so the shell can run the drag.
        if (this._carry)
            applyVisible(box, false);
        return box;
    }

    _beginIconDrag(actor, start = null) {
        this._accepted = false;
        this._drag = {
            actor,
            restWidth: actor.restWidth || this._dock.config.iconSize,
            visibleIndex: Math.max(0, this._dock.itemActors.indexOf(actor)),
            grab: this._presentedRect(actor),
            into: null,
            desc: {
                type: 'dock-item',
                index: this._dock.model.items.indexOf(actor._item),
            },
            opened: false,
        };
        this._setReflow(true);
        this._dock.magnifier?.setHovered(true);
        this._dock.ensureClock();
        this._beginCarry(this._drag.grab, actor, start);
    }

    _beginExternalDrag() {
        if (this._drag)
            return;
        this._endCarry();
        this._drag = {
            actor: null,
            restWidth: this._dock.config.iconSize,
            visibleIndex: -1,
            grab: null,
            into: null,
            desc: null,
            opened: true,
        };
        this._setReflow(true);
        this._dock.ensureClock();
    }

    _openGap() {
        const drag = this._drag;
        if (!drag?.actor || drag.opened)
            return;
        drag.opened = true;
        // Keep the hit on its rectangle so a cancelled drag can return
        // there. Picking is off, so the empty hit does not take the drop.
        this._setHitLive(drag.actor._hit, false);
        this._syncSpacer();
        this._dock.positionDock();
    }

    _setHitLive(hit, live) {
        if (!hit)
            return;
        hit.reactive = !!live;
        try {
            Shell.util_set_hidden_from_pick(hit, !live);
        } catch {
            // older shell builds omit the helper
        }
    }

    _movingKind() {
        const desc = this._drag?.desc;
        if (!desc)
            return null;
        if (desc.type === 'dock-item')
            return this._drag.actor?._item.kind ?? null;
        if (desc.type === 'app')
            return ItemKind.APP;
        if (desc.type === 'app-folder')
            return ItemKind.APP_FOLDER;
        if (desc.type === 'uris')
            return ItemKind.FILE;
        return null;
    }

    _canGroup(actor) {
        const target = actor?._item?.kind;
        const moving = this._movingKind();
        if (!target || !moving)
            return false;
        const blocked = new Set([
            ItemKind.SHOW_APPS, ItemKind.WINDOW, ItemKind.LOCATION,
        ]);
        if (blocked.has(target) || blocked.has(moving))
            return false;
        const apps = new Set([ItemKind.APP, ItemKind.APP_FOLDER]);
        if (apps.has(moving) && apps.has(target))
            return true;
        const files = new Set([ItemKind.FILE, ItemKind.FOLDER, ItemKind.STACK]);
        return files.has(moving) && files.has(target);
    }

    _placeAt(x) {
        const layout = this._dock.layout;
        const actors = this._dock.itemActors.filter(actor => actor !== this._drag?.actor);
        const rects = actors.map(actor => layout?.worldRectFor(actor._slotKey) ?? null);
        const sticky = this._drag?.into ? actors.indexOf(this._drag.into) : -1;
        const place = placeInRow(
            rects, x, index => this._canGroup(actors[index]), sticky);
        return {
            index: place.index,
            into: place.into == null ? null : actors[place.into],
        };
    }

    _updatePlace(x) {
        if (!this._drag)
            return;
        this._setPlace(this._placeAt(x));
    }

    _setPlace(place) {
        const sameInto = this._drag.into === place.into;
        const sameIndex = this._drag.visibleIndex === place.index;
        if (sameInto && (place.into || sameIndex))
            return;
        const wasInto = this._drag.into;
        this._drag.into = place.into;
        this._drag.visibleIndex = place.index;
        this._markGroup(place.into);
        this._syncSpacer();
        this._dock.positionDock();
        // An app may keep travelling up into a folder after hovering.
        // Keep its grab offset intact even when crossing other app tiles.
        if (place.into && this._movingKind() !== ItemKind.APP)
            this._snapCarryOnto(place.into);
        else if (wasInto && this._carry?.snapSlot)
            this._resumeCarry();
    }

    /** The carried picture springs onto the icon it will group with. */
    _snapCarryOnto(actor) {
        const scene = this._dock.scene;
        const carry = this._carry;
        const key = actor?._slotKey;
        if (!scene || !carry || !key || carry.snapSlot === key)
            return;
        const target = scene.derived(() =>
            this._dock.layout?.worldRectFor(key) ?? scene.getWorldRect(carry.object));
        carry.target?.dispose();
        carry.target = target;
        carry.snapSlot = key;
        carry.holding = false;
        scene.snap(carry.object, target, {spring: this._dock.layout?.reflowSpring()});
    }

    /** Leave a group and hold the picture at the pointer again, from where it is. */
    _resumeCarry() {
        const scene = this._dock.scene;
        const carry = this._carry;
        if (!scene || !carry)
            return;
        const pointer = this._pointerSignal();
        const [x, y] = global.get_pointer();
        pointer.set({x, y});
        scene.apply(carry.object, pointer);
        carry.holding = true;
        carry.snapSlot = null;
        carry.target?.dispose();
        carry.target = null;
    }

    _markGroup(actor) {
        for (const item of this._dock.itemActors) {
            if (item === actor)
                item.add_style_class_name('drop-group');
            else
                item.remove_style_class_name('drop-group');
        }
    }

    _setReflow(active) {
        const on = !!active;
        if (this._reflow === on)
            return;
        this._reflow = on;
        this._dock.layout?.setReflow(on);
        if (on)
            this._dock.ensureClock();
    }

    /** Keep the row springing until the new arrangement has settled. */
    holdReflow() {
        this._setReflow(true);
        this._dock.ensureClock();
    }

    _syncSpacer() {
        if (!this._drag)
            return;
        const box = this._dock.iconBox;
        const dragged = this._drag.actor;
        if (this._drag.into || this._drag.visibleIndex < 0) {
            this._spacer?.destroy();
            this._spacer = null;
            if (dragged?.get_parent?.() === box)
                box.remove_child(dragged);
            return;
        }
        if (!this._spacer) {
            this._spacer = new St.Widget({
                name: 'gnomex-drag-gap',
                x_expand: false,
                y_expand: false,
            });
        }
        applyRestSize(this._spacer, this._drag.restWidth, this._dock.config.iconSize);
        const actors = this._dock.itemActors.filter(actor => actor !== this._drag.actor);
        const gapAt = Math.max(0, Math.min(this._drag.visibleIndex, actors.length));
        const order = [];
        for (let i = 0; i < actors.length; i++) {
            if (i === gapAt)
                order.push(this._spacer);
            order.push(actors[i]);
        }
        if (gapAt >= actors.length)
            order.push(this._spacer);
        if (dragged?.get_parent?.() === box)
            box.remove_child(dragged);
        for (const child of order) {
            if (child.get_parent?.() === box)
                box.remove_child(child);
        }
        for (const child of order)
            box.add_child(child);
    }

    _restoreIconBoxOrder() {
        const box = this._dock.iconBox;
        const actors = this._dock.itemActors;
        for (const actor of actors) {
            if (actor.get_parent?.() === box)
                box.remove_child(actor);
        }
        for (const actor of actors)
            box.add_child(actor);
    }

    // —— drop flight ————————————————————————————————————————

    _actorForDrop(dockActor, source) {
        const actors = this._dock.itemActors;
        if (dockActor && actors.includes(dockActor))
            return dockActor;
        const key = dockActor?._slotKey;
        if (key) {
            const match = actors.find(actor => actor._slotKey === key);
            if (match)
                return match;
        }
        const desc = describeDropSource(source);
        if (desc?.type === 'app') {
            return actors.find(actor =>
                actor._item?.kind === ItemKind.APP && actor._item.id === desc.id) ?? null;
        }
        if (desc?.type === 'uris' && desc.uris?.[0])
            return actors.find(actor => actor._item?.id === desc.uris[0]) ?? null;
        return null;
    }

    _pointerSignal() {
        if (!this._pointer && this._dock.scene)
            this._pointer = this._dock.scene.signal({x: 0, y: 0});
        return this._pointer;
    }

    /** One scene object, already showing `rect`, held on the pointer. */
    _beginCarry(rect, dockActor, start = null, member = null, appId = null) {
        const scene = this._dock.scene;
        if (!scene || !rect)
            return;
        this._endCarry();
        const pointer = this._pointerSignal();
        const [x, y] = global.get_pointer();
        pointer.set(start ?? {x, y});
        const object = member?.place ?? scene.adopt('carry', rect);
        scene.apply(object, pointer);
        const {box, icon} = member
            ? {box: member.object.content, icon: null}
            : iconBox(dockActor, rect.width, rect.height, appId);
        if (member) {
            member.carried = true;
            box.get_parent().remove_child(box);
            applyVisible(box, true);
        }
        Main.uiGroup.add_child(box);
        Main.uiGroup.set_child_above_sibling(box, null);
        try {
            Shell.util_set_hidden_from_pick(box, true);
        } catch {
            // older shell builds omit the helper
        }
        if (dockActor)
            applyVisible(dockActor, false);
        this._carry = {
            object,
            box,
            icon,
            actor: dockActor ?? null,
            holding: true,
            slotId: null,
            target: null,
        };
        this._placeCarry();
        this._dock.ensureClock();
    }

    _placeCarry() {
        const carry = this._carry;
        if (!carry?.box)
            return;
        const rect = this._dock.scene?.getWorldRect(carry.object);
        if (rect)
            applySizedIcon(carry.box, carry.icon, rect);
    }

    /**
     * The same object springs onto the slot. An external drop adopts the
     * shell picture's rectangle first, so the spring starts where the
     * pointer let go.
     */
    _land(actor, release, row = null, temporary = null) {
        const scene = this._dock.scene;
        const layout = this._dock.layout;
        if (!actor?._slotKey || !this._dock.itemActors.includes(actor) || !scene || !layout) {
            this._endCarry();
            temporary?.close();
            return;
        }
        if (!this._carry) {
            const rect = release ?? layout.targetRectFor(actor._slotKey);
            if (!rect)
                return;
            this._beginCarry(rect, actor);
        }
        const carry = this._carry;
        if (!carry)
            return;
        // Only hide a destination that the carried picture replaces. A
        // folder receiving an app stays visible behind the arriving glyph.
        carry.actor = row || (actor.appFolder && carry.actor !== actor) ? null : actor;
        carry.row = row;
        carry.temporary = temporary;
        carry.holding = false;
        carry.slotId = actor._slotKey;
        const slotId = actor._slotKey;
        const target = row?.object.presented ?? scene.derived(() =>
            this._dock?.layout?.targetRectFor(slotId) ?? scene.getWorldRect(carry.object));
        carry.target?.dispose();
        carry.target = row ? null : target;
        scene.snap(carry.object, target, {spring: layout.reflowSpring()});
        if (row)
            row.receiving = true;
        else if (carry.actor)
            applyVisible(carry.actor, false);
        this._placeCarry();
        this._setReflow(true);
        this._dock.ensureClock();
    }

    _tickCarry() {
        const carry = this._carry;
        if (!carry?.slotId)
            return;
        const presented = this._dock.scene?.getWorldRect(carry.object);
        const target = carry.row
            ? !carry.row.destroyed && carry.row.object.presented.get()
            : this._dock.layout?.targetRectFor(carry.slotId);
        if (!presented || !target) {
            this._endCarry();
            return;
        }
        const landed = ['x', 'y', 'width', 'height'].every(key =>
            Math.abs(presented[key] - target[key]) < FLIGHT_LANDED_PX);
        if (landed)
            this._endCarry();
    }

    _endCarry() {
        const carry = this._carry;
        if (!carry)
            return;
        this._carry = null;
        if (carry.row)
            carry.row.receiving = false;
        if (carry.actor && this._dock.itemActors.includes(carry.actor))
            applyVisible(carry.actor, true);
        carry.box?.destroy();
        try {
            this._dock.scene?.destroy(carry.object);
        } catch {
            // scene already disposed
        }
        carry.target?.dispose();
        carry.temporary?.close();
    }
}
