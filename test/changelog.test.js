import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import {parseChangelog} from '../prefs/changelog.js';

describe('changelog parser', () => {
    it('reads version sections and bullets from CHANGELOG.md', () => {
        const sections = parseChangelog(`# Changelog

## 1.2

- Collapse like macOS.
- Cloud names sit below the icons.

## 1.1

- Folder Opening library.
`);
        assert.deepEqual(sections, [
            {version: '1.2', items: ['Collapse like macOS.', 'Cloud names sit below the icons.']},
            {version: '1.1', items: ['Folder Opening library.']},
        ]);
    });

    it('ignores a heading with no bullets and broken text', () => {
        assert.deepEqual(parseChangelog('# Changelog\n\n## 1.0\n'), []);
        assert.deepEqual(parseChangelog(''), []);
        assert.deepEqual(parseChangelog(null), []);
    });
});
