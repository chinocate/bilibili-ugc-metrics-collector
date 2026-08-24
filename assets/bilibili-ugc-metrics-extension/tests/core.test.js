"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const core = require("../core.js");

test("converts Chinese count units to exact integers", () => {
  assert.equal(core.parseCount("1.2万"), 12000);
  assert.equal(core.parseCount("0.3亿"), 30000000);
  assert.equal(core.parseCount("点赞 8,765"), 8765);
  assert.equal(core.parseCount(0), 0);
});

test("formats collection time explicitly in Asia/Shanghai", () => {
  assert.equal(
    core.formatShanghaiTimestamp("2026-07-30T13:31:25.460Z"),
    "2026-07-30 21:31:25"
  );
  const record = core.normalizeRecord(
    { bvid: "BV1xx411c7mD" },
    { collectedAt: "2026-07-30T16:30:00.000Z" }
  );
  assert.equal(record.collectedAt, "2026-07-31 00:30:00");
});

test("keeps unavailable metrics null instead of fabricating zero", () => {
  for (const value of [null, undefined, "", "—", "暂无", "N/A"]) {
    assert.equal(core.parseCount(value), null);
  }
  const record = core.normalizeRecord({
    bvid: "BV1xx411c7mD",
    title: "测试视频",
    viewCount: ""
  }, { collectedAt: "2026-07-30T10:00:00.000Z" });
  assert.equal(record.viewCount, null);
  assert.equal(record.authorFollowers, null);
});

test("maps API fields and builds a canonical URL", () => {
  const raw = core.mapViewApiPayload({
    code: 0,
    data: {
      title: "一个视频",
      bvid: "BV1xx411c7mD",
      pubdate: 1704067200,
      owner: { mid: 42, name: "UP主" },
      stat: {
        view: 100,
        like: 9,
        coin: 8,
        favorite: 7,
        reply: 6,
        share: 5
      }
    }
  });
  const record = core.normalizeRecord(raw, {
    collectedAt: "2026-07-30T10:00:00.000Z"
  });
  assert.equal(record.standardUrl, "https://www.bilibili.com/video/BV1xx411c7mD");
  assert.equal(record.authorName, "UP主");
  assert.equal(record.viewCount, 100);
  assert.equal(record.commentCount, 6);
});

test("API source wins while page fallback fills only missing values", () => {
  const merged = core.mergeSources(
    { title: "API 标题", likeCount: 0, authorFollowers: null },
    { title: "页面标题", likeCount: "1.2万", authorFollowers: "2万" }
  );
  assert.equal(merged.title, "API 标题");
  assert.equal(merged.likeCount, 0);
  assert.equal(merged.authorFollowers, "2万");
});
