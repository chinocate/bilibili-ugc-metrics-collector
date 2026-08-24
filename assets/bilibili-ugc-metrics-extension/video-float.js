(function mountVideoCollectorFloat() {
  "use strict";

  const HOST_ID = "bilibili-ugc-video-collector-float";
  const IDLE_LABEL = "采集";
  const floatPreference = globalThis.BilibiliFloatPreference;
  let currentBvid = null;
  let requestBvid = null;
  let state = "idle";
  let floatEnabled = true;
  let preferenceReady = false;

  if (document.getElementById(HOST_ID)) {
    return;
  }

  const host = document.createElement("div");
  host.id = HOST_ID;
  host.style.cssText = "position:fixed;right:18px;top:42%;z-index:2147483646;display:none";
  const shadow = host.attachShadow({ mode: "closed" });
  shadow.innerHTML = `
    <style>
      :host { all: initial; }
      .controls {
        display: flex;
        align-items: center;
        gap: 6px;
      }
      .collect-button {
        all: unset;
        box-sizing: border-box;
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 7px;
        min-width: 78px;
        height: 42px;
        padding: 0 13px;
        border: 1px solid rgba(0, 174, 236, .38);
        border-radius: 12px;
        background: rgba(255, 255, 255, .96);
        color: #0b5f83;
        box-shadow: 0 5px 18px rgba(0, 35, 62, .18);
        font: 600 14px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", sans-serif;
        cursor: pointer;
        user-select: none;
        transition: background .16s ease, color .16s ease, border-color .16s ease, transform .16s ease;
      }
      .collect-button:hover { transform: translateY(-1px); border-color: #00aeec; }
      .collect-button:focus-visible, .close-button:focus-visible {
        outline: 3px solid rgba(0, 174, 236, .24);
        outline-offset: 2px;
      }
      .collect-button:disabled { cursor: wait; transform: none; opacity: .82; }
      .collect-button[data-state="success"]:disabled { cursor: default; opacity: 1; }
      .mark {
        display: grid;
        place-items: center;
        width: 22px;
        height: 22px;
        border-radius: 7px;
        background: #00aeec;
        color: white;
        font-size: 13px;
        font-weight: 800;
      }
      .collect-button[data-state="success"] { border-color: #45bf7d; background: #effbf4; color: #197247; }
      .collect-button[data-state="success"] .mark { background: #28a966; }
      .collect-button[data-state="error"] { border-color: #ef8b93; background: #fff4f5; color: #b4232f; }
      .collect-button[data-state="error"] .mark { background: #d94855; }
      .collect-button[data-state="loading"] .mark { animation: pulse 1s ease-in-out infinite; }
      .close-button {
        all: unset;
        box-sizing: border-box;
        display: grid;
        place-items: center;
        width: 26px;
        height: 26px;
        border: 1px solid rgba(85, 96, 120, .24);
        border-radius: 9px;
        color: #69748a;
        background: rgba(255, 255, 255, .94);
        box-shadow: 0 3px 12px rgba(0, 35, 62, .12);
        font: 600 16px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        cursor: pointer;
        transition: color .16s ease, border-color .16s ease, background .16s ease;
      }
      .close-button:hover { color: #b42338; border-color: #ef9aa3; background: #fff5f6; }
      @keyframes pulse { 50% { opacity: .42; } }
    </style>
    <div class="controls">
      <button class="collect-button" type="button" data-state="idle" title="采集当前视频并加入本地队列">
        <span class="mark">V</span>
        <span class="label">${IDLE_LABEL}</span>
      </button>
      <button class="close-button" type="button" title="隐藏视频页浮窗，可在扩展弹窗中重新开启" aria-label="隐藏视频页采集浮窗">×</button>
    </div>
  `;
  const button = shadow.querySelector(".collect-button");
  const closeButton = shadow.querySelector(".close-button");
  const mark = shadow.querySelector(".mark");
  const label = shadow.querySelector(".label");
  (document.body || document.documentElement).appendChild(host);

  function setState(nextState, detail) {
    state = nextState;
    button.dataset.state = nextState;
    button.disabled = nextState === "loading" || nextState === "success";
    if (nextState === "loading") {
      mark.textContent = "…";
      label.textContent = "采集中";
      button.title = "正在读取公开数据并写入本地队列";
    } else if (nextState === "success") {
      mark.textContent = "✓";
      label.textContent = "已采集";
      button.title = detail || "当前视频已加入本地队列";
    } else if (nextState === "error") {
      mark.textContent = "!";
      label.textContent = "重试";
      button.title = detail || "采集失败，点击重试";
    } else {
      mark.textContent = "V";
      label.textContent = IDLE_LABEL;
      button.title = "采集当前视频并加入本地队列";
    }
  }

  function sendMessage(message) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(message, (response) => {
        const error = chrome.runtime.lastError;
        if (error) {
          reject(new Error(error.message || "扩展后台没有响应"));
          return;
        }
        resolve(response);
      });
    });
  }

  async function collectCurrentVideo() {
    refreshForLocation();
    if (state === "loading" || !currentBvid) {
      return;
    }
    requestBvid = currentBvid;
    setState("loading");
    try {
      const domRecord = globalThis.BilibiliPageCollector.collect(document, location);
      const response = await sendMessage({
        type: "collect-video-to-queue",
        pageUrl: location.href,
        domRecord
      });
      if (requestBvid !== currentBvid) {
        return;
      }
      if (!response || response.ok !== true) {
        throw new Error(response && response.error ? response.error : "采集失败");
      }
      const actionText = response.action === "created" ? "已加入" : "已更新";
      setState("success", `${actionText}本地队列，共 ${response.count} 条；${response.title || currentBvid}`);
    } catch (error) {
      if (requestBvid !== currentBvid) {
        return;
      }
      setState("error", error && error.message ? error.message : "采集失败，点击重试");
    }
  }

  async function closeFloat() {
    closeButton.disabled = true;
    try {
      await floatPreference.setEnabled(chrome, false);
      floatEnabled = false;
      refreshForLocation();
    } catch (error) {
      setState("error", error && error.message ? error.message : "无法保存浮窗设置");
      closeButton.disabled = false;
    }
  }

  function refreshForLocation() {
    const nextBvid = globalThis.BiliMetricsCore.parseBvid(location.href);
    host.style.display = preferenceReady && floatEnabled && nextBvid ? "block" : "none";
    if (nextBvid !== currentBvid) {
      currentBvid = nextBvid;
      requestBvid = null;
      setState("idle");
    }
  }

  async function loadPreference() {
    try {
      floatEnabled = await floatPreference.getEnabled(chrome);
    } catch (_error) {
      floatEnabled = true;
    } finally {
      preferenceReady = true;
      refreshForLocation();
    }
  }

  button.addEventListener("click", collectCurrentVideo);
  closeButton.addEventListener("click", closeFloat);
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local" || !changes[floatPreference.STORAGE_KEY]) {
      return;
    }
    floatEnabled = changes[floatPreference.STORAGE_KEY].newValue !== false;
    preferenceReady = true;
    closeButton.disabled = false;
    refreshForLocation();
  });
  window.addEventListener("popstate", refreshForLocation);
  window.addEventListener("hashchange", refreshForLocation);
  setInterval(() => {
    if (!host.isConnected) {
      (document.body || document.documentElement).appendChild(host);
    }
    refreshForLocation();
  }, 800);
  loadPreference();
})();
