(function initBilibiliPageCollector(root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.BilibiliPageCollector = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function createPageCollector() {
  "use strict";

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

  function textFromSelector(documentObject, selector, attribute) {
    const element = documentObject.querySelector(selector);
    if (!element) {
      return null;
    }
    const value = attribute ? element.getAttribute(attribute) : element.textContent;
    return isPresent(value) ? String(value).replace(/\s+/g, " ").trim() : null;
  }

  function firstSelectorValue(documentObject, candidates) {
    for (const candidate of candidates) {
      const value = textFromSelector(documentObject, candidate[0], candidate[1]);
      if (isPresent(value)) {
        return value;
      }
    }
    return null;
  }

  function extractAssignedObject(scriptText, marker) {
    if (!isPresent(scriptText)) {
      return null;
    }
    const markerIndex = scriptText.indexOf(marker);
    if (markerIndex < 0) {
      return null;
    }
    const equalsIndex = scriptText.indexOf("=", markerIndex + marker.length);
    const start = scriptText.indexOf("{", equalsIndex + 1);
    if (equalsIndex < 0 || start < 0) {
      return null;
    }

    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let index = start; index < scriptText.length; index += 1) {
      const character = scriptText[index];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (character === "\\") {
          escaped = true;
        } else if (character === "\"") {
          inString = false;
        }
        continue;
      }
      if (character === "\"") {
        inString = true;
      } else if (character === "{") {
        depth += 1;
      } else if (character === "}") {
        depth -= 1;
        if (depth === 0) {
          try {
            return JSON.parse(scriptText.slice(start, index + 1));
          } catch (_error) {
            return null;
          }
        }
      }
    }
    return null;
  }

  function findInitialState(documentObject) {
    const scripts = Array.from(documentObject.scripts || []);
    for (const script of scripts) {
      const text = script.textContent || "";
      if (!text.includes("__INITIAL_STATE__")) {
        continue;
      }
      const state = extractAssignedObject(text, "__INITIAL_STATE__");
      if (state) {
        return state;
      }
    }
    return null;
  }

  function recordFromInitialState(state) {
    if (!state || typeof state !== "object") {
      return {};
    }
    const video = firstPresent(
      state.videoData,
      state.videoInfo,
      state.video,
      state.pageData && state.pageData.videoInfo,
      {}
    );
    const stat = video.stat || state.stat || {};
    const owner = video.owner || state.owner || state.upInfo || {};
    const upData = state.upData || {};
    return {
      title: firstPresent(video.title, state.title),
      bvid: firstPresent(video.bvid, state.bvid),
      publishedDate: firstPresent(video.pubdate, video.ctime, state.pubdate),
      authorName: firstPresent(owner.name, upData.name),
      authorFollowers: firstPresent(
        upData.fans,
        upData.follower,
        owner.fans,
        owner.follower
      ),
      viewCount: firstPresent(stat.view, state.view),
      likeCount: firstPresent(stat.like, state.like),
      coinCount: firstPresent(stat.coin, state.coin),
      favoriteCount: firstPresent(stat.favorite, state.favorite),
      commentCount: firstPresent(stat.reply, stat.comment, state.reply),
      shareCount: firstPresent(stat.share, state.share)
    };
  }

  function findLabelledMetric(documentObject, labels) {
    const elements = Array.from(documentObject.querySelectorAll("[title],[aria-label]")).slice(0, 800);
    for (const element of elements) {
      const label = `${element.getAttribute("title") || ""} ${element.getAttribute("aria-label") || ""}`;
      if (!labels.some((candidate) => label.includes(candidate))) {
        continue;
      }
      const text = `${label} ${element.textContent || ""}`.replace(/\s+/g, " ").trim();
      if (/\d/.test(text)) {
        return text;
      }
    }
    return null;
  }

  function recordFromDom(documentObject, locationObject) {
    const canonical = firstSelectorValue(documentObject, [
      ["link[rel='canonical']", "href"],
      ["meta[property='og:url']", "content"]
    ]);
    const title = firstSelectorValue(documentObject, [
      ["h1.video-title"],
      [".video-title"],
      ["meta[property='og:title']", "content"],
      ["meta[itemprop='name']", "content"]
    ]);
    const documentTitle = documentObject.title
      ? documentObject.title.replace(/_哔哩哔哩(?:_bilibili)?$/i, "").trim()
      : null;

    return {
      title: firstPresent(title, documentTitle),
      standardUrl: firstPresent(canonical, locationObject && locationObject.href),
      bvid: firstPresent(canonical, locationObject && locationObject.href),
      publishedDate: firstSelectorValue(documentObject, [
        ["meta[itemprop='datePublished']", "content"],
        [".pubdate-ip-text"],
        [".video-pubdate"],
        [".pubdate"]
      ]),
      authorName: firstSelectorValue(documentObject, [
        ["meta[name='author']", "content"],
        [".up-name"],
        [".up-info-container .username"],
        [".username"]
      ]),
      authorFollowers: firstSelectorValue(documentObject, [
        [".upinfo-detail .fans"],
        [".up-info .fans"],
        [".fans"]
      ]),
      viewCount: firstPresent(
        firstSelectorValue(documentObject, [
          [".video-data .view"],
          [".view.item"],
          [".view-text"]
        ]),
        findLabelledMetric(documentObject, ["播放", "观看"])
      ),
      likeCount: firstPresent(
        firstSelectorValue(documentObject, [
          [".video-like-info .video-toolbar-item-text"],
          [".video-like-info"],
          [".like .info-text"]
        ]),
        findLabelledMetric(documentObject, ["点赞"])
      ),
      coinCount: firstPresent(
        firstSelectorValue(documentObject, [
          [".video-coin-info .video-toolbar-item-text"],
          [".video-coin-info"],
          [".coin .info-text"]
        ]),
        findLabelledMetric(documentObject, ["投币"])
      ),
      favoriteCount: firstPresent(
        firstSelectorValue(documentObject, [
          [".video-fav-info .video-toolbar-item-text"],
          [".video-fav-info"],
          [".collect .info-text"]
        ]),
        findLabelledMetric(documentObject, ["收藏"])
      ),
      commentCount: firstPresent(
        firstSelectorValue(documentObject, [
          [".reply-header .reply-navigation .nav-title-text"],
          [".comment-count"],
          [".reply-count"]
        ]),
        findLabelledMetric(documentObject, ["评论"])
      ),
      shareCount: firstPresent(
        firstSelectorValue(documentObject, [
          [".video-share-info .video-toolbar-item-text"],
          [".video-share-info"],
          [".share .info-text"]
        ]),
        findLabelledMetric(documentObject, ["分享", "转发"])
      )
    };
  }

  function mergeRecords(primary, fallback) {
    const result = {};
    const keys = new Set([
      ...Object.keys(primary || {}),
      ...Object.keys(fallback || {})
    ]);
    for (const key of keys) {
      result[key] = firstPresent(primary && primary[key], fallback && fallback[key]);
    }
    return result;
  }

  function collect(documentObject, locationObject) {
    const doc = documentObject || document;
    const locationValue = locationObject || location;
    const initialStateRecord = recordFromInitialState(findInitialState(doc));
    const domRecord = recordFromDom(doc, locationValue);
    return mergeRecords(initialStateRecord, domRecord);
  }

  return Object.freeze({
    extractAssignedObject,
    recordFromInitialState,
    recordFromDom,
    mergeRecords,
    collect
  });
});
