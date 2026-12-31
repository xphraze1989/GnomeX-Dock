"""Run from the repository root. Pass --blur to also stage Blur my Shell 78."""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

parser = argparse.ArgumentParser()
parser.add_argument('--blur', action='store_true')
parser.add_argument('--output', type=Path, help='keep Cloud screenshots')
scenario = parser.add_mutually_exclusive_group()
scenario.add_argument('--cloud', action='store_true', help='Exercise pinned folder previews and Cloud desktop')
scenario.add_argument('--transfers', action='store_true', help='Exercise app transfers across stack and dock boundaries')
scenario.add_argument('--group', action='store_true', help='Group two magnified dock pins and click the new folder')
args = parser.parse_args()

with tempfile.TemporaryDirectory(prefix='gnomex-folders-') as home:
    env = dict(os.environ, HOME=home, XDG_CONFIG_HOME=f'{home}/.config',
               XDG_DATA_HOME=f'{home}/.local/share', XDG_CACHE_HOME=f'{home}/.cache',
               XDG_STATE_HOME=f'{home}/.local/state', XDG_RUNTIME_DIR=home,
               GSETTINGS_BACKEND='keyfile', LIBGL_ALWAYS_SOFTWARE='1',
               GNOMEX_FOLDER_TEST=home)
    for key in ('DISPLAY', 'WAYLAND_DISPLAY', 'DBUS_SESSION_BUS_ADDRESS', 'SESSION_MANAGER'):
        env.pop(key, None)
    uuid = 'gnomex-dock@gnomex'
    apps = Path(env['XDG_DATA_HOME']) / 'applications'
    apps.mkdir(parents=True)
    for n in range(18):
        category = 'X-GnomeXTest' if n < 3 else 'X-GnomeXOverflow'
        name = f'Folder Test {n}'
        icon = 'utilities-terminal'
        if args.cloud:
            names = ['Nautilus', 'Calendar', 'Weather', 'Calculator', 'Maps', 'TextEditor',
                     'Software', 'Settings', 'SystemMonitor', 'Contacts', 'clocks', 'Snapshot']
            icon = 'org.gnome.' + names[n % len(names)]
            name = 'Text Editor' if n == 5 else names[n % len(names)]
        (apps / f'folder-test-{n}.desktop').write_text(
            f'[Desktop Entry]\nName={name}\nType=Application\n'
            f'Exec=/usr/bin/true\nIcon={icon}\nCategories={category};\n')
    target = Path(env['XDG_DATA_HOME']) / 'gnome-shell/extensions' / uuid
    subprocess.run(['make', '-s', 'install', f'EXTDIR={target}'], env=env, check=True)
    (target / 'extension.js').rename(target / 'dock.js')
    shutil.copyfile(Path(__file__).with_name('folders.mjs'), target / 'extension.js')
    enabled = [uuid]
    if args.transfers:
        env['GNOMEX_TEST_TRANSFERS'] = '1'
    if args.group:
        env['GNOMEX_TEST_GROUP'] = '1'
    if args.cloud:
        output = args.output.resolve() if args.output else Path(home)
        output.mkdir(exist_ok=True, parents=True)
        env['GNOMEX_TEST_CLOUD'] = str(output)
    for key, value in [('max-zoom', '3.0'), ('icon-size', '51')]:
        subprocess.run(['gsettings', '--schemadir', target / 'schemas', 'set',
                        'org.gnome.shell.extensions.gnomex-dock', key, value], env=env, check=True)
    if args.blur:
        blur = 'blur-my-shell@aunetx'
        installed = Path.home() / '.local/share/gnome-shell/extensions' / blur
        staged = target.parent / blur
        shutil.copytree(installed, staged)
        enabled.insert(0, blur)
        env['GNOMEX_TEST_BLUR'] = '1'
        subprocess.run(['gsettings', '--schemadir', staged / 'schemas', 'set',
                        'org.gnome.shell.extensions.blur-my-shell.appfolder',
                        'pipeline', 'pipeline_vapor_glass'], env=env, check=True)
    for key, value in [('enabled-extensions', str(enabled)), ('favorite-apps', '[]'),
                       ('welcome-dialog-last-shown-version', "'51.0'")]:
        subprocess.run(['gsettings', 'set', 'org.gnome.shell', key, value], env=env, check=True)
    run = subprocess.run(['dbus-run-session', '--', 'timeout', '65', 'gnome-shell',
                          '--headless', '--wayland', '--no-x11', '--force-animations',
                          '--virtual-monitor', '1280x800'], env=env,
                         stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    if (run.returncode or 'GNOMEX FOLDERS PASS' not in run.stdout or
            any(error in run.stdout for error in ('GNOMEX FOLDERS FAIL', 'GnomeX Dock: frame failed', 'Gjs-CRITICAL',
                                                   'JS ERROR', 'GLib-GObject-CRITICAL'))):
        print(run.stdout)
        raise SystemExit(1)
    print('GNOMEX FOLDERS PASS')
