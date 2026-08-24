"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const preference = require("../float-preference.js");

function createChrome(initial) {
  const state = { ...(initial || {}) };
  return {
    runtime: { lastError: null },
    storage: {
      local: {
        get(key, callback) {
          callback({ [key]: state[key] });
        },
        set(values, callback) {
          Object.assign(state, values);
          callback();
        }
      }
    },
    state
  };
}

test("shows the video float by default", async () => {
  assert.equal(await preference.getEnabled(createChrome()), true);
});

test("persists disabling and re-enabling the video float", async () => {
  const chromeObject = createChrome();
  assert.equal(await preference.setEnabled(chromeObject, false), false);
  assert.equal(await preference.getEnabled(chromeObject), false);
  assert.equal(chromeObject.state[preference.STORAGE_KEY], false);

  assert.equal(await preference.setEnabled(chromeObject, true), true);
  assert.equal(await preference.getEnabled(chromeObject), true);
});
