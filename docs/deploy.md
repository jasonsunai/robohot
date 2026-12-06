# 部署

## 用 Docker（推荐）

需要一台装了 Docker（带 Compose）的机器。云服务器建议至少 2 核、4 GB 内存，构建镜像时要用到。

```bash
git clone https://github.com/jasonsunai/robohot.git robohot
cd robohot
node scripts/init-env.ts --llm-key <你的模型 API Key>
```

`init-env.ts` 会生成 `.env`，填好随机密钥和管理员密码，并把密码打印一次。机器上没有 Node 的话，把 `.env.example` 复制成 `.env`，自己填 `ADMIN_PASSWORD`（至少 12 位）、`SESSION_SECRET`、`IMG_PROXY_SIGN_SECRET`、`POSTGRES_PASSWORD`（各用 `openssl rand -hex 32` 生成）和 `LLM_API_KEY`。

启动前检查 `.env` 的 `SITE_URL`：本机试用保留 `http://localhost:3000`；部署到服务器时改成读者实际访问的地址。例如通过服务器 IP 访问时（把示例 IP 换成自己的）：

```dotenv
SITE_URL=http://192.0.2.10:3000
```

RSS、分享链接、站点地图和 Agent Markdown 中的绝对链接都使用这个值，不会随浏览器访问的地址自动改变。使用域名和 HTTPS 时按下方「配域名和 HTTPS」设置。

配置完成后启动：

```bash
docker compose up -d --build
```

启动后打开 `http://服务器地址:3000`，后台在 `/admin`，用管理员密码登录。本仓库首次启动会导入机器人信源配置。当前种子配置仅保留500条已启用信源，其中498条进入编辑流程，ROS与NVIDIA论坛两条保持隔离。历史未启用的490条已从仓库当前配置移除，验收证据仍作为历史档案保留。抓取、模型处理和归组完成后才会出现内容，不保证固定等待时长。逐源结果、覆盖边界和已有数据库同步步骤见 [全部机器人信源接入验收](robotics-source-integration.md)。

`docker compose` 会起五个容器：`db`（PostgreSQL 17）、`setup`（每次启动先跑数据库迁移和种子数据，然后退出）、`api`、`worker`（抓取、模型处理、定时任务）、`web`（网页）。`web` 只接收网站地址、API 地址等网页配置，通过 HTTP 读取 API；数据库、模型和管理员密钥，以及数据卷，只交给后端容器。

### 在中国大陆的服务器上

- 构建时 npm 走国内镜像：`docker compose build --build-arg NPM_REGISTRY=https://registry.npmmirror.com`，然后 `docker compose up -d`。
- 拉取 Docker 镜像慢，先给 Docker 配置镜像加速。
- 海外信源抓不到时，在 `.env` 里设置 `EGRESS_PROXY_URL`：抓信源和图片时走这个代理，调用模型接口不走。
- 对外提供网站服务需要先完成 ICP 备案，备案号填在 `site/site.ts` 的 `icp`。

### 配域名和 HTTPS

先把域名解析到服务器，然后在 `.env` 里设置：

```bash
SITE_URL=https://example.com
SITE_DOMAIN=example.com
PORT=127.0.0.1:3000        # 3000 端口只给本机的 Caddy 用，不直接对外
TRUST_PROXY=true           # 访客地址从 Caddy 转来的请求头里读
```

再用带 HTTPS 的方式启动，Caddy 会自动申请和续期证书：

```bash
docker compose --profile https up -d --build
```

已经有 Nginx 的话，不用 Caddy，把站点反向代理到 `http://127.0.0.1:3000`，带上 `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;` 和 `proxy_set_header X-Forwarded-Proto $scheme;`，并在 `.env` 里设 `TRUST_PROXY=true`。`SITE_URL` 一定要写成读者实际访问的地址：生成的链接、RSS、分享图和 MCP 都用它。

MCP 默认接受 `SITE_URL` 的主机以及 `localhost`、`127.0.0.1`、`[::1]`。额外主机用 `MCP_ALLOWED_HOSTS` 配置，以逗号分隔，例如 `extra.example:8443,[2001:db8::1]`。主机名不区分大小写，IPv6 必须加方括号；可带 0–65535 的十进制端口，匹配时忽略端口。包含路径、用户信息或非法端口的配置不会生效。`127.1` 等别名需要明确列入；此配置只影响 Host 校验，不扩大浏览器 Origin 许可。

前面有 Nginx、CDN 这类缓存时，要遵循应用返回的缓存期限（`Cache-Control`）：公开网页、导航数据、API、RSS、条目 Markdown、报告分享图、站点地图，以及接入说明 `/api/v1/agent` 和 `/openapi-v1.json`（五分钟到期后也要重新验证），都不要另加更长的缓存期，不要在到期后离线返回旧内容，也不要在转发旧响应时重新起算它的寿命；不要让代理和 CDN 叠加缓存动态内容。框架不代管自建站的 CDN，也不替它清缓存。

### 更新

2026-11-18 正文版本：站点语言切换保留在左下角，正文原文／译文选择保持当前站点、标题和导读语言；第一方详情API支持显式 `body=translation`，其他默认英文出口不变。详情区分待执行、部分完成和耗尽失败。正文每批最多32段及3500字符，热点英文无效回答增加一次回执约束的英文纠错，旧 `invalid` 队列结果可进入这一有限修复版本。无新迁移，不重置存量正文尝试次数。见[排查与验收](custom/body-versions-and-pending-2026-11-18.md)。

2026-11-17 全文开通：按站主指令冻结462个当前启用信源，站内精选全文开启，再分发权限不变。历史来源重投影的正文任务优先级0、新增正文优先级10，分段续传和预算等待保留优先级。无新迁移；需通过正常来源编辑更新现有运行库，seed不会覆盖已有来源。范围与执行验收见[全文开通记录](custom/fulltext-activation-2026-11-17.md)。

2026-11-17 事件翻译：新增 `translation.story` 队列，事件与成员变化、综述提交事务内入队，热点榜更新优先补齐缺稿与过期稿；历史任务改为登记补漏，保留原游标。无新迁移、不删除历史数据，详见[行为与验收](custom/story-translation-2026-11-17.md)。

2026-11-17 导读恢复：`7c65183` 修复有真实样本的金额、币种、日期与序数校验问题，固定55篇历史缺稿已恢复；24篇复用缓存、31篇使用审核修订稿。包含4篇中文标题／摘要结构或倍数表述修订，保留原始材料、选稿、许可、付费回执及纠错次数。没有新迁移或新增翻译请求，备份、逐篇结果和验证边界见[恢复验收](custom/copy-restore-2026-11-17.md)。

2026-11-17 已将 `736902e` 部署到生产，`0093`–`0108` 共16条迁移完成，保留历史译文、付费回执和现有全文许可。公网验收、备份位置及历史缺稿处理顺序见[本次部署记录](custom/immediate-translation-release-2026-11-17.md)。

2026-11-17 导读与精选全文改为发布后入队，新增迁移 `0095`–`0108`，保存翻译状态、分段进度与付费回执关联。先备份、停止旧服务并完成迁移，再启动新版服务。回退请使用兼容基线并保留新表、列和迁移记录，避免重复购买已收到的回答。上线盘点、运行观察及回退步骤见[即时翻译实施记录](custom/immediate-translation-2026-11-17.md)。

2026-11-16 上游后续适配新增 `0093_embeddings_text_hash_idx.sql`、`0094_translation_requests.sql`。先完成迁移，再启动新版 API 和 worker，并重建 Web。前者为同文本向量复用建立在线并发索引，后者保存按文章、语言和版本区分的翻译重试身份。迁移只建索引、建表。向量成功入库时，同一事务移除对应回执中的重复向量，保留请求与用量记录；已有历史回执按原数据保留。回退应用时保留新表和索引，再次升级仍需使用这些翻译身份，避免已付费回答丢失关联。`site/site.ts` 新增 `NAV.hidden`、`SEO_TITLES`、`SITE_VERIFICATION`，默认均为空；文件式站长验证继续由现有 `site-verification` 模块提供。行为范围、真实文章对照与验证结果见[后续适配记录](custom/upstream-followups-2026-11-16.md)。

2026-11-15 上游优先改动：新增迁移 `0083`、`0085`、`0089`。信源发布时间保留原始日期或时间精度，历史数据不猜测精度；可信的 24 小时内预告接近发布时间时重新处理。正文仅排版、图片或链接变化时，同步可对应的中英文模型译文，不重做内容评分。运行中的备份会在迁移前等待，超时则停止迁移。完整范围与本地验证见[合入记录](custom/upstream-priority-2026-11-15.md)。

2026-11-11 磁盘清理已按站主要求保留当前镜像 `6ad358c1930c…` 和上一版镜像 `d36e1e60a18c…`，保留三个生产卷、当前新增备份及此前最近的完整历史备份。更早的 15 个本地备份目录、历史测试卷和旧镜像已清理。恢复资料的位置、具体备份时点及验证结果见[磁盘清理记录](custom/disk-cleanup-2026-11-11.md)。

2026-11-10英文上线交接：站主授权忽略56项历史阻塞、带待译积压立即开放英文，三个主服务统一部署并启用`ENGLISH_PUBLIC_ENABLED=true`。原夜间独立回填已停用，CLI、Compose入口和夜间执行代码移除；正式Worker的四个英文任务全天扫描历史、新增及修订内容。原`/data/bilingual-backfill`活动断点先存档到私有部署备份，再删除；这不删除已生成译文、中文内容或付费回执，未就绪英文继续隐藏。原清单格式辅助代码仅供历史诊断记录使用。此次授权覆盖下文早期“所有历史稿全部就绪后才开放”的发布限制；完整校验器不被改成虚假通过。完整上线记录保留在非公开工作区。以下按原日期保留历史升级说明。

双语准备阶段（2026-10-31）：新增 `0063`–`0067` 五个仅建表的在线迁移，保存英文文章、事件、期刊文案和独立精选增量；`0068` 是英文账本历史快照分页所需的在线并发索引；`0069` 建立按引用帖 ID 复用的英文引用译稿表；`0070` 为跨文章引用就绪核对建立在线并发索引。迁移不回填、不删除现有数据，旧版应用可继续忽略这些表。新增 `ENGLISH_PUBLIC_ENABLED`，默认 `false`，在历史内容、许可、缓存、机器出口与正式英文法律文本全部验收前保持关闭。开启前需先完成双语内容、许可、缓存、机器出口与正式英文法律文本的验收；回退应用无需撤销新表，已生成的英文稿保留，不能改写历史迁移。

Compose 通过同一 `ENGLISH_PUBLIC_ENABLED` 插值把英文开关传给 `api`、`worker` 和 `web`。完成上线门槛并切换开关时，须同时重建这三个服务；仅重启 API 不会开放英文网页。此前自行维护的 Compose 配置也须把该值传给 Web。

站主决定历史数据回填延后到生产部署。上线时先完成真实 `T0`、回填、`T_open` 和外层代理验收；未完成时继续保持英文公开开关关闭。

2026-11-03 增加夜间历史回填脚本：北京时间 19:00–次日 08:00 工作，07:56:45 起停止发起后续请求并收尾，保存固定历史清单与进度，直到完成。英文关闭期间 Worker 不再注册四个全天英文任务；更新后须先重启 Worker 清理旧计划，再启用独立回填服务。英文开放并重启 Worker 后恢复全天增量。脚本不迁移、不改模型设置或预算、不自动开放英文；启动示例与独立 Compose 服务配置见该说明。

英文开放后，中英文网页及可撤稿内容相关的 API、Feed、Markdown、OG、站点地图均返回 `no-store`；图片代理仍沿用原有签名有效期和缓存策略，须在真实许可撤权验收中单独核对。首次开启前须清理此前已存的中文动态响应缓存，并核对自建 CDN/Nginx 是否遵守 `no-store`。应用无法替外部缓存执行清除。

本地或部署后运行 `node scripts/smoke.ts --base http://localhost:3000 --english closed` 验证关闭状态；完成 `T_open` 门槛并实际开启后改用 `--english open`。检查包含英文页面、Feed、发现文件、精选快照以及仅保留中文的 `/admin`。该命令验证入口和响应类型，撤稿与许可收紧仍需按实施方案在真实外层代理路径单独验收。

2026-10-17信源清理：仓库删除490条未启用定义，只保留500条已启用配置。本次未修改运行库、删除历史文章或付费回执；已有站点升级时，`seed`和现有同步脚本不会自动删除数据库中不在配置里的旧信源。若需同步删除运行库记录，须另行确认目标和关联数据处理，不能将清理仓库配置当作已完成数据库清理。见[清理记录](custom/source-removal-490-2026-10-17.md)。

本站提供自动部署脚本：`bash scripts/deploy.sh` 保留数据库并完成构建、备份、迁移、启动和健康检查。`bash scripts/deploy.sh reset-db` 会在备份和确认后**删除全部数据库数据**，包含校准样本、Prompt 草稿、评测记录与后台设置，然后重新迁移并初始化信源。用法、删除范围及恢复步骤见[自动部署与数据库重置](custom/deploy-script.md)；HTTPS 部署须加 `--https`。

正文原生视频修复会为已有可用视频补播放控件，并去掉空播放器，不写回文章、不调用模型。旧版清洗时已经丢弃的媒体地址无法从存档恢复；升级不批量重新抽取，已有成功正文会跳过抽取。后续新正文按[信源说明](sources.md)保留原生视频，文件继续由浏览器直连原站，签名地址可能过期。

先按下方 [备份](#备份) 一节备份。构建完成后停止旧服务，再运行迁移和新版服务：

```bash
git pull
docker compose build
docker compose stop api worker web
docker compose run --rm setup && docker compose up -d
```

迁移成功后再启动服务；迁移失败时先查看错误，不要继续启动。使用 HTTPS 配置的站点继续保留 `--profile https`。旧的 API 和 worker 要在迁移前停下：迁移可能删表删列，旧代码还在跑会出错；正常关闭 worker 会等进行中的付费调用收尾（最长三分多钟）。非 Docker 部署也按“备份、构建、停止 API/worker/web、迁移（`scripts/migrate.ts`）、种子数据（`scripts/seed.ts`）、启动”的顺序更新。

新迁移遇到长期占锁会报出文件名和等待超时，先处理占锁事务，再重跑 setup，不要跳过迁移或改写迁移账本。并发索引创建中断可能留下无效索引：核实报错中的对象后，用 `DROP INDEX CONCURRENTLY <索引名>` 清理该失败索引再重跑；有效但定义不同的同名索引须先核对差异。这些保护不改变上述 Docker 更新顺序，跨旧版本升级仍可能执行历史上的破坏性迁移。

下面按时间从新到旧列出每次更新要注意的事。

#### 机器人分类一致性（2026 年 10 月 12 日）

保持首页六类、技术方向十类、内容形态九类及其名称、顺序、网址和匹配标签，统一页面说明与模型归类边界。内容理解与结构抽取共用内容形态规则，内容理解与评分共用七种内容类型定义；评分权重和精选门槛不变。新内容不再以“开源/仓库”“安全/对齐”为主标签，改按材料实际的发布、研究、评测、教程、观点、趋势、行业或政策归类；“其他”和“非机器人/通用工具”保留。

历史文章与旧标签不自动映射、不批量删除、不调用模型重标，无数据库迁移或新环境变量。提示词版本随共享规则变化更新。构建前端并重启 API 和 worker 后使用新口径；已有文章的主题归属仍由已有标签决定，修正页面说明不会自动重新分类。口径与验证见[分类一致性说明](custom/robotics-classification-consistency.md)。

#### 机器人技术方向（2026 年 10 月 12 日）

技术方向与模型标签统一为十类，覆盖具身、四足、机械臂和移动机器人。需构建前端并重启 API 和 worker，主题配置及提示词在进程启动时读取。公司、内容形态、评分门槛与环境变量不变，没有数据库迁移或历史数据删除。

删除旧技术入口 `/topics/coding`、`/topics/reasoning`、`/topics/image-gen`、`/topics/video`、`/topics/on-device`、`/topics/open-source`、`/topics/mcp`，对应站内主题 API 也返回 404。其余可对应主题保留原网址标识。历史标签不自动映射或重新调用模型，新方向计数可能下降或暂时为空；需要补齐的历史报道在后台核对后逐条纠正标签。完整目录、归类边界与升级影响见 [技术方向说明](custom/robotics-technical-directions.md)。

日报缺期告警按北京时间的具体日期跟踪，跨午夜不会自动恢复；只有对应日报存在才发恢复通知。缺期检查最近 7 个日历日（含今天），不早于最早的日报或 reports.compose 运行记录；没有历史记录时只检查今天。超出检查窗口仍未补出的缺期会通知一次并停止提醒；关闭采集/模型或 worker 启动宽限期不会把缺期当成恢复。旧的 report.daily 状态自动按首次告警时间迁移，保留提醒间隔。出刊后两小时告警、每小时提醒及飞书开关保持不变；无需数据库迁移。自定义 responder 若按旧 `report.daily` 精确匹配，需改为识别 `report.daily:YYYY-MM-DD` 日期键。

#### 原帖展示与引擎同步（2026 年 10 月 6 日）

没有新增必填环境变量或数据库迁移。自己维护 `site/site.ts` 的站点需补上 `REPORTS.quiet`，可对照示范配置：日报时段内有资料经过评判、但没有新大事时照常出刊，用这两句做标题与导语；导语的 `{start}`、`{end}` 是时段起止。没有任何资料经过评判仍算采集或判断失败，不伪装成平静的一天。

空正文、纯链接的 X 帖子保留原来的链接、图片和引用，不调用写作或翻译模型；来源允许展示全文时，纯图片帖子也可以显示，现有展示与再分发许可继续生效。已取得实际正文的 X 长文照常处理。旧译文也不会再出现在这些原帖的公开页面里。已生成过错误标题摘要的帖子，可在更新后用 `packages/backend/src/publication/publish.ts` 的 `publishArticle(id)` 重建公开内容，不需要重新调用模型。

MCP 的 `subscriptions/listen` 现在立即返回 HTTP 404 和 JSON-RPC `-32601 Method not found`。服务从不推送变更，普通工具调用照常使用；客户端收到这个回答后不应重试建立常驻订阅。

无需数据库的测试改为 `*.standalone.test.ts`；`npm test` 仍运行全部后端测试，只给需要数据库的文件建副本。可用 `npm run test:standalone` 单独运行这些测试。

#### 社区修复、时间规则与读取优化（2026 年 10 月 4 日）

公开接口版本仍是 4.0.0。没有必填的新环境变量；新增一个选填的 `LLM_REASONING_TOKENS`，见下面 `site/models.ts` 一条。

**开关只认 `true`**：`.env` 里所有 `*_ENABLED` 开关（`COLLECT_ENABLED`、`MODEL_CALLS_ENABLED`、`FEISHU_*_ENABLED`、`INDEXNOW_SUBMIT_ENABLED` 等）只有写成小写的 `true` 才打开。以前写 `1` 或 `TRUE` 也算打开，现在都当作关闭；升级前检查 `.env`，改成 `true`。

**迁移**：新增六个迁移，按上面的步骤等 setup 跑完即可。它们都不删数据，不重写文章或已有向量，也不调用模型；迁移按完整文件名记账，编号相同的不同文件各自执行。

- `0055_publication_selected_published_idx.sql`、`0056_analyses_composite_id_idx.sql`、`0056_publications_pool_category_timeline_idx.sql`、`0057_publications_pool_channel_timeline_idx.sql`：并发建立查询索引，不阻塞正常读写。
- `0056_publication_release_selection_stats.sql`、`0057_analyze_publication_release_selection.sql`：为公开列表创建并收集查询统计。

这次连同这些索引一起减少了公开读取与事件召回的数据库开销，接口内容、搜索权重和事件候选范围不变。

**自己改过这些文件的站，合并时对照新文件**：

- `site/site.ts` 多了几项：
  - `EDITION_TIMES`、`EDITION_WHEN`：日报、周报、月报的出刊时间，原来写死在代码里；排程、日报的时间窗口、缺期告警和提到时间的文案都读它。`public/` 里的文件用占位 `{{dailyTime}}`、`{{weeklyTime}}`、`{{monthlyTime}}`。
  - `ITEM_COPY`：推荐理由叫什么，网页和分享图上显示不显示评分。
  - `REPORTS.descriptions`、`entry`、`metricUnits`、`shareUnit`：报告页面的描述和版面上的说法。
  - `ABOUT`、`CARDS` 里提到出刊时间和推荐理由的文案改成引用上面几项。
  - `DEPLOYMENT.directImageHosts` 改名为 `directFetchHosts`，采集和图片共用这份直连名单。
  - `SITE.feedbackLead`、`SITE.feedbackEmailHint`：反馈页标题下的一句话和邮箱框提示，原来写死在代码里。
  - `ABOUT.lead` 里 `{sources}` 两边不再写空格，页面会自动加。
- `site/models.ts`：推理模型的额度改成明确配置。默认模型设 `LLM_REASONING_TOKENS`，具名模型写 `reasoningTokens`。原来只有名字以 `-think` 结尾的具名模型会多给 4000，这个做法去掉了；自己加过这类模型的，补上 `reasoningTokens: 4000` 才保持原来的额度。推理模型把额度用光时，报错会写明 `finish_reason=length` 和该改哪一项。
- `industry/prompts/story-digest.md`：事件概览换了写法，第一句讲清核心变化和目前的结论，再补必要背景，分成短段，不按日期复述下方的时间线，不评论报道本身，也不再写死行业。已有综述不会被批量重写，随新报道逐步换成新写法；想让某几个事件立即重写，见 [综述评测](story-digest-evaluation.md) 的最后一节（`rewriteStoryDigest`，每个事件一次模型调用）。
- 自己维护的 Compose 文件可以删去 `LOCAL_ROUTER_URL`：分享图预热现在直接复用后端渲染器，不再请求固定的本机端口，没有代码再读这一项，自带的 `docker-compose.yml` 已经去掉。分享图地址、格式和缓存约定不变。

**采集与发布时间**：

- **首次导入之后不再收信源的存档**：以前新信源首次导入后，第二次抓取会把订阅里剩下的旧条目全部当历史内容收进来，逐条付费分析（示范源一次就有上千条）。现在之后的抓取只收发布时间在信源第一次导入前 48 小时以内或之后的条目；没有日期的照收，X 账号不受影响，见 [信源](sources.md#规则旧文不刷屏) 的“旧文不刷屏”。升级前已经收进来的旧条目按原文时间归档，不进“今天”和日报，分析也早已跑完，不用处理。
- **没有可信发布时间的新资料先不公开**：先不进公开列表、精选、报告、热点和推送，从原信源或原文页读到日期后再判断新旧。日期未知时，文章页、结构化数据和 Agent Markdown 标“收录时间”，RSS 不写 `pubDate`；OpenAPI 注明事件时间线和日报快讯的 `publishedAt` 这时是收录时间。
- **JSON 接口里不带时区的时间**（如 `2026-09-30 17:43:58`）按信源的 `publishedAtUtcOffset` 读，默认 `+08:00`。以前按服务器时区读，Docker 里是 UTC，所以已有这类信源的新条目时间会提前 8 小时，变成正确值。
- **文章页日期使用同一来源时区**：详情页补日期与正文提取先用 `detail.publishedAtUtcOffset`，未设则继承信源的 `publishedAtUtcOffset`，再默认 `+08:00`。只作用于之后的采集和补日期，不批量重写已有发布时间。
- **详情补全**：失败或超出本轮次数限制的日期、标题、摘要会在后续采集中补齐，已确认的正文保持原样；信源请求成功却漏掉日期、标题或正文时也会补全，并记进信源健康。Jina 详情规则要与实际返回格式匹配；固定采集起点、Intercom 日期章节及视频描述的配置见 [信源](sources.md)。
- **视频播放页不当正文**：对所有信源生效，YouTube、Vimeo 播放页不再作为文章正文抓取，YouTube 视频页也不再被当成图片。RSS 的视频描述只作摘要，订阅直接提供的真实文字保留。升级不会批量删除或重新分析已有正文；旧视频记录混入播放器导航的，先逐条核实，可在后台“内容诊断”的详情页设为仅摘要，停止展示错误正文。
- **RSS**：确认摘要就是全文的文字订阅可以设 `summaryIsBody`（Atom 的 `summary` 也算）。没有网页的播客单集，原文链接改为音频或视频文件，不再去抓网页。
- **预览和正式采集用同一组过滤**：后台“预览抓取”也套用地址前缀、分类、噪声词、地址改写和 `publishedAfter`，预览里看到的条目就是正式采集会存下的。
- **关掉采集后不再取信源图标**：`COLLECT_ENABLED` 不是 `true` 时，每天 04:40 取信源图标的任务也停下，不再访问信源网站。
- **已核实的历史日期可以纠正**：运维脚本先调用 `admin/content.ts` 的 `previewPublicationDateCorrection`，再按预览给出的版本和校验值调用 `correctPublicationDate`，并记录操作者与理由。只接受新旧日期都早于七天窗口的明确更正；保留材料修订、选稿与归组，不重跑模型。材料或日期已变化，或这次纠正会改变其他公开决定时，会拒绝操作并要求重新核对；没有批量回填，也没有新增公开接口。

**公开出口**：

- **按类别筛选按 `PUBLIC_CATEGORIES` 走**：API、RSS 和 MCP 的 `category` 取所有在公开接口里算作这一类的类别。不合并分类的站（默认就是），按 `tip` 查不再带出观点；没有 `tip` 类别的行业也能通过类型检查。
- **往期报告仍需重新验证**：日期、周和月份确定的是哪一期，不代表内容永久不变。报告保留出刊时写下的标题和摘要，来源名和引用时间跟随当前公开资料；已撤回的引用及依赖它的导读、封面不再分发。保留报告副本的客户端在 `Cache-Control` 到期后带 `If-None-Match` 重新请求。
- **自行配置过 Nginx 或 CDN 缓存的站点要检查规则**：按 [配域名和 HTTPS](#配域名和-https) 末尾的要求核对，并在更新时清理这些路径已有的代理和 CDN 缓存，包括接入说明 `/api/v1/agent` 和 `/openapi-v1.json`。
- **站点地图重建失败时不再无限沿用旧文件**：进程、磁盘副本和 HTTP 响应共用原来的五分钟期限，过期且无法重建时返回 `503` 和 `Retry-After`。MCP 继续使用 `no-store`；API 和 Agent 内容到期后重新验证。

**工具与修复**：

- **精选与校准（本站模块）**：后台新增 `/admin/calibration`，维护人工样本、实验 Prompt 和四种校准任务。模块迁移 0058–0062 只增加五张表；更新 API、worker 与 Web 后生效，具体操作和验证见[实施记录](custom/selection-calibration-implementation.md)。Prompt 草稿只导出，仍按原发布流程采用。
- **综述评测**：`scripts/eval-story-digests.ts` 从库里导出真实事件，在同一批事件上把现有提示词和候选提示词并排跑，见 [综述评测](story-digest-evaluation.md)。三个评测脚本共用 `packages/backend/src/evaluation/tools.ts`；`eval-selection.ts` 的 `--n`、`--concurrency` 和模型名写错时直接报错。
- **迁移不阻塞读写**：新迁移每个文件只放一条允许在线执行的语句，不整表回填或重写，建索引用 `CREATE INDEX CONCURRENTLY IF NOT EXISTS`；CI 用 `scripts/check-migrations.ts` 检查。统计维护只针对明确的表和列，规则见 [架构](architecture.md#数据库迁移)。
- MCP 请求有大小上限，错误日志去掉凭据。
- 桌面侧栏放大后显示细滚动条。
- 测试按每一步实际的提示词认请求、从 `industry/selection.ts` 读门槛，换行业改写提示词和门槛后不再误报；架构测试不再受路径分隔符影响。

#### 站点文件搬进 `site/`（2026 年 10 月 4 日）

公开接口没有变化，版本仍是 4.0.0。

- **站点自己的文件从 `industry/` 搬到了 `site/`**：`site.ts`、`models.ts`、`brand/`、`pages/`、`public/`、`changelog.json`。`industry/` 只留行业知识：`taxonomy.ts`、`topics.json`、`sources.json`、`prompts/`、`selection.ts`。自己改过这些文件的，合并时把改动挪到 `site/` 下的同名文件。
- **`site.ts` 多了几项**，都可以不填：`SITE.github`、`SITE.llmsIntro`、`SITE.rootIcons`，`POLICY.terms.license`、`POLICY.terms.headers`，`ABOUT.termsAnchor`（二维码卡片可以写 `alias`），以及 `ACCESS`、`ADMIN`、`DEPLOYMENT`、`FEED_COPY`、`PUBLIC_CATEGORIES`，说明见 [把它改成你的行业](customize.md)。`PUBLIC_CATEGORIES` 取代了 4.0.0 时的 `publicAs`：原来在类别上写 `publicAs: "tip"` 的，改在 `PUBLIC_CATEGORIES.merge` 里写（键是这个类别的 key，值是 `"tip"`）。
- **`DEPLOYMENT.requiredSecrets`** 是生产 API 启动时额外检查的凭据清单，默认空；基本会话、图片签名和管理员登录校验仍然生效。只有你的部署要求某个可选集成必须配置时才填写。
- **只属于你这个站的功能可以做成模块**：放进 `modules/<名字>/`，在 `site/modules/` 的清单里启用，见 [架构](architecture.md) 的“模块”。框架本身不带模块。
- **Agent 接入页默认打开 MCP**，页面列出 MCP、RSS 和 API 三种接入方式。Agent Markdown 接口仍在 `/api/v1/agent`，可从页面下方“Agent 使用说明”进入。
- **图片代理可以设流量上限**：`IMGPROXY_UPSTREAM_MB_PER_MINUTE`、`IMGPROXY_UPSTREAM_GB_PER_DAY`（或 `site.ts` 的 `DEPLOYMENT.imageUpstreamBudget`），默认不设。
- **修复**：同样的数据每次给出同样的字节（排序遇到并列时补上唯一的次序，API 和 RSS 的 ETag 不再无故变化）；网页转给 api 的请求不再带上逐跳头，`Connection: close` 不再让下一个 POST 失败；`llms.txt` 的接入方式按实际数，不再写成四种。

#### 升级到公开接口 4.0.0（2026 年 10 月 3 日）

- **模型榜、Codex 重置监控和主题页的大事记不再是框架的一部分**，只留在 AIHOT 上。页面（`/leaderboard`、`/codex-reset`）、接口（`/api/v1/codex-resets`、`/api/v1/codex-resets/recent`、`/api/v1/agent/codex-resets`）和 MCP 工具 `<前缀>_get_codex_resets` 都去掉了，MCP 和 `/openapi-v1.json` 的版本号升到 4.0.0。迁移 `0053` 删掉它们的表（`lb_*`、`monitor_*`、`fx_rates`）和设置，定时任务及其执行队列在 worker 启动时自动撤掉，后台运行记录继续保留；要留这些数据的，升级前先备份。公司主题页的标志改成公司名的首字母。
- **行业包有几处变化**，自己改过 `industry/` 的站，合并时对照新文件补上：
  - `site.ts` 多了 `topicsTitle`、`feedbackExample`、`keywords`、`since`、`interfaceVersion`、`POLICY`（使用规则和隐私说明两页的名字与简介、X 帖子算不算全文）、`ABOUT.description`、`ABOUT.sourcesFallback`、`AGENT`、`REPORTS`、`ALERTS`、`SOURCE_DEFAULTS`、`COMMUNITY_FEEDS`、`CARDS`；作者块的两张二维码卡片加了 `kind`，`ABOUT.copyright` 改成反馈页链接前后的两段。
  - 新增 `models.ts`：具名的模型和每一步默认用哪个，原来写在代码里。
  - 网页左上角的标志从 `apps/web/app/components/Logo.tsx` 搬到 `industry/brand/Logo.tsx`（后来搬到 `site/` 下，见上方）。
  - 新增 `public/`：`robots.txt`、`manifest.webmanifest` 原来在代码里生成，OpenAPI 说明原来在 `reference/`，现在都是这里的文件。原来填了 `contactEmail` 就会生成的 `/.well-known/security.txt`，现在要自己放一份 `public/.well-known/security.txt`（后来搬到 `site/` 下，见上方）。
  - 删掉了 `features.ts`、`chronicle.ts` 和 `chronicles/`；`topics.json` 里的 `orgNames`、`leaderboardProvider`、`chronicleTerms` 不再使用，可以删掉。
  - `taxonomy.ts` 的类别可以写 `feedLabel`（分类 RSS 标题里的名字，示例站用“AI 模型”这样的说法）；`ENTITIES` 加了几家公司。当时类别上还可以写 `publicAs`，让它在公开接口里并进另一类；这个字段后来删掉了，改成 `site/site.ts` 的 `PUBLIC_CATEGORIES.merge`（见上方），再写 `publicAs` 通不过类型检查。
- **推送接口的限流可以设置**：`/api/ingest/items` 每个客户端每分钟最多推几次由 `INGEST_RATE_LIMIT` 决定，`docker compose` 默认 10，和以前一样；不用 Docker 时默认不限，前面没有代理限流的话在 `.env` 里设上。
- **不再使用的环境变量**：`ARTIFICIAL_ANALYSIS_API_KEY`、`MONITOR_MODEL`，可以从 `.env` 删掉。

#### 升级到公开接口 3.0.0（2026 年 10 月 3 日）

- **安全阀默认关**：`COLLECT_ENABLED`、`MODEL_CALLS_ENABLED` 只有写成 `true` 才打开，没写就是关。用 `scripts/init-env.ts` 生成的 `.env` 已经有这两行；自己写的 `.env` 没有的话要补上，否则升级后不再采集、不再调用模型。
- **周报月报接口换了形状**：`/api/v1/weeklies`、`/api/v1/monthlies` 的列表和每一期都带 `periodStart`、`periodEnd`，正文改成 `sections[]`（每栏 `label`、`summary`、`items`），不再有 `title`、`themes`，列表的 `limit` 最多 60。读这两个接口的程序要跟着改；MCP 和 `/openapi-v1.json` 的版本号随之升到 3.0.0。
- **精选的机器出口每条新闻一条**：API 的 `mode=selected`、同步接口和精选 RSS 里，同一条新闻只留代表报道，其他报道以 `remove` 出现在同步的变更里（`mode=all` 里还在）。升级前已经入选的旧报道不会被重新整理，等这条新闻再有报道发布时才归并。
- **精选要等去重确认**：分数够了的资料，要等归组确认它不是精选里已有新闻的重复、带来了新信息，才进精选；确认之前只在“全部动态”。归组用的模型回答不合格式时会停在那里，后台“运行”页能看到。
- **一手只看分级**：`T1` 就是一手，`first_party` 不再单独设置；以前单独标成一手的 `T1_5`、`T2` 信源不再算一手，要算就改成 `T1`。
- **行业包多了几项**：`taxonomy.ts` 新增 `RELEASE`、`PLAIN_TERMS`，评论类的类别标 `commentary: true`，`ENTITIES` 可以写 `otherNames`，`CATEGORY_BY_ITEM_TYPE` 不再使用。已经换成别的行业的站，合并时对照 [把它改成你的行业](customize.md) 补上。
- **主题只读 `industry/topics.json`**：迁移会删掉数据库里的 `topics` 表。只改过数据库、没改文件的主题，升级前先写进文件。公司主题只看 `entityId`，`related` 不再使用。
- **日报不再调用模型**：日报按规则编排，周报月报从日报汇编，模型只写总述和栏目导读；已经出过的各期不重写。
- **提示词有改动**：`industry/prompts/` 里的 `structure.md`、`group-*.md`、`story-digest.md`、`report-period.md` 换成了新的写法，`report-daily-lead.md` 删掉了，新加了 `report-period-sections.md`。改过这些提示词的，对照着把自己的改动搬过去。
- **删掉的脚本**：`scripts/delete-sources.ts`、`scripts/regroup-events.ts`、`scripts/enqueue-analysis.ts`。不要的信源在后台暂停；单篇的重新评估、重新归组在后台“内容诊断”里打开这一篇操作。
- **管理员会话绑定登录方式**（迁移 `0041`）：从还没有会话绑定的版本升级后，未绑定的旧会话需要重新登录。此前已试用会话绑定迁移的数据库可直接升级，已有列和绑定会被保留，无需手动修改迁移记录。之后的规则见下方“管理员会话与配置变更”。
- **3.x 的 `/agent` 默认打开 Agent Markdown**，MCP 的接入说明在 `/agent?tab=mcp`；当前接入页见上方“站点文件搬进 `site/`”。
- **飞书内容群只推 `T1`、`T1_5` 信源的精选。**

### 公众号72小时周期升级（2026-11-15）

新增迁移 `0090` 添加1–4320分钟的范围约束（`NOT VALID`），`0091` 单独验证，`0092` 删除原1–1440分钟约束；无历史数据删除或批量回填。先完成迁移，再通过管理更新流程将已确认的公司公众号标为 `company` 并设置4320分钟，保留启停与采集游标。角色变更走原有发布重投影流程。回退旧代码时保留扩展后的约束；旧后台不能保存超过1440分钟的间隔，也不识别新角色，若需完整回退，应依据本次逐源审计恢复角色与间隔，不应直接恢复旧约束来阻断现有4320分钟记录。

### 公司公众号一周周期升级（2026-11-26）

迁移 `0109`–`0111` 将 `mp_account` 且 `publisherRole=company` 的间隔上限扩到 10080 分钟，其余信源的上限维持 4320 分钟。新 worker 从上次成功检查列表的时间按 7 天排程。完成迁移并替换旧 worker 后，对现有公司公众号同步后台显示的间隔和下次列表时间。线上快照共 35 条，含历史暂停源。

```sql
UPDATE sources
SET interval_minutes = 10080,
    next_fetch_at = CASE
      WHEN pg_input_is_valid(cursor->>'lastCheckedAt', 'timestamptz')
        THEN (cursor->>'lastCheckedAt')::timestamptz + interval '168 hours'
      ELSE next_fetch_at
    END,
    updated_at = now()
WHERE kind = 'mp_account' AND config->>'publisherRole' = 'company' AND interval_minutes <> 10080
RETURNING id, enabled, interval_minutes, next_fetch_at;
```

该操作只更新周期字段及更新时间，保留采集游标、已发现待取正文和启停状态。旧 worker 的排程规则是 72 小时。回退时可保留新约束，将上面语句中的目标值和时间偏移分别改为 4320 分钟和 72 小时，再核对后台记录。

### 备份

在 `.env` 里配置 `DB_BACKUP_STORE_*`（任何 S3 兼容的对象存储），每天 04:10 自动备份到那里。`DB_BACKUP_STORE_SECRET_ID`、`DB_BACKUP_STORE_SECRET_KEY`、`DB_BACKUP_STORE_BUCKET`、`DB_BACKUP_STORE_REGION` 四项都要填；不填 `DB_BACKUP_STORE_DOMAIN` 时按腾讯云 COS 拼地址（`<桶名>.cos.<地域>.myqcloud.com`），用其他 S3 兼容存储时，把这个存储桶的访问域名（含桶名，例如 AWS S3 的 `<桶名>.s3.<地域>.amazonaws.com`）填进 `DB_BACKUP_STORE_DOMAIN`。

一次完整备份包含同一时间戳的数据库 `.dump` 和文件包 `.tar.gz`，文件名取自数据库名：Docker 里数据库叫 `aihot`，所以是 `aihot-<时间>.dump` 和 `aihot-files-<时间>.tar.gz`。文件包保留 `uploads/` 以及仍存本地的 `feedback-screenshots/`，不包含图片缓存或本地备份目录。已经转发到飞书的图片只保留数据库中的外部引用，文件包不保存飞书上的图片。

恢复时同时取回这一对文件：使用与数据库版本兼容的 `pg_restore` 将 `.dump` 恢复到空数据库，再把文件包解压到数据目录根目录（Docker 中为 `/data`，非 Docker 使用 `AIHOT_DATA_DIR`，默认 `.data`），保留包内的子目录结构，并确保运行进程可读取这些文件。只恢复数据库不能找回仍由 `local:` 引用的反馈截图；旧备份中没有包含的文件也无法凭数据库引用恢复。

下面的手动导出只包含数据库，不包含上述附件目录：

```bash
docker compose exec -T db pg_dump -U aihot aihot | gzip > myhot-$(date +%F).sql.gz
```

数据都在三个 Docker 卷里：`db`（数据库）、`data`（上传的图片、图片缓存、本地备份）、`caddy`（证书）。`docker compose down` 不会删除它们；`docker compose down -v` 会。

### 看日志

```bash
docker compose logs -f --tail 100 api worker web
```

后台的“运行”页能看到每个定时任务最近的结果，“信源”页能看到每个信源的抓取状况。

运行页每行左侧的「查看 / 核对」可打开完整详情。失败回执、未知回执、投递和任务记录可填写备注并「标记核对完成」，保存核对人、时间和备注；未知回执与投递完成核对后不再计入待核对红点。此操作不把失败改成成功，也不调用模型或重新发送。需要恢复处理时另选「核对并放行重试」或投递处理操作；新一轮失败需要重新核对。

### 管理员会话与配置变更

会话绑定登录方式、登录时的管理员凭据或飞书身份。修改管理员密码、飞书管理员名单或会话密钥后，应重启所有 API 进程，使它们加载相同的新配置；只编辑配置文件不代表正在运行的进程已生效，混用旧代码或旧配置的进程不能提供统一撤权。

有效配置改变后，密码会话不再接受旧密码的授权，飞书会话按登录时实际取得的 union ID 或邮箱检查当前名单（两者任一仍获授权即可）。停用飞书登录应用或更换应用 ID 会使飞书会话失效；只轮换同一应用的 secret 不会使仍获授权的飞书会话退出。轮换或移除 `SESSION_SECRET` 会使两种会话都失效。

鉴权时确认失效的会话会被删除，恢复旧配置也不会让它复活。系统不记录全局凭据变更历史：某次配置变化若从未被进程加载，或在恢复前从未被会话检查观察到，不能据此追溯撤销会话。

## 花多少钱

- **模型**：每条新资料先预筛一次；过了预筛的再评两次分、做一次结构化、写一次标题摘要，然后归组（有相近的报道时才调用），另外还有事件综述、周报月报的总述和精选的全文翻译。空正文、纯链接的 X 帖子不调用写作或翻译模型。日报按规则编排，不调用模型。我们用示范信源在本地试跑，第一次导入的 152 条资料一共用了大约 930 次模型调用。之后每天用多少，取决于你的信源每天更新多少条。后台“模型与评测”页能看到每一步的调用次数和输入输出 token 数。
- **付费采集**（X、公众号、Jina）：按请求计费，默认不启用，填了 key 才会用。
- 所有付费服务都有每分钟、每小时、每天的调用上限（后台“设置 → 付费请求上限”），超过就暂停，不会一夜之间刷爆账单。填 0 表示立即停用这个服务。

## 不用 Docker

需要 Node.js 24.22.1 以上的 24.x 版本和 PostgreSQL 16 或 17，系统用 Linux 或 macOS；Windows 上请在 WSL2 里运行，或者用上面的 Docker 方式。

```bash
npm ci
node scripts/init-env.ts --llm-key <你的模型 API Key>
createdb myhot
```

在 `.env` 里加上：

```bash
DATABASE_URL=postgres://你的用户名@127.0.0.1:5432/myhot
API_BASE_URL=http://127.0.0.1:3001
```

然后：

```bash
node --env-file=.env scripts/migrate.ts
node --env-file=.env scripts/seed.ts
npm run build -w @aihot/web

NODE_ENV=production node --env-file=.env apps/api/src/main.ts          # 接口，3001 端口
NODE_ENV=production node --env-file=.env apps/worker/src/main.ts       # 后台任务
cd apps/web && NODE_ENV=production node --env-file=../../.env server.ts   # 网页，3000 端口
```

三个进程都要带 `NODE_ENV=production`。api 和 worker 不带它就按开发环境运行：启动时不检查生产密钥和管理员密码，`DEV_AUTH_ROLE` 免登录也会生效。

三个进程要一直运行，生产环境用 systemd 或 pm2 守护（守护配置里同样设 `NODE_ENV=production`）。停止 worker 时给它 459 秒（systemd 的 `TimeoutStopSec=459`、pm2 的 `kill_timeout=459000`），覆盖当前队列的 195 秒排空和数据库清理；systemd 还需设 `KillMode=mixed`，只先通知主进程停止接任务，让正在备份的 `pg_dump`、`tar` 自然完成。被提前杀掉的调用结果不明，要等至少半小时自动放行后才会重试。

开发时用带热更新的方式：`npm run dev:api`、`npm run dev:worker`、`npm run dev:web`。开发时想免登录进后台，在 `.env` 里设 `DEV_AUTH_ROLE=admin`（生产环境会拒绝启动）。

### 浏览器测试

前端测试使用本地假 API 与 Chromium、WebKit，需要先构建网页并安装浏览器及系统依赖：

```bash
npm run build -w @aihot/web
npx playwright install --with-deps chromium webkit
node --test apps/web/tests/*.test.ts
```

Linux 上的 WebKit/GStreamer 播放测试视频时会在 `/var/tmp` 创建 `WebKit-Media-*` 缓冲文件。测试环境须允许写入这个目录；若执行沙箱将它挂载为只读，视频请求即使返回 HTTP 200，播放进度也可能一直为 0。浏览器媒体日志会出现 `Could not create temp file` 和 `Read-only file system`。在允许写入该目录的测试环境运行浏览器测试；相关排查结果见 [机器人定制补齐记录](robotics-completion.md#webkit-视频测试排查2026-10-10)。
