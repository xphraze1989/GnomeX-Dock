/**
 * Preferences coverage: every editable GSettings key is wired in prefs UI.
 */

import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
const schemaPath = path.join(root, 'schemas/org.gnome.shell.extensions.gnomex-dock.gschema.xml');
const pagesSource = fs.readFileSync(path.join(root, 'prefs/pages.js'), 'utf8');
const controlsSource = fs.readFileSync(path.join(root, 'prefs/controls.js'), 'utf8');
const prefsSource = [pagesSource, controlsSource,
    fs.readFileSync(path.join(root, 'prefs/folders.js'), 'utf8'),
    fs.readFileSync(path.join(root, 'src/folderOpens.js'), 'utf8'),
    fs.readFileSync(path.join(root, 'prefs/animations.js'), 'utf8'),
    fs.readFileSync(path.join(root, 'src/animationPresets.js'), 'utf8'),
    fs.readFileSync(path.join(root, 'prefs/appearance.js'), 'utf8'),
    fs.readFileSync(path.join(root, 'src/appearance.js'), 'utf8')].join('\n');

const PAGE_NAMES = [
    'general',
    'appearance',
    'dock-behavior',
    'animations',
    'folders',
    'applications',
    'widgets',
    'gestures',
    'performance',
    'advanced',
    'about',
];

/** Editable keys wired in prefs UI. */
const EDITABLE = [
    'icon-size',
    'icon-spacing',
    'theme',
    'custom-themes',
    'active-custom-theme',
    'corner-radius',
    'opacity',
    'hide-tooltip',
    'max-zoom',
    'effect-width',
    'envelope-omega',
    'genie-duration',
    'custom-animations',
    'genie-minimize',
    'genie-unminimize',
    'genie-renderer',
    'genie-freeze-frame',
    'genie-tiles-x',
    'genie-tiles-y',
    'dock-fixed',
    'autohide',
    'intellihide',
    'intellihide-mode',
    'require-pressure-to-show',
    'pressure-threshold',
    'autohide-in-fullscreen',
    'show-dock-urgent-notify',
    'animation-time',
    'show-delay',
    'hide-delay',
    'manualhide',
    'click-action',
    'shift-click-action',
    'middle-click-action',
    'shift-middle-click-action',
    'scroll-action',
    'show-windows-preview',
    'default-windows-preview-to-open',
    'preview-size-scale',
    'isolate-workspaces',
    'workspace-agnostic-urgent-windows',
    'isolate-monitors',
    'dance-urgent-applications',
    'scroll-to-focused-application',
    'show-favorites',
    'show-running',
    'running-indicator',
    'show-show-apps-button',
    'show-apps-at-top',
    'show-trash',
    'show-mounts',
    'show-mounts-only-mounted',
    'show-mounts-network',
    'isolate-locations',
    'show-icons-emblems',
    'show-icons-notifications-counter',
    'application-counter-overrides-notifications',
    'disable-overview-on-startup',
    'folder-preview',
    'custom-folder-icons',
    'active-folder-icon',
    'folder-cloud-size',
    'folder-cloud-columns',
    'folder-cloud-snap',
    'folder-cloud-labels',
    'folder-open-style',
    'custom-folder-opens',
    'active-folder-open',
    'folder-stack-duration',
    'folder-open-magnify',
    'multi-monitor',
    'preferred-monitor-by-connector',
    'hot-keys',
    'hotkeys-overlay',
    'hotkeys-show-dock',
    'shortcut-text',
    'shortcut-timeout',
    'debug-mode',
    'debug-spline',
    'debug-slowmo',
    'debug-fps',
];

function schemaKeys() {
    const xml = fs.readFileSync(schemaPath, 'utf8');
    return [...xml.matchAll(/<key name="([^"]+)"/g)].map(m => m[1]);
}

describe('preferences schema and UI coverage', () => {
    it('parses every schema key from XML', () => {
        const keys = schemaKeys();
        assert.ok(keys.length >= 60);
        assert.ok(keys.includes('pinned-items'));
    });

    it('lists every editable key as a literal in prefs sources', () => {
        const missing = EDITABLE.filter(key => !prefsSource.includes(`'${key}'`) && !prefsSource.includes(`"${key}"`));
        assert.deepEqual(missing, [], `missing UI bindings for: ${missing.join(', ')}`);
    });

    it('enables search and defines stable page names', () => {
        assert.match(pagesSource, /search_enabled\s*=\s*true/);
        for (const name of PAGE_NAMES)
            assert.match(prefsSource, new RegExp(`['"]${name}['"]`), `page name ${name}`);
    });

    it('editable keys exist in the schema', () => {
        const keys = new Set(schemaKeys());
        const unknown = EDITABLE.filter(key => !keys.has(key));
        assert.deepEqual(unknown, []);
    });

    it('doubleRow adds the row to its preferences group', () => {
        assert.match(controlsSource, /doubleRow[\s\S]*?group\.add\(row\)/);
        assert.match(controlsSource, /EntryRow\(\{title\}/);
        assert.doesNotMatch(controlsSource, /EntryRow\(\{title,\s*subtitle\}/);
    });
});