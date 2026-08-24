---
name: collect-bilibili-ugc-metrics
description: Collect objective public metrics from an open Bilibili UGC video page with a no-build Chrome extension, review them, persist confirmed samples in a BV-deduplicated local queue, and securely create or update matching Feishu Bitable records through a local sync service. Use when Codex needs to install, configure, run, test, troubleshoot, or extend the bundled Bilibili collection and Feishu synchronization workflow. Do not use it for subjective or AI content classification.
---

# Collect Bilibili UGC Metrics

Use the bundled Manifest V3 extension in `assets/bilibili-ugc-metrics-extension/`. Load it directly in Chrome without building or installing dependencies. Use the dependency-free Python bridge in `scripts/feishu-sync-service/` when direct Feishu synchronization is required.

## Collect a record

1. Read `references/install-and-test.md` before installing, testing, or troubleshooting the extension.
2. Open one Bilibili video detail page and verify that its content belongs in the research sample.
3. Click the page-side `V 采集` control for a one-click collection and queue upsert. A green check confirms success for the current BV; navigating to a different BV resets the control.
4. Close the page-side control with its `×` button when it is not needed. Re-enable it with the `视频页快捷浮窗` switch in the toolbar popup; keep this preference in local extension storage.
5. Use the toolbar popup when a field-by-field preview is needed before queueing.
6. Let the extension query Bilibili's public video API, then use the current page as a fallback.
7. Open the queue page to review warnings, refresh, remove, synchronize, or export confirmed samples.

## Synchronize confirmed records

1. Read `references/feishu-sync-setup.md` before configuring or troubleshooting synchronization.
2. Keep the Feishu App Secret only in `scripts/feishu-sync-service/config.local.json` or environment variables. Never embed it in extension files.
3. Start the local service bound to `127.0.0.1:8765`.
4. Test the Feishu connection from the queue page before the first sync.
5. Synchronize one record or all pending and failed records.
6. Query by the configured BV field. Create when no record exists, update when exactly one exists, and stop for manual review when duplicates exist.

Send only objective mapped fields and configured constants. Never send or overwrite subjective fields such as sentiment, content type, controversy tags, play-status judgments, or notes. Omit missing values so they cannot erase known Feishu values. Convert values according to the target field metadata, including Feishu date fields and URL fields.

Keep these sync states on each local queue item:

- `pending`: not synchronized since the latest local collection;
- `synced`: Feishu confirmed a create or update;
- `failed`: the service returned a record-level or connection error.

Preserve `feishuRecordId`, `lastSyncedAt`, and `lastSyncAction` after successful synchronization. Reset an updated local sample to `pending` without discarding its previous Feishu record ID.

Keep the local queue keyed by `bvid`. Update an existing queue item instead of creating a duplicate, and never overwrite a known value with a missing value. Keep sync status separate from data completeness.

Preserve unavailable values as `null`. Never replace a missing value with `0`. Treat a returned numeric zero as valid.

## Use the data contract

Return one object with these stable keys:

- `title`
- `standardUrl`
- `bvid`
- `publishedDate`
- `authorName`
- `authorFollowers`
- `viewCount`
- `likeCount`
- `coinCount`
- `favoriteCount`
- `commentCount`
- `shareCount`
- `collectedAt`

Normalize Chinese count units such as `1.2万` and `0.3亿` to integer counts. Store `collectedAt` as Beijing time in `YYYY-MM-DD HH:mm:ss` format and `publishedDate` as `YYYY-MM-DD`.

## Extend safely

Keep collection objective, user-triggered, and one-click. The page-side control may stay visible on Bilibili video pages, but it must not collect until clicked. Do not add subjective labels, recommendations, sentiment, or AI classification.

Use `integrations.js` for stable mapping and merge behavior:

- Build a stable deduplication key from `bvid`.
- Merge a new collection into an existing BV record without overwriting known values with missing values.
- Map a record to Feishu Bitable fields.
- Keep browser-side transport free of Feishu credentials.

Use `sync-client.js` only to call the loopback bridge. Use `scripts/feishu-sync-service/server.py` for token handling, field discovery, BV lookup, and Feishu writes. Bind the bridge to loopback and reject ordinary web-page origins.

Keep secrets out of the extension source. Request no broader browser permissions than the task needs.

Use `queue-store.js` for persistent `chrome.storage.local` access, BV-based upserts, deletion, and exports. Preserve queue records across browser restarts. Warn that uninstalling the extension or clearing its data can remove the queue.

## Validate changes

Run the dependency-free tests from the extension directory:

```powershell
node --test tests/*.test.js
```

Run the dependency-free service tests:

```powershell
python -m unittest discover -s tests -v
```

Then run the skill validator:

```powershell
python "<skill-creator>/scripts/quick_validate.py" "<skill-folder>"
```

Require both commands to pass before delivery.
