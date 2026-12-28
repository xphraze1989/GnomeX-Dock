/**
 * Shell lists explicit apps first, then previously unseen category matches.
 * Keep filtered IDs (favorites, exclusions, unavailable apps) in their slots.
 * Leave the longest possible category-only suffix under Shell's control.
 */
export function folderOrder(stored, visible, next) {
    const members = new Map(visible.map((id, index) => [id, index]));
    if (visible.length !== next.length || members.size !== visible.length ||
        new Set(next).size !== next.length || next.some(id => !members.has(id)))
        return null;

    const explicit = stored.filter(id => members.has(id));
    if (explicit.some((id, i) => id !== visible[i]))
        return null; // The backing folder changed during the grab.

    let end = next.length;
    let last = visible.length;
    while (end > explicit.length) {
        const index = members.get(next[end - 1]);
        if (index < explicit.length || index >= last)
            break;
        last = index;
        end--;
    }
    let position = 0;
    const result = stored.map(id => members.has(id) ? next[position++] : id);
    return result.concat(next.slice(position, end));
}

/** Insert a real member, even if it used to be filtered as a favorite.
 * Treat it as the last explicit app before ordering the visible list. */
export function insertMember(stored, excluded, visible, id, index) {
    if (!id || visible.includes(id) || !Number.isInteger(index) || index < 0 || index > visible.length)
        return null;
    const apps = stored.filter(member => member !== id);
    const before = [...visible];
    before.splice(apps.filter(member => visible.includes(member)).length, 0, id);
    const next = [...visible];
    next.splice(index, 0, id);
    const order = folderOrder([...apps, id], before, next);
    return order && {apps: order, excluded: excluded.filter(member => member !== id)};
}

export function extractMember(stored, excluded, visible, id, hasCategories) {
    if (!visible.includes(id) || excluded.includes(id) || (!hasCategories && !stored.includes(id)) ||
        !folderOrder(stored, visible, visible))
        return null;
    return {
        apps: stored.filter(member => member !== id),
        // A category would otherwise put the app right back after unpinning it.
        excluded: hasCategories ? [...excluded, id] : excluded,
    };
}
