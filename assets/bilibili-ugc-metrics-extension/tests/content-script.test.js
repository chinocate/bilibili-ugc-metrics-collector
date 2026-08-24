"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const collector = require("../content-script.js");

test("safely parses an assigned JSON object without evaluating script code", () => {
  const script = [
    "window.__INITIAL_STATE__ = ",
    JSON.stringify({
      videoData: {
        title: "含有 } 和转义 \\\" 的标题",
        bvid: "BV1xx411c7mD",
        stat: { view: 88 }
      }
    }),
    ";window.shouldNotRun = true;"
  ].join("");
  const state = collector.extractAssignedObject(script, "__INITIAL_STATE__");
  assert.equal(state.videoData.bvid, "BV1xx411c7mD");
  assert.equal(state.videoData.stat.view, 88);
});

test("maps initial page state to the common fallback record", () => {
  const record = collector.recordFromInitialState({
    videoData: {
      title: "页面状态视频",
      bvid: "BV1xx411c7mD",
      pubdate: 1704067200,
      owner: { name: "页面作者" },
      stat: { view: 20, like: 2, coin: 1, favorite: 3, reply: 4, share: 5 }
    },
    upData: { fans: "1.5万" }
  });
  assert.equal(record.title, "页面状态视频");
  assert.equal(record.authorFollowers, "1.5万");
  assert.equal(record.commentCount, 4);
});

test("does not execute or accept malformed initial state", () => {
  globalThis.__collectorSideEffect = false;
  const state = collector.extractAssignedObject(
    "window.__INITIAL_STATE__={bad:true};globalThis.__collectorSideEffect=true;",
    "__INITIAL_STATE__"
  );
  assert.equal(state, null);
  assert.equal(globalThis.__collectorSideEffect, false);
  delete globalThis.__collectorSideEffect;
});
