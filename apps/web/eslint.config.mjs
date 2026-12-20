import nextCoreWebVitals from 'eslint-config-next/core-web-vitals';
import nextTypescript from 'eslint-config-next/typescript';

const eslintConfig = [
  ...nextCoreWebVitals,
  ...nextTypescript,
  {
    ignores: [
      '.next/**',
      'out/**',
      'build/**',
      'test-results/**',
      'next-env.d.ts',
      'e2e/**',
      'playwright.config.ts',
    ],
  },
];

export default eslintConfig;
