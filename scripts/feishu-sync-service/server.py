#!/usr/bin/env python3
"""Local-only bridge for synchronizing confirmed Bilibili metrics to Feishu Bitable."""

from __future__ import annotations

import argparse
import json
import os
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, Iterable, Mapping, Optional


DEFAULT_FIELD_MAP = {
    "title": "标题",
    "standardUrl": "标准链接",
    "bvid": "BV号",
    "publishedDate": "发布日期",
    "authorName": "作者昵称",
    "authorFollowers": "作者粉丝量",
    "viewCount": "播放量",
    "likeCount": "点赞数",
    "coinCount": "投币数",
    "favoriteCount": "收藏数",
    "commentCount": "评论数",
    "shareCount": "分享数",
    "collectedAt": "采集时间",
}

DEFAULT_CONSTANT_FIELDS = {
    "平台": "B站",
    "内容载体": "视频",
}

TOKEN_URL = "https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal/"
FEISHU_API_ROOT = "https://open.feishu.cn/open-apis"
SHANGHAI_TZ = timezone(timedelta(hours=8))
MAX_REQUEST_BYTES = 2 * 1024 * 1024
MAX_SYNC_RECORDS = 100


class ClientDisconnected(Exception):
    """The browser closed a local request before the response was sent."""


class ConfigError(RuntimeError):
    pass


class SyncError(RuntimeError):
    pass


def is_batch_wide_error(error: Exception) -> bool:
    """Errors that cannot be isolated by splitting a batch into smaller writes."""
    message = str(error).lower()
    markers = (
        "http 401",
        "http 403",
        "forbidden",
        "permission",
        "91403",
        "access denied",
        "tenant_access_token",
    )
    return any(marker in message for marker in markers)


def explain_sync_error(error: Exception) -> SyncError:
    message = str(error)
    lowered = message.lower()
    if "http 403" in lowered or "forbidden" in lowered or "91403" in lowered:
        return SyncError(
            "飞书拒绝写入（HTTP 403）：当前应用对目标多维表格没有编辑权限。"
            "请在该多维表格右上角依次打开“…”→“更多”→“添加文档应用”，"
            "将当前应用添加为协作者并授予可编辑权限；若已开启高级权限，请授予可管理权限。"
        )
    return SyncError(message)


def is_present(value: Any) -> bool:
    return value is not None and (not isinstance(value, str) or bool(value.strip()))


def load_config(path: Path, env: Optional[Mapping[str, str]] = None) -> Dict[str, Any]:
    source_env = env if env is not None else os.environ
    if not path.exists():
        raise ConfigError(
            f"未找到配置文件：{path}。请复制 config.example.json 为 config.local.json 后填写。"
        )
    try:
        config = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise ConfigError(f"无法读取配置文件：{error}") from error

    env_overrides = {
        "app_id": source_env.get("FEISHU_APP_ID"),
        "app_secret": source_env.get("FEISHU_APP_SECRET"),
        "app_token": source_env.get("FEISHU_BITABLE_APP_TOKEN"),
        "table_id": source_env.get("FEISHU_BITABLE_TABLE_ID"),
    }
    for key, value in env_overrides.items():
        if is_present(value):
            config[key] = value

    required = ["app_id", "app_secret", "app_token", "table_id"]
    missing = [key for key in required if not is_present(config.get(key))]
    if missing:
        raise ConfigError(f"飞书配置缺少：{'、'.join(missing)}")

    field_map = dict(DEFAULT_FIELD_MAP)
    field_map.update(config.get("field_map") or {})
    config["field_map"] = {
        key: value for key, value in field_map.items() if is_present(value)
    }
    constants = dict(DEFAULT_CONSTANT_FIELDS)
    constants.update(config.get("constant_fields") or {})
    config["constant_fields"] = {
        key: value for key, value in constants.items() if is_present(key) and is_present(value)
    }
    config["bvid_field"] = config.get("bvid_field") or config["field_map"].get("bvid") or "BV号"
    return config


class UrllibTransport:
    def request_json(
        self,
        method: str,
        url: str,
        headers: Optional[Mapping[str, str]] = None,
        body: Optional[Mapping[str, Any]] = None,
        timeout: float = 15,
    ) -> Dict[str, Any]:
        payload = None if body is None else json.dumps(body, ensure_ascii=False).encode("utf-8")
        request = urllib.request.Request(
            url,
            data=payload,
            headers=dict(headers or {}),
            method=method,
        )
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                raw = response.read().decode("utf-8")
        except urllib.error.HTTPError as error:
            raw = error.read().decode("utf-8", errors="replace")
            try:
                detail = json.loads(raw)
                message = detail.get("msg") or detail.get("message") or raw
            except json.JSONDecodeError:
                message = raw or str(error)
            raise SyncError(f"飞书接口 HTTP {error.code}：{message}") from error
        except urllib.error.URLError as error:
            raise SyncError(f"无法连接飞书开放平台：{error.reason}") from error

        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError as error:
            raise SyncError("飞书接口返回了无法识别的数据") from error
        if parsed.get("code", 0) != 0:
            raise SyncError(f"飞书错误 {parsed.get('code')}：{parsed.get('msg') or '未知错误'}")
        return parsed


class TenantTokenProvider:
    def __init__(self, app_id: str, app_secret: str, transport: Any):
        self.app_id = app_id
        self.app_secret = app_secret
        self.transport = transport
        self._token: Optional[str] = None
        self._expires_at = 0.0
        self._lock = threading.Lock()

    def get(self, force_refresh: bool = False) -> str:
        with self._lock:
            if not force_refresh and self._token and time.time() < self._expires_at - 300:
                return self._token
            response = self.transport.request_json(
                "POST",
                TOKEN_URL,
                headers={"Content-Type": "application/json; charset=utf-8"},
                body={"app_id": self.app_id, "app_secret": self.app_secret},
            )
            token = response.get("tenant_access_token")
            if not token:
                raise SyncError("飞书没有返回 tenant_access_token")
            self._token = token
            self._expires_at = time.time() + int(response.get("expire") or 7200)
            return token


class FeishuBitableClient:
    def __init__(self, config: Mapping[str, Any], transport: Optional[Any] = None):
        self.config = dict(config)
        self.transport = transport or UrllibTransport()
        self.tokens = TenantTokenProvider(
            str(config["app_id"]), str(config["app_secret"]), self.transport
        )
        self.app_token = str(config["app_token"])
        self.table_id = str(config["table_id"])
        self.field_map = dict(config["field_map"])
        self.constant_fields = dict(config["constant_fields"])
        self.bvid_field = str(config["bvid_field"])

    def _table_url(self, suffix: str = "") -> str:
        app_token = urllib.parse.quote(self.app_token, safe="")
        table_id = urllib.parse.quote(self.table_id, safe="")
        return f"{FEISHU_API_ROOT}/bitable/v1/apps/{app_token}/tables/{table_id}{suffix}"

    def _request(
        self,
        method: str,
        url: str,
        body: Optional[Mapping[str, Any]] = None,
    ) -> Dict[str, Any]:
        token = self.tokens.get()
        return self.transport.request_json(
            method,
            url,
            headers={
                "Authorization": f"Bearer {token}",
                "Content-Type": "application/json; charset=utf-8",
            },
            body=body,
        )

    def list_fields(self) -> list[Dict[str, Any]]:
        fields: list[Dict[str, Any]] = []
        page_token: Optional[str] = None
        while True:
            params = {"page_size": "100"}
            if page_token:
                params["page_token"] = page_token
            url = f"{self._table_url('/fields')}?{urllib.parse.urlencode(params)}"
            response = self._request("GET", url)
            data = response.get("data") or {}
            fields.extend(data.get("items") or [])
            if not data.get("has_more"):
                break
            page_token = data.get("page_token")
            if not page_token:
                break
        return fields

    @staticmethod
    def _field_catalog(fields: Iterable[Mapping[str, Any]]) -> Dict[str, Mapping[str, Any]]:
        return {
            str(field.get("field_name")): field
            for field in fields
            if is_present(field.get("field_name"))
        }

    @staticmethod
    def _date_to_milliseconds(value: Any, field_name: str) -> int:
        text = str(value).strip()
        parsed: Optional[datetime] = None
        for pattern in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d"):
            try:
                parsed = datetime.strptime(text, pattern).replace(tzinfo=SHANGHAI_TZ)
                break
            except ValueError:
                continue
        if parsed is None:
            raise SyncError(
                f"飞书字段“{field_name}”是日期类型，但采集值“{value}”无法解析。"
                "支持格式：YYYY-MM-DD 或 YYYY-MM-DD HH:mm:ss。"
            )
        return int(parsed.timestamp() * 1000)

    @classmethod
    def _coerce_field_value(cls, field: Mapping[str, Any], value: Any) -> Any:
        field_type = int(field.get("type") or 0)
        field_name = str(field.get("field_name") or "未命名字段")
        if field_type == 5:
            return cls._date_to_milliseconds(value, field_name)
        if field_type == 2:
            if isinstance(value, bool):
                raise SyncError(f"飞书字段“{field_name}”是数字类型，不能写入布尔值。")
            try:
                number = float(value)
            except (TypeError, ValueError):
                raise SyncError(
                    f"飞书字段“{field_name}”当前是数字类型，但采集值“{value}”不是数字。"
                    "如果该列用于保存日期或时间，请将飞书字段类型改为“日期”后重试。"
                ) from None
            return int(number) if number.is_integer() else number
        if field_type == 15:
            text = str(value)
            return {"link": text, "text": text}
        if field_type == 4 and not isinstance(value, list):
            return [str(value)]
        return value

    def build_fields(
        self,
        record: Mapping[str, Any],
        field_catalog: Mapping[str, Mapping[str, Any]],
    ) -> tuple[Dict[str, Any], list[str]]:
        output: Dict[str, Any] = {}
        warnings: list[str] = []
        for record_key, target_name in self.field_map.items():
            value = record.get(record_key)
            if not is_present(value):
                continue
            target = field_catalog.get(target_name)
            if not target:
                warnings.append(f"目标表缺少字段：{target_name}")
                continue
            output[target_name] = self._coerce_field_value(target, value)
        for target_name, value in self.constant_fields.items():
            target = field_catalog.get(target_name)
            if not target:
                continue
            output[target_name] = self._coerce_field_value(target, value)
        if self.bvid_field not in field_catalog:
            raise SyncError(f"目标表缺少查重字段：{self.bvid_field}")
        if self.bvid_field not in output:
            raise SyncError("记录缺少有效BV号")
        return output, warnings

    def search_by_bvid(self, bvid: str) -> list[Dict[str, Any]]:
        body = {
            "field_names": [self.bvid_field],
            "filter": {
                "conjunction": "and",
                "conditions": [
                    {
                        "field_name": self.bvid_field,
                        "operator": "is",
                        "value": [bvid],
                    }
                ],
            },
        }
        response = self._request(
            "POST",
            f"{self._table_url('/records/search')}?page_size=2",
            body,
        )
        return list((response.get("data") or {}).get("items") or [])

    @staticmethod
    def _plain_value(value: Any) -> Optional[str]:
        if not is_present(value):
            return None
        if isinstance(value, (str, int, float)):
            return str(value).strip()
        if isinstance(value, Mapping):
            for key in ("text", "name", "value"):
                if is_present(value.get(key)):
                    return str(value[key]).strip()
            return None
        if isinstance(value, list):
            pieces = [FeishuBitableClient._plain_value(item) for item in value]
            joined = "".join(piece for piece in pieces if piece)
            return joined or None
        return str(value).strip() or None

    def record_index(self, field_name: str) -> Dict[str, list[Dict[str, Any]]]:
        """Read the target key column once instead of searching once per video."""
        index: Dict[str, list[Dict[str, Any]]] = {}
        page_token: Optional[str] = None
        while True:
            params = {"page_size": "500"}
            if page_token:
                params["page_token"] = page_token
            response = self._request(
                "POST",
                f"{self._table_url('/records/search')}?{urllib.parse.urlencode(params)}",
                {"field_names": [field_name]},
            )
            data = response.get("data") or {}
            for record in data.get("items") or []:
                value = self._plain_value((record.get("fields") or {}).get(field_name))
                if value:
                    index.setdefault(value, []).append(record)
            if not data.get("has_more"):
                break
            page_token = data.get("page_token")
            if not page_token:
                break
        return index

    def create_record(self, fields: Mapping[str, Any]) -> str:
        response = self._request("POST", self._table_url("/records"), {"fields": dict(fields)})
        record = (response.get("data") or {}).get("record") or {}
        record_id = record.get("record_id") or record.get("id")
        if not record_id:
            raise SyncError("飞书新增成功，但没有返回 record_id")
        return str(record_id)

    def create_records(self, fields_list: list[Mapping[str, Any]]) -> list[str]:
        if not fields_list:
            return []
        response = self._request(
            "POST",
            self._table_url("/records/batch_create"),
            {"records": [{"fields": dict(fields)} for fields in fields_list]},
        )
        records = (response.get("data") or {}).get("records") or []
        if len(records) != len(fields_list):
            raise SyncError(
                f"飞书批量新增返回 {len(records)} 条记录，预期 {len(fields_list)} 条"
            )
        record_ids = [str(record.get("record_id") or record.get("id") or "") for record in records]
        if any(not record_id for record_id in record_ids):
            raise SyncError("飞书批量新增成功，但部分记录没有返回 record_id")
        return record_ids

    def update_record(self, record_id: str, fields: Mapping[str, Any]) -> str:
        encoded = urllib.parse.quote(record_id, safe="")
        response = self._request(
            "PUT",
            self._table_url(f"/records/{encoded}"),
            {"fields": dict(fields)},
        )
        record = (response.get("data") or {}).get("record") or {}
        return str(record.get("record_id") or record.get("id") or record_id)

    def update_records(self, records_to_update: list[Mapping[str, Any]]) -> list[str]:
        if not records_to_update:
            return []
        records = [
            {"record_id": str(item["record_id"]), "fields": dict(item["fields"])}
            for item in records_to_update
        ]
        response = self._request(
            "POST",
            self._table_url("/records/batch_update"),
            {"records": records},
        )
        returned = (response.get("data") or {}).get("records") or []
        if returned and len(returned) != len(records):
            raise SyncError(
                f"飞书批量更新返回 {len(returned)} 条记录，预期 {len(records)} 条"
            )
        if not returned:
            return [str(item["record_id"]) for item in records]
        return [
            str(record.get("record_id") or record.get("id") or records[index]["record_id"])
            for index, record in enumerate(returned)
        ]

    @staticmethod
    def _success_result(item: Mapping[str, Any], action: str, record_id: str) -> Dict[str, Any]:
        return {
            "ok": True,
            "bvid": item["bvid"],
            "action": action,
            "recordId": record_id,
            "warnings": list(item.get("warnings") or []),
        }

    @staticmethod
    def _failure_result(item: Mapping[str, Any], error: Exception) -> Dict[str, Any]:
        return {
            "ok": False,
            "bvid": item.get("bvid") or None,
            "error": str(error),
        }

    def _create_prepared(self, items: list[Mapping[str, Any]]) -> list[Dict[str, Any]]:
        """Batch first, then divide only failed batches to isolate bad records."""
        if not items:
            return []
        try:
            record_ids = self.create_records([item["fields"] for item in items])
            return [
                self._success_result(item, "created", record_id)
                for item, record_id in zip(items, record_ids)
            ]
        except SyncError as error:
            error = explain_sync_error(error)
            if is_batch_wide_error(error):
                return [self._failure_result(item, error) for item in items]
            if len(items) == 1:
                return [self._failure_result(items[0], error)]
            middle = len(items) // 2
            return self._create_prepared(items[:middle]) + self._create_prepared(items[middle:])

    def _update_prepared(self, items: list[Mapping[str, Any]]) -> list[Dict[str, Any]]:
        """Batch first, then divide only failed batches to isolate bad records."""
        if not items:
            return []
        try:
            record_ids = self.update_records([
                {"record_id": item["record_id"], "fields": item["fields"]}
                for item in items
            ])
            return [
                self._success_result(item, "updated", record_id)
                for item, record_id in zip(items, record_ids)
            ]
        except SyncError as error:
            error = explain_sync_error(error)
            if is_batch_wide_error(error):
                return [self._failure_result(item, error) for item in items]
            if len(items) == 1:
                return [self._failure_result(items[0], error)]
            middle = len(items) // 2
            return self._update_prepared(items[:middle]) + self._update_prepared(items[middle:])

    def test_connection(self) -> Dict[str, Any]:
        fields = self.list_fields()
        catalog = self._field_catalog(fields)
        mapped_names = set(self.field_map.values())
        missing = sorted(name for name in mapped_names if name not in catalog)
        return {
            "fieldCount": len(fields),
            "missingFields": missing,
            "bvidField": self.bvid_field,
            "bvidFieldPresent": self.bvid_field in catalog,
        }

    def sync_records(self, records: list[Mapping[str, Any]]) -> Dict[str, Any]:
        if not records:
            raise SyncError("没有可同步的记录")
        if len(records) > MAX_SYNC_RECORDS:
            raise SyncError(f"单次最多同步 {MAX_SYNC_RECORDS} 条记录")

        catalog = self._field_catalog(self.list_fields())
        if self.bvid_field not in catalog:
            raise SyncError(f"目标表缺少查重字段：{self.bvid_field}")
        existing_index = self.record_index(self.bvid_field)
        results_by_position: Dict[int, Dict[str, Any]] = {}
        creates: list[Dict[str, Any]] = []
        updates: list[Dict[str, Any]] = []
        request_bvids: set[str] = set()

        for position, record in enumerate(records):
            bvid = str(record.get("bvid") or "").strip()
            try:
                if not bvid:
                    raise SyncError("记录缺少有效BV号")
                if bvid in request_bvids:
                    raise SyncError(f"本次请求中存在重复BV号：{bvid}")
                request_bvids.add(bvid)
                fields, warnings = self.build_fields(record, catalog)
                matches = existing_index.get(bvid, [])
                if len(matches) > 1:
                    raise SyncError(f"飞书中存在多个相同BV号：{bvid}，请先人工去重")
                prepared: Dict[str, Any] = {
                    "position": position,
                    "bvid": bvid,
                    "fields": fields,
                    "warnings": warnings,
                }
                if matches:
                    record_id = str(matches[0].get("record_id") or matches[0].get("id") or "")
                    if not record_id:
                        raise SyncError("查重记录缺少 record_id")
                    prepared["record_id"] = record_id
                    updates.append(prepared)
                else:
                    creates.append(prepared)
            except (SyncError, ValueError, TypeError) as error:
                results_by_position[position] = {
                    "ok": False,
                    "bvid": bvid or None,
                    "error": str(error),
                }

        for item, result in zip(creates, self._create_prepared(creates)):
            results_by_position[int(item["position"])] = result
        for item, result in zip(updates, self._update_prepared(updates)):
            results_by_position[int(item["position"])] = result

        results = [results_by_position[position] for position in range(len(records))]

        summary = {
            "total": len(results),
            "created": sum(result.get("action") == "created" for result in results),
            "updated": sum(result.get("action") == "updated" for result in results),
            "failed": sum(not result.get("ok") for result in results),
        }
        return {"results": results, "summary": summary}


class SyncService:
    def __init__(self, config: Mapping[str, Any], client: Optional[FeishuBitableClient] = None):
        self.config = dict(config)
        self.client = client or FeishuBitableClient(config)
        self._sync_lock = threading.Lock()

    def health(self) -> Dict[str, Any]:
        return {
            "ok": True,
            "service": "bilibili-feishu-sync",
            "configured": True,
            "tableId": self.config.get("table_id"),
            "bvidField": self.config.get("bvid_field"),
        }

    def test_connection(self) -> Dict[str, Any]:
        result = self.client.test_connection()
        if not result.get("bvidFieldPresent"):
            raise SyncError(f"目标表缺少查重字段：{result.get('bvidField')}")
        return {"ok": True, **result}

    def sync(self, records: list[Mapping[str, Any]]) -> Dict[str, Any]:
        with self._sync_lock:
            return {"ok": True, **self.client.sync_records(records)}


def make_handler(service: SyncService):
    class Handler(BaseHTTPRequestHandler):
        server_version = "BilibiliFeishuSync/0.3"

        def _origin(self) -> Optional[str]:
            origin = self.headers.get("Origin")
            if origin and not origin.startswith("chrome-extension://"):
                raise SyncError("仅允许已安装的Chrome扩展访问本地同步服务")
            return origin

        def _send(self, status: int, payload: Mapping[str, Any]) -> None:
            origin = self.headers.get("Origin")
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            try:
                self.send_response(status)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                if origin and origin.startswith("chrome-extension://"):
                    self.send_header("Access-Control-Allow-Origin", origin)
                    self.send_header("Vary", "Origin")
                self.end_headers()
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionAbortedError, ConnectionResetError) as error:
                raise ClientDisconnected() from error

        def _read_json(self) -> Dict[str, Any]:
            length = int(self.headers.get("Content-Length") or 0)
            if length > MAX_REQUEST_BYTES:
                raise SyncError("请求数据过大")
            raw = self.rfile.read(length) if length else b"{}"
            try:
                value = json.loads(raw.decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError) as error:
                raise SyncError("请求不是有效JSON") from error
            if not isinstance(value, dict):
                raise SyncError("请求JSON必须是对象")
            return value

        def do_OPTIONS(self) -> None:  # noqa: N802
            try:
                origin = self._origin()
                self.send_response(204)
                if origin:
                    self.send_header("Access-Control-Allow-Origin", origin)
                    self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
                    self.send_header("Access-Control-Allow-Headers", "Content-Type")
                    self.send_header("Vary", "Origin")
                self.end_headers()
            except SyncError as error:
                self._send(403, {"ok": False, "error": str(error)})

        def do_GET(self) -> None:  # noqa: N802
            try:
                self._origin()
                if self.path == "/health":
                    self._send(200, service.health())
                    return
                self._send(404, {"ok": False, "error": "未找到接口"})
            except SyncError as error:
                self._send(403, {"ok": False, "error": str(error)})

        def do_POST(self) -> None:  # noqa: N802
            try:
                self._origin()
                payload = self._read_json()
                if self.path == "/api/feishu/test":
                    self._send(200, service.test_connection())
                    return
                if self.path == "/api/feishu/sync":
                    records = payload.get("records")
                    if not isinstance(records, list):
                        raise SyncError("records 必须是数组")
                    self._send(200, service.sync(records))
                    return
                self._send(404, {"ok": False, "error": "未找到接口"})
            except ClientDisconnected:
                return
            except SyncError as error:
                try:
                    self._send(400, {"ok": False, "error": str(error)})
                except ClientDisconnected:
                    return
            except Exception as error:  # pragma: no cover - final safety boundary
                try:
                    self._send(500, {"ok": False, "error": f"本地同步服务异常：{error}"})
                except ClientDisconnected:
                    return

        def log_message(self, message_format: str, *args: Any) -> None:
            print(f"[{self.log_date_time_string()}] {message_format % args}")

    return Handler


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="B站UGC客观数据飞书同步服务")
    default_config = Path(__file__).with_name("config.local.json")
    parser.add_argument("--config", type=Path, default=default_config)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    try:
        config = load_config(args.config)
    except ConfigError as error:
        print(f"配置错误：{error}")
        return 2

    server = ThreadingHTTPServer((args.host, args.port), make_handler(SyncService(config)))
    print(f"飞书同步服务已启动：http://{args.host}:{args.port}")
    print("请保持此窗口开启；按 Ctrl+C 停止。")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n飞书同步服务已停止。")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
