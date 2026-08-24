"use strict";

importScripts(
  "core.js",
  "data-sources.js",
  "integrations.js",
  "queue-store.js",
  "floating-collector.js"
);

const storageAdapter = globalThis.BilibiliQueueStore.createChromeStorageAdapter(chrome);

function sendFailure(sendResponse, error) {
  sendResponse({
    ok: false,
    error: globalThis.BilibiliFloatingCollector.humanizeError(error)
  });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.type !== "collect-video-to-queue") {
    return false;
  }

  const senderUrl = sender && sender.tab ? sender.tab.url : null;
  const pageUrl = message.pageUrl || senderUrl;
  if (!globalThis.BiliMetricsCore.isBilibiliVideoUrl(pageUrl)) {
    sendFailure(sendResponse, new Error("当前页面不是B站视频详情页"));
    return false;
  }

  globalThis.BilibiliFloatingCollector.collectAndQueue({
    pageUrl,
    domRecord: message.domRecord,
    fetchImpl: fetch.bind(globalThis),
    storageAdapter
  }).then(sendResponse).catch((error) => sendFailure(sendResponse, error));
  return true;
});
