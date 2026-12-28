import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {buildPreferences} from '../../prefs/pages.js';
import {
    loadAnimationLibrary, animationsForRole,
} from '../../src/animationLibrary.js';
import {powerProfile, stopPowerProfile, watchPowerProfile} from '../../src/powerProfile.js';
import {fluidityName} from '../../engine/index.js';

Adw.init();

const uuid = 'gnomex-dock@gnomex';
const home = GLib.get_home_dir();
const extPath = `${home}/.local/share/gnome-shell/extensions/${uuid}`;
const dir = Gio.File.new_for_path(extPath);
const schemaDir = Gio.File.new_for_path(`${extPath}/schemas`);
const source = Gio.SettingsSchemaSource.new_from_directory(
    schemaDir.get_path(),
    Gio.SettingsSchemaSource.get_default(),
    false);
const schema = source.lookup('org.gnome.shell.extensions.gnomex-dock', false);
if (!schema)
    throw new Error('schema missing');
const settings = new Gio.Settings({settings_schema: schema});

const app = new Adw.Application({application_id: 'org.gnomex.PrefsSmoke'});
app.connect('activate', () => {
    const window = new Adw.PreferencesWindow({application: app});
    const extension = {
        metadata: {
            name: 'GnomeX Dock',
            description: 'smoke',
            'version-name': '1.0',
            'shell-version': ['51'],
        },
        dir,
        path: extPath,
        uuid,
    };
    buildPreferences(window, settings, {
        extension,
        _: s => s,
        N_: s => s,
        fluidityName,
        loadAnimationLibrary,
        animationsForRole,
        powerProfile,
        watchPowerProfile,
        stopPowerProfile,
        SHELL_MAJOR: 51,
    });
    print('GNOMEX PREFS SMOKE PASS');
    window.close();
    app.quit();
});
app.run([]);
