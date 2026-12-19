import baseConfig from '../../packages/config/eslint/base.mjs';

export default [
  ...baseConfig,
  {
    ignores: ['dist/**', 'coverage/**', 'src/generated/**'],
  },
  {
    files: ['src/**/*.ts', 'test/**/*.ts'],
    languageOptions: {
      globals: {
        process: 'readonly',
      },
    },
  },
];
