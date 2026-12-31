import Clutter from 'gi://Clutter';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {insetRect, rectContains} from '../../../engine/index.js';
import {applyActorBox, applyOpacity} from '../../../engine/adapters/actorBox.js';
import {dropArea, dropIndex, moveMember, stackFrame, stackMetrics} from './folderStack/layout.js';
import {createCloudChrome} from './folderStack/cloudChrome.js';
import {
    cloudFrame, cloudMetrics, cloudMoveMember, cloudNeighbor, cloudPoint, cloudSeedPositions,
} from './folderStack/cloudLayout.js';
import {CloudRow} from './folderStack/cloudRow.js';
import {StackRow} from './folderStack/row.js';

/** A modal page of app launchers. The dock's scene owns all motion. */
export class FolderStack {
    constructor(dock, preview, onClosed) {
        this._dock = dock;
        this.preview = preview;
        this._onClosed = onClosed;
        this._scene = dock.scene;
        this._key = preview.actor._slotKey;
        this._rows = [];
    }

    get _page() {
        return this._pageIndex.get();
    }

    get _cloud() {
        return this.preview.style === 'cloud';
    }

    get _folderId() {
        return this.preview.tile?.id ?? this._key?.replace(/^app-folder:/, '') ?? '';
    }

    open(forDrop = false) {
        if (this._grab) {
            this.close();
            return true;
        }
        if (!this._layer) {
            const dock = this._dock;
            const slot = dock.slotFor(this._key);
            if (!slot)
                return false;
            this._source = slot.object.presented;
            this._slot = () => {
                // Collapse opens and stays at the rest slot. Hold follows the
                // live magnified pose for the whole open.
                if (dock.config.folderOpenMagnify !== 'hold') {
                    const rest = dock.layout.restRectFor(this._key);
                    if (rest)
                        return rest;
                }
                return this._source.get();
            };
            this._area = Main.layoutManager.getWorkAreaForMonitor(dock.monitorIndex);
            const scale = St.ThemeContext.get_for_stage(global.stage).scaleFactor;
            this._forDrop = forDrop;
            const anchor = this._slot();
            const opening = dock.config.folderOpen;
            this._metrics = this._cloud
                ? cloudMetrics(anchor, this._area, this.preview.size,
                    scale, this.preview.apps.length, dock.config.cloud)
                : stackMetrics(anchor, this._area, this.preview.size,
                    scale, this.preview.apps.length, opening);
            if (!this._metrics)
                return false;

            this._target = this._scene.signal(0);
            this._phase = this._scene.createScalar({
                id: `${this._key}/expand`, motion: 'linear', target: this._target, value: 0,
            });
            this._layer = new St.Widget({
                name: 'gnomex-folder-stack', layout_manager: new Clutter.FixedLayout(),
            });
            this._outside = new St.Button({
                button_mask: St.ButtonMask.PRIMARY | St.ButtonMask.MIDDLE | St.ButtonMask.SECONDARY,
            });
            this._layer.add_child(this._outside);
            if (this._cloud) {
                this._cloudChrome = createCloudChrome({
                    name: this.preview.actor.accessible_name || this.preview.tile.name,
                    metrics: this._metrics,
                    tidy: () => this._tidyCloud(),
                });
                this._backdrop = this._cloudChrome.actor;
                this._layer.add_child(this._backdrop);
            }
            if (forDrop)
                dock.drag.setDropDelegate(this._layer);
            else
                applyActorBox(this._outside, {x: 0, y: 0, width: global.stage.width, height: global.stage.height});
            this._outside.connect('clicked', () => this.close());
            this._marker = new St.Icon({
                icon_name: 'pan-down-symbolic', style_class: 'gnomex-folder-close',
            });
            this._layer.add_child(this._marker);
            this._insertMark = new St.Icon({
                icon_name: 'list-add-symbolic', style_class: 'gnomex-folder-close',
            });
            this._layer.add_child(this._insertMark);
            this._layer.connect('captured-event', (_actor, event) => this._pointerEvent(event));
            this._layer.connect('key-press-event', (_actor, event) => this._keyPress(event));
            this._layer.connect('scroll-event', (_actor, event) => this._scroll(event));
            Main.overview.connectObject('hiding', () => this.close(), this._layer);
            global.display.connectObject('workareas-changed', () => {
                // Opening the dock gap changes the width of its strut. Shell
                // emits this even when the usable monitor area is unchanged.
                const area = Main.layoutManager.getWorkAreaForMonitor(dock.monitorIndex);
                if (!area || ['x', 'y', 'width', 'height'].some(key => this._area[key] !== area[key]))
                    this.close();
            }, this._layer);
            dock.setFolderOpenMagnify(true);
            dock.visibility.setFolderOpen(this, true);
            this._createPage();
            dock.uiGroup.add_child(this._layer);
            this._cloudChrome?.mounted();
        }

        // A spring-loaded destination must never steal the source's grab.
        if (!forDrop) {
            this._layer.reactive = this._outside.reactive = true;
            this._grab = Main.pushModal(this._layer, {actionMode: Shell.ActionMode.POPUP});
        }
        this._moveTo(1);
        return true;
    }

    close() {
        if (!this._layer || (!this._grab && !this._forDrop))
            return;
        this._finishDrag(false);
        this._highlight.set(null);
        this._forDrop = false;
        this._releaseGrab();
        this._moveTo(0);
    }

    _releaseGrab() {
        if (!this._grab)
            return;
        const grab = this._grab;
        this._grab = null;
        this._layer.reactive = this._outside.reactive = false;
        Main.popModal(grab);
    }

    _moveTo(target) {
        if (St.Settings.get().enable_animations) {
            const ms = Math.max(1, this._dock.config.folderStackDuration || 400);
            if (this._cloud) {
                // Open: ease-out (snap out, soft land). Close: ease-in (hold, then tuck in).
                this._phase.playEase({
                    to: target,
                    duration: ms / 1000,
                    curve: target >= 0.5 ? 'out' : 'in',
                });
            } else {
                this._phase.setSpeed(1000 / ms);
                this._phase.setTarget(target);
            }
        } else {
            this._phase.place(target);
        }
        this.apply();
        this._dock.ensureClock();
    }

    _createPage() {
        const {apps, look, style, tile} = this.preview;
        const rtl = tile.get_text_direction() === Clutter.TextDirection.RTL;
        this._pageIndex = this._scene.signal(0);
        this._count = this._scene.signal(apps.length);
        this._highlight = this._scene.signal(null);
        if (this._cloud) {
            this._saved = this._dock.settings.getFolderCloudLayout(this._folderId);
            this._members = this._scene.signal([]);
            this._positions = this._scene.signal({});
            this._dragPlace = this._scene.signal(null);
            this._frame = this._scene.derived(() => cloudFrame({
                slot: this._slot(), metrics: this._metrics,
                memberIds: this._members.get(), count: this._count.get(),
                first: this._page * this._metrics.capacity,
                positions: this._positions.get(),
                progress: this._phase.presented.get(),
                preview: look, rtl, drag: this._dragPlace.get(),
            }));
            this._hullTarget = this._scene.derived(() => this._frame.get().cloud);
            this._hull = this._scene.createObject({
                id: `${this._key}/cloud-hull`, kind: 'anchor',
                geometry: this._hullTarget,
                motion: St.Settings.get().enable_animations ? 'spring' : 'rigid',
                spring: this._dock.layout.reflowSpring(), mesh: {controls: [2, 2]},
            });
        } else {
            // Keep the open rows above the original zoom envelope. The
            // folded endpoint still follows the live slot, but shrinking
            // the dock must not move another row under the pointer.
            const clearance = Math.max(0, this._slot().height - this.preview.size);
            this._frame = this._scene.derived(() => stackFrame({
                slot: this._slot(), area: this._area, metrics: this._metrics,
                anchor: this._stackAnchor(clearance),
                count: this._count.get(), page: this._page, preview: look, style, rtl,
                progress: this._phase.presented.get(),
            }));
        }
        this._arrange(apps, 0);
    }

    _stackAnchor(clearance) {
        const rest = this._dock.layout.restRectFor(this._key);
        if (!rest || this._dock.config.folderOpenMagnify === 'hold')
            return this._slot();
        return {...rest, y: rest.y - clearance};
    }

    _syncPager() {
        if (this._metrics.pages > 1 && !this._pager) {
            // Use the same shadow-capable St.Label as the app names.
            const label = new St.Label();
            this._pager = new St.Button({
                style_class: 'gnomex-folder-row', child: label,
                can_focus: true, track_hover: true,
            });
            this._pager.connect('clicked', () => this._changePage(1));
            this._layer.add_child(this._pager);
        }
        if (this._metrics.pages === 1 && this._pager) {
            this._pager.destroy();
            this._pager = null;
        }
    }

    _newRow(app, index) {
        const Row = this._cloud ? CloudRow : StackRow;
        const row = new Row({
            dock: this._dock, preview: this.preview, frame: this._frame,
            metrics: this._metrics, highlight: this._highlight, app, index,
        });
        row.button.connect('clicked', () => this._launch(row));
        row.button.connect('notify::hover', () => {
            if (this._grab && !this._press && !this._arranging)
                this._highlightRow(this._rows.find(r => r.button.hover));
        });
        row.button.connect('key-focus-in', () => {
            if (this._grab && !this._press && !this._arranging)
                this._highlightRow(row);
        });
        this._layer.add_child(row.button);
        this._layer.add_child(row.object.content);
        return row;
    }

    _launch(row) {
        if (!this._grab || this._press)
            return;
        this.close();
        // Minimize destination must exist before the first window maps.
        this._dock.ensureRunningAppSlot?.(row.app.get_id());
        row.app.activate();
        this._dock.noteLaunchActivated?.(row.app.get_id());
        Main.overview.hide();
    }

    _highlightRow(row) {
        const id = row?.app.get_id() ?? null;
        if (this._highlight.get() === id)
            return;
        this._highlight.set(id);
        this.apply();
        this._dock.ensureClock();
    }

    /** Only the current page is live. A held app survives a page turn. */
    _arrange(apps, page) {
        // Capacity stays at the open footprint. A magnified slot or an
        // insertion hole must not remap page × capacity under the pointer.
        this._metrics.pages = Math.max(1, Math.ceil(Math.max(apps.length, 1) / this._metrics.capacity));
        const {capacity, pages} = this._metrics;
        this._syncPager();
        page = Math.min(page, pages - 1);
        const visible = apps.slice(page * capacity, (page + 1) * capacity);
        this._arranging = true;
        const current = new Map(this._rows.map(row => [row.app, row]));
        for (const row of this._rows) {
            if (!visible.includes(row.app))
                row.destroy(this.preview);
        }
        this.preview.restore();
        this._scene.transaction(() => {
            if (this._cloud) {
                const ids = visible.map(app => app.get_id());
                this._members.set(ids);
                this._positions.set(cloudSeedPositions(ids, this._saved, this._cloudMetrics()));
            }
            this._count.set(apps.length);
            this._pageIndex.set(page);
            visible.forEach((app, i) => current.get(app)?.rank.set(i));
        });
        this._rows = visible.map((app, i) => app && (current.get(app) ?? this._newRow(app, i))).filter(Boolean);
        // The front layer must paint last when the pile closes.
        for (let i = this._rows.length - 1; i >= 0; i--)
            this._raise(this._rows[i]);
        if (this._press?.row && this._press.pointer)
            this._raise(this._press.row);
        if (this._pager) {
            this._pager.child.text = `${this._cloud ? '' : '↑   '}${page + 1} / ${pages}`;
            this._pager.accessible_name = this._pager.child.text;
        }
        this._arranging = false;
    }

    _raise(row) {
        this._layer.set_child_above_sibling(row.button, null);
        if (!row.carried)
            this._layer.set_child_above_sibling(row.object.content, null);
    }

    _clearPage() {
        if (!this._frame)
            return;
        for (const row of this._rows)
            row.destroy(this.preview);
        this.preview.restore();
        this._rows = [];
        this._pager?.destroy();
        this._pager = null;
        this._cloudChrome?.destroy();
        this._cloudChrome = null;
        this._backdrop = null;
        if (this._hull) {
            this._scene.destroy(this._hull);
            this._hull = null;
        }
        this._hullTarget?.dispose();
        this._hullTarget = null;
        this._frame.dispose();
        this._frame = null;
        this._positions?.dispose();
        this._positions = null;
        this._members?.dispose();
        this._members = null;
        this._dragPlace?.dispose();
        this._dragPlace = null;
        this._highlight.dispose();
        this._count.dispose();
        this._pageIndex.dispose();
    }

    _cloudMetrics() {
        return {...this._metrics, snap: !!this._dock.config.cloud?.snap};
    }

    _saveCloud(positions) {
        this._positions.set(positions);
        this._saved = {...this._saved, ...positions};
        this._dock.settings.setFolderCloudLayout(this._folderId, this._saved);
        this.apply();
        this._dock.ensureClock();
    }

    _tidyCloud() {
        if (!this._grab || this._press)
            return;
        this._saved = {};
        this._saveCloud(cloudSeedPositions(this._members.get(), {}, this._cloudMetrics()));
    }

    /** Keep the modal source alive (and reversible) while another stack
     * unfolds. The carried glyph is already above both layers. */
    setFolded(folded) {
        if (this._grab && this._target.get() !== (folded ? 0 : 1))
            this._moveTo(folded ? 0 : 1);
    }

    containsDrop(x, y) {
        if (!this._frame)
            return false;
        if (this._cloud) {
            const {work, origin, header} = this._metrics;
            return x >= work.x && x <= work.x + work.width &&
                y >= work.y + header && y <= origin.y;
        }
        return rectContains(dropArea(this._frame.get(), this._metrics, this._slot()), x, y);
    }

    get acceptingDrops() {
        return !!(this._grab || this._forDrop);
    }

    overPager(x, y) {
        return !!this._pager && rectContains(this._frame.get().pager, x, y);
    }

    dropAt(x, y, local) {
        if (!this._frame)
            return -1;
        if (this._cloud) {
            if (!this.containsDrop(x, y))
                return -1;
            const {origin} = this._metrics;
            const index = Math.min(this.preview.apps.length, (this._page + 1) * this._metrics.capacity);
            const point = {x: x - origin.x, y: y - origin.y};
            if (local && this._press) {
                this._press.drop = {x: point.x - this._press.grabDX, y: point.y - this._press.grabDY};
                this._dragPlace.set({id: this._press.row.app.get_id(), point: this._press.drop});
            } else {
                this._incoming = cloudPoint(this._cloudMetrics(), point);
                this.showInsertion(index);
                this.apply();
            }
            return index;
        }
        const rank = dropIndex(this._frame.get(), this._metrics, x, y, !local);
        if (rank < 0)
            return -1;
        const index = Math.min(this.preview.apps.length, this._page * this._metrics.capacity + rank);
        if (local)
            this._previewDrop(index);
        else
            this.showInsertion(index);
        return index;
    }

    showInsertion(index) {
        if (!this._frame || (this._insert ?? -1) === index)
            return;
        this._insert = index;
        if (this._cloud) {
            if (index < 0)
                this._incoming = null;
            this.apply();
            return;
        }
        const order = [...this.preview.apps];
        if (index >= 0)
            order.splice(index, 0, null);
        this._arrange(order, this._page);
        this.apply();
        this._dock.ensureClock();
    }

    pageInsertion(delta) {
        if (!this._frame || !this._phase.settled)
            return;
        const {pages, capacity} = this._metrics;
        if (pages < 2)
            return;
        const page = (this._page + delta + pages) % pages;
        const order = [...this.preview.apps];
        if (this._cloud) {
            this._incoming = null;
            this._insert = -1;
        } else if (this._insert >= 0) {
            this._insert = Math.min(order.length, page * capacity + this._insert % capacity);
            order.splice(this._insert, 0, null);
        }
        this._arrange(order, page);
        this.apply();
    }

    /** The native write can redisplay either folder synchronously. Only a
     * matching destination keeps its open rows for the landing. */
    receive(appId, index, save) {
        const app = Shell.AppSystem.get_default().lookup_app(appId);
        if (!app || !this._frame)
            return false;
        const order = [...this.preview.apps];
        order.splice(index, 0, app);
        if (!this.preview.commit(order, this._rows, save))
            return false;
        if (this._frame) {
            this._insert = -1;
            this._arrange(this.preview.apps, this._cloud ? Math.floor(index / this._metrics.capacity) : this._page);
            if (this._cloud && this._incoming) {
                this._saveCloud(cloudMoveMember(this._positions.get(), appId, this._incoming, this._cloudMetrics()));
                this._incoming = null;
            }
            this.apply();
        }
        return true;
    }

    rowFor(appId) {
        return this._rows.find(row => row.app.get_id() === appId);
    }

    returnGlyph(row) {
        this._layer.add_child(row.object.content);
        this._raise(row);
    }

    /** The popup already has a modal grab. Capture the press before St.Button
     * can turn a reorder into a launch; keep its keyboard activation intact. */
    _pointerEvent(event) {
        if (!this._grab)
            return Clutter.EVENT_PROPAGATE;
        const type = event.type();
        const {BUTTON_PRESS, MOTION, BUTTON_RELEASE} = Clutter.EventType;
        if (type !== BUTTON_PRESS && type !== MOTION && type !== BUTTON_RELEASE)
            return Clutter.EVENT_PROPAGATE;
        if (type !== MOTION && event.get_button() !== Clutter.BUTTON_PRIMARY)
            return Clutter.EVENT_PROPAGATE;
        const [x, y] = event.get_coords();
        if (type === BUTTON_PRESS) {
            if (this._press)
                return Clutter.EVENT_STOP;
            const picked = global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y);
            const row = this._rows.find(r =>
                r.button.contains(picked) || r.object.content.contains(picked));
            if (this._cloud && !row && (this._backdrop.contains(picked) || this._pager?.contains(picked)))
                return Clutter.EVENT_PROPAGATE;
            // Our modal shield covers the dock too. Let an app beneath it
            // start the same drag as a normal Shell-initiated dock press.
            const actor = row ? null : this._dock.drag.appAt(x, y);
            if (!row && !actor)
                return Clutter.EVENT_PROPAGATE;
            const from = row ? this._page * this._metrics.capacity + row.rank.get() : -1;
            this._press = {row, actor, from, to: from, start: {x, y}};
            this._highlightRow(row);
            return Clutter.EVENT_STOP;
        }
        const drag = this._press;
        if (!drag)
            return Clutter.EVENT_PROPAGATE;
        if (!drag.pointer) {
            const distance = Math.hypot(x - drag.start.x, y - drag.start.y);
            if (distance < Math.max(1, St.Settings.get().drag_threshold ?? 8)) {
                if (type === BUTTON_RELEASE) {
                    this._press = null;
                    if (!drag.row)
                        this.close();
                    else {
                        const picked = global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y);
                        if (drag.row.button.contains(picked) || drag.row.object.content.contains(picked))
                            this._launch(drag.row);
                    }
                }
                return Clutter.EVENT_STOP;
            }
            if (this._cloud && drag.row) {
                const place = drag.row.place.presented.get();
                drag.grabDX = drag.start.x - (place.x + place.width / 2);
                drag.grabDY = drag.start.y - (place.y + place.height / 2);
            }
            drag.pointer = this._dock.drag.beginStackDrag(this, drag);
            if (!drag.pointer) {
                this._press = null;
                return Clutter.EVENT_STOP;
            }
        }
        this._dock.drag.updateDrag(x, y);
        if (type === BUTTON_RELEASE)
            this._finishDrag(true);
        else
            this.apply();
        return Clutter.EVENT_STOP;
    }

    _previewDrop(to) {
        const drag = this._press;
        if (drag.to === to)
            return;
        drag.to = to;
        const order = moveMember(this.preview.apps, drag.from, to);
        this._arrange(order, Math.floor(to / this._metrics.capacity));
        this._dock.ensureClock();
    }

    _finishDrag(commit) {
        const drag = this._press;
        this._press = null;
        if (!drag?.pointer)
            return;
        const result = this._dock.drag.endStackDrag(commit);
        if (this._cloud)
            this._dragPlace?.set(null);
        if (!this._layer || !drag.row || result === 'moved')
            return;
        let saved = result === 'local';
        if (this._cloud) {
            if (saved && drag.drop)
                this._saveCloud(cloudMoveMember(this._positions.get(), drag.row.app.get_id(), drag.drop, this._cloudMetrics()));
        } else {
            const order = moveMember(this.preview.apps, drag.from, drag.to);
            saved = saved && this.preview.commit(order, this._rows);
            if (!this._layer)
                return;
            this._arrange(this.preview.apps, Math.floor((saved ? drag.to : drag.from) / this._metrics.capacity));
        }
        drag.row.land();
        drag.row.button.grab_key_focus();
        this._highlight.set(saved ? drag.row.app.get_id() : null);
        this.apply();
        this._dock.ensureClock();
    }

    _moveFocused(index, delta) {
        if (index < 0 || !this._phase.settled)
            return;
        const {capacity} = this._metrics;
        const from = this._page * capacity + index;
        const to = from + delta;
        const order = moveMember(this.preview.apps, from, to);
        if (order === this.preview.apps || !this.preview.commit(order, this._rows) || !this._layer)
            return;
        this._arrange(order, Math.floor(to / capacity));
        const row = this._rows[to % capacity];
        row.button.grab_key_focus();
        this._highlight.set(row.app.get_id());
        this.apply();
        this._dock.ensureClock();
    }

    _changePage(delta) {
        if (this._cloud && this._press)
            return;
        if (this._press?.pointer && this._dock.drag.pageDestination(delta))
            return;
        const {pages, capacity} = this._metrics;
        if (!this._grab || pages < 2 || !this._phase.settled)
            return;
        const page = (this._page + delta + pages) % pages;
        if (this._press?.pointer) {
            const to = Math.min(this.preview.apps.length - 1, page * capacity + this._press.to % capacity);
            this._previewDrop(to);
            this.apply();
            return;
        }
        if (this._press)
            return;
        this._highlight.set(null);
        this._arrange(this.preview.apps, page);
        this.apply();
        this._rows[0].button.grab_key_focus();
    }

    _scroll(event) {
        const direction = event.get_scroll_direction();
        if (direction === Clutter.ScrollDirection.SMOOTH) {
            this._scrollY = (this._scrollY ?? 0) + event.get_scroll_delta()[1];
            if (Math.abs(this._scrollY) >= 1) {
                this._changePage(Math.sign(this._scrollY));
                this._scrollY = 0;
            }
        } else if (direction === Clutter.ScrollDirection.DOWN || direction === Clutter.ScrollDirection.UP) {
            this._changePage(direction === Clutter.ScrollDirection.DOWN ? 1 : -1);
        }
        return Clutter.EVENT_STOP;
    }

    _keyPress(event) {
        const key = event.get_key_symbol();
        if (key === Clutter.KEY_Escape) {
            if (this._press)
                this._finishDrag(false);
            else
                this.close();
        } else if (key === Clutter.KEY_Page_Down || key === Clutter.KEY_Page_Up) {
            this._changePage(key === Clutter.KEY_Page_Down ? 1 : -1);
        } else if (this._cloud && [Clutter.KEY_Left, Clutter.KEY_Right, Clutter.KEY_Up, Clutter.KEY_Down].includes(key)) {
            if (this._press)
                return Clutter.EVENT_STOP;
            const dx = Number(key === Clutter.KEY_Right) - Number(key === Clutter.KEY_Left);
            const dy = Number(key === Clutter.KEY_Down) - Number(key === Clutter.KEY_Up);
            const index = this._rows.findIndex(row => row.button.has_key_focus());
            if (index >= 0 && event.get_state() & Clutter.ModifierType.CONTROL_MASK) {
                const id = this._rows[index].app.get_id();
                const pos = this._positions.get()[id];
                this._saveCloud(cloudMoveMember(this._positions.get(), id, {
                    x: pos.x + dx * this._metrics.cellW, y: pos.y + dy * this._metrics.cellH,
                }, this._cloudMetrics()));
            } else {
                const row = this._rows[cloudNeighbor(this._frame.get().rows, index, dx, dy)];
                row.button.grab_key_focus();
                this._highlightRow(row);
            }
        } else if (key === Clutter.KEY_Up || key === Clutter.KEY_Down) {
            if (this._press)
                return Clutter.EVENT_STOP;
            const index = this._rows.findIndex(row => row.button.has_key_focus());
            const delta = key === Clutter.KEY_Up ? 1 : -1;
            if (event.get_state() & Clutter.ModifierType.CONTROL_MASK) {
                this._moveFocused(index, delta);
                return Clutter.EVENT_STOP;
            }
            const n = this._rows.length;
            const row = this._rows[(index + delta + n) % n];
            row.button.grab_key_focus();
            this._highlightRow(row);
        } else {
            return Clutter.EVENT_PROPAGATE;
        }
        return Clutter.EVENT_STOP;
    }

    apply() {
        if (!this._frame)
            return;
        if ((!this._grab && !this._forDrop && this._phase.value === 0) || !this._dock.slotFor(this._key)) {
            this.destroy();
            return;
        }
        const frame = this._frame.get();
        const {reveal, tileAlpha, pager} = frame;
        if (this._forDrop) {
            if (this._cloud)
                applyActorBox(this._outside, frame.cloud);
            else
                applyActorBox(this._outside, dropArea(frame, this._metrics, this._slot()));
        }
        this._cloudChrome?.apply(frame.travel, !!this._grab && reveal > 0.5,
            this._hull?.presented.get() ?? frame.cloud);
        let gap = this._cloud ? null : frame.rows[this._insert - this._page * this._metrics.capacity]?.target;
        if (this._cloud && this._incoming) {
            const {edge} = this._metrics;
            gap = {x: frame.center.x + this._incoming.x - edge / 2,
                y: frame.center.y + this._incoming.y - edge / 2, width: edge, height: edge};
        }
        if (gap)
            applyActorBox(this._insertMark, insetRect(gap, 0.55, 0.55));
        applyOpacity(this._insertMark, gap ? reveal : 0);
        applyOpacity(this.preview.tile, tileAlpha);
        applyActorBox(this._marker, insetRect(this._slot(), 0.48, 0.48));
        applyOpacity(this._marker, this._cloud ? 0 : reveal);
        for (const row of this._rows)
            row.apply(reveal, !!this._grab && reveal > 0.5);
        if (this._pager) {
            applyActorBox(this._pager, pager);
            applyOpacity(this._pager, reveal);
            this._pager.reactive = !!this._grab && reveal > 0.5;
        }
        if (this._grab && !this._press && reveal > 0.5 && this._layer.has_key_focus() && this._rows[0])
            this._rows[0].button.grab_key_focus();
    }

    destroy() {
        if (!this._layer || this._destroying)
            return;
        this._destroying = true;
        this._forDrop = false;
        if (this._press?.pointer)
            this._finishDrag(false);
        this._onClosed();
        this._releaseGrab();
        this._clearPage();
        this._press = null;
        this._scene.destroyScalar(this._phase);
        this._target.dispose();
        this._layer.destroy();
        this._layer = null;
        applyOpacity(this.preview.tile, 1);
        this._dock.syncPointerTarget();
        this._dock.visibility.setFolderOpen(this, false);
    }
}
