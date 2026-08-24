"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const extensionRoot = path.resolve(__dirname, "..");
const manifest = JSON.parse(
  fs.readFileSync(path.join(extensionRoot, "manifest.json"), "utf8")
);

test("is a no-build Manifest V3 extension with scoped permissions", () => {
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions, ["activeTab", "scripting", "storage"]);
  assert.deepEqual(manifest.host_permissions, [
    "https://api.bilibili.com/*",
    "http://127.0.0.1:8765/*"
  ]);
  assert.equal(manifest.background.service_worker, "background.js");
  assert.deepEqual(manifest.content_scripts, [{
    matches: ["https://www.bilibili.com/video/*"],
    js: ["core.js", "content-script.js", "float-preference.js", "video-float.js"],
    run_at: "document_idle"
  }]);
});

test("all declared local entry points exist", () => {
  assert.ok(fs.existsSync(path.join(extensionRoot, manifest.action.default_popup)));
  const popup = fs.readFileSync(
    path.join(extensionRoot, manifest.action.default_popup),
    "utf8"
  );
  for (const script of ["core.js", "data-sources.js", "integrations.js", "queue-store.js", "float-preference.js", "popup.js"]) {
    assert.match(popup, new RegExp(`src=["']${script}["']`));
    assert.ok(fs.existsSync(path.join(extensionRoot, script)));
  }
  assert.match(popup, /id=["']float-toggle["']/);
  assert.ok(fs.existsSync(path.join(extensionRoot, "content-script.js")));
  assert.ok(fs.existsSync(path.join(extensionRoot, manifest.background.service_worker)));
  for (const entry of manifest.content_scripts) {
    for (const script of entry.js) {
      assert.ok(fs.existsSync(path.join(extensionRoot, script)));
    }
  }
  assert.ok(fs.existsSync(path.join(extensionRoot, "floating-collector.js")));
  assert.equal(manifest.options_page, "queue.html");
  for (const file of ["queue.html", "queue.css", "queue.js", "queue-store.js", "sync-client.js"]) {
    assert.ok(fs.existsSync(path.join(extensionRoot, file)));
  }
  const queuePage = fs.readFileSync(path.join(extensionRoot, "queue.html"), "utf8");
  assert.match(queuePage, /src=["']sync-client\.js["']/);
});
