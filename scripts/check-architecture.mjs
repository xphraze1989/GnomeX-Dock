/**
 * Fails when feature code adds a visual animation path that is not
 * already listed in scripts/architecture-exceptions.json.
 *
 * The list is a baseline of the unmigrated dock, not a permit to add more.
 * engine/adapters may write actor geometry. The rest of engine/ may not
 * import GNOME libraries. engine/ never imports src/, and src/ files never
 * import from a sibling folder branch.
 */

import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const exceptionsPath = path.join(root, 'scripts/architecture-exceptions.json');

const RULES = [
    ['ease', /\.ease\(/],
    ['ease_property', /\.ease_property\(/],
    ['timeline', /Clutter\.Timeline/],
    ['set_position', /\.set_position\(/],
    ['set_size', /\.set_size\(/],
    ['set_scale', /\.set_scale\(/],
    ['translation', /\.translation_[xy]\s*=/],
    ['opacity_assign', /\.opacity\s*=/],
    ['timeout', /GLib\.timeout_add(?:_seconds)?\(/],
];

// Extensions review rejects eval-like code; .anim files compile to closures.
const DYNAMIC_CODE = /\bnew\s+Function\s*\(|\beval\s*\(/;

const ADAPTER_GEOMETRY = new Set([
    'set_position',
    'set_size',
    'set_scale',
    'translation',
    'opacity_assign',
]);

function walk(dir, out) {
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
        if (entry.name === 'node_modules' || entry.name.startsWith('.'))
            continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory())
            walk(full, out);
        else if (entry.name.endsWith('.js') || entry.name.endsWith('.mjs'))
            out.push(full);
    }
}

function rel(file) {
    return path.relative(root, file).split(path.sep).join('/');
}

function linesOf(text, re) {
    const hits = [];
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
        const found = lines[i].match(new RegExp(re.source, 'g'));
        if (!found)
            continue;
        for (let n = 0; n < found.length; n++)
            hits.push(i + 1);
    }
    return hits;
}

function featureFiles() {
    const files = [];
    walk(path.join(root, 'src'), files);
    for (const name of ['extension.js', 'prefs.js']) {
        const full = path.join(root, name);
        if (fs.existsSync(full))
            files.push(full);
    }
    return files;
}

function engineFiles() {
    const dir = path.join(root, 'engine');
    if (!fs.existsSync(dir))
        return [];
    const files = [];
    walk(dir, files);
    return files;
}

const IMPORT_SPEC = /\bfrom\s*['"](\.{1,2}\/[^'"]+)['"]/;

function isWithin(dir, ancestor) {
    return dir === ancestor || dir.startsWith(`${ancestor}/`);
}

/**
 * src/ folders follow ownership: a file may import from its own folder,
 * a parent folder (shared code), or a folder below it (code it owns).
 * Importing from a sibling branch means a file sits in the wrong place.
 */
function crossFolderImports(file, text) {
    const fromDir = path.posix.dirname(rel(file));
    const hits = [];
    text.split('\n').forEach((line, i) => {
        const m = line.match(IMPORT_SPEC);
        if (!m)
            return;
        const target = rel(path.resolve(path.dirname(file), m[1]));
        if (!target.startsWith('src/'))
            return;
        const toDir = path.posix.dirname(target);
        if (!isWithin(fromDir, toDir) && !isWithin(toDir, fromDir))
            hits.push(i + 1);
    });
    return hits;
}

function engineImportsFeature(file, text) {
    const hits = [];
    text.split('\n').forEach((line, i) => {
        const m = line.match(IMPORT_SPEC);
        if (m && !rel(path.resolve(path.dirname(file), m[1])).startsWith('engine/'))
            hits.push(i + 1);
    });
    return hits;
}

const dump = process.argv.includes('--dump');
const found = new Map();

function add(file, rule, lineHits) {
    if (lineHits.length === 0)
        return;
    if (!found.has(file))
        found.set(file, new Map());
    found.get(file).set(rule, lineHits);
}

for (const file of featureFiles()) {
    const text = fs.readFileSync(file, 'utf8');
    const name = rel(file);
    for (const [rule, re] of RULES)
        add(name, rule, linesOf(text, re));
    if (/from\s+['"][^'"]*engine\/(?!index\.js|adapters\/)/.test(text))
        add(name, 'private_engine_import', [0]);
    if (/from\s+['"]motion['"]/.test(text) || /requestAnimationFrame/.test(text))
        add(name, 'browser_motion', [0]);
    add(name, 'dynamic_code', linesOf(text, DYNAMIC_CODE));
    if (name.startsWith('src/'))
        add(name, 'cross_folder_import', crossFolderImports(file, text));
}

// Product words in an exported name, or an effect-prefixed shader token.
// `bounce` is a generic motion type and is intentionally not here.
const PRODUCT_WORD = /dock|icon|slot|magnif|autohide|wiggle|genie|warp/i;
const EXPORTED_NAME = /export\s+(?:async\s+)?(?:function|const|class)\s+([A-Za-z_$][\w$]*)/;

function productVocabulary(text) {
    const hits = [];
    text.split('\n').forEach((line, i) => {
        const exported = line.match(EXPORTED_NAME);
        if (exported && PRODUCT_WORD.test(exported[1]))
            hits.push(i + 1);
        else if (/\b(?:genie|warp)_[A-Za-z0-9]+/.test(line))
            hits.push(i + 1);
    });
    return hits;
}

for (const file of engineFiles()) {
    const text = fs.readFileSync(file, 'utf8');
    const name = rel(file);
    const isAdapter = name.startsWith('engine/adapters/');
    for (const [rule, re] of RULES) {
        if (isAdapter && (ADAPTER_GEOMETRY.has(rule) || rule === 'timeline'))
            continue;
        add(name, rule, linesOf(text, re));
    }
    if (!isAdapter && /gi:\/\//.test(text))
        add(name, 'gi_import', [0]);
    if (/from\s+['"]motion['"]/.test(text) || /requestAnimationFrame/.test(text) || /\bdocument\./.test(text))
        add(name, 'browser_motion', [0]);
    add(name, 'dynamic_code', linesOf(text, DYNAMIC_CODE));
    add(name, 'engine_imports_feature', engineImportsFeature(file, text));
    add(name, 'product_vocabulary', productVocabulary(text));
}

if (dump) {
    for (const [file, rules] of found) {
        for (const [rule, lineHits] of rules)
            console.log(`${file}  ${rule}  ${lineHits.length}  lines ${lineHits.join(',')}`);
    }
    process.exit(0);
}

const raw = JSON.parse(fs.readFileSync(exceptionsPath, 'utf8'));
const exceptions = raw.exceptions ?? [];
const errors = [];
const seen = new Set();

for (const ex of exceptions) {
    if (!ex.file || !ex.rule || !ex.reason || !Number.isInteger(ex.count)) {
        errors.push(`exception is missing file, rule, count, or reason: ${JSON.stringify(ex)}`);
        continue;
    }
    const key = `${ex.file} ${ex.rule}`;
    seen.add(key);
    const actual = found.get(ex.file)?.get(ex.rule)?.length ?? 0;
    if (actual !== ex.count) {
        errors.push(
            `${ex.file} ${ex.rule}: baseline ${ex.count}, found ${actual}. ` +
            'Update the migration and the exception together.');
    }
}

for (const [file, rules] of found) {
    for (const [rule, lineHits] of rules) {
        const key = `${file} ${rule}`;
        if (!seen.has(key)) {
            errors.push(
                `${file} ${rule} x${lineHits.length} (lines ${lineHits.join(',')}) ` +
                'is not in the architecture baseline.');
        }
    }
}

if (errors.length > 0) {
    console.error('architecture check failed');
    for (const error of errors)
        console.error(`- ${error}`);
    process.exit(1);
}

console.log(`architecture check passed (${exceptions.length} baselined call sites)`);
