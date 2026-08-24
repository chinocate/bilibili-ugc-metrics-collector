"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
require("../core.js");
const integrations = require("../integrations.js");

test("deduplicates records by BV and preserves known values on update", () => {
  const records = integrations.deduplicateByBvid([
    {
      bvid: "BV1xx411c7mD",
      title: "旧标题",
      authorFollowers: 100,
      likeCount: 8
    },
    {
      bvid: "BV1xx411c7mD",
      title: "新标题",
      authorFollowers: null,
      likeCount: 0
    }
  ]);
  assert.equal(records.length, 1);
  assert.equal(records[0].title, "新标题");
  assert.equal(records[0].authorFollowers, 100);
  assert.equal(records[0].likeCount, 0);
});

test("maps only present values into Feishu Bitable fields", () => {
  const fields = integrations.buildFeishuFields({
    bvid: "BV1xx411c7mD",
    title: "视频",
    authorFollowers: null,
    viewCount: 0
  });
  assert.deepEqual(fields, {
    "标题": "视频",
    "BV号": "BV1xx411c7mD",
    "播放量": 0
  });
});

test("reserved Feishu adapter requires an injected transport", async () => {
  const adapter = integrations.createFeishuBitableAdapter({
    appToken: "placeholder",
    tableId: "placeholder"
  });
  await assert.rejects(
    adapter.findByBvid("BV1xx411c7mD"),
    /尚未配置飞书多维表格传输层/
  );
});
