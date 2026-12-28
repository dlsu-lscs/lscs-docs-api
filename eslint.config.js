import tseslint from 'typescript-eslint';

export default tseslint.config({ ignores: ['**/node_modules/'] }, tseslint.configs.strict, {
  languageOptions: { parserOptions: { projectService: true } },
  files: ['**/*.ts', '**/*.tsx'],
  rules: {
    '@typescript-eslint/no-floating-promises': 'error',
    '@typescript-eslint/no-misused-promises': [
      'error',
      { checksVoidReturn: { attributes: false } },
    ],
  },
});
