/**
 * Single authority for dock window-slot identity: which keys exist, which
 * window maps to which key, and whether a key is currently docked.
 *
 * Fluidity owns geometry. DockedWindowManager owns thumbnail flight.
 * This module must not measure actors or fly clones.
 */

import {
    PLACEMENT_MODE,
    planAppWindows,
    planWindowSlots,
} from './slotPolicy.js';

/** Same nick as ItemKind.WINDOW — avoid importing items.js (GNOME GI) in Node tests. */
const KIND_WINDOW = 'window';

export {PLACEMENT_MODE};

export class WindowSlotRegistry {
    /**
     * @param {{
     *   getModel: () => object|null,
     *   getPlacementMode?: () => string,
     * }} opts
     */
    constructor({getModel, getPlacementMode = () => PLACEMENT_MODE.BESIDE_APP}) {
        this._getModel = getModel;
        this._getPlacementMode = getPlacementMode;
        /** @type {Map<string, number>} key → seq */
        this._docked = new Map();
    }

    /** @returns {string} */
    placementMode() {
        return this._getPlacementMode?.() ?? PLACEMENT_MODE.BESIDE_APP;
    }

    /**
     * @param {string} key
     * @param {number} seq
     */
    noteDocked(key, seq) {
        if (!key || seq == null)
            return;
        this._docked.set(key, seq);
    }

    /** @param {string} key */
    noteUndocked(key) {
        if (!key)
            return;
        this._docked.delete(key);
    }

    /** @param {string} key */
    isDocked(key) {
        return this._docked.has(key);
    }

    /** @param {string} key @returns {number|null} */
    seqForKey(key) {
        return this._docked.has(key) ? this._docked.get(key) : null;
    }

    /** @param {string} appId @returns {number|null} */
    dockedAppSeq(appId) {
        if (!appId)
            return null;
        return this.seqForKey(`app:${appId}`);
    }

    /** @returns {number[]} */
    dockedWindowSeqs() {
        const out = [];
        for (const [key, seq] of this._docked) {
            if (key.startsWith('win:'))
                out.push(seq);
        }
        return out;
    }

    _existingWinSeqs(model) {
        if (!model?.items)
            return [];
        const out = [];
        for (const item of model.items) {
            if (item?.kind === KIND_WINDOW && item.seq != null)
                out.push(item.seq);
        }
        return out;
    }

    _dockedByApp() {
        const dockedByApp = new Map();
        for (const [key, seq] of this._docked) {
            if (!key.startsWith('app:'))
                continue;
            dockedByApp.set(key.slice(4), seq);
        }
        return dockedByApp;
    }

    /**
     * Build a pure plan from a running-apps snapshot.
     * @param {{appId: string, seqs: number[]}[]} apps
     */
    plan(apps) {
        return planWindowSlots({
            apps: apps ?? [],
            dockedByApp: this._dockedByApp(),
            existingWinSeqs: this._existingWinSeqs(this._getModel?.()),
            mode: this.placementMode(),
        });
    }

    /**
     * Apply the plan to the item model (add/remove window keys only).
     * @param {{appId: string, seqs: number[]}[]} apps
     * @returns {boolean} true when the model notified
     */
    reconcile(apps) {
        const model = this._getModel?.();
        if (!model?.syncWindowItems)
            return false;
        const {wanted} = this.plan(apps);
        // Keep docked win: rows through a race where the window list briefly
        // lags behind an in-flight minimize.
        const keep = this.dockedWindowSeqs();
        return model.syncWindowItems(wanted, keep);
    }

    /**
     * Whether a `win:<seq>` key should remain listed after undock.
     * @param {number} seq
     * @param {{appId: string, seqs: number[]}[]} apps
     */
    shouldKeepWindowKey(seq, apps) {
        if (seq == null)
            return false;
        if (this._docked.has(`win:${seq}`))
            return true;
        const {wanted} = this.plan(apps ?? []);
        return wanted.has(seq);
    }

    /**
     * Minimize destination for one window — same rules as reconcile.
     * @param {{
     *   seq: number,
     *   appId: string|null,
     *   seqs: number[],
     *   appKeyOccupied: boolean,
     *   ensureAppSlot: (appId: string) => number,
     *   hasWindowItem: (seq: number) => boolean,
     *   addWindowItem: (seq: number, appId: string|null) => void,
     * }} input
     * @returns {string|null}
     */
    ensureDestination({
        seq,
        appId,
        seqs = [],
        appKeyOccupied = false,
        ensureAppSlot,
        hasWindowItem,
        addWindowItem,
    }) {
        if (seq == null)
            return null;

        const winKey = `win:${seq}`;
        if (hasWindowItem?.(seq))
            return winKey;

        const list = seqs?.length ? seqs : [seq];
        const {extras} = planAppWindows({
            seqs: list,
            dockedAppSeq: appId ? this.dockedAppSeq(appId) : null,
            mode: this.placementMode(),
        });

        if (extras.includes(seq)) {
            addWindowItem?.(seq, appId);
            return winKey;
        }

        if (appId && !appKeyOccupied) {
            const idx = ensureAppSlot?.(appId) ?? -1;
            if (idx >= 0)
                return `app:${appId}`;
        }

        // Primary but app icon already holds another docked window, or no app.
        addWindowItem?.(seq, appId);
        return winKey;
    }
}
