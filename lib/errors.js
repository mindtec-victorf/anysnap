'use strict';

const EXIT = { OK: 0, ERROR: 1, USAGE: 2, MISSING_BROWSER: 3, PAGE_FAILED: 4, RESIDUAL_PII: 5 };

/**
 * Builds an Error carrying a stable `code`, a process `exit` code and extra fields for the JSON report.
 * @param {string} code
 * @param {string} message
 * @param {number} exit
 * @param {object} [extra]
 * @returns {Error & {code: string, exit: number}}
 */
function fail(code, message, exit, extra = {}) {
  return Object.assign(new Error(message), { code, exit }, extra);
}

module.exports = { EXIT, fail };
