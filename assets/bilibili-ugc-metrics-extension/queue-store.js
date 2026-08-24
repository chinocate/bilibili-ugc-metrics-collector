(function initBilibiliQueueStore(root, factory) {
  "use strict";
  const api = factory(root.BiliMetricsCore, root.BiliMetricsIntegrations);
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.BilibiliQueueStore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function createQueueStore(core, integrations) {
  "use strict";

  if (!core && typeof require === "function") {
    core = require("./core.js");
  }
  if (!integrations && typeof require === "function") {
    integrations = require("./integrations.js");
  }

  const QUEUE_KEY = "bilibiliMetricsQueueV1";
  const QUEUE_SCHEMA_VERSION = 2;

  function createChromeStorageAdapter(chromeObject) {
    const chromeApi = chromeObject || globalThis.chrome;
    if (!chromeApi || !chromeApi.storage || !chromeApi.storage.local) {
      throw new Error("当前环境不支持Chrome本地存储");
    }

    function invoke(method, argument) {
      return new Promise((resolve, reject) => {
        chromeApi.storage.local[method](argument, (result) => {
          const error = chromeApi.runtime && chromeApi.runtime.lastError;
          if (error) {
            reject(new Error(error.message || "Chrome本地存储操作失败"));
            return;
          }
          resolve(result);
        });
      });
    }

    return Object.freeze({
      get(key) {
        return invoke("get", key);
      },
      set(value) {
        return invoke("set", value);
      }
    });
  }

  function resolveNow(options) {
    const supplied = options && options.now;
    const value = typeof supplied === "function" ? supplied() : supplied;
    return core.formatShanghaiTimestamp(value || new Date());
  }

  function sanitizeQueueItem(item) {
    if (!item || typeof item !== "object" || !item.record) {
      return null;
    }
    const bvid = core.parseBvid(item.bvid || item.record.bvid);
    if (!bvid) {
      return null;
    }
    const record = core.normalizeRecord(item.record, {
      collectedAt: item.record.collectedAt || item.updatedAt || new Date()
    });
    const missingFields = core.getMissingFields(record);
    return {
      schemaVersion: QUEUE_SCHEMA_VERSION,
      bvid,
      record,
      syncStatus: ["pending", "synced", "failed"].includes(item.syncStatus)
        ? item.syncStatus
        : "pending",
      qualityStatus: missingFields.length ? "partial" : "complete",
      missingFields,
      createdAt: item.createdAt || record.collectedAt,
      updatedAt: item.updatedAt || record.collectedAt,
      revision: Number.isInteger(item.revision) && item.revision > 0 ? item.revision : 1,
      syncError: core.normalizeText(item.syncError),
      feishuRecordId: core.normalizeText(item.feishuRecordId),
      lastSyncedAt: core.normalizeText(item.lastSyncedAt),
      lastSyncAction: ["created", "updated"].includes(item.lastSyncAction)
        ? item.lastSyncAction
        : null
    };
  }

  async function loadQueue(adapter) {
    const stored = await adapter.get(QUEUE_KEY);
    const raw = stored && Array.isArray(stored[QUEUE_KEY]) ? stored[QUEUE_KEY] : [];
    return raw.map(sanitizeQueueItem).filter(Boolean);
  }

  async function saveQueue(adapter, queue) {
    const sanitized = (queue || []).map(sanitizeQueueItem).filter(Boolean);
    await adapter.set({ [QUEUE_KEY]: sanitized });
    return sanitized;
  }

  async function findByBvid(adapter, bvid) {
    const key = core.parseBvid(bvid);
    if (!key) {
      return null;
    }
    const queue = await loadQueue(adapter);
    return queue.find((item) => item.bvid === key) || null;
  }

  async function upsertRecord(adapter, incomingRecord, options) {
    const now = resolveNow(options);
    const normalized = core.normalizeRecord(incomingRecord, {
      collectedAt: core.firstPresent(incomingRecord && incomingRecord.collectedAt, now)
    });
    if (!normalized.bvid) {
      throw new Error("缺少有效BV号，无法加入队列");
    }

    const queue = await loadQueue(adapter);
    const index = queue.findIndex((item) => item.bvid === normalized.bvid);
    const previous = index >= 0 ? queue[index] : null;
    const mergedRecord = previous
      ? integrations.mergeExistingRecord(previous.record, normalized)
      : normalized;
    mergedRecord.collectedAt = normalized.collectedAt || now;
    const missingFields = core.getMissingFields(mergedRecord);
    const item = {
      schemaVersion: QUEUE_SCHEMA_VERSION,
      bvid: normalized.bvid,
      record: mergedRecord,
      syncStatus: "pending",
      qualityStatus: missingFields.length ? "partial" : "complete",
      missingFields,
      createdAt: previous ? previous.createdAt : now,
      updatedAt: now,
      revision: previous ? previous.revision + 1 : 1,
      syncError: null,
      feishuRecordId: previous ? previous.feishuRecordId : null,
      lastSyncedAt: previous ? previous.lastSyncedAt : null,
      lastSyncAction: previous ? previous.lastSyncAction : null
    };

    if (index >= 0) {
      queue[index] = item;
    } else {
      queue.push(item);
    }
    await saveQueue(adapter, queue);
    return {
      action: previous ? "updated" : "created",
      item,
      count: queue.length
    };
  }

  async function removeByBvid(adapter, bvid) {
    const key = core.parseBvid(bvid);
    const queue = await loadQueue(adapter);
    const remaining = queue.filter((item) => item.bvid !== key);
    await saveQueue(adapter, remaining);
    return queue.length !== remaining.length;
  }

  async function clearQueue(adapter) {
    await adapter.set({ [QUEUE_KEY]: [] });
  }

  async function getQueueCount(adapter) {
    const queue = await loadQueue(adapter);
    return queue.length;
  }

  async function markSyncResult(adapter, bvid, result, options) {
    const key = core.parseBvid(bvid);
    if (!key) {
      throw new Error("缺少有效BV号，无法保存同步结果");
    }
    const queue = await loadQueue(adapter);
    const index = queue.findIndex((item) => item.bvid === key);
    if (index < 0) {
      throw new Error(`本地队列中不存在 ${key}`);
    }

    const outcome = result || {};
    const succeeded = outcome.ok !== false
      && ["created", "updated"].includes(outcome.action);
    const now = resolveNow(options);
    queue[index] = sanitizeQueueItem({
      ...queue[index],
      syncStatus: succeeded ? "synced" : "failed",
      syncError: succeeded
        ? null
        : core.normalizeText(outcome.error || outcome.message || "同步失败"),
      feishuRecordId: core.firstPresent(
        outcome.recordId,
        queue[index].feishuRecordId
      ),
      lastSyncedAt: succeeded ? now : queue[index].lastSyncedAt,
      lastSyncAction: succeeded ? outcome.action : queue[index].lastSyncAction
    });
    await saveQueue(adapter, queue);
    return queue[index];
  }

  function queueToRecords(queue) {
    return (queue || []).map((item) => item.record).filter(Boolean);
  }

  function escapeCsvValue(value) {
    if (!core.isPresent(value)) {
      return "";
    }
    const text = String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }

  function recordsToCsv(records) {
    const keys = Object.keys(core.FIELD_LABELS);
    const header = keys.map((key) => escapeCsvValue(core.FIELD_LABELS[key])).join(",");
    const rows = (records || []).map((record) => keys
      .map((key) => escapeCsvValue(record && record[key]))
      .join(","));
    return `\uFEFF${[header, ...rows].join("\r\n")}`;
  }

  return Object.freeze({
    QUEUE_KEY,
    QUEUE_SCHEMA_VERSION,
    createChromeStorageAdapter,
    loadQueue,
    saveQueue,
    findByBvid,
    upsertRecord,
    removeByBvid,
    clearQueue,
    getQueueCount,
    markSyncResult,
    queueToRecords,
    recordsToCsv
  });
});
