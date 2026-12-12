import { defineConfig, globalIgnores } from 'eslint/config'
import nextVitals from 'eslint-config-next/core-web-vitals'

const eslintConfig = defineConfig([
  ...nextVitals,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    '.next/**',
    'out/**',
    'build/**',
    'next-env.d.ts',
    // Non-frontend code and generated content:
    'backend/**',
    'decipedia-gno/**',
    '.gno-source/**',
    'decipedia-content/**',
    'content-import/**',
    'content/**',
    'openapi/**',
    'supabase/**',
    'scripts/**',
    'tests/**',
    'test-results/**',
    'public/**',
    'node_modules/**',
  ]),
])

export default eslintConfig
