import importlib.util
import json
import tempfile
import unittest
from pathlib import Path


SERVER_PATH = Path(__file__).resolve().parents[1] / "server.py"
SPEC = importlib.util.spec_from_file_location("feishu_sync_server", SERVER_PATH)
server = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
SPEC.loader.exec_module(server)


def base_config():
    return {
        "app_id": "cli_test",
        "app_secret": "secret",
        "app_token": "app_token",
        "table_id": "tbl_test",
        "bvid_field": "BV号",
        "field_map": dict(server.DEFAULT_FIELD_MAP),
        "constant_fields": dict(server.DEFAULT_CONSTANT_FIELDS),
    }


def fields():
    names_and_types = {
        "标题": 1,
        "标准链接": 15,
        "BV号": 1,
        "发布日期": 5,
        "作者昵称": 1,
        "作者粉丝量": 2,
        "播放量": 2,
        "点赞数": 2,
        "投币数": 2,
        "收藏数": 2,
        "评论数": 2,
        "分享数": 2,
        "采集时间": 5,
        "平台": 3,
        "内容载体": 3,
    }
    return [
        {"field_name": name, "type": field_type}
        for name, field_type in names_and_types.items()
    ]


class FakeClient(server.FeishuBitableClient):
    def __init__(self, existing=False):
        super().__init__(base_config(), transport=object())
        self.existing = existing
        self.created_fields = None
        self.updated_fields = None
        self.index_calls = 0
        self.create_batch_calls = 0
        self.update_batch_calls = 0

    def list_fields(self):
        return fields()

    def search_by_bvid(self, bvid):
        return [{"record_id": "rec_existing"}] if self.existing else []

    def record_index(self, field_name):
        self.index_calls += 1
        if not self.existing:
            return {}
        return {"BV1xx411c7mD": [{"record_id": "rec_existing"}]}

    def create_record(self, record_fields):
        self.created_fields = dict(record_fields)
        return "rec_created"

    def create_records(self, fields_list):
        self.create_batch_calls += 1
        self.created_fields = dict(fields_list[0]) if fields_list else None
        return [f"rec_created_{index}" for index in range(len(fields_list))]

    def update_record(self, record_id, record_fields):
        self.updated_fields = dict(record_fields)
        return record_id

    def update_records(self, records_to_update):
        self.update_batch_calls += 1
        self.updated_fields = dict(records_to_update[0]["fields"]) if records_to_update else None
        return [str(item["record_id"]) for item in records_to_update]


class RecordingTransport:
    def __init__(self):
        self.calls = []

    def request_json(self, method, url, headers=None, body=None, timeout=15):
        self.calls.append({
            "method": method,
            "url": url,
            "headers": headers,
            "body": body,
        })
        if url == server.TOKEN_URL:
            return {"code": 0, "tenant_access_token": "token", "expire": 7200}
        if url.endswith("/records/search?page_size=2"):
            return {"code": 0, "data": {"items": []}}
        if url.endswith("/records/search?page_size=500"):
            return {
                "code": 0,
                "data": {
                    "items": [{"record_id": "rec_existing", "fields": {"BV号": "BV1existing"}}],
                    "has_more": False,
                },
            }
        if url.endswith("/records/batch_create") and method == "POST":
            return {
                "code": 0,
                "data": {
                    "records": [
                        {"record_id": f"rec_batch_{index}"}
                        for index, _record in enumerate(body["records"])
                    ]
                },
            }
        if url.endswith("/records/batch_update") and method == "POST":
            return {"code": 0, "data": {"records": list(body["records"])}}
        if url.endswith("/records") and method == "POST":
            return {"code": 0, "data": {"record": {"record_id": "rec_created"}}}
        if "/records/rec_existing" in url and method == "PUT":
            return {"code": 0, "data": {"record": {"record_id": "rec_existing"}}}
        raise AssertionError(f"Unexpected request: {method} {url}")


class FeishuSyncServiceTests(unittest.TestCase):
    def test_loads_local_config_and_applies_default_mapping(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "config.local.json"
            path.write_text(json.dumps({
                "app_id": "cli_test",
                "app_secret": "secret",
                "app_token": "app",
                "table_id": "table",
            }), encoding="utf-8")
            config = server.load_config(path, env={})
            self.assertEqual(config["field_map"]["bvid"], "BV号")
            self.assertEqual(config["constant_fields"]["平台"], "B站")

    def test_converts_dates_links_numbers_and_constants_by_target_field_type(self):
        client = FakeClient()
        catalog = client._field_catalog(fields())
        mapped, warnings = client.build_fields({
            "title": "测试视频",
            "standardUrl": "https://www.bilibili.com/video/BV1xx411c7mD",
            "bvid": "BV1xx411c7mD",
            "publishedDate": "2026-07-25",
            "viewCount": 123,
            "collectedAt": "2026-08-03 21:36:45",
        }, catalog)
        self.assertEqual(warnings, [])
        self.assertEqual(mapped["标准链接"]["link"], "https://www.bilibili.com/video/BV1xx411c7mD")
        self.assertIsInstance(mapped["发布日期"], int)
        self.assertIsInstance(mapped["采集时间"], int)
        self.assertEqual(mapped["播放量"], 123)
        self.assertEqual(mapped["平台"], "B站")

    def test_explains_when_a_date_value_targets_a_number_field(self):
        client = FakeClient()
        mismatched_fields = fields()
        for field in mismatched_fields:
            if field["field_name"] == "采集时间":
                field["type"] = 2
        catalog = client._field_catalog(mismatched_fields)

        with self.assertRaisesRegex(
            server.SyncError,
            "采集时间.*数字类型.*请将飞书字段类型改为.*日期",
        ):
            client.build_fields({
                "bvid": "BV1xx411c7mD",
                "collectedAt": "2026-08-03 03:57:55",
            }, catalog)

    def test_explains_supported_formats_for_invalid_date_values(self):
        client = FakeClient()
        catalog = client._field_catalog(fields())

        with self.assertRaisesRegex(
            server.SyncError,
            "发布日期.*日期类型.*支持格式",
        ):
            client.build_fields({
                "bvid": "BV1xx411c7mD",
                "publishedDate": "2026/07/25",
            }, catalog)

    def test_creates_a_new_record_when_bvid_does_not_exist(self):
        client = FakeClient(existing=False)
        result = client.sync_records([{
            "title": "新视频",
            "bvid": "BV1xx411c7mD",
            "viewCount": 5,
        }])
        self.assertEqual(result["summary"], {"total": 1, "created": 1, "updated": 0, "failed": 0})
        self.assertEqual(result["results"][0]["recordId"], "rec_created_0")
        self.assertEqual(client.created_fields["BV号"], "BV1xx411c7mD")
        self.assertEqual(client.index_calls, 1)
        self.assertEqual(client.create_batch_calls, 1)

    def test_updates_only_objective_fields_when_bvid_exists(self):
        client = FakeClient(existing=True)
        result = client.sync_records([{
            "title": "更新视频",
            "bvid": "BV1xx411c7mD",
            "likeCount": 0,
            "sentiment": "不应写入",
        }])
        self.assertEqual(result["summary"]["updated"], 1)
        self.assertEqual(client.updated_fields["点赞数"], 0)
        self.assertNotIn("情绪倾向", client.updated_fields)
        self.assertEqual(client.index_calls, 1)
        self.assertEqual(client.update_batch_calls, 1)

    def test_batches_many_new_records_after_one_index_read(self):
        client = FakeClient(existing=False)
        records = [
            {
                "title": f"视频 {index}",
                "bvid": f"BV1batch{index:03d}",
                "viewCount": index,
            }
            for index in range(30)
        ]

        result = client.sync_records(records)

        self.assertEqual(result["summary"], {"total": 30, "created": 30, "updated": 0, "failed": 0})
        self.assertEqual(client.index_calls, 1)
        self.assertEqual(client.create_batch_calls, 1)
        self.assertEqual(client.update_batch_calls, 0)

    def test_does_not_split_a_permission_failure_into_many_requests(self):
        class ForbiddenClient(FakeClient):
            def create_records(self, fields_list):
                self.create_batch_calls += 1
                raise server.SyncError("飞书接口 HTTP 403：Forbidden")

        client = ForbiddenClient(existing=False)
        records = [
            {"title": f"视频 {index}", "bvid": f"BV1deny{index:03d}"}
            for index in range(30)
        ]

        result = client.sync_records(records)

        self.assertEqual(result["summary"]["failed"], 30)
        self.assertEqual(client.create_batch_calls, 1)
        self.assertIn("没有编辑权限", result["results"][0]["error"])

    def test_rejects_non_extension_web_origins(self):
        class Headers(dict):
            def get(self, key, default=None):
                return super().get(key, default)

        handler_class = server.make_handler(server.SyncService(base_config(), client=FakeClient()))
        handler = object.__new__(handler_class)
        handler.headers = Headers({"Origin": "https://example.com"})
        with self.assertRaisesRegex(server.SyncError, "Chrome扩展"):
            handler._origin()

    def test_uses_current_search_create_and_update_request_shapes(self):
        transport = RecordingTransport()
        client = server.FeishuBitableClient(base_config(), transport=transport)
        self.assertEqual(client.search_by_bvid("BV1xx411c7mD"), [])
        search_call = transport.calls[-1]
        self.assertEqual(search_call["method"], "POST")
        self.assertEqual(
            search_call["body"]["filter"]["conditions"][0],
            {
                "field_name": "BV号",
                "operator": "is",
                "value": ["BV1xx411c7mD"],
            },
        )

        self.assertEqual(client.create_record({"BV号": "BV1xx411c7mD"}), "rec_created")
        self.assertEqual(client.update_record("rec_existing", {"播放量": 9}), "rec_existing")
        self.assertEqual(transport.calls[-1]["method"], "PUT")
        self.assertEqual(transport.calls[-1]["body"], {"fields": {"播放量": 9}})

    def test_uses_current_batch_index_create_and_update_request_shapes(self):
        transport = RecordingTransport()
        client = server.FeishuBitableClient(base_config(), transport=transport)

        index = client.record_index("BV号")
        self.assertEqual(index["BV1existing"][0]["record_id"], "rec_existing")
        self.assertEqual(transport.calls[-1]["body"], {"field_names": ["BV号"]})

        created = client.create_records([{"BV号": "BV1newA"}, {"BV号": "BV1newB"}])
        self.assertEqual(created, ["rec_batch_0", "rec_batch_1"])
        self.assertEqual(
            transport.calls[-1]["body"],
            {"records": [{"fields": {"BV号": "BV1newA"}}, {"fields": {"BV号": "BV1newB"}}]},
        )

        updated = client.update_records([
            {"record_id": "rec_existing", "fields": {"播放量": 10}},
        ])
        self.assertEqual(updated, ["rec_existing"])
        self.assertEqual(
            transport.calls[-1]["body"],
            {"records": [{"record_id": "rec_existing", "fields": {"播放量": 10}}]},
        )


if __name__ == "__main__":
    unittest.main()
