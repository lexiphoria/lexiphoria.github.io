import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadBrowserScripts } from './harness.mjs';

test('core.js loads and exposes store', () => {
  const { IT } = loadBrowserScripts(['js/core.js']);
  assert.equal(typeof IT.core.store.save, 'function');
  assert.equal(IT.core.canListen, false);
});
