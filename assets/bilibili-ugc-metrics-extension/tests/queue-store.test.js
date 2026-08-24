"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
require("../core.js");
require("../integrations.js");
const queueStore = require("../queue-store.js");

function createMemoryAdapter(initial) {
  const state = { ...(initial || {}) };
  return {
    async get(key) {
      return { [key]: state[key] };
    },
    async set(values) {
      Object.assign(state, values);
    },
    state
  };
}

test("wraps callback-style Chrome local storage", async () => {
  const state = {};
  const fakeChrome = {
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
    }
  };
  const adapter = queueStore.createChromeStorageAdapter(fakeChrome);
  await adapter.set({ example: [1, 2, 3] });
  assert.deepEqual(await adapter.get("example"), { example: [1, 2, 3] });
});

test("adds a normalized record to the persistent queue", async () => {
  const adapter = createMemoryAdapter();
  const result = await queueStore.upsertRecord(adapter, {
    bvid: "BV1xx411c7mD",
    title: "队列测试",
    authorName: "作者",
    viewCount: "1.2万",
    likeCount: 0,
    collectedAt: "2026-08-03 10:00:00"
  }, { now: "2026-08-03T02:00:00.000Z" });

  assert.equal(result.action, "created");
  assert.equal(result.count, 1);
  assert.equal(result.item.record.viewCount, 12000);
  assert.equal(result.item.record.likeCount, 0);
  assert.equal(result.item.syncStatus, "pending");
  assert.equal(result.item.qualityStatus, "partial");

  const loaded = await queueStore.loadQueue(adapter);
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].bvid, "BV1xx411c7mD");
});

test("updates duplicate BV records without overwriting known values with missing values", async () => {
  const adapter = createMemoryAdapter();
  await queueStore.upsertRecord(adapter, {
    bvid: "BV1xx411c7mD",
    title: "旧标题",
    authorFollowers: 123,
    likeCount: 8,
    collectedAt: "2026-08-03 10:00:00"
  }, { now: "2026-08-03T02:00:00.000Z" });

  const result = await queueStore.upsertRecord(adapter, {
    bvid: "BV1xx411c7mD",
    title: "新标题",
    authorFollowers: null,
    likeCount: 0,
    collectedAt: "2026-08-03 11:00:00"
  }, { now: "2026-08-03T03:00:00.000Z" });

  assert.equal(result.action, "updated");
  assert.equal(result.count, 1);
  assert.equal(result.item.record.title, "新标题");
  assert.equal(result.item.record.authorFollowers, 123);
  assert.equal(result.item.record.likeCount, 0);
  assert.equal(result.item.record.collectedAt, "2026-08-03 11:00:00");
  assert.equal(result.item.revision, 2);
});

test("removes and clears queue records by BV ID", async () => {
  const adapter = createMemoryAdapter();
  await queueStore.upsertRecord(adapter, {
    bvid: "BV1xx411c7mD",
    title: "视频一"
  });
  await queueStore.upsertRecord(adapter, {
    bvid: "BV17x411w7KC",
    title: "视频二"
  });

  assert.equal(await queueStore.getQueueCount(adapter), 2);
  assert.equal(await queueStore.removeByBvid(adapter, "BV1xx411c7mD"), true);
  assert.equal(await queueStore.getQueueCount(adapter), 1);
  await queueStore.clearQueue(adapter);
  assert.equal(await queueStore.getQueueCount(adapter), 0);
});

test("exports stable CSV columns while leaving missing values blank", () => {
  const csv = queueStore.recordsToCsv([{
    title: "含,逗号的标题",
    standardUrl: "https://www.bilibili.com/video/BV1xx411c7mD",
    bvid: "BV1xx411c7mD",
    publishedDate: null,
    viewCount: 0,
    collectedAt: "2026-08-03 10:00:00"
  }]);
  assert.ok(csv.startsWith("\uFEFF标题,标准链接,BV号"));
  assert.match(csv, /"含,逗号的标题"/);
  assert.match(csv, /,0,/);
  assert.doesNotMatch(csv, /null/);
});

test("stores successful and failed Feishu sync results separately from data quality", async () => {
  const adapter = createMemoryAdapter();
  await queueStore.upsertRecord(adapter, {
    bvid: "BV1xx411c7mD",
    title: "同步测试",
    collectedAt: "2026-08-03 10:00:00"
  });

  const synced = await queueStore.markSyncResult(adapter, "BV1xx411c7mD", {
    ok: true,
    action: "created",
    recordId: "rec123"
  }, { now: "2026-08-03 11:00:00" });
  assert.equal(synced.syncStatus, "synced");
  assert.equal(synced.feishuRecordId, "rec123");
  assert.equal(synced.lastSyncAction, "created");
  assert.equal(synced.lastSyncedAt, "2026-08-03 11:00:00");
  assert.equal(synced.qualityStatus, "partial");

  const failed = await queueStore.markSyncResult(adapter, "BV1xx411c7mD", {
    ok: false,
    error: "权限不足"
  }, { now: "2026-08-03 12:00:00" });
  assert.equal(failed.syncStatus, "failed");
  assert.equal(failed.syncError, "权限不足");
  assert.equal(failed.feishuRecordId, "rec123");
  assert.equal(failed.lastSyncedAt, "2026-08-03 11:00:00");
});
