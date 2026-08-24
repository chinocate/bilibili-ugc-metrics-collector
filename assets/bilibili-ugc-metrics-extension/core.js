(function initBilibiliMetricsCore(root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.BiliMetricsCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function createCore() {
  "use strict";

  const FIELD_LABELS = Object.freeze({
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

  function isPresent(value) {
    return value !== null
      && value !== undefined
      && (typeof value !== "string" || value.trim() !== "");
  }

  function firstPresent() {
    for (const value of arguments) {
      if (isPresent(value)) {
        return value;
      }
    }
    return null;
  }

  function parseBvid(value) {
    if (!isPresent(value)) {
      return null;
    }
    const match = String(value).match(/BV[0-9A-Za-z]{10}/);
    return match ? match[0] : null;
  }

  function canonicalVideoUrl(bvid) {
    const parsed = parseBvid(bvid);
    return parsed ? `https://www.bilibili.com/video/${parsed}` : null;
  }

  function isBilibiliVideoUrl(value) {
    try {
      const url = new URL(value);
      const hostname = url.hostname.toLowerCase();
      const isBilibili = hostname === "bilibili.com"
        || hostname.endsWith(".bilibili.com");
      return isBilibili && /^\/video\//.test(url.pathname);
    } catch (_error) {
      return false;
    }
  }

  function parseCount(value) {
    if (!isPresent(value)) {
      return null;
    }
    if (typeof value === "number") {
      return Number.isFinite(value) && value >= 0 ? Math.round(value) : null;
    }

    const normalized = String(value)
      .trim()
      .replace(/[,\uFF0C\s]/g, "");

    if (/^(?:-|--|—|暂无|N\/A|null|undefined)$/i.test(normalized)) {
      return null;
    }

    const match = normalized.match(/(-?\d+(?:\.\d+)?)\s*(亿|万|w)?/i);
    if (!match) {
      return null;
    }

    const amount = Number(match[1]);
    if (!Number.isFinite(amount) || amount < 0) {
      return null;
    }

    const unit = (match[2] || "").toLowerCase();
    const multiplier = unit === "亿" ? 100000000 : (unit === "万" || unit === "w" ? 10000 : 1);
    return Math.round(amount * multiplier);
  }

  function formatShanghaiDate(date) {
    try {
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Shanghai",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
      }).formatToParts(date);
      const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
      return `${values.year}-${values.month}-${values.day}`;
    } catch (_error) {
      return date.toISOString().slice(0, 10);
    }
  }

  function normalizeDate(value) {
    if (!isPresent(value)) {
      return null;
    }

    if (typeof value === "number" || /^\d{10,13}$/.test(String(value).trim())) {
      const numeric = Number(value);
      const milliseconds = numeric > 100000000000 ? numeric : numeric * 1000;
      const date = new Date(milliseconds);
      return Number.isNaN(date.getTime()) ? null : formatShanghaiDate(date);
    }

    const text = String(value).trim();
    const direct = text.match(/(20\d{2})[年./-](\d{1,2})[月./-](\d{1,2})/);
    if (direct) {
      return `${direct[1]}-${direct[2].padStart(2, "0")}-${direct[3].padStart(2, "0")}`;
    }

    const parsed = new Date(text);
    return Number.isNaN(parsed.getTime()) ? null : formatShanghaiDate(parsed);
  }

  function normalizeText(value) {
    return isPresent(value) ? String(value).replace(/\s+/g, " ").trim() : null;
  }

  function formatShanghaiTimestamp(value) {
    if (typeof value === "string") {
      const beijingText = value.trim();
      if (/^20\d{2}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(beijingText)) {
        return beijingText;
      }
    }
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) {
      return null;
    }
    const shanghaiTime = new Date(date.getTime() + (8 * 60 * 60 * 1000));
    return shanghaiTime.toISOString().slice(0, 19).replace("T", " ");
  }

  function mergeSources(primary, fallback) {
    const result = {};
    const primaryObject = primary || {};
    const fallbackObject = fallback || {};
    for (const key of Object.keys(FIELD_LABELS)) {
      result[key] = firstPresent(primaryObject[key], fallbackObject[key]);
    }
    return result;
  }

  function mapViewApiPayload(payload) {
    const data = payload && payload.data ? payload.data : payload;
    if (!data || typeof data !== "object") {
      return {};
    }
    const stat = data.stat || {};
    const owner = data.owner || {};
    return {
      title: data.title,
      bvid: data.bvid,
      standardUrl: canonicalVideoUrl(data.bvid),
      publishedDate: firstPresent(data.pubdate, data.ctime),
      authorName: owner.name,
      authorMid: owner.mid,
      viewCount: stat.view,
      likeCount: stat.like,
      coinCount: stat.coin,
      favoriteCount: stat.favorite,
      commentCount: firstPresent(stat.reply, stat.comment),
      shareCount: stat.share
    };
  }

  function normalizeRecord(raw, options) {
    const source = raw || {};
    const bvid = parseBvid(firstPresent(source.bvid, source.standardUrl));
    const collectedAt = firstPresent(
      options && options.collectedAt,
      source.collectedAt,
      new Date()
    );

    return {
      title: normalizeText(source.title),
      standardUrl: canonicalVideoUrl(bvid),
      bvid,
      publishedDate: normalizeDate(source.publishedDate),
      authorName: normalizeText(source.authorName),
      authorFollowers: parseCount(source.authorFollowers),
      viewCount: parseCount(source.viewCount),
      likeCount: parseCount(source.likeCount),
      coinCount: parseCount(source.coinCount),
      favoriteCount: parseCount(source.favoriteCount),
      commentCount: parseCount(source.commentCount),
      shareCount: parseCount(source.shareCount),
      collectedAt: formatShanghaiTimestamp(collectedAt)
    };
  }

  function getMissingFields(record) {
    return Object.keys(FIELD_LABELS)
      .filter((key) => !isPresent(record && record[key]))
      .map((key) => FIELD_LABELS[key]);
  }

  return Object.freeze({
    FIELD_LABELS,
    isPresent,
    firstPresent,
    parseBvid,
    canonicalVideoUrl,
    isBilibiliVideoUrl,
    parseCount,
    normalizeDate,
    normalizeText,
    formatShanghaiTimestamp,
    mergeSources,
    mapViewApiPayload,
    normalizeRecord,
    getMissingFields
  });
});
