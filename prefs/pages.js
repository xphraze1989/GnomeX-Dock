import Adw from 'gi://Adw';

import {Branch, PreferenceControls} from './controls.js';

function hardwareLine(mode, major, _) {
    if (mode === 'cpu')
        return _('CPU mesh');
    if (mode === 'gpu' || major >= 51)
        return _('GPU shader');
    return _('CPU mesh');
}

const CLICK_ACTIONS = [
    ['focus-minimize-or-previews', 'Focus, minimize or previews'],
    ['focus-or-previews', 'Focus or previews'],
    ['minimize-or-previews', 'Minimize or previews'],
    ['previews', 'Previews'],
    ['cycle-windows', 'Cycle windows'],
    ['minimize', 'Minimize'],
    ['launch', 'Launch new window'],
    ['quit', 'Quit'],
    ['minimize-or-overview', 'Minimize or overview'],
    ['focus-or-appspread', 'Focus or app spread'],
    ['focus-minimize-or-appspread', 'Focus, minimize or app spread'],
    ['skip', 'Activate first window'],
];

const SCROLL_ACTIONS = [
    ['do-nothing', 'Do nothing'],
    ['cycle-windows', 'Cycle windows'],
    ['switch-workspace', 'Switch workspace'],
];

const INTELLIHIDE_MODES = [
    ['ALL_WINDOWS', 'All windows'],
    ['FOCUS_APPLICATION_WINDOWS', 'Focused application'],
    ['MAXIMIZED_WINDOWS', 'Maximized windows'],
    ['ALWAYS_ON_TOP', 'Always on top / fullscreen'],
];

const THEMES = [
    ['dark-glass', 'Dark glass'],
    ['light-glass', 'Light glass'],
    ['solid', 'Solid'],
    ['mavericks-light', 'Mavericks light'],
    ['mavericks-dark', 'Mavericks dark'],
    ['gnome', 'GNOME'],
];

const RUNNING_INDICATORS = [
    ['dot', 'Dot'],
    ['dots', 'Dots'],
    ['line', 'Line'],
    ['none', 'None'],
];

const RENDERERS = [
    ['auto', 'Automatic (GPU)'],
    ['gpu', 'GPU shader'],
    ['cpu', 'CPU mesh'],
];


function page(window, title, icon_name, name) {
    const result = new Adw.PreferencesPage({title, icon_name, name});
    window.add(result);
    return result;
}

function buildGeneralPage(window, settings, controls, _) {
    const p = page(window, _('General'), 'preferences-system-symbolic', 'general');
    const placement = controls.group(p, _('Monitors'));
    controls.switchRow(placement, 'multi-monitor', _('Dock on every monitor'));
    controls.stringRow(placement, 'preferred-monitor-by-connector',
        _('Preferred monitor (connector or "primary")'));
    const session = controls.group(p, _('Session'));
    controls.switchRow(session, 'disable-overview-on-startup', _('Skip overview on startup'));
    const dock = controls.group(p, _('Dock'));
    controls.switchRow(dock, 'hide-tooltip', _('Hide tooltips'));
    controls.switchRow(dock, 'scroll-to-focused-application', _('Scroll to focused app'));
}

function buildAppearancePage(window, settings, controls, _, N_) {
    const p = page(window, _('Appearance'), 'preferences-desktop-appearance-symbolic', 'appearance');
    const dock = controls.group(p, _('Dock'));
    controls.spinRow(dock, 'icon-size', _('Icon size'), 24, 96, 1);
    controls.spinRow(dock, 'icon-spacing', _('Icon spacing'), 0, 32, 1);
    controls.comboRow(dock, 'theme', _('Theme'), THEMES.map(([k, v]) => [k, N_(v)]), _);
    const radius = controls.spinRow(dock, 'corner-radius', _('Corner radius'), 0, 40, 1);
    const opacity = controls.doubleRow(dock, 'opacity', _('Background opacity'), 0.2, 1.0, 0.01);
    const useOwnBackground = () => {
        const gnome = settings.get_string('theme') === 'gnome';
        radius.sensitive = !gnome;
        opacity.sensitive = !gnome;
    };
    controls.watch(['theme'], useOwnBackground);

    const badges = controls.group(p, _('Badges'));
    controls.switchRow(badges, 'show-icons-emblems', _('Show Unity emblems'));
    controls.switchRow(badges, 'show-icons-notifications-counter', _('Show notification counters'));
    controls.switchRow(badges, 'application-counter-overrides-notifications',
        _('App counter overrides notifications'));
}

function buildDockBehaviorPage(window, settings, controls, _, N_) {
    const p = page(window, _('Dock behavior'), 'preferences-other-symbolic', 'dock-behavior');
    const vis = controls.group(p, _('Autohide / Intellihide'));
    controls.switchRow(vis, 'dock-fixed', _('Always visible (fixed)'));
    controls.switchRow(vis, 'autohide', _('Autohide'));
    controls.switchRow(vis, 'intellihide', _('Intellihide (dodge windows)'));
    controls.comboRow(vis, 'intellihide-mode', _('Intellihide mode'),
        INTELLIHIDE_MODES.map(([k, v]) => [k, N_(v)]), _);
    controls.switchRow(vis, 'require-pressure-to-show', _('Require pressure to show'));
    controls.doubleRow(vis, 'pressure-threshold', _('Pressure threshold'), 10, 500, 5);
    controls.switchRow(vis, 'autohide-in-fullscreen', _('Autohide in fullscreen'));
    controls.switchRow(vis, 'show-dock-urgent-notify', _('Show dock for urgent apps'));
    controls.switchRow(vis, 'manualhide', _('Force hide'));

    const clicks = controls.group(p, _('Click actions'));
    controls.comboRow(clicks, 'click-action', _('Primary click'),
        CLICK_ACTIONS.map(([k, v]) => [k, N_(v)]), _);
    controls.comboRow(clicks, 'shift-click-action', _('Shift+click'),
        CLICK_ACTIONS.map(([k, v]) => [k, N_(v)]), _);
    controls.comboRow(clicks, 'middle-click-action', _('Middle click'),
        CLICK_ACTIONS.map(([k, v]) => [k, N_(v)]), _);
    controls.comboRow(clicks, 'shift-middle-click-action', _('Shift+middle click'),
        CLICK_ACTIONS.map(([k, v]) => [k, N_(v)]), _);

    const prev = controls.group(p, _('Previews and isolation'));
    controls.switchRow(prev, 'show-windows-preview', _('Window previews'));
    controls.switchRow(prev, 'default-windows-preview-to-open',
        _('Previews open by default in menu'));
    controls.doubleRow(prev, 'preview-size-scale', _('Preview size scale (0=auto)'), 0, 1, 0.05);
    controls.switchRow(prev, 'isolate-workspaces', _('Isolate workspaces'));
    controls.switchRow(prev, 'workspace-agnostic-urgent-windows',
        _('Urgent windows on all workspaces'));
    controls.switchRow(prev, 'isolate-monitors', _('Isolate monitors'));
    controls.switchRow(prev, 'dance-urgent-applications', _('Wiggle urgent apps'));
}

function buildAnimationsPage(window, settings, controls, extension, deps) {
    const {_, loadAnimationLibrary, animationsForRole} = deps;
    const p = page(window, _('Animations'), 'preferences-desktop-display-symbolic', 'animations');
    const mag = controls.group(p, _('Hover zoom'),
        _('Scale follows the pointer instantly. Only entering and leaving the dock is eased.'));
    controls.doubleRow(mag, 'max-zoom', _('Maximum zoom'), 1.0, 3.0, 0.05);
    controls.spinRow(mag, 'effect-width', _('Effect width'), 80, 560, 10);
    controls.doubleRow(mag, 'envelope-omega', _('Enter / leave speed'), 4.0, 40.0, 0.5);

    const autohide = controls.group(p, _('Autohide timing'));
    controls.doubleRow(autohide, 'animation-time', _('Animation time (s)'), 0.05, 1.0, 0.05);
    controls.doubleRow(autohide, 'show-delay', _('Show delay (s)'), 0, 1.0, 0.05);
    controls.doubleRow(autohide, 'hide-delay', _('Hide delay (s)'), 0, 1.0, 0.05);

    const genie = controls.group(p, _('Magic lamp'),
        _('The window shrinks into its dock slot as one object.'));
    controls.spinRow(genie, 'genie-duration', _('Duration (ms)'), 150, 1200, 10);
    const root = extension.dir?.get_path?.() ?? extension.path;
    if (root)
        loadAnimationLibrary(root);
    controls.animRow(genie, 'genie-minimize', _('Minimize'), animationsForRole('minimize'), _);
    controls.animRow(genie, 'genie-unminimize', _('Unminimize'), animationsForRole('unminimize'), _);
}

function buildApplicationsPage(window, settings, controls, _, N_) {
    const p = page(window, _('Applications'), 'application-x-executable-symbolic', 'applications');
    const icons = controls.group(p, _('Icons'));
    controls.switchRow(icons, 'show-favorites', _('Show favorites'));
    controls.switchRow(icons, 'show-running', _('Show running apps'));
    controls.comboRow(icons, 'running-indicator', _('Running indicator'),
        RUNNING_INDICATORS.map(([k, v]) => [k, N_(v)]), _);
    controls.switchRow(icons, 'show-show-apps-button', _('Show Applications button'));
    controls.switchRow(icons, 'show-apps-at-top', _('Applications button at start'));

    const folders = controls.group(p, _('Pinned app folders'),
        _('Choose how folders from the app drawer look in the dock and how they open.'));
    controls.comboRow(folders, 'folder-preview', _('Folder icon'), [
        ['native', N_('GNOME 2×2 grid')],
        ['stacked', N_('Fading stack')],
    ], _);
    controls.comboRow(folders, 'folder-open-style', _('Open as'), [
        ['native', N_('GNOME folder')],
        ['straight', N_('Straight stack')],
        ['curved', N_('Curved stack')],
        ['cloud', N_('Cloud')],
    ], _);
    const duration = controls.spinRow(folders, 'folder-stack-duration',
        _('Open animation (ms)'), 100, 1000, 10);
    const magnify = controls.comboRow(folders, 'folder-open-magnify', _('Hover zoom while open'), [
        ['collapse', N_('Collapse like macOS')],
        ['hold', N_('Keep magnified')],
    ], _);
    const refresh = () => {
        const style = settings.get_string('folder-open-style');
        const nonNative = style !== 'native';
        duration.sensitive = nonNative;
        magnify.sensitive = nonNative;
        duration.subtitle = style === 'cloud'
            ? _('Icons fan into a freeform cloud. Drag to rearrange; the cloud grows with them.')
            : nonNative
                ? _('Icons unfold with app names on the right. Scroll to see more apps.')
                : _('GNOME controls the native folder animation.');
        magnify.subtitle = nonNative
            ? (settings.get_string('folder-open-magnify') === 'hold'
                ? _('Freeze the zoomed dock until the folder closes.')
                : _('Zoom drops when the pointer leaves the dock into the open folder, as on macOS.'))
            : _('Only applies to GnomeX stack and cloud opens.');
    };
    controls.watch(['folder-open-style', 'folder-open-magnify'], refresh);
}

function buildWidgetsPage(window, settings, controls, _) {
    const p = page(window, _('Widgets'), 'folder-symbolic', 'widgets');
    const group = controls.group(p, _('Places'));
    controls.switchRow(group, 'show-trash', _('Show trash'));
    controls.switchRow(group, 'show-mounts', _('Show mounts'));
    controls.switchRow(group, 'show-mounts-only-mounted', _('Only mounted volumes'));
    controls.switchRow(group, 'show-mounts-network', _('Show network volumes'));
    controls.switchRow(group, 'isolate-locations', _('Isolate location windows'));
}

function buildGesturesPage(window, settings, controls, _, N_) {
    const p = page(window, _('Gestures and shortcuts'), 'input-keyboard-symbolic', 'gestures');
    const group = controls.group(p, _('Hotkeys'));
    controls.switchRow(group, 'hot-keys', _('Super+number hotkeys'));
    controls.switchRow(group, 'hotkeys-overlay', _('Show number overlay'));
    controls.switchRow(group, 'hotkeys-show-dock', _('Show dock for hotkeys'));
    controls.stringRow(group, 'shortcut-text', _('Overlay shortcut'));
    controls.doubleRow(group, 'shortcut-timeout', _('Overlay timeout (s)'), 0.5, 5, 0.5);
    const scroll = controls.group(p, _('Scroll'));
    controls.comboRow(scroll, 'scroll-action', _('Scroll on icon'),
        SCROLL_ACTIONS.map(([k, v]) => [k, N_(v)]), _);
}

function buildPerformancePage(window, settings, controls, deps) {
    const {_, N_, SHELL_MAJOR, powerProfile, watchPowerProfile} = deps;
    const p = page(window, _('Performance'), 'preferences-system-details-symbolic', 'performance');
    const genie = controls.group(p, _('Minimize rendering'),
        _('Hardware path for the magic lamp effect.'));
    const hardware = controls.comboRow(genie, 'genie-renderer', _('Hardware'),
        RENDERERS.map(([k, v]) => [k, N_(v)]), _);
    let mode = settings.get_string('genie-renderer');
    const refreshHardware = () => {
        const reported = settings.get_string('genie-hardware-status');
        hardware.subtitle = reported || hardwareLine(settings.get_string('genie-renderer'), SHELL_MAJOR, _);
    };
    refreshHardware();
    controls.watch(['genie-hardware-status'], refreshHardware);
    controls.onChanged('genie-renderer', () => {
        const next = settings.get_string('genie-renderer');
        if (next !== mode) {
            mode = next;
            if (settings.get_string('genie-hardware-status'))
                settings.set_string('genie-hardware-status', '');
        }
        refreshHardware();
    });

    const freeze = controls.switchRow(genie, 'genie-freeze-frame', _('Reuse the first picture'));
    const refreshFreeze = () => {
        const profile = powerProfile();
        const on = settings.get_boolean('genie-freeze-frame');
        const name = profile === 'power-saver' ? _('Power saver')
            : profile === 'balanced' ? _('Balanced')
                : profile === 'performance' ? _('Performance')
                    : _('Power profile unavailable');
        freeze.subtitle = (on && profile === 'power-saver'
            ? _('%s. The bend keeps the first picture.')
            : _('%s. The bend copies the window every frame.')).replace('%s', name);
    };
    watchPowerProfile(refreshFreeze);
    controls.watch(['genie-freeze-frame'], refreshFreeze);

    const mesh = controls.group(p, _('Sample grid'));
    const across = controls.spinRow(mesh, 'genie-tiles-x', _('Tiles across'), 1, 40, 1);
    const down = controls.spinRow(mesh, 'genie-tiles-y', _('Tiles down'), 1, 40, 1);
    const refreshMesh = () => {
        const gpu = hardwareLine(settings.get_string('genie-renderer'), SHELL_MAJOR, _) === _('GPU shader');
        across.sensitive = !gpu;
        down.sensitive = !gpu;
        mesh.description = gpu
            ? _('The GPU shader bends every pixel.')
            : _('The CPU mesh evaluates the formula on this grid.');
    };
    refreshMesh();
    controls.watch(['genie-renderer'], refreshMesh);
}

function buildAdvancedPage(window, settings, controls, _) {
    const p = page(window, _('Advanced'), 'utilities-system-monitor-symbolic', 'advanced');
    const group = controls.group(p, _('Debug'),
        _('These tools stay off unless debug mode is on.'));
    controls.switchRow(group, 'debug-mode', _('Debug mode'),
        _('Master switch for the tools below.'));
    const branch = new Branch();
    branch.add(controls.switchRow(group, 'debug-spline', _('Show minimize spline'),
        _('Draws the path of the bottom edge while a window minimizes.')));
    branch.add(controls.switchRow(group, 'debug-slowmo', _('Ultra slow motion'),
        _('Minimize and restore take 6000 ms.')));
    branch.add(controls.switchRow(group, 'debug-fps', _('FPS'),
        _('Frames per second and 1% low, only while the dock is drawing.')));
    const gate = () => {
        branch.enabled = settings.get_boolean('debug-mode');
    };
    controls.watch(['debug-mode'], gate);
}

function buildAboutPage(window, controls, extension, deps) {
    const {_, fluidityName} = deps;
    const p = page(window, _('About'), 'help-about-symbolic', 'about');
    const meta = extension.metadata;

    const app = controls.group(p, meta.name, meta.description);
    controls.infoRow(app, _('Version'), meta['version-name'] ?? '');
    const shells = meta['shell-version'];
    if (Array.isArray(shells) && shells.length)
        controls.infoRow(app, _('GNOME Shell'), shells.join(', '));

    controls.group(p, fluidityName,
        _('The scene, motion and actor framework GnomeX Dock is built on. It moves values over time and writes them to the screen. The dock decides what a dock does.'));

    const credits = controls.group(p, _('Credits'));
    controls.infoRow(credits, _('Author'), 'Dan Erik Fredriksen');
    controls.infoRow(credits, _('Copyright'), '© 2026 Dan Erik Fredriksen');
    controls.infoRow(credits, _('License'), _('GNU General Public License, version 3 or later'));
}

export function buildPreferences(window, settings, deps) {
    const {
        extension,
        _,
        N_,
        stopPowerProfile,
    } = deps;

    // ~1.7× wider and 1.2× taller than the previous compact defaults.
    window.set_default_size(Math.round(560 * 1.7), Math.round(700 * 1.2));
    window.search_enabled = true;
    window._settings = settings;

    const controls = new PreferenceControls(settings);

    buildGeneralPage(window, settings, controls, _);
    buildAppearancePage(window, settings, controls, _, N_);
    buildDockBehaviorPage(window, settings, controls, _, N_);
    buildAnimationsPage(window, settings, controls, extension, deps);
    buildApplicationsPage(window, settings, controls, _, N_);
    buildWidgetsPage(window, settings, controls, _);
    buildGesturesPage(window, settings, controls, _, N_);
    buildPerformancePage(window, settings, controls, deps);
    buildAdvancedPage(window, settings, controls, _);
    buildAboutPage(window, controls, extension, deps);

    window.connect('close-request', () => {
        controls.dispose();
        stopPowerProfile();
        return false;
    });

    return controls;
}