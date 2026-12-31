import {it} from 'node:test';
import assert from 'node:assert/strict';
import {BASE_THEMES, changesDockLayout, readTheme, resolveAppearance, selectedAppearance} from '../src/appearance.js';
import {reflectionRange, shelfMetrics} from '../src/dock/layout/strip.js';

function settings(extra = {}) {
    const values = {
        'theme': 'mavericks-light', 'icon-size': 64, 'icon-spacing': 6, 'corner-radius': 25,
        'opacity': 0.2, 'running-indicator': 'line', 'custom-themes': [], 'active-custom-theme': '',
        ...extra,
    };
    const get = key => values[key];
    return {get_string: get, get_double: get, get_int: get, get_strv: get};
}

it('all six built-ins produce independent copies without changing existing preferences', () => {
    const s = settings();
    assert.equal(Object.keys(BASE_THEMES).length, 6);
    for (const base of Object.keys(BASE_THEMES)) {
        const defaults = resolveAppearance(base, s);
        const item = {id: 'copy-1', name: 'Harbor', base, v: 1,
            values: {...defaults, iconSize: 80, runningIndicator: 'none', iconSpacing: 18}};
        const records = ['not JSON', JSON.stringify(item)];
        const copy = selectedAppearance(settings({
            'theme': base, 'custom-themes': records, 'active-custom-theme': item.id,
        }));
        assert.equal(copy.iconSize, 64);
        assert.equal(copy.iconSpacing, 6);
        assert.equal(copy.runningIndicator, 'line');
        assert.deepEqual(resolveAppearance(base, s), defaults);
        assert.equal(defaults.iconSize, 64);
        assert.equal(defaults.iconSpacing, 6);
        if (base !== 'gnome')
            assert.equal(defaults.opacity, 0.2);
        assert.equal(selectedAppearance(settings({'theme': base, 'custom-themes': records})).iconSize, 64);
    }
});

it('unrecognized records, unsafe colors and invalid geometry cannot override a renderer', () => {
    for (const raw of ['null', '{}', '{', '{"v":2}', '{"v":1,"base":"__proto__"}'])
        assert.equal(readTheme(raw), null);
    const css = resolveAppearance('solid', settings(), {fill: '#abcdef; color:red', borderWidth: -1,
        shadow: NaN, iconSpacing: 2.5, runningIndicator: 'invalid', other: true});
    assert.deepEqual(css, resolveAppearance('solid', settings()));
    const id = 'stale';
    const other = {id, name: 'Other', v: 1, base: 'gnome', values: {iconSize: 90}};
    const cfg = selectedAppearance(settings({'custom-themes': [JSON.stringify(other)], 'active-custom-theme': id}));
    assert.equal(cfg.iconSize, 64);
    assert.equal(cfg.theme, 'mavericks-light');
});

it('shader-only edits do not trigger layout, but geometry and renderer changes do', () => {
    const base = selectedAppearance(settings());
    const edit = values => ({...base, appearance: {...base.appearance, ...values}});
    assert.equal(changesDockLayout(base, edit({glint: 0, mirror: 100, contact: 99})), false);
    assert.equal(changesDockLayout(base, edit({reach: 7, overviewReach: 12})), false);
    assert.equal(changesDockLayout(base, edit({lip: 12})), true);
    assert.equal(changesDockLayout(base, edit({iconSpacing: 12})), true);
    assert.equal(changesDockLayout(base, selectedAppearance(settings({theme: 'gnome'}))), true);
});

it('reflection reach is continuous at both endpoints and retraces a reversed gesture', () => {
    const values = resolveAppearance('mavericks-dark', settings());
    const {front, back} = shelfMetrics(64, values);
    const reach = state => {
        const range = reflectionRange(front - back, 900, state, values);
        return range.height * range.fraction;
    };
    for (const state of [0, 0.001, 0.25, 0.9, 1, 2, 1, 0.45, 0.1, 0.8, 0.001, 0]) {
        const expected = 140 + 160 * Math.min(state, 1);
        assert.ok(Math.abs(reach(state) - expected) < 1e-6);
    }
    values.overviewReach = 0;
    assert.equal(reach(0), reach(1));
    values.apron = 40;
    assert.ok(shelfMetrics(64, values).front > front);
});
