// @ts-check
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.wrangler/**',
      '.local-dev/**',
      '**/coverage/**',
      'apps/mobile/**',
      '.github/modernize/**',
      'infra/directus/extensions/**/dist/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node, ...globals.worker } },
    rules: {
      // Formal randomness must come from Web Crypto (plan §02.2 step 5).
      'no-restricted-properties': [
        'error',
        {
          object: 'Math',
          property: 'random',
          message: 'Use secureRandomInt() from @ka/game-engine (Web Crypto, no modulo bias).',
        },
      ],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
  {
    files: ['**/*.test.ts', '**/test/**/*.ts', '**/simulate*.ts', 'tests/**'],
    rules: { 'no-restricted-properties': 'off', '@typescript-eslint/no-explicit-any': 'off' },
  },
  {
    // runs inside the Directus image as `node -e`, which is CommonJS: require() is the only way to load modules there
    files: ['services/cms/container/**/*.cjs'],
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  {
    // Directus Data Studio app modules run in the staff browser
    files: ['infra/directus/extensions/ka-{candidate-review,settings}/src/**/*.js'],
    languageOptions: { globals: { ...globals.browser } },
  },
);
