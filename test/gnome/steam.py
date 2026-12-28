"""Exercise the dock with a controlled X11 client in a private Wayland session."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

with tempfile.TemporaryDirectory(prefix='gnomex-steam-') as home:
    env = dict(os.environ, HOME=home, XDG_CONFIG_HOME=f'{home}/.config',
               XDG_DATA_HOME=f'{home}/.local/share', XDG_CACHE_HOME=f'{home}/.cache',
               XDG_STATE_HOME=f'{home}/.local/state', XDG_RUNTIME_DIR=home,
               GSETTINGS_BACKEND='keyfile', LIBGL_ALWAYS_SOFTWARE='1',
               GNOMEX_STEAM_TEST=home)
    for key in ('DISPLAY', 'XAUTHORITY', 'WAYLAND_DISPLAY', 'DBUS_SESSION_BUS_ADDRESS', 'SESSION_MANAGER'):
        env.pop(key, None)
    uuid = 'gnomex-dock@gnomex'
    target = Path(env['XDG_DATA_HOME']) / 'gnome-shell/extensions' / uuid
    subprocess.run(['make', '-s', 'install', f'EXTDIR={target}'], env=env, check=True)
    (target / 'extension.js').rename(target / 'dock.js')
    shutil.copyfile(Path(__file__).with_name('steam.mjs'), target / 'extension.js')
    subprocess.run(['cc', '-Wall', '-Wextra', Path(__file__).with_name('steam-client.c'),
                    '-lX11', '-o', f'{home}/repaint-client'], check=True)
    apps = Path(env['XDG_DATA_HOME']) / 'applications'
    apps.mkdir(parents=True)
    for name in ('steam', 'steam_app_570'):
        (apps / f'{name}.desktop').write_text(
            f'[Desktop Entry]\nType=Application\nName=Test {name}\nStartupWMClass={name}\n'
            f'Exec={home}/repaint-client {name}\nIcon=utilities-terminal\n')
    for key, value in [('enabled-extensions', str([uuid])), ('favorite-apps', '[]'),
                       ('welcome-dialog-last-shown-version', "'51.0'")]:
        subprocess.run(['gsettings', 'set', 'org.gnome.shell', key, value], env=env, check=True)
    run = subprocess.run(['dbus-run-session', '--', 'timeout', '40', 'gnome-shell',
                          '--headless', '--wayland', '--force-animations',
                          '--virtual-monitor', '1280x800'], env=env,
                         stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    if (run.returncode or 'GNOMEX STEAM PASS' not in run.stdout or
            'GNOMEX CLIENT: white' not in run.stdout or 'GNOMEX CLIENT: green' not in run.stdout or
            any(s in run.stdout for s in ('CRITICAL', 'JS ERROR', 'GNOMEX STEAM FAIL'))):
        print(run.stdout)
        raise SystemExit(1)
    print('GNOMEX STEAM PASS')
