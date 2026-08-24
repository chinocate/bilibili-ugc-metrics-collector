(function runPopup() {
  "use strict";

  const core = globalThis.BiliMetricsCore;
  const dataSources = globalThis.BiliMetricsDataSources;
  const queueStore = globalThis.BilibiliQueueStore;
  const floatPreference = globalThis.BilibiliFloatPreference;
  const storageAdapter = queueStore.createChromeStorageAdapter(chrome);
  const status = document.getElementById("status");
  const statusTitle = document.getElementById("status-title");
  const statusDetail = document.getElementById("status-detail");
  const recordPanel = document.getElementById("record-panel");
  const recordList = document.getElementById("record-list");
  const sourceBadge = document.getElementById("source-badge");
  const retryButton = document.getElementById("retry-button");
  const copyButton = document.getElementById("copy-button");
  const queueAddButton = document.getElementById("queue-add-button");
  const queueOpenButton = document.getElementById("queue-open-button");
  const floatToggle = document.getElementById("float-toggle");
  const floatSettingDetail = document.getElementById("float-setting-detail");
  let currentRecord = null;

  function setStatus(kind, title, detail) {
    status.className = `status status-${kind}`;
    statusTitle.textContent = title;
    statusDetail.textContent = detail;
  }

  function setBusy(isBusy) {
    retryButton.disabled = isBusy;
    copyButton.disabled = isBusy || !currentRecord;
    queueAddButton.disabled = isBusy || !currentRecord;
  }

  function formatValue(key, value) {
    if (!core.isPresent(value)) {
      return null;
    }
    if (key.endsWith("Count") || key === "authorFollowers") {
      return new Intl.NumberFormat("zh-CN").format(value);
    }
    return String(value);
  }

  function renderRecord(record) {
    recordList.replaceChildren();
    for (const [key, label] of Object.entries(core.FIELD_LABELS)) {
      const term = document.createElement("dt");
      const description = document.createElement("dd");
      const formatted = formatValue(key, record[key]);
      term.textContent = label;
      if (formatted === null) {
        const missing = document.createElement("span");
        missing.className = "missing";
        missing.textContent = "—（未获取）";
        description.appendChild(missing);
      } else {
        description.textContent = formatted;
        description.title = formatted;
      }
      recordList.append(term, description);
    }
    recordPanel.hidden = false;
  }

  async function getActiveTab() {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    return tabs[0] || null;
  }

  async function collectDomFallback(tabId) {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["content-script.js"]
    });
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => globalThis.BilibiliPageCollector.collect()
    });
    return results && results[0] ? results[0].result : {};
  }

  function humanizeError(error) {
    if (error && error.name === "AbortError") {
      return "请求超时";
    }
    return error && error.message ? error.message : "未知错误";
  }

  async function collect() {
    currentRecord = null;
    queueAddButton.textContent = "加入队列";
    recordPanel.hidden = true;
    sourceBadge.hidden = true;
    setBusy(true);
    setStatus("loading", "正在采集", "正在读取当前视频页与公开数据接口…");

    try {
      const tab = await getActiveTab();
      if (!tab || !tab.id || !core.isBilibiliVideoUrl(tab.url)) {
        throw new Error("请先打开B站视频详情页，再点击扩展");
      }

      const warnings = [];
      let domRecord = {};
      try {
        domRecord = await collectDomFallback(tab.id);
      } catch (error) {
        warnings.push(`页面回退不可用（${humanizeError(error)}）`);
      }

      const bvid = core.parseBvid(core.firstPresent(tab.url, domRecord.bvid, domRecord.standardUrl));
      let apiRecord = {};
      let usedApi = false;
      if (bvid) {
        try {
          const apiResult = await dataSources.collectApiRecord(fetch.bind(globalThis), bvid);
          apiRecord = apiResult.record;
          warnings.push(...apiResult.warnings);
          usedApi = true;
        } catch (error) {
          warnings.push(`公开 API 不可用（${humanizeError(error)}），已使用页面回退`);
        }
      } else {
        warnings.push("未识别到 BV 号，无法查询公开 API");
      }

      const merged = core.mergeSources(
        { ...apiRecord, bvid: core.firstPresent(apiRecord.bvid, bvid) },
        domRecord
      );
      currentRecord = core.normalizeRecord(merged);

      if (!currentRecord.bvid && !currentRecord.title) {
        throw new Error("无法从当前页面形成有效记录，请刷新视频页后重试");
      }

      renderRecord(currentRecord);
      sourceBadge.textContent = usedApi ? "公开 API + 页面回退" : "页面回退";
      sourceBadge.hidden = false;

      const missingFields = core.getMissingFields(currentRecord);
      const details = [];
      if (missingFields.length) {
        details.push(`缺失：${missingFields.join("、")}`);
      }
      details.push(...warnings);
      if (details.length) {
        setStatus("warning", "采集完成，但存在部分缺失", details.join("；"));
      } else {
        setStatus("success", "采集完成", "确认内容符合样本标准后，可加入本地队列。");
      }
    } catch (error) {
      currentRecord = null;
      setStatus("error", "无法采集", humanizeError(error));
    } finally {
      setBusy(false);
    }
  }

  async function copyRecord() {
    if (!currentRecord) {
      return;
    }
    try {
      await navigator.clipboard.writeText(JSON.stringify(currentRecord, null, 2));
      copyButton.textContent = "已复制";
      setTimeout(() => {
        copyButton.textContent = "复制 JSON";
      }, 1400);
    } catch (_error) {
      setStatus("warning", "记录已采集，但复制失败", "请检查浏览器的剪贴板权限后重试。");
    }
  }

  async function updateQueueCount() {
    try {
      const count = await queueStore.getQueueCount(storageAdapter);
      queueOpenButton.textContent = `采集队列（${count}）`;
      return count;
    } catch (_error) {
      queueOpenButton.textContent = "采集队列";
      return null;
    }
  }

  function renderFloatPreference(enabled, detail) {
    floatToggle.checked = enabled;
    floatSettingDetail.textContent = detail || (enabled
      ? "在视频详情页显示一键采集入口"
      : "浮窗已隐藏；右上角弹窗仍可正常采集");
  }

  async function loadFloatPreference() {
    floatToggle.disabled = true;
    try {
      renderFloatPreference(await floatPreference.getEnabled(chrome));
    } catch (error) {
      renderFloatPreference(true, `设置读取失败：${humanizeError(error)}`);
    } finally {
      floatToggle.disabled = false;
    }
  }

  async function changeFloatPreference() {
    const nextValue = floatToggle.checked;
    floatToggle.disabled = true;
    try {
      const savedValue = await floatPreference.setEnabled(chrome, nextValue);
      renderFloatPreference(savedValue);
    } catch (error) {
      renderFloatPreference(!nextValue, `设置保存失败：${humanizeError(error)}`);
    } finally {
      floatToggle.disabled = false;
    }
  }

  async function addCurrentToQueue() {
    if (!currentRecord) {
      return;
    }
    queueAddButton.disabled = true;
    try {
      const result = await queueStore.upsertRecord(storageAdapter, currentRecord);
      queueAddButton.textContent = result.action === "created" ? "已加入" : "已更新";
      queueOpenButton.textContent = `采集队列（${result.count}）`;
      setStatus(
        "success",
        result.action === "created" ? "已加入本地队列" : "已更新队列中的记录",
        result.action === "created"
          ? "可以继续确认下一个视频，最后再集中导出。"
          : "相同BV号不会重复创建，客观指标已刷新。"
      );
    } catch (error) {
      setStatus("error", "无法加入队列", humanizeError(error));
      queueAddButton.disabled = false;
    }
  }

  async function openQueue() {
    try {
      await chrome.runtime.openOptionsPage();
      window.close();
    } catch (error) {
      setStatus("error", "无法打开采集队列", humanizeError(error));
    }
  }

  retryButton.addEventListener("click", collect);
  copyButton.addEventListener("click", copyRecord);
  queueAddButton.addEventListener("click", addCurrentToQueue);
  queueOpenButton.addEventListener("click", openQueue);
  floatToggle.addEventListener("change", changeFloatPreference);
  updateQueueCount();
  loadFloatPreference();
  collect();
})();
