/**
 * Test helper: loads the Apps Script sources into one shared global scope, the
 * way Apps Script itself does (every top-level declaration of every file is a
 * global visible to the others). Tests call functions straight off the
 * returned context. Never pushed: .claspignore only lets the real sources out.
 */
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

/** The files Apps Script runs, in the alphabetical order it loads them. */
const SOURCES = ['Code.js', 'api.js', 'auth.js', 'history.js', 'ids.js', 'importer.js', 'seed.js', 'setup.js', 'sheets.js', 'validate.js', 'writes.js']

/**
 * @param {Object=} globals extra globals (fakes for SpreadsheetApp and friends)
 * @return {Object} the shared global scope
 */
function loadGas(globals) {
  const context = vm.createContext({ ...globals })
  for (const file of SOURCES) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, file), 'utf8'), context, { filename: file })
  }
  return context
}

module.exports = { loadGas, SOURCES }
