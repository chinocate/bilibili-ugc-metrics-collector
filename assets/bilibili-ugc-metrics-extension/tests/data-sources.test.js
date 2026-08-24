"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
require("../core.js");
const sources = require("../data-sources.js");

function response(payload, status) {
  return {
    ok: !status || (status >= 200 && status < 300),
    status: status || 200,
    async json() {
      return payload;
    }
  };
}

test("collects video metrics and author followers from public APIs", async () => {
  const calls = [];
  const fakeFetch = async (url) => {
    calls.push(url);
    if (url.includes("/view?")) {
      return response({
        code: 0,
        data: {
          bvid: "BV1xx411c7mD",
          title: "API 视频",
          pubdate: 1704067200,
          owner: { mid: 7, name: "作者" },
          stat: { view: 10, like: 9, coin: 8, favorite: 7, reply: 6, share: 5 }
        }
      });
    }
    return response({ code: 0, data: { follower: 12345 } });
  };

  const result = await sources.collectApiRecord(fakeFetch, "BV1xx411c7mD");
  assert.equal(result.record.title, "API 视频");
  assert.equal(result.record.authorFollowers, 12345);
  assert.deepEqual(result.warnings, []);
  assert.equal(calls.length, 2);
});

test("keeps the video record when both follower endpoints fail", async () => {
  const fakeFetch = async (url) => {
    if (url.includes("/view?")) {
      return response({
        code: 0,
        data: {
          bvid: "BV1xx411c7mD",
          title: "仍可用的视频",
          owner: { mid: 7, name: "作者" },
          stat: {}
        }
      });
    }
    return response({ code: -1, message: "blocked", data: null });
  };

  const result = await sources.collectApiRecord(fakeFetch, "BV1xx411c7mD");
  assert.equal(result.record.title, "仍可用的视频");
  assert.equal(result.record.authorFollowers, null);
  assert.deepEqual(result.warnings, ["作者粉丝量接口暂不可用"]);
});
