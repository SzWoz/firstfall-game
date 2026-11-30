import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';

export default tseslint.config(
  { ignores: ['dist', 'node_modules'] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended, prettier],
    files: ['**/*.{ts,tsx}'],
    languageOptions: { ecmaVersion: 2022, globals: globals.browser },
    plugins: { 'react-hooks': reactHooks, 'react-refresh': reactRefresh },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
    },
  },
  {
    // Architecture rule: the simulation must stay pure TS and deterministic.
    files: ['src/sim/**/*.ts', 'src/data/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['react', 'react-*', 'react/*'],
              message: 'src/sim and src/data must not import React.',
            },
            {
              group: ['three', 'three/*', '@react-three/*'],
              message: 'src/sim and src/data must not import three.',
            },
            {
              group: ['zustand', 'zustand/*'],
              message: 'src/sim and src/data must not import zustand.',
            },
            {
              group: ['**/render/**', '**/ui/**', '**/store/**'],
              message: 'src/sim must not depend on app layers.',
            },
          ],
        },
      ],
      'no-restricted-properties': [
        'error',
        { object: 'Math', property: 'random', message: 'Use the seeded RNG from src/sim/rng.ts.' },
      ],
      'no-restricted-globals': [
        'error',
        { name: 'Date', message: 'Simulation must be deterministic; no wall-clock time.' },
      ],
    },
  },
);
