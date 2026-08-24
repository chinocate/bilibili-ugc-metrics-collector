"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const syncClient = require("../sync-client.js");

function jsonResponse(payload, options) {
  const config = options || {};
  return {
    ok: config.ok !== false,
    status: config.status || 200,
    async json() {
      return payload;
    }
  };
}

test("calls the local service for connection tests and record sync", async () => {
  const calls = [];
  const client = syncClient.createClient({
    baseUrl: "http://127.0.0.1:9999/",
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      if (url.endsWith("/api/feishu/test")) {
        return jsonResponse({ ok: true, fieldCount: 13 });
      }
      return jsonResponse({
        ok: true,
        results: [{ ok: true, bvid: "BV1xx411c7mD", action: "created" }]
      });
    }
  });

  assert.equal((await client.testConnection()).fieldCount, 13);
  const result = await client.syncRecords([{ bvid: "BV1xx411c7mD" }]);
  assert.equal(result.results[0].action, "created");
  assert.equal(calls[0].url, "http://127.0.0.1:9999/api/feishu/test");
  assert.equal(JSON.parse(calls[1].options.body).records[0].bvid, "BV1xx411c7mD");
});

test("turns local connection failures into a clear message", async () => {
  const client = syncClient.createClient({
    fetchImpl: async () => {
      throw new TypeError("Failed to fetch");
    }
  });
  await assert.rejects(
    client.testConnection(),
    /无法连接本地同步服务/
  );
});

test("rejects empty sync batches before calling the service", async () => {
  const client = syncClient.createClient({
    fetchImpl: async () => jsonResponse({ ok: true })
  });
  await assert.rejects(client.syncRecords([]), /没有可同步的记录/);
});

test("scales the sync timeout for larger batches", () => {
  assert.equal(syncClient.syncTimeoutMs(1, 15000), 30000);
  assert.equal(syncClient.syncTimeoutMs(30, 15000), 150000);
  assert.equal(syncClient.syncTimeoutMs(1000, 15000), 600000);
});
