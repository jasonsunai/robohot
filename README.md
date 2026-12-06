<p align="center">
  <b>机器人行业资讯，精选热点与每日机器人日报。</b><br>
  面向机器人研发者和准备入行的人，把分散的公司、产品、论文和行业报道整理成可回看、可分享、可订阅的结构化资讯。
</p>

<p align="center">
  <b>简体中文</b> · <a href="README.en.md">English</a>
</p>

<p align="center">
  <a href="https://robohot.news/">访问正式站</a> ·
  <a href="https://robohot.news/daily">机器人日报</a> ·
  <a href="https://robohot.news/hot">热点榜</a> ·
  <a href="https://robohot.news/agent">Agent、RSS 与 API</a> ·
  <a href="docs/deploy.md">自建部署</a>
</p>

<br>

**RoboHot 是一个面向机器人研发者的中文机器人资讯网站。** 它把你关心的机器人公司、产品、论文和行业报道整理成精选资讯、热点事件和每日机器人日报。公开源码与机器人行业配置位于 GitHub。

[访问 RoboHot 正式站](https://robohot.news/) · [GitHub 开源仓库](https://github.com/jasonsunai/robohot) · [查看机器人日报](https://robohot.news/daily) · [热点榜](https://robohot.news/hot) · [Agent、RSS 与 API 接入](https://robohot.news/agent)

## 核心摘要

RoboHot 的目标是把分散在机器人公司、研究机构和行业媒体中的公开信息，整理成一套可回看、可分享、可订阅的结构化资讯。网站通过精选、事件归组和趋势展示，帮助机器人研发者和产品从业者判断近期有哪些产品、模型、论文和合作值得继续阅读。

当前正式站提供在线精选、热点、主题、搜索和日报周报月报，并把相同事件的多篇报道组织到一起。网页之外，RSS、REST API 和 MCP 使用公开读取层提供机器可读的资讯，Agent 可以查询最新内容、搜索结果、事件与报告。

RoboHot 的开源代码基于 AIHOT 框架，附带机器人行业配置和公开信源，适合做自己的机器人资讯站。在线正式站可以直接阅读，自建实例则需要独立配置数据库、模型、信源和部署环境。完整源码、README 与部署文档都在 [GitHub 仓库](https://github.com/jasonsunai/robohot)。

## Key Points

- **RoboHot 是什么。** 它是面向机器人行业的资讯精选、热点追踪与日报网站。
- **适合谁看。** 适合机器人研发、产品从业者和准备进入行业、需要减少信息噪声的读者。
- **如何阅读。** 访问正式站看精选与日报，通过热点和主题继续追踪同一事件与研究方向。
- **如何接入。** 用 RSS 订阅，或用 MCP、REST API 把资讯接进 Agent、脚本和其他应用。
- **如何自建。** GitHub 仓库提供机器人行业配置和部署源码，首次启动导入机器人信源，线上数据不会随仓库附带。

## 为什么做 RoboHot

机器人行业的信息分散在多种渠道。公司官网会发布产品和合作，实验室会公开论文，团队会在 GitHub 更新项目，行业媒体会报道融资和商业化，研究者和公司也会在社交平台持续更新进展。同一条消息往往由多个来源先后转述。

采集太多会制造噪声，只关注几家公司又会漏掉关键进展。RoboHot 将从公开来源收集、判断信息价值、归并同一事件和形成日报连成一条流程，并为入选资料准备中文标题、摘要和推荐理由。

这个流程来自 [AIHOT 开源框架](https://github.com/KKKKhazix/AIHOT)。RoboHot 在此基础上整理了机器人行业分类、主题、企业和术语，以及适合机器人内容的录入、筛选和写作提示词，并提供网页阅读与 Agent 接入入口。

## RoboHot 的功能

### 精选机器人资讯

网站支持按一手、模型、产品、行业、论文、教程和观点浏览。精选条目显示来源、时间、评分、摘要和推荐理由，摘要后面保留原文入口。关于同一事件的报道会归入同一个事件，减少把不同表述当成多个新进展。

来源框架覆盖 RSS、网页列表、JSON 接口、X、微信公众号和外部推送。GitHub 仓库为每种输入方式提供信源配置，并准备了机器人公司网站、实验室论文页和 GitHub 项目发布的采集适配。自动采集和模型调用需部署者在自己的环境中明确开启。

### 机器人热点榜和事件追踪

热点榜把过去 48 小时内讨论较多的事件排在一起，显示热度指数、趋势、参与者、报道来源和 24 小时热度曲线。事件本身有独立页面，可以回看报道时间线、近期进展、AI 综述与关联事件。

热点围绕归组后的事件展示参与来源与热度变化，帮助读者观察同一件事是否得到更多公开来源跟进。事件归组和热度指数不能单独证明事实真伪，也不代表一项技术已经成熟。

### 每日机器人日报、周报和月报

日报每天北京时间 08:00 发布，把当天值得读的机器人动态整理成头条、看点、分类和往期目录；周报和月报从日报中汇编，适合按周或按月回顾。报告保留来源与原文链接，也支持复制分享摘要。

### 主题搜索与中英文阅读

网站按公司与产品、技术方向和内容形态组织主题，并支持搜索、筛选与历史事件归档。中文站和 `/en` 英文站共享同一套公开内容规则；英文稿未就绪时不会用中文内容冒充英文。

### RSS、REST API 与 MCP

正式站提供匿名只读的 RSS、REST API 和 MCP 入口。MCP 可用于让支持远程 MCP 的客户端查询最新资讯、搜索和报告等工具。需要长期同步时，可以先取精选快照，再获取新增、修改和撤选。

### 手机和桌面阅读

桌面端使用左侧导航和多列日报版面，手机端把导航收进标签栏，精选列表保持居中单列阅读。长报告也保留可扫描的标题、分类和目录。

## 如何使用 RoboHot

### 阅读机器人资讯

直接打开 [RoboHot 正式站](https://robohot.news/)，用精选和分类了解最近动态，在热点页追踪同一事件的多篇报道，或读当天日报。想定期收到更新，可以复制精选或日报的 RSS 地址，用支持 RSS 的阅读器订阅。

### 把机器人资讯接入 Agent

需要把机器人资讯接进 Agent 或自己的程序时，从 [Agent 接入页](https://robohot.news/agent)选择 MCP、RSS 或 REST API。正式站列出的公开接入为匿名只读，无需注册或 API Key。

连接 MCP 后，可以要求 Agent 调用 `robohot_get_latest`，查看过去 24 小时重要的几条资讯，并附上 RoboHot 链接。开源实例部署后也会在 `/agent` 提供自身的接入地址。

### 自建机器人资讯站

公开仓库是 [github.com/jasonsunai/robohot](https://github.com/jasonsunai/robohot)，默认 `main` 分支包含可部署源码和机器人行业配置。它基于 AIHOT 的采集、精选、归组和发布框架，自建实例从空数据库开始，首次启动导入机器人信源。

准备 Docker Compose、PostgreSQL 和 Node.js 24.22.1 以上环境，在 GitHub 仓库根目录执行：

```bash
git clone https://github.com/jasonsunai/robohot.git robohot
cd robohot
node scripts/init-env.ts
docker compose up -d --build
```

打开 `http://localhost:3000` 查看网站，后台入口是 `/admin`。在后台检查示例信源，按需要用自己的机器人公司和研究机构替换，再配置兼容 OpenAI 接口的模型，设置 `COLLECT_ENABLED=true` 和 `MODEL_CALLS_ENABLED=true`。需要英文站时另设 `ENGLISH_PUBLIC_ENABLED=true`。这些安全阀只应在明确准备启用采集、模型调用或英文发布时打开。

部署文档要求至少 2 核、4 GB 内存，并建议为中国大陆服务器配置 npm 镜像、Docker 镜像源和可用的出网代理。公开部署前，需要设置自己的域名、联系方式和站点规则，确认每个信源的使用条件，并遵守站点现有的缓存与撤稿策略。源代码采用 MIT 许可证，AIHOT 的品牌和 Logo 不在授权范围内，第三方信源内容归各自权利方所有。

## RoboHot 的使用边界

RoboHot 是一份聚合摘要和阅读索引，模型生成的摘要可以帮助快速筛选，具体技术细节仍应回到原始发布、论文或官方公告核实。热点表示公开来源的讨论分布，不替读者判断一项技术是否成熟。

自建实例的自动采集和模型调用需要按部署说明配置并开启。启用后会产生模型费用，部分来源的采集也可能计费。付费请求受每分钟、每小时和每天的上限约束。建议先用少量信源试跑，核对采集结果、摘要和分类。

下一步继续验证三件事：更多机器人公司和研究机构的公开来源能否稳定进入同一条资讯链，事件归组与长期主题追踪是否准确，网页、RSS、API、MCP 和英文出口是否始终遵循同一套公开与撤稿规则。把采集和写作做成可观察、可校准的流程，读者才能保留自己的判断。

## 把它改成你的行业

最省事的办法：打开你的 Agent（Claude Code、Codex 都可以），把这个仓库交给它，然后说：

```text
请读 AGENTS.md 和 docs/customize.md，把这个站改成「XX 行业」的热点站。
我关心的是：……（写你想盯的信源、你觉得什么消息重要、什么不重要，越具体越好）。
改完帮我跑 npm run typecheck、npm test 和 node scripts/smoke.ts，并告诉我还需要我自己决定哪些事。
```

要改的东西几乎都在 [`site/`](site/) 和 [`industry/`](industry/) 这两个文件夹里，代码基本不用动：

| 文件 | 改什么 |
|---|---|
| `site/site.ts` | 站名、行业词、出刊时间、首页文案、关于页、条目与日报周报月报上的说法、公开接口的分类 |
| `industry/taxonomy.ts`、`industry/topics.json` | 分类、标签、主题 |
| `industry/sources.json` | 首次启动时导入的信源 |
| `industry/prompts/` | 精选标准和写作要求。**你的行业 KnowHow，就写在这里** |
| `industry/selection.ts` | 入选门槛 |
| `site/models.ts` | 每一步默认用哪个模型（不改也行：都用 `.env` 里配的那一个） |
| `site/brand/`、`site/pages/`、`site/public/`、`site/changelog.json` | 图标与 Logo，使用规则和隐私说明，`robots.txt` 这类发布在网站根目录的文件，更新日志 |
| `modules/` | 框架里没有、只有你的站要的功能，做成模块放在这里，见 [架构](docs/architecture.md#模块) 的“模块” |

最值得花时间的是评分标准（`industry/prompts/selection-score.md`）和门槛：拿一两百条你自己标注过的资料，用 `scripts/eval-selection.ts` 跑一遍，看它选得准不准，再回去改。怎么做写在 [精选与校准](docs/selection.md) 里。

## 文档

| 文档 | 内容 |
|---|---|
| [把它改成你的行业](docs/customize.md) | 站名、分类、主题、信源、提示词、门槛、模型、品牌，一步一步来 |
| [信源](docs/sources.md) | 六种信源怎么配，分级和全文，抓取频率，旧文和存档，固定起点 `publishedAfter`，外部推送接口 |
| [精选与校准](docs/selection.md) | 一条资料怎么变成精选、怎么编进日报周报月报，怎么用自己的样本校准 |
| [事件归组与关系评测](docs/grouping.md) | 事件关系怎么判断，怎么用自己标注的成对样本评测 |
| [综述评测](docs/story-digest-evaluation.md) | 改事件综述提示词前，怎么在同一批事件上并排比较 |
| [部署](docs/deploy.md) | Docker、域名和 HTTPS、中国大陆、更新、备份、花多少钱，不用 Docker 时在 Linux、macOS（Windows 用 WSL2）上怎么跑 |
| [架构](docs/architecture.md) | 三个进程、几条不变的规则、目录、模块、数据库迁移、对外出口、测试 |

技术栈：Node.js 24 · TypeScript · React Router（服务端渲染）· Fastify · PostgreSQL · pg-boss · Tailwind CSS · Docker Compose。

## 交流与贡献

部署和使用问题、功能建议与内容纠错，可以到 [GitHub Issues](https://github.com/jasonsunai/robohot/issues) 提交。准备改代码前，先看 [贡献说明](CONTRIBUTING.md)；安全漏洞请走 [私密报告入口](SECURITY.md)。

## 许可

代码使用 [MIT 许可证](LICENSE)。AIHOT 的名字和 Logo 不在许可范围内，第三方信源内容归各自权利方所有。字体有自己的许可，见 [NOTICE](NOTICE)。

## 参考资料

- [RoboHot 正式站](https://robohot.news/)
- [RoboHot GitHub 开源仓库](https://github.com/jasonsunai/robohot)
- [部署文档](docs/deploy.md)
- [AIHOT 开源资讯框架](https://github.com/KKKKhazix/AIHOT)
