import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dirname, join} from 'node:path';
import {
    dropArea, dropIndex, highlightedRect, moveMember, stackFrame, stackMetrics, stackRow,
} from '../src/dock/input/folderStack/layout.js';
import {FOLDER_ICONS, folderIcon, pileLayer, readFolderIcon, selectedFolderIcon} from '../src/folderIcons.js';
import {
    cloudCell, cloudFrame, cloudHull, cloudMetrics, cloudMoveMember, cloudNeighbor, cloudPoint,
    cloudSeedPositions, cloudMember,
} from '../src/dock/input/folderStack/cloudLayout.js';
import {folderOpen, readFolderOpen, selectedFolderOpen} from '../src/folderOpens.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const area = {x: -1280, y: -240, width: 1280, height: 775};
const slot = {x: -180.5, y: 430, width: 93, height: 93};

function frame(overrides = {}) {
    const input = {
        slot, area, count: 5, style: 'straight', preview: 'stacked',
        progress: 0, page: 0, rtl: false, ...overrides,
    };
    const metrics = stackMetrics(input.slot, area, 48, 1, input.count);
    const result = stackFrame({...input, preview: folderIcon(input.preview), metrics});
    return {...result, rows: result.rows.map((_, i) => stackRow(result, i, metrics))};
}

test('the front app is opaque; layers fade in order within the slot', () => {
    const {rows} = frame();
    assert.equal(rows[0].alpha, 1);
    for (const [i, {icon, alpha}] of rows.entries()) {
        assert.deepEqual(icon, pileLayer(slot, i, rows.length).rect);
        assert.ok(icon.x >= slot.x && icon.x + icon.width <= slot.x + slot.width);
        assert.ok(icon.y >= slot.y && icon.y + icon.height <= slot.y + slot.height);
        if (i)
            assert.ok(alpha < rows[i - 1].alpha);
    }
    assert.equal(rows[4].alpha, 0);
    assert.deepEqual(frame({count: 1}).rows[0].icon, slot);
});

test('each opening style keeps all rows on the monitor, with room on the right for labels', () => {
    for (const x of [-1280, -700, -90]) {
        for (const style of ['straight', 'curved']) {
            const {rows} = frame({slot: {...slot, x}, style, progress: 1});
            for (const [i, {icon, box, alpha}] of rows.entries()) {
                assert.equal(alpha, 1);
                assert.ok(box.x >= area.x && box.x + box.width <= area.x + area.width);
                assert.ok(box.y >= area.y && box.y + box.height < slot.y);
                assert.ok(box.x + box.width - icon.x - icon.width > 100);
                if (i)
                    assert.ok(box.y + box.height < rows[i - 1].box.y);
            }
            assert.equal(rows[0].icon.x === rows.at(-1).icon.x, style === 'straight');
        }
    }
});

test('app names follow the icon right edge with a 15 px gap throughout opening', () => {
    for (const scale of [1, 1.5, 2]) {
        const metrics = stackMetrics(slot, area, 51, scale, 4);
        for (const progress of [0.5, 0.75, 1]) {
            const result = stackFrame({
                slot, area, metrics, count: 4, page: 0, preview: folderIcon('stacked'), style: 'curved', progress,
            });
            for (const [i, {target}] of result.rows.entries()) {
                const raised = highlightedRect(target, metrics.inset);
                const {box, icon} = stackRow(result, i, metrics, raised);
                assert.ok(raised.width > target.width);
                assert.equal(raised.x + raised.width, target.x + target.width);
                const gap = box.x + metrics.labelOffset - (icon.x + icon.width);
                assert.ok(Math.abs(gap - 15) < 1e-6);
            }
        }
    }
});

test('drops use the open row centers in either direction, including on a curved page', () => {
    const metrics = stackMetrics(slot, area, 48, 1, 20);
    for (const style of ['straight', 'curved']) {
        const result = stackFrame({
            slot, area, metrics, count: 20, page: 1, preview: folderIcon('native'), style, progress: 1,
        });
        for (const [i, {target}] of result.rows.entries()) {
            const y = target.y + target.height / 2;
            assert.equal(dropIndex(result, metrics, target.x + 24, y), i);
            assert.equal(dropIndex(result, metrics, target.x + 100, y), i);
            assert.equal(dropIndex(result, metrics, area.x, y), -1);
        }
        assert.equal(dropIndex(result, metrics, slot.x, slot.y + 30), -1);
    }
    const apps = ['A', 'B', 'C', 'D'];
    assert.deepEqual(moveMember(apps, 1, 3), ['A', 'C', 'D', 'B']);
    assert.deepEqual(moveMember(apps, 2, 0), ['C', 'A', 'B', 'D']);
    assert.equal(moveMember(apps, 2, -1), apps);
    assert.deepEqual(apps, ['A', 'B', 'C', 'D']);
});

test('incoming apps can fill a row or append above it, but cannot land beyond the page', () => {
    for (const style of ['straight', 'curved']) {
        const metrics = stackMetrics(slot, area, 48, 1, 4);
        const page = stackFrame({slot, area, metrics, count: 4, page: 0, style, preview: folderIcon('stacked'), progress: 1});
        const corridor = dropArea(page, metrics, slot);
        const last = page.rows.at(-1).target;
        const x = last.x + last.width / 2;
        const y = last.y + last.height / 2;
        assert.equal(dropIndex(page, metrics, x, y + metrics.pitch * 0.6, true), 2);
        assert.equal(dropIndex(page, metrics, x, y - metrics.pitch), -1);
        assert.equal(dropIndex(page, metrics, x, y - metrics.pitch, true), 4);
        assert.equal(dropIndex(page, metrics, x, y - 2 * metrics.pitch, true), -1);
        assert.ok(corridor.x <= x && x < corridor.x + corridor.width);
        assert.ok(corridor.y <= y - metrics.pitch && corridor.y + corridor.height === slot.y);
    }
});

test('both ends follow a moving slot during the transition', () => {
    const before = frame({slot: {...slot, x: -800}, progress: 0.5});
    const after = frame({slot: {...slot, x: -745}, progress: 0.5});
    for (let i = 0; i < before.rows.length; i++)
        assert.equal(after.rows[i].icon.x - before.rows[i].icon.x, 55);
    const native = frame({preview: 'native'});
    assert.equal(native.tileAlpha, 1);
    assert.equal(native.rows[0].alpha, 1);
    assert.ok(native.rows[1].alpha < 1 && native.rows[3].alpha < native.rows[1].alpha);
    assert.equal(native.rows[4].alpha, 0);
    assert.ok(native.rows[0].icon.x < native.rows[1].icon.x);
    assert.ok(native.rows[0].icon.y < native.rows[2].icon.y);
});

test('large folders reserve a pager and retain a short final page; tiny work areas fall back', () => {
    const count = 56;
    const {pages, capacity} = stackMetrics(slot, area, 48, 1, count);
    assert.ok(pages > 1);
    let seen = 0;
    for (let page = 0; page < pages; page++) {
        const {rows, pager} = frame({count, page, progress: 1});
        assert.ok(rows.length <= capacity && pager.y >= area.y);
        assert.ok(pager.y + pager.height < rows.at(-1).box.y);
        seen += rows.length;
    }
    assert.equal(seen, count);
    assert.equal(stackMetrics({...slot, y: area.y + 20}, area, 48, 1, count), null);
    assert.equal(stackMetrics(slot, area, 48, 1, 0), null);
});

test('every variant shares bounded geometry between preview and opening', () => {
    for (const base of Object.keys(FOLDER_ICONS)) {
        for (const layers of [1, 2, 3, 4]) {
            const look = folderIcon(base, {layers, fade: 25, spread: 60, flip: true});
            const metrics = stackMetrics(slot, area, 48, 1, 5);
            const folded = stackFrame({slot, area, metrics, count: 5, page: 0, preview: look, progress: 0});
            for (const [i, row] of folded.rows.entries()) {
                const {rect, alpha} = pileLayer(slot, i, 5, look);
                assert.deepEqual(row.source, rect);
                assert.equal(row.alpha, alpha);
                assert.equal(alpha, i < layers ? 0.75 ** i : 0);
                assert.ok(rect.x >= slot.x && rect.x + rect.width <= slot.x + slot.width + 1e-6);
                assert.ok(rect.y >= slot.y && rect.y + rect.height <= slot.y + slot.height + 1e-6);
            }
        }
    }
});

test('every fading-stack layout, including 2×2, shares fade and stays inside the tile', () => {
    assert.deepEqual(Object.keys(FOLDER_ICONS), ['pile', 'stacked', 'rise', 'fan', 'native', 'diamond']);
    const grid = pileLayer(slot, 1, 4, folderIcon('native'));
    assert.ok(grid.alpha < 1 && grid.alpha > 0.7);
    const opaque = pileLayer(slot, 1, 4, folderIcon('native', {fade: 0}));
    assert.equal(opaque.alpha, 1);
});

test('a 2×2 copy has independent fading, validated fields and safe fallback', () => {
    const raw = JSON.stringify({v: 1, id: 'test', name: 'Grid', base: 'native',
        values: {fade: 33, size: Infinity, layers: 8, plate: false}});
    const settings = {get_string: k => k === 'folder-preview' ? 'native' : 'test', get_strv: () => ['bad', raw]};
    const look = selectedFolderIcon(settings);
    assert.equal(look.fade, 33);
    assert.equal(look.plate, false);
    assert.equal(look.layers, 4);
    assert.equal(look.size, 100);
    assert.equal(folderIcon('native').fade, 18);
    assert.equal(folderIcon('native').plate, true);
    assert.equal(folderIcon('spotlight').base, 'native');
    assert.equal(readFolderIcon('null'), null);
    assert.deepEqual(selectedFolderIcon({...settings, get_strv: () => []}), folderIcon('native'));
});

test('Cloud keeps labels inside the work area, repairs overlaps and paginates', () => {
    for (const scale of [1, 1.5, 2]) {
        const metrics = cloudMetrics(slot, area, 64, scale, 100);
        assert.ok(metrics.pages > 1);
        assert.equal(metrics.labelGap, 8 * scale);
        const sample = cloudMember(cloudFrame({
            slot, metrics, memberIds: ['gap.desktop'], positions: {['gap.desktop']: cloudCell(metrics, 0)},
            progress: 1,
        }), 0, metrics);
        assert.ok(sample.box.y + sample.box.height >= sample.icon.y + sample.icon.height + metrics.labelGap);
        const ids = Array.from({length: metrics.capacity}, (_, i) => String(i));
        const saved = Object.fromEntries(ids.map(id => [id, {x: 6000, y: 6000}]));
        const positions = cloudSeedPositions(ids, saved, metrics);
        const frame = cloudFrame({slot, metrics, memberIds: ids, positions, progress: 1});
        const panel = frame.cloud;
        assert.ok(panel.x >= area.x && panel.x + panel.width <= area.x + area.width);
        assert.ok(panel.y >= area.y && panel.y + panel.height <= slot.y);
        const boxes = ids.map((_, i) => cloudMember(frame, i, metrics).box);
        for (const box of boxes) {
            assert.ok(box.x >= panel.x && box.x + box.width <= panel.x + panel.width);
            assert.ok(box.y >= panel.y + metrics.header && box.y + box.height <= panel.y + panel.height);
        }
        const grid = cloudSeedPositions(ids, {}, metrics);
        const gridFrame = cloudFrame({slot, metrics, memberIds: ids, positions: grid, progress: 1});
        const gridBoxes = ids.map((_, i) => cloudMember(gridFrame, i, metrics).box);
        for (const [i, box] of gridBoxes.entries()) {
            for (const other of gridBoxes.slice(i + 1))
                assert.ok(Math.abs(box.x - other.x) >= box.width || Math.abs(box.y - other.y) >= box.height);
        }
    }
    assert.equal(cloudMetrics(slot, {...area, width: 72}, 48, 1, 2), null);
    const compact = cloudMetrics(slot, area, 48, 1, 9);
    const crowded = cloudMetrics(slot, area, 48, 1, 15);
    assert.ok(compact.rows <= crowded.rows);
    assert.equal(compact.pages, 1);
});

test('cloud frame starts at the dock pile and opens to freeform centers', () => {
    const ids = ['a.desktop', 'b.desktop', 'c.desktop'];
    const metrics = cloudMetrics(slot, area, 48, 1, ids.length);
    assert.ok(metrics);
    assert.equal(metrics.pages, 1);
    const positions = cloudSeedPositions(ids, {}, metrics);
    const closed = cloudFrame({
        slot, area, metrics, memberIds: ids, positions, progress: 0,
    });
    for (const row of closed.rows) {
        assert.ok(Math.abs(row.source.x - row.target.x) > 1 ||
                  Math.abs(row.source.y - row.target.y) > 1);
        assert.ok(row.source.x >= slot.x - 1 && row.source.x + row.source.width <= slot.x + slot.width + 1);
    }
    assert.deepEqual(closed.rows[0].source, pileLayer(slot, 0, ids.length).rect);

    const open = cloudFrame({
        slot, area, metrics, memberIds: ids, positions, progress: 1,
    });
    assert.equal(open.travel, 1);
    assert.ok(open.cloud.width >= metrics.edge * 2);
    assert.deepEqual(open.cloud, closed.cloud);
    assert.equal(cloudNeighbor(open.rows, 1, 1, 0), 2);
    for (const [i, id] of ids.entries()) {
        const {target} = open.rows[i];
        assert.ok(Math.abs((target.x + target.width / 2) - (open.center.x + positions[id].x)) < 1);
        assert.ok(Math.abs((target.y + target.height / 2) - (open.center.y + positions[id].y)) < 1);
        assert.ok(target.y + target.height < slot.y);
    }
});

test('dragging one cloud icon past the edge does not scroll the others', () => {
    const ids = ['a.desktop', 'b.desktop', 'c.desktop'];
    const metrics = cloudMetrics(slot, area, 48, 1, ids.length);
    const positions = cloudSeedPositions(ids, {}, metrics);
    const before = cloudFrame({
        slot, area, metrics, memberIds: ids, positions, progress: 1,
    });
    const dragged = cloudMoveMember(positions, ids[0], cloudCell(metrics, metrics.capacity - 1), metrics);
    const after = cloudFrame({
        slot, area, metrics, memberIds: ids, positions: dragged, progress: 1,
    });
    assert.deepEqual(after.center, before.center);
    for (let i = 1; i < ids.length; i++)
        assert.deepEqual(after.rows[i].target, before.rows[i].target);
    assert.ok(after.rows[0].target.x !== before.rows[0].target.x ||
        after.rows[0].target.y !== before.rows[0].target.y);
    assert.deepEqual(cloudSeedPositions(ids, dragged, metrics), dragged);
});

test('Cloud snaps only on request and swaps only the targeted app', () => {
    const metrics = cloudMetrics(slot, area, 48, 1, 3);
    const positions = cloudSeedPositions(['a', 'b', 'c'], {}, metrics);
    const spot = cloudCell(metrics, metrics.capacity - 1);
    const dragged = cloudMoveMember(positions, 'a', spot, metrics);
    assert.deepEqual(dragged.a, spot);
    const swapped = cloudMoveMember(dragged, 'a', dragged.b, metrics);
    assert.deepEqual(swapped, {a: dragged.b, b: spot, c: dragged.c});
    const i = (metrics.rows - 1) * metrics.columns + Math.floor(metrics.columns / 2);
    assert.deepEqual(cloudPoint({...metrics, snap: true}, {x: 1, y: -65}), cloudCell(metrics, i));
    const free = cloudMoveMember(positions, 'a', {x: positions.a.x + 18, y: positions.a.y - 11}, metrics);
    assert.equal(free.a.x, positions.a.x + 18);
    assert.equal(free.a.y, positions.a.y - 11);
    assert.deepEqual(cloudSeedPositions(['a', 'b', 'c'], free, metrics).a, free.a);
});

test('Cloud hull follows free placement and grows with the icons', () => {
    const metrics = cloudMetrics(slot, area, 48, 1, 3);
    const positions = cloudSeedPositions(['a', 'b', 'c'], {}, metrics);
    const before = cloudHull(metrics, positions, ['a', 'b', 'c']);
    const moved = cloudMoveMember(positions, 'a', {x: positions.a.x + 90, y: positions.a.y - 40}, metrics);
    const after = cloudHull(metrics, moved, ['a', 'b', 'c']);
    assert.ok(after.width > before.width || after.height > before.height ||
        after.x !== before.x || after.y !== before.y);
    const frame = cloudFrame({slot, metrics, memberIds: ['a', 'b', 'c'], positions: moved, progress: 1});
    const icon = cloudMember(frame, 0, metrics).box;
    assert.ok(icon.x >= frame.cloud.x && icon.x + icon.width <= frame.cloud.x + frame.cloud.width);
});

test('opening copies keep snap and duration, with a safe fallback', () => {
    const settings = {
        get_string: key => ({'folder-open-style': 'cloud', 'active-folder-open': 'desk',
            'folder-open-magnify': 'collapse'}[key] ?? ''),
        get_int: key => key === 'folder-stack-duration' ? 270 : key === 'folder-cloud-size' ? 56 : 5,
        get_boolean: key => key === 'folder-cloud-labels',
        get_strv: () => [JSON.stringify({v: 1, id: 'desk', name: 'Desk', base: 'cloud',
            values: {snap: true, duration: 410, size: 64}})],
    };
    const look = selectedFolderOpen(settings);
    assert.equal(look.base, 'cloud');
    assert.equal(look.snap, true);
    assert.equal(look.duration, 410);
    assert.equal(look.size, 64);
    assert.equal(folderOpen('cloud', settings).snap, false);
    assert.equal(readFolderOpen('null'), null);
});

test('schema and prefs list cloud open style and folder-cloud-layouts', () => {
    const schema = readFileSync(join(root, 'schemas/org.gnome.shell.extensions.gnomex-dock.gschema.xml'), 'utf8');
    assert.match(schema, /<choice value="cloud"\/>/);
    assert.match(schema, /<key name="folder-cloud-layouts" type="s">/);
    assert.match(schema, /<key name="custom-folder-opens" type="as">/);
    const pages = readFileSync(join(root, 'prefs/folders.js'), 'utf8');
    assert.match(pages, /FOLDER_OPENS/);
    assert.match(pages, /Fading stack/);
    assert.match(pages, /Snap to grid/);
});

test('folder cloud layout helpers parse and round-trip JSON safely', async () => {
    const {Settings} = await import('../src/settings.js');
    let stored = '{}';
    const settings = new Settings({
        get_string: () => stored,
        set_string: (_key, value) => {
            stored = value;
        },
    });
    assert.deepEqual(settings.getFolderCloudLayouts(), {});
    settings.setFolderCloudLayout('folder-a', {
        'app.desktop': {x: 10, y: -4},
        bad: {x: NaN, y: 1},
        empty: null,
    });
    assert.deepEqual(settings.getFolderCloudLayout('folder-a'), {
        'app.desktop': {x: 10, y: -4},
    });
    stored = 'not-json';
    assert.deepEqual(settings.getFolderCloudLayouts(), {});
    stored = '[]';
    assert.deepEqual(settings.getFolderCloudLayouts(), {});
});
