# 飞书同步配置与测试

## 工作方式

扩展不会保存飞书 App Secret，也不会直接请求飞书。队列页只访问本机的 `http://127.0.0.1:8765`，本地服务再负责获取飞书凭证、按BV号查重并写入多维表格。

同步规则：

- 飞书没有相同BV号：创建记录；
- 恰好一条相同BV号：只更新客观字段；
- 多条相同BV号：停止该条同步并提示人工去重；
- 采集值缺失：不发送该字段，不用空值覆盖飞书原值；
- 情绪、争议标签、实际游玩情况等人工字段：始终不发送。

## 准备飞书应用

1. 在飞书开放平台创建企业自建应用。
2. 在应用的权限管理中开通多维表格记录查询、新增和更新所需的读写权限。
3. 发布或启用应用，使权限生效。
4. 打开目标多维表格，在“添加文档应用”中加入该应用，并授予能够查询和编辑记录的权限。
5. 确保数据表中存在文本字段 `BV号`。这是默认查重字段，字段名不同可以在配置中修改。

官方接口依据：

- 获取自建应用凭证：`https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal/`
- 查询记录：`POST /open-apis/bitable/v1/apps/:app_token/tables/:table_id/records/search`
- 新增记录：`POST /open-apis/bitable/v1/apps/:app_token/tables/:table_id/records`
- 更新记录：`PUT /open-apis/bitable/v1/apps/:app_token/tables/:table_id/records/:record_id`

## 填写本地配置

进入 `scripts/feishu-sync-service/`：

1. 复制 `config.example.json`；
2. 将副本命名为 `config.local.json`；
3. 填写以下四项：
   - `app_id`：自建应用 App ID；
   - `app_secret`：自建应用 App Secret；
   - `app_token`：多维表格 app_token；
   - `table_id`：目标数据表 table_id。

不要把真实 App Secret 发到聊天中，也不要把 `config.local.json` 上传到公开仓库。该文件已被同目录 `.gitignore` 排除。

默认字段映射为：

| 采集字段 | 飞书字段 |
|---|---|
| title | 标题 |
| standardUrl | 标准链接 |
| bvid | BV号 |
| publishedDate | 发布日期 |
| authorName | 作者昵称 |
| authorFollowers | 作者粉丝量 |
| viewCount | 播放量 |
| likeCount | 点赞数 |
| coinCount | 投币数 |
| favoriteCount | 收藏数 |
| commentCount | 评论数 |
| shareCount | 分享数 |
| collectedAt | 采集时间 |

如果飞书列名不同，只修改 `field_map` 右侧的飞书字段名。`constant_fields` 会在目标表存在相应字段时自动写入“平台=B站”“内容载体=视频”；目标表不存在时会跳过。

飞书字段可以使用文本、数字、日期或超链接类型。本地服务会先读取字段类型，再把发布日期和采集时间转换为日期字段要求的毫秒时间戳，把标准链接转换成超链接结构。

## 启动与使用

1. Windows用户可双击 `start-bilibili-ugc-sync.cmd`；也可以在 PowerShell 中运行 `start.ps1`。
2. 看到“飞书同步服务已启动”后保持窗口开启。
3. 修改过扩展代码或新增本地服务权限后，在 `chrome://extensions/` 点击扩展的“重新加载”。
4. 打开扩展的“采集队列”。
5. 点击“测试飞书连接”。
6. 连接正常后，可以逐条点击“同步飞书”，或点击“同步待处理”。

同步成功后，队列会保存飞书 `record_id`、同步时间以及本次是新建还是更新。再次采集同一BV号会把它恢复为“待同步”，下一次同步将更新飞书原记录。

## 手工验收

1. **连接测试**：正确配置时显示字段数量；错误 App ID、Secret、app_token 或 table_id 时显示飞书返回的原因。
2. **首次同步**：飞书中不存在BV号时创建一行，队列显示“已同步”。
3. **重复同步**：修改播放或点赞数据后再次同步，原行被更新，不新增重复行。
4. **人工字段保护**：先在飞书填写情绪倾向或争议标签，再同步同一视频，人工字段保持不变。
5. **缺失值保护**：本地粉丝量为空时，不清除飞书中已有粉丝量。
6. **重复BV异常**：飞书中人为制造两条相同BV号，再同步时应失败并要求人工去重。
7. **本地服务未启动**：队列页显示“无法连接本地同步服务”，CSV和JSON导出仍可使用。

## 常见问题

- **权限不足或查询为空**：确认应用已开通多维表格API权限，并已作为文档应用加入目标多维表格；若开启高级权限，还要授予应用可管理或对应字段的读写权限。
- **目标表缺少查重字段**：创建文本字段 `BV号`，或修改 `bvid_field` 与 `field_map.bvid`。
- **提示目标表缺少映射字段**：飞书列名必须与配置完全一致；不需要的字段可从 `field_map` 删除。
- **提示日期值不是数字**：目标列被设置成了数字字段。将 `发布日期` 和 `采集时间` 改为飞书“日期”字段后重试；本地数据继续保留 `YYYY-MM-DD` 和 `YYYY-MM-DD HH:mm:ss` 格式，服务会在写入时转换为毫秒时间戳。
- **提示日期格式无法解析**：发布日期应为 `YYYY-MM-DD`，采集时间应为 `YYYY-MM-DD HH:mm:ss`。不要在本地队列中改成浮点数。
- **端口被占用**：关闭占用 `8765` 的旧服务后再启动。扩展MVP固定连接该端口。
- **安全边界**：服务只监听 `127.0.0.1`，只接受Chrome扩展来源，不向扩展返回 App Secret。
