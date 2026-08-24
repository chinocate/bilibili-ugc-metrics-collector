(function initFloatingCollector(root, factory) {
  "use strict";
  const api = factory(
    root.BiliMetricsCore,
    root.BiliMetricsDataSources,
    root.BilibiliQueueStore
  );
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.BilibiliFloatingCollector = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function createFloatingCollector(
  core,
  dataSources,
  queueStore
) {
  "use strict";

  if (!core && typeof require === "function") {
    core = require("./core.js");
  }
  if (!dataSources && typeof require === "function") {
    dataSources = require("./data-sources.js");
  }
  if (!queueStore && typeof require === "function") {
    queueStore = require("./queue-store.js");
  }

  function humanizeError(error) {
    if (error && error.name === "AbortError") {
      return "请求超时";
    }
    return error && error.message ? error.message : "未知错误";
  }

  async function collectAndQueue(options) {
    const input = options || {};
    const pageUrl = input.pageUrl;
    if (!core.isBilibiliVideoUrl(pageUrl)) {
      throw new Error("当前页面不是B站视频详情页");
    }
    if (typeof input.fetchImpl !== "function") {
      throw new Error("缺少公开数据请求能力");
    }
    if (!input.storageAdapter) {
      throw new Error("缺少本地队列存储能力");
    }

    const domRecord = input.domRecord && typeof input.domRecord === "object"
      ? input.domRecord
      : {};
    const bvid = core.parseBvid(core.firstPresent(
      pageUrl,
      domRecord.bvid,
      domRecord.standardUrl
    ));
    if (!bvid) {
      throw new Error("未识别到有效BV号");
    }

    const warnings = [];
    let apiRecord = {};
    let usedApi = false;
    try {
      const apiResult = await dataSources.collectApiRecord(input.fetchImpl, bvid);
      apiRecord = apiResult.record;
      warnings.push(...apiResult.warnings);
      usedApi = true;
    } catch (error) {
      warnings.push(`公开 API 不可用（${humanizeError(error)}），已使用页面回退`);
    }

    const merged = core.mergeSources(
      { ...apiRecord, bvid: core.firstPresent(apiRecord.bvid, bvid) },
      domRecord
    );
    const record = core.normalizeRecord(merged);
    if (!record.bvid || !record.title) {
      throw new Error("无法从当前页面形成有效记录，请刷新视频页后重试");
    }

    const result = await queueStore.upsertRecord(input.storageAdapter, record);
    return {
      ok: true,
      action: result.action,
      count: result.count,
      bvid: result.item.bvid,
      title: result.item.record.title,
      missingFields: result.item.missingFields,
      warnings,
      usedApi
    };
  }

  return Object.freeze({
    humanizeError,
    collectAndQueue
  });
});
