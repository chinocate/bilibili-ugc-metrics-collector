(function initBilibiliDataSources(root, factory) {
  "use strict";
  const api = factory(root.BiliMetricsCore);
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.BiliMetricsDataSources = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function createDataSources(core) {
  "use strict";

  if (!core && typeof require === "function") {
    core = require("./core.js");
  }

  function assertApiSuccess(payload, label) {
    if (!payload || payload.code !== 0 || !payload.data) {
      const apiMessage = payload && payload.message ? `：${payload.message}` : "";
      throw new Error(`${label}接口暂不可用${apiMessage}`);
    }
    return payload.data;
  }

  async function requestJson(fetchImpl, url, timeoutMs) {
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timer = controller
      ? setTimeout(() => controller.abort(), timeoutMs || 7000)
      : null;
    try {
      const response = await fetchImpl(url, {
        method: "GET",
        credentials: "omit",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        signal: controller ? controller.signal : undefined
      });
      if (!response || !response.ok) {
        throw new Error(`HTTP ${response ? response.status : "unknown"}`);
      }
      return await response.json();
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }

  async function fetchVideoRecord(fetchImpl, bvid) {
    const parsedBvid = core.parseBvid(bvid);
    if (!parsedBvid) {
      throw new Error("无法识别 BV 号");
    }
    const url = `https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(parsedBvid)}`;
    const payload = await requestJson(fetchImpl, url, 7000);
    assertApiSuccess(payload, "视频数据");
    return core.mapViewApiPayload(payload);
  }

  async function fetchAuthorFollowers(fetchImpl, authorMid) {
    if (!core.isPresent(authorMid)) {
      return null;
    }
    const mid = encodeURIComponent(String(authorMid));
    const attempts = [
      {
        url: `https://api.bilibili.com/x/relation/stat?vmid=${mid}`,
        pick: (data) => data.follower
      },
      {
        url: `https://api.bilibili.com/x/web-interface/card?mid=${mid}`,
        pick: (data) => core.firstPresent(data.follower, data.card && data.card.fans)
      }
    ];

    let lastError = null;
    for (const attempt of attempts) {
      try {
        const payload = await requestJson(fetchImpl, attempt.url, 7000);
        const data = assertApiSuccess(payload, "作者数据");
        const followers = core.parseCount(attempt.pick(data));
        if (followers !== null) {
          return followers;
        }
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError || new Error("作者粉丝量暂不可用");
  }

  async function collectApiRecord(fetchImpl, bvid) {
    const record = await fetchVideoRecord(fetchImpl, bvid);
    const warnings = [];
    if (core.isPresent(record.authorMid)) {
      try {
        record.authorFollowers = await fetchAuthorFollowers(fetchImpl, record.authorMid);
      } catch (_error) {
        record.authorFollowers = null;
        warnings.push("作者粉丝量接口暂不可用");
      }
    } else {
      warnings.push("视频接口未返回作者标识");
    }
    return { record, warnings };
  }

  return Object.freeze({
    assertApiSuccess,
    requestJson,
    fetchVideoRecord,
    fetchAuthorFollowers,
    collectApiRecord
  });
});
