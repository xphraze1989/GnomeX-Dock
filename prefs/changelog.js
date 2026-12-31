/** Parse the product CHANGELOG.md that install copies next to the extension. */

export function parseChangelog(text) {
    const sections = [];
    let current = null;
    for (const line of String(text ?? '').split(/\r?\n/)) {
        const heading = line.match(/^##\s+(\S.*)$/);
        if (heading) {
            current = {version: heading[1].trim(), items: []};
            sections.push(current);
            continue;
        }
        const bullet = line.match(/^\s*[-*]\s+(.+)$/);
        if (bullet && current)
            current.items.push(bullet[1].trim());
    }
    return sections.filter(section => section.items.length);
}

export function readChangelog(dir) {
    try {
        const file = dir.get_child('CHANGELOG.md');
        const [, bytes] = file.load_contents(null);
        return parseChangelog(new TextDecoder().decode(bytes));
    } catch {
        return [];
    }
}
