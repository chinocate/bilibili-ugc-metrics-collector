# Bilibili UGC Metrics Collector

一个面向内容研究的 B 站公开客观数据采集工具。项目由免构建的 Chrome Manifest V3 扩展、浏览器本地队列和可选的飞书多维表格同步服务组成。

它强调用户主动确认、单页采集、本地优先与凭据隔离，不执行后台批量爬取，也不进行情绪、立场或内容价值判断。

## 项目亮点

- 在 B 站视频详情页一键采集公开客观指标。
- 以 BV 号为主键保存到 `chrome.storage.local`，重复采集时更新原记录。
- 区分真实的 `0` 与“未获取”，缺失值不会覆盖已有有效数据。
- 支持本地队列审阅、单条刷新、删除以及 JSON/CSV 导出。
- 通过仅监听 `127.0.0.1` 的 Python 服务同步到飞书多维表格。
- 飞书 App Secret 只保存在本地服务中，不进入 Chrome 扩展。
- 同步前按 BV 号查重：不存在则创建，唯一匹配则更新，多条匹配则停止并要求人工处理。
- 扩展与同步服务均提供不访问网络的自动化测试。

## 工作流程

```mermaid
flowchart LR
    A["B站视频详情页"] -->|"用户点击采集"| B["Chrome 扩展"]
    B --> C["浏览器本地队列"]
    C --> D["JSON / CSV 导出"]
    C -->|"用户点击同步"| E["本机同步服务 127.0.0.1:8765"]
    E --> F["飞书多维表格"]
```

## 采集字段

| 字段 | 含义 |
|---|---|
| `title` | 视频标题 |
| `standardUrl` | 标准视频链接 |
| `bvid` | BV 号及去重键 |
| `publishedDate` | 发布日期 |
| `authorName` | 作者昵称 |
| `authorFollowers` | 作者粉丝量 |
| `viewCount` | 播放量 |
| `likeCount` | 点赞数 |
| `coinCount` | 投币数 |
| `favoriteCount` | 收藏数 |
| `commentCount` | 评论数 |
| `shareCount` | 分享数 |
| `collectedAt` | 北京时间采集时间 |

中文计数单位会转换成整数，例如 `1.2万` 转换为 `12000`。未获取字段保存为 `null`，真实零值保存为 `0`。

## 快速开始

### 安装 Chrome 扩展

1. 在 Chrome 地址栏打开 `chrome://extensions/`。
2. 开启“开发者模式”。
3. 点击“加载已解压的扩展程序”。
4. 选择 [`assets/bilibili-ugc-metrics-extension`](assets/bilibili-ugc-metrics-extension) 目录。
5. 打开 B 站视频详情页，点击页面侧边的 `V 采集`，或通过扩展弹窗预览后加入队列。

扩展无需构建，也不需要安装 npm 依赖。完整说明见 [`references/install-and-test.md`](references/install-and-test.md)。

### 可选：配置飞书同步

1. 进入 [`scripts/feishu-sync-service`](scripts/feishu-sync-service)。
2. 将 `config.example.json` 复制为 `config.local.json`。
3. 在本地副本中填写飞书 App ID、App Secret、App Token 和 Table ID。
4. Windows 下双击 `start-bilibili-ugc-sync.cmd`。
5. 保持服务窗口开启，在队列页点击“测试飞书连接”。

`config.local.json` 已被 Git 忽略，请勿将真实凭据写入示例配置、扩展源码、截图或公开 Issue。详细配置见 [`references/feishu-sync-setup.md`](references/feishu-sync-setup.md)。

## 项目结构

```text
collect-bilibili-ugc-metrics/
├─ SKILL.md                         # Codex Skill 入口
├─ agents/openai.yaml              # Skill 界面元数据
├─ assets/
│  └─ bilibili-ugc-metrics-extension/  # Chrome MV3 扩展
├─ references/                     # 安装、验收与飞书配置说明
└─ scripts/
   └─ feishu-sync-service/         # 本机飞书同步服务
```

## 自动化测试

扩展测试：

```powershell
Set-Location assets/bilibili-ugc-metrics-extension
node --test tests/*.test.js
```

同步服务测试：

```powershell
Set-Location scripts/feishu-sync-service
python -m unittest discover -s tests -v
```

## Codex Skill

仓库同时保留 [`SKILL.md`](SKILL.md)，用于指导 Codex 安装、运行、测试、排错或扩展整套采集与同步流程。Skill 只处理客观公开指标，不用于主观分类或 AI 内容判断。

## 安全与数据边界

- 采集由用户在当前视频页主动触发。
- 本地队列不会自动上传；只有用户点击同步时才访问本机服务。
- 同步服务仅监听环回地址，并限制普通网页来源。
- 飞书凭据不进入浏览器扩展，也不应进入 Git 历史。
- 使用者应遵守 B 站、飞书及所在地适用的服务条款、隐私规则与法律要求。

