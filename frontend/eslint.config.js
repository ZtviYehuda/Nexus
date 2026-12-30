import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

// CI fails on any error here, so only rules that point at likely bugs are on.
export default defineConfig([
  globalIgnores(['dist', 'dev-dist', 'coverage']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    rules: {
      // Bug rules, adjusted to the idioms this code uses on purpose:
      // `cond ? a() : b()` as a statement, and `catch {}` around localStorage.
      '@typescript-eslint/no-unused-expressions': ['error', { allowTernary: true }],
      'no-empty': ['error', { allowEmptyCatch: true }],

      // Stale values in hooks. Still a warning: the rest of the reports are mostly
      // effects that leave a dependency out on purpose. `npm run lint` caps the count
      // (--max-warnings), so new ones fail. Lower the cap when you fix some.
      'react-hooks/exhaustive-deps': 'warn',

      // Style and typing debt, not bugs. Off until it is cleaned up on its own.
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': 'off',
      '@typescript-eslint/no-empty-object-type': 'off',
      'prefer-const': 'off',
      'no-useless-escape': 'off',
      'no-extra-boolean-cast': 'off',

      // Performance and dev-server advice only.
      'react-refresh/only-export-components': 'off',
      'react-hooks/set-state-in-effect': 'off',
      'react-hooks/preserve-manual-memoization': 'off',
    },
  },
])
