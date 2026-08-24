(function runQueuePage() {
  "use strict";

  const core = globalThis.BiliMetricsCore;
  const dataSources = globalThis.BiliMetricsDataSources;
  const queueStore = globalThis.BilibiliQueueStore;
  const syncClient = globalThis.FeishuSyncClient.createClient();
  const storageAdapter = queueStore.createChromeStorageAdapter(chrome);
  const body = document.getElementById("queue-body");
  const tableWrap = document.getElementById("table-wrap");
  const emptyState = document.getElementById("empty-state");
  const notice = document.getElementById("notice");
  const exportJsonButton = document.getElementById("export-json-button");
  const exportCsvButton = document.getElementById("export-csv-button");
  const testConnectionButton = document.getElementById("test-connection-button");
  const syncPendingButton = document.getElementById("sync-pending-button");
  const clearButton = document.getElementById("clear-button");
  const pagination = document.getElementById("pagination");
  const pagePrevButton = document.getElementById("page-prev");
  const pageNextButton = document.getElementById("page-next");
  const pageInfo = document.getElementById("page-info");
  const PAGE_SIZE = 50;
  let currentQueue = [];
  let currentPage = 1;

  function formatCount(value) {
    return core.isPresent(value) ? new Intl.NumberFormat("zh-CN").format(value) : "—";
  }

  function showNotice(message, isError) {
    notice.textContent = message;
    notice.className = isError ? "notice error" : "notice";
    notice.hidden = false;
  }

  function clearNotice() {
    notice.hidden = true;
    notice.textContent = "";
  }

  function createTextElement(tagName, className, text) {
    const element = document.createElement(tagName);
    if (className) {
      element.className = className;
    }
    element.textContent = text;
    return element;
  }

  function renderSummary(queue) {
    document.getElementById("total-count").textContent = String(queue.length);
    document.getElementById("complete-count").textContent = String(
      queue.filter((item) => item.qualityStatus === "complete").length
    );
    document.getElementById("partial-count").textContent = String(
      queue.filter((item) => item.qualityStatus === "partial").length
    );
    document.getElementById("pending-count").textContent = String(
      queue.filter((item) => item.syncStatus === "pending").length
    );
    document.getElementById("synced-count").textContent = String(
      queue.filter((item) => item.syncStatus === "synced").length
    );
    document.getElementById("failed-count").textContent = String(
      queue.filter((item) => item.syncStatus === "failed").length
    );
  }

  function syncStatusLabel(status) {
    return {
      pending: "待同步",
      synced: "已同步",
      failed: "同步失败"
    }[status] || "待同步";
  }

  function renderRow(item) {
    const row = document.createElement("tr");

    const statusCell = document.createElement("td");
    const statusStack = document.createElement("div");
    statusStack.className = "status-stack";
    statusStack.appendChild(createTextElement(
      "span",
      `badge ${item.syncStatus}`,
      syncStatusLabel(item.syncStatus)
    ));
    statusStack.appendChild(createTextElement(
      "span",
      `badge ${item.qualityStatus}`,
      item.qualityStatus === "complete" ? "数据完整" : "部分缺失"
    ));
    if (item.syncError) {
      const errorDetail = createTextElement("span", "sync-error", item.syncError);
      errorDetail.title = item.syncError;
      statusStack.appendChild(errorDetail);
    }
    statusCell.appendChild(statusStack);

    const videoCell = document.createElement("td");
    const link = document.createElement("a");
    link.className = "video-title";
    link.href = item.record.standardUrl;
    link.target = "_blank";
    link.rel = "noreferrer";
    link.textContent = item.record.title || "未获取标题";
    videoCell.appendChild(link);
    videoCell.appendChild(createTextElement("span", "bvid", item.bvid));
    if (item.missingFields.length) {
      videoCell.appendChild(createTextElement(
        "span",
        "missing-detail",
        `缺失：${item.missingFields.join("、")}`
      ));
    }

    const authorCell = createTextElement("td", "", item.record.authorName || "—");
    const viewCell = createTextElement("td", "", formatCount(item.record.viewCount));
    const likeCell = createTextElement("td", "", formatCount(item.record.likeCount));
    const timeCell = createTextElement("td", "", item.record.collectedAt || item.updatedAt || "—");

    const actionCell = document.createElement("td");
    const actions = document.createElement("div");
    actions.className = "row-actions";
    const refreshButton = createTextElement("button", "", "重新采集");
    refreshButton.type = "button";
    refreshButton.dataset.action = "refresh";
    refreshButton.dataset.bvid = item.bvid;
    const syncButton = createTextElement(
      "button",
      "",
      item.syncStatus === "synced" ? "更新飞书" : (item.syncStatus === "failed" ? "重试同步" : "同步飞书")
    );
    syncButton.type = "button";
    syncButton.dataset.action = "sync";
    syncButton.dataset.bvid = item.bvid;
    const copyButton = createTextElement("button", "", "复制JSON");
    copyButton.type = "button";
    copyButton.dataset.action = "copy";
    copyButton.dataset.bvid = item.bvid;
    const deleteButton = createTextElement("button", "", "删除");
    deleteButton.type = "button";
    deleteButton.dataset.action = "delete";
    deleteButton.dataset.bvid = item.bvid;
    actions.append(refreshButton, syncButton, copyButton, deleteButton);
    actionCell.appendChild(actions);

    row.append(statusCell, videoCell, authorCell, viewCell, likeCell, timeCell, actionCell);
    return row;
  }

  function renderQueue(queue) {
    currentQueue = [...queue].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    renderSummary(currentQueue);
    const isEmpty = currentQueue.length === 0;
    const totalPages = Math.max(1, Math.ceil(currentQueue.length / PAGE_SIZE));
    currentPage = Math.min(Math.max(currentPage, 1), totalPages);
    const pageStart = (currentPage - 1) * PAGE_SIZE;
    const pageItems = currentQueue.slice(pageStart, pageStart + PAGE_SIZE);
    body.replaceChildren(...pageItems.map(renderRow));
    emptyState.hidden = !isEmpty;
    tableWrap.hidden = isEmpty;
    pagination.hidden = isEmpty || totalPages <= 1;
    pageInfo.textContent = `第 ${currentPage} / ${totalPages} 页，共 ${currentQueue.length} 条`;
    pagePrevButton.disabled = currentPage <= 1;
    pageNextButton.disabled = currentPage >= totalPages;
    clearButton.disabled = isEmpty;
    exportJsonButton.disabled = isEmpty;
    exportCsvButton.disabled = isEmpty;
    syncPendingButton.disabled = !currentQueue.some((item) => item.syncStatus !== "synced");
  }

  async function reloadQueue() {
    const queue = await queueStore.loadQueue(storageAdapter);
    renderQueue(queue);
  }

  function findItem(bvid) {
    return currentQueue.find((item) => item.bvid === bvid) || null;
  }

  async function refreshItem(bvid, button) {
    button.disabled = true;
    button.textContent = "采集中…";
    clearNotice();
    try {
      const result = await dataSources.collectApiRecord(fetch.bind(globalThis), bvid);
      const stored = await queueStore.upsertRecord(storageAdapter, result.record);
      await reloadQueue();
      const detail = result.warnings.length ? `；${result.warnings.join("；")}` : "";
      showNotice(`已刷新 ${stored.item.record.title || bvid}${detail}`, false);
    } catch (error) {
      showNotice(`重新采集失败：${error && error.message ? error.message : "未知错误"}`, true);
      button.disabled = false;
      button.textContent = "重新采集";
    }
  }

  async function copyItem(bvid, button) {
    const item = findItem(bvid);
    if (!item) {
      return;
    }
    try {
      await navigator.clipboard.writeText(JSON.stringify(item.record, null, 2));
      button.textContent = "已复制";
      setTimeout(() => {
        button.textContent = "复制JSON";
      }, 1200);
    } catch (_error) {
      showNotice("复制失败，请检查浏览器剪贴板权限。", true);
    }
  }

  async function deleteItem(bvid) {
    const item = findItem(bvid);
    const title = item && item.record.title ? item.record.title : bvid;
    if (!window.confirm(`确定从本地队列删除“${title}”吗？`)) {
      return;
    }
    await queueStore.removeByBvid(storageAdapter, bvid);
    await reloadQueue();
    showNotice("已从本地队列删除该记录。", false);
  }

  async function saveSyncResults(items, payload) {
    const resultByBvid = new Map(
      (payload && Array.isArray(payload.results) ? payload.results : [])
        .filter((result) => result && result.bvid)
        .map((result) => [result.bvid, result])
    );
    for (const item of items) {
      const result = resultByBvid.get(item.bvid) || {
        ok: false,
        bvid: item.bvid,
        error: "同步服务没有返回该记录的结果"
      };
      await queueStore.markSyncResult(storageAdapter, item.bvid, result);
    }
  }

  async function markItemsFailed(items, error) {
    const message = error && error.message ? error.message : "同步失败";
    for (const item of items) {
      await queueStore.markSyncResult(storageAdapter, item.bvid, {
        ok: false,
        error: message
      });
    }
  }

  async function syncItems(items, button) {
    if (!items.length) {
      showNotice("没有需要同步的记录。", false);
      return;
    }
    const originalText = button ? button.textContent : "";
    if (button) {
      button.disabled = true;
      button.textContent = items.length > 1 ? `正在同步 ${items.length} 条…` : "正在同步…";
    }
    clearNotice();
    try {
      const payload = await syncClient.syncRecords(items.map((item) => item.record));
      await saveSyncResults(items, payload);
      await reloadQueue();
      const summary = payload.summary || {};
      const details = [
        core.isPresent(summary.created) ? `新建 ${summary.created} 条` : null,
        core.isPresent(summary.updated) ? `更新 ${summary.updated} 条` : null,
        summary.failed ? `失败 ${summary.failed} 条` : null
      ].filter(Boolean).join("，");
      const failedErrors = [...new Set(
        (Array.isArray(payload.results) ? payload.results : [])
          .filter((result) => result && !result.ok && result.error)
          .map((result) => String(result.error))
      )];
      const sharedError = summary.failed && failedErrors.length === 1
        ? ` 原因：${failedErrors[0]}`
        : "";
      showNotice(
        `飞书同步完成${details ? `：${details}` : ""}。${sharedError}`,
        Boolean(summary.failed)
      );
    } catch (error) {
      await markItemsFailed(items, error);
      await reloadQueue();
      showNotice(`飞书同步失败：${error && error.message ? error.message : "未知错误"}`, true);
    } finally {
      if (button && document.contains(button)) {
        button.disabled = false;
        button.textContent = originalText;
      }
    }
  }

  async function testConnection() {
    const originalText = testConnectionButton.textContent;
    testConnectionButton.disabled = true;
    testConnectionButton.textContent = "正在测试…";
    clearNotice();
    try {
      const payload = await syncClient.testConnection();
      const warning = payload.missingFields && payload.missingFields.length
        ? `；未找到映射字段：${payload.missingFields.join("、")}`
        : "";
      showNotice(`飞书连接正常，已读取 ${payload.fieldCount || 0} 个字段${warning}`, false);
    } catch (error) {
      showNotice(`飞书连接失败：${error && error.message ? error.message : "未知错误"}`, true);
    } finally {
      testConnectionButton.disabled = false;
      testConnectionButton.textContent = originalText;
    }
  }

  function downloadText(filename, mimeType, content) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  function exportJson() {
    const records = queueStore.queueToRecords(currentQueue);
    const date = core.formatShanghaiTimestamp(new Date()).slice(0, 10);
    downloadText(
      `bilibili-ugc-${date}.json`,
      "application/json;charset=utf-8",
      JSON.stringify(records, null, 2)
    );
  }

  function exportCsv() {
    const records = queueStore.queueToRecords(currentQueue);
    const date = core.formatShanghaiTimestamp(new Date()).slice(0, 10);
    downloadText(
      `bilibili-ugc-${date}.csv`,
      "text/csv;charset=utf-8",
      queueStore.recordsToCsv(records)
    );
  }

  body.addEventListener("click", async (event) => {
    const button = event.target.closest("button[data-action]");
    if (!button) {
      return;
    }
    const { action, bvid } = button.dataset;
    if (action === "refresh") {
      await refreshItem(bvid, button);
    } else if (action === "sync") {
      const item = findItem(bvid);
      if (item) {
        await syncItems([item], button);
      }
    } else if (action === "copy") {
      await copyItem(bvid, button);
    } else if (action === "delete") {
      await deleteItem(bvid);
    }
  });

  exportJsonButton.addEventListener("click", exportJson);
  exportCsvButton.addEventListener("click", exportCsv);
  testConnectionButton.addEventListener("click", testConnection);
  syncPendingButton.addEventListener("click", async () => {
    await syncItems(
      currentQueue.filter((item) => item.syncStatus !== "synced"),
      syncPendingButton
    );
  });
  pagePrevButton.addEventListener("click", () => {
    if (currentPage > 1) {
      currentPage -= 1;
      renderQueue(currentQueue);
      tableWrap.scrollIntoView({ block: "start" });
    }
  });
  pageNextButton.addEventListener("click", () => {
    const totalPages = Math.max(1, Math.ceil(currentQueue.length / PAGE_SIZE));
    if (currentPage < totalPages) {
      currentPage += 1;
      renderQueue(currentQueue);
      tableWrap.scrollIntoView({ block: "start" });
    }
  });
  clearButton.addEventListener("click", async () => {
    if (!currentQueue.length || !window.confirm(`确定清空本地队列中的${currentQueue.length}条记录吗？此操作无法撤销。`)) {
      return;
    }
    await queueStore.clearQueue(storageAdapter);
    currentPage = 1;
    await reloadQueue();
    showNotice("本地队列已清空。", false);
  });

  reloadQueue().catch((error) => {
    showNotice(`无法读取本地队列：${error && error.message ? error.message : "未知错误"}`, true);
  });
})();
