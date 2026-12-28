/**
 * GnomeX Dock preferences (GTK4 / Libadwaita).
 */

import {ExtensionPreferences, gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import * as Config from 'resource:///org/gnome/Shell/Extensions/js/misc/config.js';

import {fluidityName} from './engine/index.js';
import {animationsForRole, loadAnimationLibrary} from './src/animationLibrary.js';
import {powerProfile, stopPowerProfile, watchPowerProfile} from './src/powerProfile.js';
import {buildPreferences} from './prefs/pages.js';

// Marks a string for extraction. gettext() needs the extension object,
// which does not exist yet while this module is evaluated.
const N_ = s => s;

const SHELL_MAJOR = parseInt(Config.PACKAGE_VERSION, 10) || 0;

export default class GnomeXDockPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        buildPreferences(window, this.getSettings(), {
            extension: this,
            _,
            N_,
            fluidityName,
            loadAnimationLibrary,
            animationsForRole,
            powerProfile,
            watchPowerProfile,
            stopPowerProfile,
            SHELL_MAJOR,
        });
    }
}