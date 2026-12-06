# RoboHot 机器人行业定制记录

更新日期：2026-10-10。机器人行业配置已修改，本地类型检查、后端 688 项、前端构建、前端 44 项及冒烟 30 项均已通过；真实信源试抓有 7 项待处理，生产部署尚未验收。最新结果和剩余事项见 [补齐与验收记录](robotics-completion.md#剩余事项检查2026-10-10)。下文首次定制的检查和环境阻碍保留为历史记录。

## 目标与已确认的范围

面向机器人研发者及准备进入行业的人，覆盖工业、移动、服务、医疗、农业、物流、特种及人形机器人和关键零部件。关注重点公司的产品、模型、融资、应用、合作，以及技术、资讯、论文网站的重要更新。

用户确认：使用本地 `/home/ubuntu/robohot/sunlizon-web/src/robohot/docs/prd/source.json`；预筛收紧到实质机器人相关；沿用模型、产品、行业、论文、教程、观点六类，标签暂不修改；MCP 前缀改为小写 `robohot`。

2026-10-12 后续确认：技术主题和主题标签改为十个机器人方向，补齐四足与具身机器人常用技术；“标签暂不修改”仅记录首次定制范围。当前配置与历史内容处理见 [技术方向说明](custom/robotics-technical-directions.md)。

用户原有五份修改的备份及 diff 在 `../deployment/customize-backup/`。保留 RoboHot 站名、机器人行业词、分类 key、第一人称反馈文案。未改 `.env`、线上数据库、付费服务开关、现有条款和隐私说明。

## 修改清单及原因

| 文件或范围 | 修改 | 原因 |
|---|---|---|
| `site/site.ts` | 统一首页、简介、主题目录、Agent 介绍和关于页中的读者与覆盖范围；MCP 前缀为 `robohot` | 消除泛 AI 定位和不符合实际的信源数量、固定抓取时长说法 |
| `industry/prompts/prefilter.md` | 机器人相关性预筛；泛 AI 模型、硬件、编码与融资需要明确机器人联系；缺材料保留 UNKNOWN | 按用户要求收紧，同时避免把缺正文误当作无关 |
| `industry/prompts/selection-score.md` | 按研发价值、产业应用、融资合作、实机研究判断重要性；压制营销、空泛演示和无证据指标 | 与目标用户、关注内容一致；保留七种内容类型、五维定义、权重表、JSON 契约和安全边界 |
| `industry/prompts/structure.md` | 统一机器人分类与事实抽取，区分本体/组件、模型、研究、教程、经营事件 | 使分类、主题、归组和日报采用一致语义 |
| `industry/prompts/content-understanding.md` | 更新机器人写作要求和例子；静态标签引用与当前 taxonomy 一致 | 消除旧“非 AI”标签与用户当前词表之间的冲突；没有新增标签 |
| `industry/prompts/rules-domain.md`、`summarize-article.md`、`summarize-long-post.md` | 机器人术语、任务、型号、性能条件、使用入口、融资与合作对象；区分仿真/实机、自主/遥操作、演示/交付 | 避免摘要套用聊天模型偏好或夸大商业落地 |
| `industry/taxonomy.ts` | 新增 37 个机器人公司与研究机构主体、身份词典与发布方域名，补充中英文别名 | 新闻可以归到公司主题；新增主体的 `displayTag` 为 null，不扩展标签词表；共享大学域名不绑定单一实验室 |
| `industry/topics.json` | 增加 37 个公司/机构主题；原有技术方向和公司说明收紧到机器人关联 | 提供机器人入口；保留原 slug、实体和标签引用，兼容历史主题 |
| `industry/source-registry.json` | 原始信源文件逐字副本，共 86 个条目 | 保留指定清单、active 建议和来源元数据，便于追溯 |
| `industry/sources.json` | 映射采集类型、真实文章路径、RSS、主体、分级和启停状态 | 原注册表的 web_monitor 等不是本站可执行配置；无法接入的条目暂停，避免把导航当新闻 |
| `docs/robotics-source-access.json` | 86 条逐源接入方式、启停原因、原始 active 标记 | 将“建议关注”与“已有采集配置”分开记录 |
| `docs/robotics-source-web-audit.json` | 86 条外部浏览工具访问结果与重定向 | 保存可访问性证据；明确不是部署服务器或真实采集器验收 |
| `scripts/probe-robotics-sources.py` | 无第三方依赖的 HTTP 连通性探测 | 可在实际服务器复核原网址与配置入口，不调用付费服务 |
| `scripts/check-robotics-sources.ts` | 通过应用的 RSS、网页列表、详情解析器试抓；检查候选条目及样本日期 | 区分“网页可读”与“能够采成有效新闻”；不写数据库、不发布、不调用付费采集或模型 |
| `site/brand/logo.svg`、PNG 图标及 `favicon.ico` | 以机器人头像替换示例星形标记，并同步 512/192/180px 图标与 32px favicon | 浏览器、手机桌面和分享入口不再沿用示例站标记；SVG 为原始矢量资产，保留现有青色配色 |
| `site/brand/nameplates/` | 机器人日报、周报、月报 SVG 与 viewBox | 报头实际文字与行业一致；使用仓库现有 Noto 字体生成路径，保留 accent/ink 引用结构 |
| `site/public/openapi-v1.json` | 公开列表说明改为 robotics items | Agent 对外说明与网站一致，保留接口形状 |
| `tests/`、`apps/web/tests/` | 31 份已有测试的 ai-models/ai-products fixture 对齐用户的 robo-models/robo-products key | 只同步用户已改的分类 key，不改变业务断言；保留仍有效的历史公司示例 |
| `tests/robotics-pack.standalone.test.ts` | 注册表覆盖、配置合法性、全文权限、暂停占位、文章路径、主体与标签引用检查 | 验证整套行业配置的一致性，可在当前缺依赖环境运行 |
| `docs/deploy.md` | 克隆地址改为用户指定 jasonsunai/robohot；说明机器人种子配置和验收限制 | 避免再次下载默认 AI 示例仓库或误信固定出内容时间 |

首次定制完成时，三个标签词表、TAG_SYNONYMS、PLAIN_TERMS、RELEASE 均与用户修改后的备份完全一致。随后按用户确认将 RELEASE 统一为 `robo-products` / “产品更新”，并将 devops 映射为“非机器人/通用工具”。评分门槛仍为 T1 60、T1_5 65、T2 76；没有人工标注样本，不调整门槛。

## 首次定制的信源数量与访问方式（历史记录）

原清单 86 条，原建议 active=true 共 34 条。当前配置如下：

| 采集方式 | 条目数 | 建议启用 | 状态 |
|---|---:|---:|---|
| web_list | 10 | 10 | 外部工具观察到文章路径；使用 HTML 链接选择器和详情页标题/日期回退，真实采集器尚未验证 |
| rss | 6 | 5 | 补充 RSS/Atom 入口；工具识别到部分 XML 类型，但未完成应用解析；另 1 条沿用原暂停建议 |
| x_search | 10 | 0 | 配置账号检索，需 SocialData 凭据和预算；未调用付费服务 |
| external | 60 | 0 | 保留 id 并 isolated；缺具体采集规则、账号 ID，或网页未验证；不会自行抓取 |
| 合计 | 86 | 15 | 71 条暂停，其中 11 条已有 RSS/X 备用配置，60 条等待接入 |

原 34 个建议活跃条目中有 19 条暂未开启；每项原因见接入记录。15 条“建议启用”表示已配置入口，不表示解析验收通过。

网页列表配置包含 Boston Dynamics、Figure、Agility、Apptronik、宇树、智元、MIT CSAIL、Skild AI、清华具身研究院、雷峰网机器人栏目。其文章路径均来自外部工具观察；没有凭空补 CSS 类名。详情日期使用已有 meta/JSON-LD/time 回退，若样本缺日期需要继续核验，不能使用抓取时间冒充发布日期。

RSS/Atom 配置包含 CMU RI、IEEE Robotics、Automated Warehouse、ROS Discourse、Hugging Face LeRobot releases，以及暂停的 Robotics & Automation News。每条实际入口在 `industry/sources.json` 的 feedUrl。

遇到并处理的典型问题：

- Apptronik 原 `/news` 返回 404，改为官方导航中的 `/company/press-releases`，文章限制 `/news-collection/`。
- 智元首页与清华研究院首页不是文章列表，分别改为官方新闻页和 `xwdt.htm`，限制已观察到的详情路径。
- ANYbotics `/feed/` 重定向到 HTML 首页，未冒充 RSS，暂时暂停待接口核验。
- The Robot Report 外部工具遇到 403；浏览工具失败不等于服务器一定无法抓取，暂时暂停待实际网络测试。
- 微信、B站泛首页不能代表具体账号；GitHub/Gitee topics 或机构目录不是时间有序新闻流，均保留为待接入条目。
- Galbot 新闻列表混合微信公众号及其他媒体链接，未把所有出站报道当作官方 T1。
- X 不能靠网页访问结果证明 SocialData 可用，未自动启用，也未发起付费调用。

所有信源的 `site_fulltext` 和 `syndicate_fulltext` 均关闭，只展示摘要和原文链接。

## 首次定制的测试结果与边界（历史记录）

已通过：

- 四项行业配置独立测试：`node --experimental-strip-types tests/robotics-pack.standalone.test.ts`。
- 86 个信源 id 一致、配置 key 支持、主体存在、主题 slug 唯一、标签引用有效。
- 原信源副本与用户指定文件逐字一致；SHA-256：`5a9cce02e2a091c4452c3002ae479db62033f54d440b13941301c914f105a034`。
- 用户标签/同义词/统计配置保留核对、评分权重表不变、JSON 解析、脚本语法、SVG 解析与实际渲染查看、`git diff --check`。

可访问性核验：外部浏览工具对 86 条原始 URL 的记录中，54 条页面可读、32 条工具获取失败。该工具可能渲染或缓存页面；结果不能代表服务器出网，也不能代表解析成功。

当前执行沙箱对原网址及新入口共 90 个去重 URL 的 Python HTTP 探测全部失败，错误为 DNS/出网限制。不能据此说 90 个网站不可访问。该结果保存在忽略目录 `.data/robotics-source-connectivity.json`。

未通过的完整验收：

| 检查 | 当前阻碍 |
|---|---|
| npm run typecheck | 未安装依赖，tsc 不存在 |
| 独立测试数据库 npm test | 当前 Node 22.22.3，不支持项目使用的 --test-global-setup；项目要求 Node 24.11+ |
| web build | 未安装 react-router |
| web tests | 先前尝试 1 项通过、8 项失败，缺 React/workspace 包，不能作为功能验收 |
| smoke | 缺 @aihot/site workspace 包，且本次配置尚未构建部署 |
| 真实 RSS/网页解析 | 脚本启动时缺 fast-xml-parser 等依赖，未进入采集；所有 collectorVerified 保持 false |
| Docker 验收 | 执行沙箱不允许访问宿主 Docker socket |

未停服、重启或修改生产数据，未调用付费模型。上述限制意味着生产内容质量、日期解析、采集成功率及公开页面尚未验收。

## 实际服务器上的验证与应用步骤

先备份现有数据库及配置，保留原来的 `.env`。在仓库根目录执行：

```bash
cd /home/ubuntu/robohot/robohot
python3 scripts/probe-robotics-sources.py
```

HTTP 报告是连通性检查。真实解析需要 Node 24.11+ 与已安装的 npm 依赖：

```bash
npm ci
node --env-file-if-exists=.env scripts/check-robotics-sources.ts
# 检查备用公开源；X 和 external 只记录 skipped，不触发付费调用
node --env-file-if-exists=.env scripts/check-robotics-sources.ts --all
# 单个源，包括原来暂停的 RSS
node --env-file-if-exists=.env scripts/check-robotics-sources.ts --id robotics-automation-news
```

以 `.data/robotics-source-check.json` 的实际结果为准：ok 仅表示抓到候选且首条有日期；仍要看样本是否是文章、日期是否正确。empty、missing_date、failed 均需修正后再启用。脚本不会修改后台信源。

完整检查使用独立测试数据库，不能指向生产库：

```bash
npm run typecheck
DATABASE_URL=postgres://127.0.0.1:5432/robohot_test npm test
npm run build -w @aihot/web
node --test apps/web/tests/*.test.ts
```

数据库 URL 需按实际测试账号、密码和地址填写，库名必须以 `_test` 或 `_ci` 结尾。检查通过后，再按 `docs/deploy.md` 在实际服务器构建：

```bash
docker compose up -d --build
curl --fail http://127.0.0.1:3000/api/health
node scripts/smoke.ts --base http://127.0.0.1:3000
```

只有 Docker 环境已安装依赖时，可在容器中执行真实采集器检查：

```bash
docker compose exec api node scripts/check-robotics-sources.ts
# 容器中的详细检查结果输出在应用工作目录的 .data/ 下
```

后台信源管理必须复核：seed 只补库里缺失的 id，不覆盖已有后台配置，也不删除旧 AI 信源。需要在后台暂停旧的泛 AI 示例源，并对已存在的同 id 信源应用已核验配置；不能认为重构建会自动替换它们。保留旧内容，不做数据库批量删除或历史分类迁移。

再查看首页、全部动态、日报、主题和关于页，核对报头、主题和 RSS；已接入 MCP 的客户端需改用 `robohot_*` 工具名。

## 保留的待决定事项

- 条款、隐私说明仍为模板，需要运营者按实际业务确认；上线日志日期沿用现有值，没有编造此次上线时间。
- 精选门槛需要 100–200 条人工标注样本再校准，当前不改数字。

RELEASE 与 devops 映射已按用户确认修正，详见 [补齐与验收记录](robotics-completion.md#后续用户确认)。其余最新技术待办见该记录末尾的信源试抓和部署检查。

## 后续全量接入授权与最新状态

用户随后明确要求“接入全部信源”，原 active 建议和 15 条旧启用范围不再限制本次工作。最新 86 条逐源排查结果为 60 条有效多样本、2 条有效空列表、24 条外部条件阻碍；配置启用 62 条。上文首次定制的数量、脚本只检查首条及 external 全部跳过均为历史状态。当前脚本检查前三条去重样本并补详情，自定义模块已纳入检查。详细范围和已有数据库同步流程以 [全部信源接入验收](robotics-source-integration.md) 为准。
