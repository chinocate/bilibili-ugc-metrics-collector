(function initFloatPreference(root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.BilibiliFloatPreference = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function createFloatPreference() {
  "use strict";

  const STORAGE_KEY = "bilibiliVideoFloatEnabledV1";

  function getStorage(chromeObject) {
    const chromeApi = chromeObject || globalThis.chrome;
    if (!chromeApi || !chromeApi.storage || !chromeApi.storage.local) {
      throw new Error("当前环境不支持Chrome本地设置");
    }
    return chromeApi;
  }

  function invoke(chromeApi, method, argument) {
    return new Promise((resolve, reject) => {
      chromeApi.storage.local[method](argument, (result) => {
        const error = chromeApi.runtime && chromeApi.runtime.lastError;
        if (error) {
          reject(new Error(error.message || "Chrome本地设置操作失败"));
          return;
        }
        resolve(result);
      });
    });
  }

  async function getEnabled(chromeObject) {
    const chromeApi = getStorage(chromeObject);
    const stored = await invoke(chromeApi, "get", STORAGE_KEY);
    return !stored || stored[STORAGE_KEY] !== false;
  }

  async function setEnabled(chromeObject, enabled) {
    const chromeApi = getStorage(chromeObject);
    const nextValue = enabled !== false;
    await invoke(chromeApi, "set", { [STORAGE_KEY]: nextValue });
    return nextValue;
  }

  return Object.freeze({
    STORAGE_KEY,
    getEnabled,
    setEnabled
  });
});
