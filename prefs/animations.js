import Adw from 'gi://Adw';

import {
    ANIMATION_KEYS, ANIMATION_LIMITS, BASE_ANIMATIONS, animationChoice,
    animationValues, readAnimation,
} from '../src/animationPresets.js';
import {loadAnimationLibrary} from '../src/animationLibrary.js';
import {buildPresetLibrary, numberEditor} from './presetLibrary.js';
import {animationPreview} from './animationPreview.js';

export function buildAnimationLibrary(window, page, settings, controls, extension, _) {
    loadAnimationLibrary(extension.dir?.get_path?.() ?? extension.path);
    const section = controls.group(page, _('Window animations'));
    const direction = new Adw.ToggleGroup({homogeneous: true, can_shrink: true});
    for (const label of [_('Both'), _('Minimize'), _('Restore')])
        direction.add(new Adw.Toggle({label}));
    const ids = () => ANIMATION_KEYS.map(key => settings.get_string(key));
    direction.active = ids()[0] === ids()[1] ? 0 : 1;
    section.add(direction);
    const targets = () => direction.active === 0 ? ANIMATION_KEYS : [ANIMATION_KEYS[direction.active - 1]];
    const refresh = buildPresetLibrary(window, page, settings, controls, _, {
        bases: BASE_ANIMATIONS,
        key: 'custom-animations',
        watch: [...ANIMATION_KEYS, 'genie-duration'],
        icon: 'preferences-desktop-display-symbolic',
        labels: {
            builtins: _('Built-in animations'), copies: _('My animations'),
            description: _('Select an animation to apply it, or customize a copy.'),
            create: _('Create a custom animation'), rename: _('Rename animation'),
            editing: _('Changes are saved automatically for the next window animation.'),
            reset: _('Reset to base animation'), resetPrompt: _('Reset this animation?'),
            remove: _('Delete animation'), deletePrompt: _('Delete this animation?'),
        },
        read: readAnimation,
        resolve: (base, values) => animationValues(base, settings.get_int('genie-duration'), values),
        preview: (base, values, large) => animationPreview(base, values, large, () => direction.active, _),
        buildEditor,
        selection(items) {
            const choices = targets().map(key => animationChoice(settings.get_string(key), items));
            const first = choices[0];
            return choices.every(item => first.id === item.id && first.base === item.base) ? first : null;
        },
        assign(writer, item, deleting) {
            // Removing a shared copy restores its base in every direction
            // that references it, regardless of the current editing tab.
            const keys = deleting
                ? ANIMATION_KEYS.filter(key => settings.get_string(key) === item.id) : targets();
            return keys.every(key => writer.set_string(key, deleting ? item.base : item.id ?? item.base));
        },
        updateSummary(items) {
            const [minimize, restore] = ids().map(id => {
                const item = animationChoice(id, items);
                return item.name ?? _(BASE_ANIMATIONS[item.base].name);
            });
            section.description = `${_('Minimize')}: ${minimize}   ·   ${_('Restore')}: ${restore}`;
        },
    });
    direction.connect('notify::active', refresh);
}

function buildEditor(page, controls, values, base, save, _) {
    const number = numberEditor(values, ANIMATION_LIMITS, save);
    const timing = controls.group(page, _('Timing'));
    number(timing, 'duration', _('Duration (ms)'));
    number(timing, 'travelExponent', _('Travel exponent'), _('Higher values delay movement toward the dock.'));
    if (base !== 'GenieLike') {
        number(timing, 'easing', _('Easing'), _('0 is linear. 1 softens both ends of the movement.'));
        if (base === 'Arc')
            number(timing, 'liftPixels', _('Arc height (px)'));
        return;
    }
    number(timing, 'shrinkExponent', _('Shrink exponent'), _('Higher values keep the window larger for longer.'));
    const bend = controls.group(page, _('Deformation'));
    number(bend, 'rowDelay', _('Row delay'), _('How far the bottom moves ahead of the top. Set to 0 for no bend.'));
    number(bend, 'staggerExponent', _('Stagger exponent'), _('Controls how the delay spreads across the window.'));
    const path = controls.group(page, _('Path'));
    number(path, 'horizontalLead', _('Horizontal lead'), _('How early the window moves sideways.'));
    number(path, 'initialDipPixels', _('Initial dip (px)'), _('Negative values lift the window first.'));
    number(path, 'approachHeightPixels', _('Approach height (px)'));
}
