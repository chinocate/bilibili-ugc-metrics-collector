(function initBilibiliIntegrations(root, factory) {
  "use strict";
  const api = factory(root.BiliMetricsCore);
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.BiliMetricsIntegrations = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function createIntegrations(core) {
  "use strict";

  if (!core && typeof require === "function") {
    core = require("./core.js");
  }

  const DEFAULT_FEISHU_FIELD_MAP = Object.freeze({
    title: "标题",
    standardUrl: "标准链接",
    bvid: "BV号",
    publishedDate: "发布日期",
    authorName: "作者昵称",
    authorFollowers: "作者粉丝量",
    viewCount: "播放量",
    likeCount: "点赞数",
    coinCount: "投币数",
    favoriteCount: "收藏数",
    commentCount: "评论数",
    shareCount: "分享数",
    collectedAt: "采集时间"
  });

  function buildBvidKey(record) {
    return core.parseBvid(record && record.bvid);
  }

  function mergeExistingRecord(existing, incoming) {
    const existingKey = buildBvidKey(existing);
    const incomingKey = buildBvidKey(incoming);
    if (existingKey && incomingKey && existingKey !== incomingKey) {
      throw new Error("不能合并不同 BV 号的记录");
    }
    const result = { ...(existing || {}) };
    for (const [key, value] of Object.entries(incoming || {})) {
      if (core.isPresent(value)) {
        result[key] = value;
      }
    }
    return result;
  }

  function deduplicateByBvid(records) {
    const byBvid = new Map();
    const withoutBvid = [];
    for (const record of records || []) {
      const key = buildBvidKey(record);
      if (!key) {
        withoutBvid.push(record);
        continue;
      }
      const previous = byBvid.get(key);
      byBvid.set(key, previous ? mergeExistingRecord(previous, record) : { ...record });
    }
    return [...byBvid.values(), ...withoutBvid];
  }

  function buildFeishuFields(record, fieldMap) {
    const mapping = fieldMap || DEFAULT_FEISHU_FIELD_MAP;
    const fields = {};
    for (const [recordKey, feishuField] of Object.entries(mapping)) {
      const value = record ? record[recordKey] : null;
      if (core.isPresent(value)) {
        fields[feishuField] = value;
      }
    }
    return fields;
  }

  function createFeishuBitableAdapter(options) {
    const config = options || {};
    const transport = config.transport;
    async function invoke(operation, payload) {
      if (typeof transport !== "function") {
        throw new Error("尚未配置飞书多维表格传输层");
      }
      return transport(operation, payload);
    }
    return Object.freeze({
      findByBvid(bvid) {
        return invoke("findByBvid", {
          appToken: config.appToken,
          tableId: config.tableId,
          bvid: core.parseBvid(bvid)
        });
      },
      create(record) {
        return invoke("create", {
          appToken: config.appToken,
          tableId: config.tableId,
          fields: buildFeishuFields(record, config.fieldMap)
        });
      },
      update(recordId, existing, incoming) {
        const merged = mergeExistingRecord(existing, incoming);
        return invoke("update", {
          appToken: config.appToken,
          tableId: config.tableId,
          recordId,
          fields: buildFeishuFields(merged, config.fieldMap)
        });
      }
    });
  }

  return Object.freeze({
    DEFAULT_FEISHU_FIELD_MAP,
    buildBvidKey,
    mergeExistingRecord,
    deduplicateByBvid,
    buildFeishuFields,
    createFeishuBitableAdapter
  });
});
