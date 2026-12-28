import Clutter from 'gi://Clutter';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {insetRect, rectContains} from '../../../engine/index.js';
import {applyActorBox, applyOpacity} from '../../../engine/adapters/actorBox.js';
import {dropArea, dropIndex, moveMember, stackFrame, stackMetrics} from './folderStack/layout.js';
import {createCloudChrome, notifyCloudBlur} from './folderStack/cloudChrome.js';
import {
    cloudChromeAlpha, cloudFrame, cloudMetrics, cloudMoveMember,
    cloudSeedPositions, expandCloudPaintRect, hashSeed,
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
            this._area = Main.layoutManager.getWorkAreaForMonitor(dock.monitorIndex);
            const scale = St.ThemeContext.get_for_stage(global.stage).scaleFactor;
            this._forDrop = forDrop;
            this._metrics = this._cloud
                ? cloudMetrics(this._source.get(), this._area, this.preview.size,
                    scale, this.preview.apps.length)
                : stackMetrics(this._source.get(), this._area, this.preview.size,
                    scale, this.preview.apps.length);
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
                // One BMS glass surface, SDF-masked to the cloud silhouette.
                this._cloudChrome = createCloudChrome({
                    seed: hashSeed(this._folderId),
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
            if (this._cloudChrome && this._positions) {
                const openFrame = cloudFrame({
                    slot: this._source.get(),
                    area: this._area,
                    metrics: this._metrics,
                    memberIds: this.preview.apps.map(app => app.get_id()),
                    positions: this._positions.get(),
                    progress: 1,
                    preview: this.preview.mode,
                });
                this._cloudChrome.prepare(
                    expandCloudPaintRect(openFrame.openCloud, openFrame.rows.map(r => r.target)));
            }
            // Add after chrome+BMS targets exist so popup blur discovers them.
            dock.uiGroup.add_child(this._layer);
            if (this._cloud) {
                notifyCloudBlur(this._layer);
                // BMS parents blur to uiGroup — mask that actor to the cloud SDF.
                this._cloudChrome.bindBlur?.();
            }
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
        const {apps, mode, style, tile} = this.preview;
        const rtl = tile.get_text_direction() === Clutter.TextDirection.RTL;
        this._pageIndex = this._scene.signal(0);
        this._count = this._scene.signal(apps.length);
        this._highlight = this._scene.signal(null);
        if (this._cloud) {
            const memberIds = apps.map(app => app.get_id());
            const saved = this._dock.settings.getFolderCloudLayout(this._folderId);
            this._positions = this._scene.signal(
                cloudSeedPositions(memberIds, saved, this._metrics.edge));
            // Live shell size; layout origin stays pinned to the folder so
            // growing the box never scrolls sibling icons.
            this._frame = this._scene.derived(() => cloudFrame({
                slot: this._source.get(), area: this._area, metrics: this._metrics,
                memberIds: this.preview.apps.map(app => app.get_id()),
                positions: this._positions.get(),
                progress: this._phase.presented.get(),
                preview: mode,
            }));
        } else {
            this._frame = this._scene.derived(() => stackFrame({
                slot: this._source.get(), area: this._area, metrics: this._metrics,
                count: this._count.get(), page: this._page, preview: mode, style, rtl,
                progress: this._phase.presented.get(),
            }));
        }
        this._arrange(apps, 0);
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
        if (apps.length !== this._count.get()) {
            this._metrics = (this._cloud
                ? cloudMetrics(this._source.get(), this._area, this.preview.size,
                    this._metrics.scale, apps.length)
                : stackMetrics(this._source.get(), this._area, this.preview.size,
                    this._metrics.scale, apps.length)) ?? this._metrics;
        }
        if (this._cloud && this._positions) {
            const ids = apps.filter(Boolean).map(app => app.get_id());
            this._positions.set(cloudSeedPositions(ids, this._positions.get(), this._metrics.edge));
        }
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
        if (this._backdrop) {
            this._layer.set_child_above_sibling(this._backdrop, this._outside);
            for (let i = this._rows.length - 1; i >= 0; i--)
                this._raise(this._rows[i]);
            if (this._press?.row && this._press.pointer)
                this._raise(this._press.row);
        }
        if (this._pager) {
            this._pager.child.text = `↑   ${page + 1} / ${pages}`;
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
        this._frame.dispose();
        this._frame = null;
        this._positions?.dispose();
        this._positions = null;
        this._highlight.dispose();
        this._count.dispose();
        this._pageIndex.dispose();
    }

    _persistCloudLayout() {
        if (!this._cloud || !this._positions)
            return;
        this._dock.settings.setFolderCloudLayout(this._folderId, this._positions.get());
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
        if (this._cloud)
            return rectContains(this._frame.get().cloud, x, y);
        return rectContains(dropArea(this._frame.get(), this._metrics, this._source.get()), x, y);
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
            if (!rectContains(this._frame.get().cloud, x, y))
                return -1;
            const index = this.preview.apps.length;
            if (!local)
                this.showInsertion(index);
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
        if (this._insert >= 0) {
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
            this._arrange(this.preview.apps, this._page);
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

    /** Cloud icons + labels: hit by geometry (glyphs may sit under reactive chrome). */
    _pickCloudRow(x, y) {
        for (const row of this._rows) {
            const icon = row.object?.presented?.get?.();
            if (icon && rectContains(icon, x, y))
                return row;
            const btn = row.button;
            if (!btn?.mapped)
                continue;
            try {
                const [bx, by] = btn.get_transformed_position();
                const [bw, bh] = btn.get_transformed_size();
                if (x >= bx && x < bx + bw && y >= by && y < by + bh)
                    return row;
            } catch {
                // allocation not ready
            }
        }
        return null;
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
            let row = this._rows.find(r =>
                r.button.contains(picked) || r.object.content.contains(picked));
            // Reactive cloud chrome steals the pick; resolve by icon/label rect.
            if (!row && this._cloud)
                row = this._pickCloudRow(x, y);
            // Our modal shield covers the dock too. Let an app beneath it
            // start the same drag as a normal Shell-initiated dock press.
            const actor = row ? null : this._dock.drag.appAt(x, y);
            if (!row && !actor) {
                // Glass fills the content box; only the cloud silhouette keeps
                // the folder open — clicks in the box outside the cloud dismiss.
                if (this._cloud && this._cloudChrome) {
                    if (this._cloudChrome.hitTest(x, y))
                        return Clutter.EVENT_STOP;
                    if (picked && this._backdrop?.contains?.(picked)) {
                        this.close();
                        return Clutter.EVENT_STOP;
                    }
                }
                return Clutter.EVENT_PROPAGATE;
            }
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
                    else if (this._cloud ? this._pickCloudRow(x, y) === drag.row : (() => {
                        const picked = global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y);
                        return drag.row.button.contains(picked) ||
                            drag.row.object.content.contains(picked);
                    })())
                        this._launch(drag.row);
                }
                return Clutter.EVENT_STOP;
            }
            if (this._cloud && drag.row) {
                const place = drag.row.place.presented.get();
                const appId = drag.row.app.get_id();
                drag.cloud = true;
                drag.pointer = true;
                drag.grabDX = drag.start.x - (place.x + place.width / 2);
                drag.grabDY = drag.start.y - (place.y + place.height / 2);
                drag.origin = {...(this._positions.get()[appId] ?? {x: 0, y: 0})};
                this._raise(drag.row);
            } else {
                drag.pointer = this._dock.drag.beginStackDrag(this, drag);
                if (!drag.pointer) {
                    this._press = null;
                    return Clutter.EVENT_STOP;
                }
            }
        }
        if (drag.cloud)
            this._cloudDrag(drag, x, y, type === BUTTON_RELEASE);
        else {
            this._dock.drag.updateDrag(x, y);
            if (type === BUTTON_RELEASE)
                this._finishDrag(true);
            else
                this.apply();
        }
        return Clutter.EVENT_STOP;
    }

    _cloudDrag(drag, x, y, release) {
        const center = this._frame.get().center;
        const appId = drag.row.app.get_id();
        const next = cloudMoveMember(
            this._positions.get(), appId,
            x - drag.grabDX - center.x,
            y - drag.grabDY - center.y);
        this._positions.set(next);
        if (release) {
            this._press = null;
            this._persistCloudLayout();
            drag.row.land();
            drag.row.button.grab_key_focus();
            this._highlight.set(appId);
        }
        this.apply();
        this._dock.ensureClock();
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
        if (drag.cloud) {
            if (!commit && drag.origin && drag.row) {
                this._positions.set(cloudMoveMember(
                    this._positions.get(), drag.row.app.get_id(),
                    drag.origin.x, drag.origin.y));
            } else if (commit) {
                this._persistCloudLayout();
            }
            if (drag.row && this._layer) {
                drag.row.land();
                drag.row.button.grab_key_focus();
                this._highlight.set(commit ? drag.row.app.get_id() : null);
                this.apply();
                this._dock.ensureClock();
            }
            return;
        }
        const result = this._dock.drag.endStackDrag(commit);
        if (!this._layer || !drag.row || result === 'moved')
            return;
        const order = moveMember(this.preview.apps, drag.from, drag.to);
        const saved = result === 'local' && this.preview.commit(order, this._rows);
        if (!this._layer)
            return;
        this._arrange(this.preview.apps, Math.floor((saved ? drag.to : drag.from) / this._metrics.capacity));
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
        if (this._cloud)
            return Clutter.EVENT_STOP;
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
                applyActorBox(this._outside, dropArea(frame, this._metrics, this._source.get()));
        }
        if (this._cloudChrome) {
            const opening = (this._target?.get?.() ?? 1) >= 0.5;
            const travel = frame.travel;
            const chromeAlpha = cloudChromeAlpha(travel, opening);
            const iconBoxes = this._rows.map(row =>
                row.object?.presented?.get?.() ?? frame.rows[row.rank.get()]?.target);
            // One stable open silhouette; scale from the folder with the same travel
            // as the pile→place icon lerp (no per-frame BMS resize = no lag).
            const openCloud = frame.openCloud ?? frame.cloud;
            const paint = expandCloudPaintRect(openCloud, travel >= 0.999 ? iconBoxes : []);
            const slot = this._source.get();
            this._cloudChrome.apply(paint, chromeAlpha, false, {
                progress: travel,
                scale: travel,
                pivot: {
                    x: slot.x + slot.width / 2,
                    y: slot.y + slot.height / 2,
                },
                content: openCloud,
                iconSize: this._metrics.edge,
                icons: travel >= 0.999 ? iconBoxes : [],
            });
        }
        const gap = this._cloud
            ? null
            : frame.rows[this._insert - this._page * this._metrics.capacity];
        if (gap)
            applyActorBox(this._insertMark, insetRect(gap.target, 0.55, 0.55));
        applyOpacity(this._insertMark, gap ? reveal : 0);
        applyOpacity(this.preview.tile, tileAlpha);
        applyActorBox(this._marker, insetRect(this._source.get(), 0.48, 0.48));
        applyOpacity(this._marker, reveal);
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
