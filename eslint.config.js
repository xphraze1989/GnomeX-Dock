// Self-contained so it runs without a node_modules folder in the repo:
//   npx eslint@9 .
const gjsGlobals = {
    global: 'readonly',
    log: 'readonly',
    logError: 'readonly',
    print: 'readonly',
    printerr: 'readonly',
    imports: 'readonly',
    ARGV: 'readonly',
    console: 'readonly',
    TextDecoder: 'readonly',
    TextEncoder: 'readonly',
    setTimeout: 'readonly',
    clearTimeout: 'readonly',
    setInterval: 'readonly',
    clearInterval: 'readonly',
};

const nodeGlobals = {
    process: 'readonly',
    console: 'readonly',
    URL: 'readonly',
    Bun: 'readonly',
};

const rules = {
    'no-undef': 'error',
    'no-unused-vars': ['error', {args: 'none', caughtErrors: 'none'}],
    'no-dupe-keys': 'error',
    'no-dupe-class-members': 'error',
    'no-unreachable': 'error',
    'no-const-assign': 'error',
    'no-redeclare': 'error',
    'no-self-assign': 'error',
    'no-unsafe-finally': 'error',
    'prefer-const': 'warn',
    'no-var': 'error',
    'eqeqeq': ['error', 'smart'],
};

export default [
    {
        ignores: ['reference/**', 'node_modules/**'],
    },
    {
        files: ['extension.js', 'prefs.js', 'src/**/*.js', 'engine/**/*.js'],
        languageOptions: {
            ecmaVersion: 2024,
            sourceType: 'module',
            globals: gjsGlobals,
        },
        rules,
    },
    {
        files: ['test/**/*.js', 'scripts/**/*.mjs', 'eslint.config.js'],
        languageOptions: {
            ecmaVersion: 2024,
            sourceType: 'module',
            globals: nodeGlobals,
        },
        rules,
    },
];
