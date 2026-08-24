"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
require("../core.js");
require("../data-sources.js");
require("../integrations.js");
require("../queue-store.js");
const collector = require("../floating-collector.js");

function createMemoryAdapter() {
  const state = {};
  return {
    async get(key) {
      return { [key]: state[key] };
    },
    async set(values) {
      Object.assign(state, values);
    }
  };
}

function apiFetch(title, viewCount) {
  return async (url) => {
    if (url.includes("/view?")) {
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            code: 0,
            data: {
              bvid: "BV1xx411c7mD",
              title,
              pubdate: 1704067200,
              owner: { mid: 7, name: "作者" },
              stat: { view: viewCount, like: 9, coin: 8, favorite: 7, reply: 6, share: 5 }
            }
          };
        }
      };
    }
    return {
      ok: true,
      status: 200,
      async json() {
        return { code: 0, data: { follower: 12345 } };
      }
    };
  };
}

test("one floating-button action collects and adds a video to the queue", async () => {
  const adapter = createMemoryAdapter();
  const result = await collector.collectAndQueue({
    pageUrl: "https://www.bilibili.com/video/BV1xx411c7mD?spm_id_from=test",
    domRecord: { title: "页面标题" },
    fetchImpl: apiFetch("API 标题", 12000),
    storageAdapter: adapter
  });

  assert.equal(result.ok, true);
  assert.equal(result.action, "created");
  assert.equal(result.count, 1);
  assert.equal(result.title, "API 标题");
  assert.equal(result.bvid, "BV1xx411c7mD");
  assert.equal(result.usedApi, true);
});

test("collecting the same BV updates it without increasing queue count", async () => {
  const adapter = createMemoryAdapter();
  const input = {
    pageUrl: "https://www.bilibili.com/video/BV1xx411c7mD",
    domRecord: {},
    storageAdapter: adapter
  };
  await collector.collectAndQueue({ ...input, fetchImpl: apiFetch("第一次", 10) });
  const result = await collector.collectAndQueue({ ...input, fetchImpl: apiFetch("第二次", 20) });

  assert.equal(result.action, "updated");
  assert.equal(result.count, 1);
  assert.equal(result.title, "第二次");
});

test("uses page data when the public API is unavailable", async () => {
  const adapter = createMemoryAdapter();
  const result = await collector.collectAndQueue({
    pageUrl: "https://www.bilibili.com/video/BV1xx411c7mD",
    domRecord: { title: "页面回退标题", viewCount: "1.2万" },
    fetchImpl: async () => {
      throw new Error("network down");
    },
    storageAdapter: adapter
  });

  assert.equal(result.action, "created");
  assert.equal(result.title, "页面回退标题");
  assert.equal(result.usedApi, false);
  assert.match(result.warnings[0], /页面回退/);
});

test("rejects a non-video page before writing to storage", async () => {
  await assert.rejects(
    collector.collectAndQueue({
      pageUrl: "https://search.bilibili.com/all?keyword=test",
      domRecord: {},
      fetchImpl: apiFetch("无效", 0),
      storageAdapter: createMemoryAdapter()
    }),
    /不是B站视频详情页/
  );
});
