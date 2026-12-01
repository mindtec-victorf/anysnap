'use strict';
const jsdoc = require('eslint-plugin-jsdoc');

module.exports = [
  { ignores: ['node_modules/'] },
  {
    files: ['**/*.js'],
    languageOptions: { ecmaVersion: 2024, sourceType: 'commonjs' },
    plugins: { jsdoc },
    rules: {
      'no-inline-comments': 'error',
      'line-comment-position': ['error', { position: 'above' }],
      'no-warning-comments': ['error', { terms: ['todo', 'fixme', 'xxx', 'hack', 'workaround'], location: 'anywhere' }],
      'jsdoc/require-jsdoc': 'error',
      'jsdoc/require-param-type': 'error',
    },
  },
];
