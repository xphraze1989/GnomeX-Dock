/**
 * Placement policy: which windows share the app icon vs get a dedicated
 * `win:` slot. Pure functions — no actors, no model.
 *
 * Future modes (right-strip, group) plug in here without rewriting
 * minimize/sync/clear in Dock or DockedWindowManager.
 */

/** @typedef {'beside-app'} PlacementMode */

export const PLACEMENT_MODE = {
    /** Extra open windows sit beside the app icon (current default). */
    BESIDE_APP: 'beside-app',
    // Future: RIGHT_STRIP: 'right-strip', GROUP: 'group',
};

/**
 * Which window owns the shared app icon; the rest get dedicated `win:` slots.
 * @param {number[]} seqs
 * @param {number|null|undefined} dockedAppSeq window already minimized into the app icon
 */
export function choosePrimaryWindowSeq(seqs, dockedAppSeq = null) {
    if (!seqs?.length)
        return null;
    if (dockedAppSeq != null && seqs.includes(dockedAppSeq))
        return dockedAppSeq;
    return seqs[0];
}

/**
 * @param {number[]} seqs
 * @param {number|null} primarySeq
 * @returns {number[]}
 */
export function chooseExtraWindowSeqs(seqs, primarySeq) {
    if (!seqs?.length)
        return [];
    return seqs.filter(seq => seq !== primarySeq);
}

/**
 * Plan primary vs extra window roles for one app.
 * @param {{
 *   seqs: number[],
 *   dockedAppSeq?: number|null,
 *   mode?: PlacementMode,
 * }} input
 * @returns {{primary: number|null, extras: number[], mode: PlacementMode}}
 */
export function planAppWindows({
    seqs,
    dockedAppSeq = null,
    mode = PLACEMENT_MODE.BESIDE_APP,
} = {}) {
    const placement = mode || PLACEMENT_MODE.BESIDE_APP;
    // Only beside-app is implemented; other modes fall through to the same
    // split until their policies land.
    const primary = choosePrimaryWindowSeq(seqs, dockedAppSeq);
    const extras = chooseExtraWindowSeqs(seqs, primary);
    return {primary, extras, mode: placement};
}

/**
 * Full slot plan for a snapshot of running apps (pure).
 * @param {{
 *   apps: {appId: string, seqs: number[]}[],
 *   dockedByApp: Map<string, number>|Record<string, number>,
 *   mode?: PlacementMode,
 * }} input
 * @returns {{
 *   keys: {key: string, kind: 'win', appId: string, seq: number, role: 'extra'}[],
 *   remove: string[],
 *   wanted: Map<number, string>,
 * }}
 */
export function planWindowSlots({
    apps = [],
    dockedByApp = new Map(),
    existingWinSeqs = [],
    mode = PLACEMENT_MODE.BESIDE_APP,
} = {}) {
    const docked = dockedByApp instanceof Map
        ? dockedByApp
        : new Map(Object.entries(dockedByApp).map(([id, seq]) => [id, seq]));

    /** @type {Map<number, string>} */
    const wanted = new Map();
    /** @type {{key: string, kind: 'win', appId: string, seq: number, role: 'extra'}[]} */
    const keys = [];

    for (const app of apps) {
        const appId = app?.appId;
        const seqs = app?.seqs ?? [];
        if (!appId || seqs.length <= 1)
            continue;
        const {extras} = planAppWindows({
            seqs,
            dockedAppSeq: docked.get(appId) ?? null,
            mode,
        });
        for (const seq of extras) {
            wanted.set(seq, appId);
            keys.push({
                key: `win:${seq}`,
                kind: 'win',
                appId,
                seq,
                role: 'extra',
            });
        }
    }

    const remove = [];
    for (const seq of existingWinSeqs) {
        if (wanted.has(seq))
            continue;
        remove.push(`win:${seq}`);
    }

    return {keys, remove, wanted};
}
