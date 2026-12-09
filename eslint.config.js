import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import { defineConfig } from 'eslint/config';
import globals from 'globals';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import tseslint from 'typescript-eslint';

const CLICK = ['onClick', 'onMouseDown', 'onMouseUp'];

export default defineConfig(
  { ignores: ['**/dist/**', '**/coverage/**', '.tmp/**', '**/.vite-cache/**'] },
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      globals: globals.node,
      parserOptions: {
        projectService: {
          allowDefaultProject: ['vitest.config.ts', 'playwright.config.ts', 'scripts/*.d.mts'],
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
      'no-empty': ['error', { allowEmptyCatch: false }],
      'no-restricted-syntax': [
        'error',
        { selector: 'ExportDefaultDeclaration', message: 'Use named exports only.' },
      ],
    },
  },
  {
    files: ['**/*.{js,mjs}'],
    extends: [tseslint.configs.disableTypeChecked],
  },
  {
    // Tool config files must use a default export.
    files: [
      '*.config.{js,ts}',
      'apps/*/*.config.ts',
      'tests/fixtures/*/vite.config.js',
      'tests/e2e/global-setup.ts',
    ],
    rules: { 'no-restricted-syntax': 'off' },
  },
  {
    files: ['tests/fixtures/**/*.js', 'apps/dashboard/public/**/*.js'],
    ignores: ['tests/fixtures/**/server.js'],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['apps/dashboard/src/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
  },
  {
    // Clickable things are real buttons or links (docs/design.md, Buttons).
    files: ['apps/dashboard/src/**/*.tsx'],
    plugins: { 'jsx-a11y': jsxA11y },
    rules: {
      'jsx-a11y/no-static-element-interactions': ['error', { handlers: CLICK }],
      'jsx-a11y/no-noninteractive-element-interactions': ['error', { handlers: CLICK }],
      'jsx-a11y/click-events-have-key-events': 'error',
    },
  },
  prettier,
);
