import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dirname, join} from 'node:path';
import {
    dropArea, dropIndex, highlightedRect, moveMember, pileLayer, stackFrame, stackMetrics, stackRow,
} from '../src/dock/input/folderStack/layout.js';
import {
    cloudBounds, cloudChromeAlpha, cloudFrame, cloudMetrics, cloudMoveMember,
    cloudPuffs, cloudSeedPositions, expandCloudPaintRect, hashSeed, suckUv,
} from '../src/dock/input/folderStack/cloudLayout.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const area = {x: -1280, y: -240, width: 1280, height: 775};
const slot = {x: -180.5, y: 430, width: 93, height: 93};

function frame(overrides = {}) {
    const input = {
        slot, area, count: 5, style: 'straight', preview: 'stacked',
        progress: 0, page: 0, rtl: false, ...overrides,
    };
    const metrics = stackMetrics(input.slot, area, 48, 1, input.count);
    const result = stackFrame({...input, metrics});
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
                slot, area, metrics, count: 4, page: 0, preview: 'stacked', style: 'curved', progress,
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
            slot, area, metrics, count: 20, page: 1, preview: 'native', style, progress: 1,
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
        const page = stackFrame({slot, area, metrics, count: 4, page: 0, style, preview: 'stacked', progress: 1});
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
    assert.ok(native.rows.every(row => row.alpha === 0));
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

test('cloud puffs stay a compact silhouette reference', () => {
    const a = cloudPuffs(1);
    const b = cloudPuffs(1);
    const c = cloudPuffs(2);
    assert.deepEqual(a, b);
    assert.notDeepEqual(a, c);
    assert.ok(a.length >= 5 && a.length <= 8);
    for (const puff of a) {
        assert.ok(puff.u > 0 && puff.u < 1);
        assert.ok(puff.v > 0 && puff.v < 1);
        assert.ok(puff.ru > 0.15 && puff.rv > 0.15);
        assert.ok(puff.peak >= 0.7);
    }
});

test('expandCloudPaintRect adds slack and covers live icon boxes', () => {
    const base = {x: 100, y: 100, width: 200, height: 120};
    const grown = expandCloudPaintRect(base, [
        {x: 50, y: 80, width: 48, height: 48},
        {x: 300, y: 200, width: 48, height: 48},
    ], 40);
    assert.ok(grown.x <= 10);
    assert.ok(grown.y <= 40);
    assert.ok(grown.x + grown.width >= 388);
    assert.ok(grown.y + grown.height >= 288);
    const padded = expandCloudPaintRect(base, [], 40);
    assert.equal(padded.x, 60);
    assert.equal(padded.width, 280);
});

test('cloud chrome opacity tracks icon travel 1:1', () => {
    assert.equal(cloudChromeAlpha(0, true), 0);
    assert.equal(cloudChromeAlpha(0.25, true), 0.25);
    assert.equal(cloudChromeAlpha(0.75, false), 0.75);
    assert.equal(cloudChromeAlpha(1, false), 1);
});

test('suckUv maps the dock slot into cloud-local UV', () => {
    const cloud = {x: 100, y: 200, width: 400, height: 240};
    const slot = {x: 280, y: 500, width: 40, height: 40};
    const uv = suckUv(cloud, slot);
    assert.ok(Math.abs(uv.u - 0.5) < 0.01);
    assert.ok(uv.v > 1.0);
    assert.deepEqual(suckUv(cloud, slot), suckUv(cloud, slot));
});

test('cloud seed positions are deterministic and prefer saved offsets', () => {
    const ids = ['a.desktop', 'b.desktop', 'c.desktop'];
    const first = cloudSeedPositions(ids, {}, 48);
    const second = cloudSeedPositions(ids, {}, 48);
    assert.deepEqual(first, second);
    assert.equal(hashSeed('a.desktop'), hashSeed('a.desktop'));
    assert.notEqual(hashSeed('a.desktop'), hashSeed('b.desktop'));
    const saved = {'b.desktop': {x: 120, y: -80}};
    const mixed = cloudSeedPositions(ids, saved, 48);
    assert.deepEqual(mixed['b.desktop'], {x: 120, y: -80});
    assert.deepEqual(mixed['a.desktop'], first['a.desktop']);
});

test('cloud bounds grow when an icon moves outward', () => {
    const base = cloudSeedPositions(['a', 'b'], {}, 48);
    const before = cloudBounds(base, 48);
    const moved = cloudMoveMember(base, 'a', 220, -160);
    const after = cloudBounds(moved, 48);
    assert.ok(after.width > before.width || after.height > before.height);
    assert.equal(moved['b'].x, base['b'].x);
});

test('cloud frame starts at the dock pile and opens to freeform centers', () => {
    const ids = ['a.desktop', 'b.desktop', 'c.desktop'];
    const metrics = cloudMetrics(slot, area, 48, 1, ids.length);
    assert.ok(metrics);
    assert.equal(metrics.pages, 1);
    const positions = cloudSeedPositions(ids, {}, metrics.edge);
    const closed = cloudFrame({
        slot, area, metrics, memberIds: ids, positions, progress: 0,
    });
    for (const row of closed.rows) {
        assert.ok(Math.abs(row.source.x - row.target.x) > 1 ||
                  Math.abs(row.source.y - row.target.y) > 1);
        assert.ok(row.source.x >= slot.x - 1 && row.source.x + row.source.width <= slot.x + slot.width + 1);
    }
    assert.ok(closed.cloud.width <= metrics.edge + 1);
    assert.ok(closed.cloud.height <= metrics.edge + 1);
    assert.ok(closed.openCloud.width >= metrics.edge * 2);
    assert.ok(closed.openCloud.height >= metrics.edge * 2);

    const open = cloudFrame({
        slot, area, metrics, memberIds: ids, positions, progress: 1,
    });
    assert.equal(open.travel, 1);
    assert.ok(open.cloud.width >= metrics.edge * 2);
    assert.deepEqual(open.cloud, open.openCloud);
    assert.ok(Math.abs((open.openCloud.x + open.openCloud.width / 2) -
        (slot.x + slot.width / 2)) < 1);
    assert.ok(Math.abs((open.openCloud.y + open.openCloud.height) - open.anchor.y) < 1);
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
    const positions = cloudSeedPositions(ids, {}, metrics.edge);
    const before = cloudFrame({
        slot, area, metrics, memberIds: ids, positions, progress: 1,
    });
    const dragged = cloudMoveMember(positions, ids[0], 40, 280);
    const after = cloudFrame({
        slot, area, metrics, memberIds: ids, positions: dragged, progress: 1,
    });
    assert.deepEqual(after.center, before.center);
    for (let i = 1; i < ids.length; i++)
        assert.deepEqual(after.rows[i].target, before.rows[i].target);
    assert.ok(after.rows[0].target.y !== before.rows[0].target.y);
});

test('schema and prefs list cloud open style and folder-cloud-layouts', () => {
    const schema = readFileSync(join(root, 'schemas/org.gnome.shell.extensions.gnomex-dock.gschema.xml'), 'utf8');
    assert.match(schema, /<choice value="cloud"\/>/);
    assert.match(schema, /<key name="folder-cloud-layouts" type="s">/);
    const pages = readFileSync(join(root, 'prefs/pages.js'), 'utf8');
    assert.match(pages, /\['cloud', N_\('Cloud'\)\]/);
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
