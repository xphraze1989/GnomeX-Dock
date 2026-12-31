"""Exercise real Cogl shelf rendering on an isolated Shell 51 desktop."""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

parser = argparse.ArgumentParser()
parser.add_argument('--output', type=Path, help='keep PNG crops in this directory')
parser.add_argument('--blur', action='store_true', help='Switch from and back to GNOME with Blur my Shell')
parser.add_argument('--preferences', action='store_true', help='Exercise the native theme editor instead')
parser.add_argument('--interaction', action='store_true', help='Stress live shelf edits and right-click dock menus')
args = parser.parse_args()

with tempfile.TemporaryDirectory(prefix='gnomex-shelf-') as home:
    output = args.output.resolve() if args.output else Path(home)
    output.mkdir(parents=True, exist_ok=True)
    env = dict(os.environ, HOME=home, XDG_CONFIG_HOME=f'{home}/.config',
               XDG_DATA_HOME=f'{home}/.local/share', XDG_CACHE_HOME=f'{home}/.cache',
               XDG_STATE_HOME=f'{home}/.local/state', XDG_RUNTIME_DIR=home,
               GSETTINGS_BACKEND='keyfile', LIBGL_ALWAYS_SOFTWARE='1',
               GNOMEX_SHELF_TEST=home, GNOMEX_SHELF_OUTPUT=str(output))
    for key in ('DISPLAY', 'WAYLAND_DISPLAY', 'DBUS_SESSION_BUS_ADDRESS', 'SESSION_MANAGER'):
        env.pop(key, None)
    uuid = 'gnomex-dock@gnomex'
    target = Path(env['XDG_DATA_HOME']) / 'gnome-shell/extensions' / uuid
    subprocess.run(['make', '-s', 'install', f'EXTDIR={target}'], env=env, check=True)
    (target / 'extension.js').rename(target / 'dock.js')
    shutil.copyfile(Path(__file__).with_name('shelf.mjs'), target / 'extension.js')
    apps = Path(env['XDG_DATA_HOME']) / 'applications'
    apps.mkdir(parents=True)
    pins = []
    for name in ('Nautilus', 'Maps', 'Calendar', 'Software', 'Calculator', 'Weather',
                 'TextEditor', 'SystemMonitor', 'Settings'):
        app = f'shelf-test-{name}.desktop'
        pins.append(app)
        (apps / app).write_text(f'[Desktop Entry]\nName={name}\nType=Application\n'
                                f'Exec=/usr/bin/true\nIcon=org.gnome.{name}\n')
    enabled = [uuid]
    if args.interaction:
        env['GNOMEX_INTERACTION_TEST'] = '1'
    if args.preferences:
        env['GNOMEX_PREFS_TEST'] = str(Path(__file__).with_name('prefs-smoke.mjs').resolve())
    if args.blur:
        blur = 'blur-my-shell@aunetx'
        staged = target.parent / blur
        shutil.copytree(Path.home() / '.local/share/gnome-shell/extensions' / blur, staged)
        enabled.insert(0, blur)
        env['GNOMEX_TEST_BLUR'] = '1'
        for key, value in [('blur', 'true'), ('static-blur', 'false'), ('override-background', 'true')]:
            subprocess.run(['gsettings', '--schemadir', staged / 'schemas', 'set',
                            'org.gnome.shell.extensions.blur-my-shell.dash-to-dock', key, value],
                           env=env, check=True)
    for key, value in [('enabled-extensions', str(enabled)), ('favorite-apps', str(pins)),
                       ('welcome-dialog-last-shown-version', "'51.0'")]:
        subprocess.run(['gsettings', 'set', 'org.gnome.shell', key, value], env=env, check=True)
    subprocess.run(['gsettings', 'set', 'org.gnome.mutter', 'dynamic-workspaces', 'false'], env=env, check=True)
    subprocess.run(['gsettings', 'set', 'org.gnome.desktop.wm.preferences', 'num-workspaces', '2'], env=env, check=True)
    run = subprocess.run(['dbus-run-session', '--', 'timeout', '60', 'gnome-shell',
                          '--headless', '--wayland', '--no-x11', '--force-animations',
                          '--virtual-monitor', '1440x900'], env=env,
                         stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    if (run.returncode or 'GNOMEX SHELF PASS' not in run.stdout or
            (args.preferences and 'GNOMEX PREFS SMOKE PASS' not in run.stdout) or
            any(s in run.stdout for s in ('CRITICAL', 'JS ERROR', 'GNOMEX SHELF FAIL',
                                          'Shader compilation failed', 'shader unavailable',
                                          'Could not sample the current stage view'))):
        print(run.stdout)
        raise SystemExit(1)
    print('GNOMEX SHELF PASS')
