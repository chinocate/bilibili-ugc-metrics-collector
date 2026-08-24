(function initFeishuSyncClient(root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.FeishuSyncClient = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function createSyncClient() {
  "use strict";

  const DEFAULT_BASE_URL = "http://127.0.0.1:8765";
  const DEFAULT_TIMEOUT_MS = 15000;
  const MIN_SYNC_TIMEOUT_MS = 30000;
  const SYNC_TIMEOUT_PER_RECORD_MS = 5000;
  const MAX_SYNC_TIMEOUT_MS = 600000;

  function syncTimeoutMs(recordCount, fallbackTimeoutMs) {
    const count = Math.max(1, Number(recordCount) || 1);
    const fallback = Number(fallbackTimeoutMs) || DEFAULT_TIMEOUT_MS;
    return Math.min(
      MAX_SYNC_TIMEOUT_MS,
      Math.max(MIN_SYNC_TIMEOUT_MS, fallback, count * SYNC_TIMEOUT_PER_RECORD_MS)
    );
  }

  function normalizeBaseUrl(value) {
    return String(value || DEFAULT_BASE_URL).replace(/\/+$/, "");
  }

  async function requestJson(fetchImpl, path, options) {
    const config = options || {};
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), config.timeoutMs || DEFAULT_TIMEOUT_MS);
    try {
      const response = await fetchImpl(`${normalizeBaseUrl(config.baseUrl)}${path}`, {
        method: config.method || "GET",
        headers: {
          Accept: "application/json",
          ...(config.body ? { "Content-Type": "application/json" } : {})
        },
        body: config.body ? JSON.stringify(config.body) : undefined,
        signal: controller.signal
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.ok === false) {
        throw new Error(payload.error || payload.message || `同步服务返回 HTTP ${response.status}`);
      }
      return payload;
    } catch (error) {
      if (error && error.name === "AbortError") {
        throw new Error("本地同步服务响应超时");
      }
      if (error instanceof TypeError) {
        throw new Error("无法连接本地同步服务，请先启动飞书同步服务");
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  function createClient(options) {
    const config = options || {};
    const fetchImpl = config.fetchImpl || globalThis.fetch.bind(globalThis);
    const shared = {
      baseUrl: config.baseUrl || DEFAULT_BASE_URL,
      timeoutMs: config.timeoutMs || DEFAULT_TIMEOUT_MS
    };
    return Object.freeze({
      health() {
        return requestJson(fetchImpl, "/health", shared);
      },
      testConnection() {
        return requestJson(fetchImpl, "/api/feishu/test", {
          ...shared,
          method: "POST",
          body: {}
        });
      },
      syncRecords(records) {
        const normalized = Array.isArray(records) ? records : [];
        if (!normalized.length) {
          return Promise.reject(new Error("没有可同步的记录"));
        }
        return requestJson(fetchImpl, "/api/feishu/sync", {
          ...shared,
          timeoutMs: syncTimeoutMs(normalized.length, shared.timeoutMs),
          method: "POST",
          body: { records: normalized }
        });
      }
    });
  }

  return Object.freeze({
    DEFAULT_BASE_URL,
    DEFAULT_TIMEOUT_MS,
    MIN_SYNC_TIMEOUT_MS,
    MAX_SYNC_TIMEOUT_MS,
    syncTimeoutMs,
    normalizeBaseUrl,
    requestJson,
    createClient
  });
});
