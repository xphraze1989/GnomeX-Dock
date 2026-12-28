import GLib from 'gi://GLib';

// Input dwell, sampled only while DockDrag is active on the dock clock.
const OPEN_AFTER_US = 420_000;

/** A modal source can stay grabbed while a second, non-modal folder opens.
 * Neither the drag source nor the Shell delegate owns a separate drop path. */
export class FolderTargets {
    constructor(openStack) {
        this._openStack = openStack;
        this._hover = null;
        this.stack = null;
    }

    hover(drag, actor) {
        const candidate = actor?.folderPreview?.apps.length &&
            actor !== drag.modal?.preview.actor ? actor : null;
        if (candidate === this._hover)
            return;
        this.clear(drag);
        this._hover = candidate;
        this._since = GLib.get_monotonic_time();
    }

    tick(drag, carry) {
        if (this._pager && GLib.get_monotonic_time() - this._pageSince >= OPEN_AFTER_US) {
            this._pager.pageInsertion(1);
            this._pageSince = GLib.get_monotonic_time();
        }
        if (!this._hover || this.stack || GLib.get_monotonic_time() - this._since < OPEN_AFTER_US)
            return;
        this.stack = this._openStack(this._hover);
        if (!this.stack) {
            this._hover = null;
            return;
        }
        drag.modal?.setFolded(true);
        if (carry)
            carry.box.get_parent().set_child_above_sibling(carry.box, null);
    }

    /** Prefer actual rows over the dock's tall magnification capture band. */
    pick(drag, x, y) {
        if (this.stack && !this.stack.acceptingDrops)
            this.clear(drag);
        const stack = this.stack ?? drag.modal;
        const local = !!drag.member && stack === drag.modal;
        // Shell owns the keyboard and scroll events during its DnD grab.
        // The pager must also be usable with only pointer motion.
        const pager = !local && stack?.overPager(x, y) ? stack : null;
        if (this._pager !== pager) {
            this._pager = pager;
            this._pageSince = GLib.get_monotonic_time();
        }
        const index = pager ? -1 : stack?.dropAt(x, y, local) ?? -1;
        if (!this.stack && (pager || index >= 0))
            this._hover = null;
        if (drag.member)
            drag.member.showLabel = local && index >= 0;
        if (!local && index < 0)
            stack?.showInsertion(-1);
        return index < 0 ? null : {stack, index, local};
    }

    page(drag, delta) {
        if (!this.stack && drag?.member)
            return false;
        (this.stack ?? drag?.modal)?.pageInsertion(delta);
        return true;
    }

    clear(drag, keep = null) {
        this._hover = null;
        this._pager = null;
        if (this.stack && this.stack !== keep)
            this.stack.close();
        this.stack = null;
        if (drag?.modal && drag.modal !== keep) {
            drag.modal.showInsertion(-1);
            drag.modal.setFolded(false);
        }
    }
}
