# 全部机器人信源接入验收

> 2026-10-12 暂停源复核已完成，当前仓库共启用 118 条、暂停 53 条；详见 [最新简报](custom/source-connection-audit-2026-10-12.md)。
> 本页记录原有 86 条信源的接入验收。本次融资/估值榜补齐后的清单与数量见 [排行榜核对记录](robotics-ranking-coverage.md)，当前逐源状态见 [robotics-source-access.json](robotics-source-access.json)。


本次按用户“接入全部信源”的要求处理原清单 86 条，不再按原 `active` 建议限制接入。登记副本 `industry/source-registry.json` 保留原样。2026-10-10 的真实读取检查与逐源复测结果：**60 条有有效样本，2 条有效空列表，62 条已在种子配置启用，24 条仍受外部条件阻碍并暂停**。不能称为 86 条全部接通，也不代表生产数据库已同步或生产采集已运行。

之前 15 条配置只通过 8 条首样本检查；本次修复日期、列表、标题和入口后，其中 14 条通过，ROS Discourse 因明确 IP 限制暂停。另接通 48 条，启用总数净增加 47。63 条配置发生变化。实际方式为网页列表 32、RSS 14、JSON 6、自定义模块 10；所有配置的全文展示和再分发保持关闭。

## 检查范围与证据

使用应用的 RSS、HTML 列表、JSON 读取器，以及 `modules/robotics-sources/backend/read.ts`。按正式采集的地址准入与身份去重检查，每个非空源取前三条真实样本，按需要访问详情补标题/日期，共验证 **180 条样本**。不使用抓取时间冒充发布日期。中文无时区接口日期按来源规则读取，模块中明确为北京时间。`no_updates` 只说明文档/接口有效且当前列表为空，不能作为文章样本通过；目前是 Asian Robotics Review 和 Fourier Intelligence。

机器可读结果和实际标题、链接、日期在 [逐源记录](robotics-source-access.json)。`connectionVerified` / `collectorVerified` 表示真实读取和格式检查通过；`sampleVerified` 单独表示存在有效文章样本。记录不是完整生产采集、所有条目、内容质量或持续可用性保证。原 [外部浏览记录](robotics-source-web-audit.json) 是历史证据，不能替代本次真实采集器检查。原清单的 `recommendedActive` 仅保留历史建议，不控制本次启用。

可复测（只读公共源，不写数据库、排队、发布或调用模型/付费采集）：

```bash
node --env-file-if-exists=.env scripts/check-robotics-sources.ts --all
node --env-file-if-exists=.env scripts/check-robotics-sources.ts --id tum-mirmi
```

全量报告写入忽略目录 `.data/robotics-source-check.json`，单源报告写入独立文件，避免覆盖全量结果。全量包含被阻断源时会返回非零；应查看具体状态，不能将非零误当代码测试失败。本次综合记录合并全量检查与较晚的单源复测，保留各源 `checkedAt`。

## 已处理的接入问题

- 用真实列表节点和文章日期替换原首页/宽泛选择器：Agility、Apptronik、宇树、智元、清华研究院和雷峰网的日期/空列表问题已通过多样本复测。
- 使用公开 RSS 或接口解决前端渲染问题：The Robot Report、Sanctuary、36氪、Stack Exchange、Leju、RobotEra、D-Robotics 等。TRI 使用其官方 Medium 研究博客，范围不是整个官网新闻。
- 银河通用官网混有媒体转载，保留明确标注本公司为发布方的卡片。OFweek 从详情获取正确中文标题。ModelScope 使用实际文章标题，Robot 24/7 排除同文分类路径副本。
- ETH 与 TUM 改为官网现有新闻卡片并读取列表日期，TUM 排除未来活动卡片。曾出现连接超时，后续普通 Node 运行复测成功；没有据此修改 TLS 校验或全局网络选项。
- Reddit 人形机器人社区 `/new/.rss` 返回 429，改用验证可读的 `/.rss?sort=new`。GitHub 曾因重复预览耗尽匿名配额，配额重置后正式接口复测通过；未把限流响应当空列表。

## 自定义模块及覆盖边界

模块在 `site/modules/` 注册，通过现有 worker 定时任务及后台“抓取一次”接入，不改共享采集框架。它继续经过公共请求防护、现有资料入库、身份判重、时间线和处理队列；不在页面访问时调用模型，不提供绕过付费回执的接口。定时任务只在 `COLLECT_ENABLED=true` 时执行，每十分钟查一次到期源并串行读取，实际抓取遵守源间隔。错误记入 `fetch_runs` 和信源健康，后续按原间隔再运行，没有额外重试/付费兜底。

首次导入按配置最多 8 条、默认过去 12 个月的存量，标注 first-import；之后只接纳首次初始化前 48 小时以内或之后的新身份，已存身份仍可接受纠正。验证了关闭采集不请求、暂停源不请求、重复不新增、旧存量不持续进入付费处理、新内容可排队、失败记录和同步幂等。

具体范围：

- GitHub 两个 topics：每次发现最近更新的 10 个仓库，各读取最近 3 个正式 release；Open Robotics 同样读取 osrf 最近 pushed 的 10 个仓库的 releases。不把仓库更新时间、提交或 star 数当新闻，不能宣称覆盖所有仓库。ROS Index 对应官方 ros/rosdistro 的 releases。匿名配额有限，可在服务器配置现有 `GITHUB_TOKEN`；不要高频重复全量预览。
- PKU EPIC / Berkeley AUTOLAB：仅采官方实验室页面列出的最近 30 个 arXiv 论文，使用 arXiv `published`；不覆盖无日期首页公告或所有论文类型。
- Astribot：按官方前端公开的时间戳签名调用新闻接口，只采 RELEASE 状态与真实发布时间。Guyue 使用官方“最新”列表表单；Fourier 只采新闻文章及外链卡片，不把视频卡片当文章，当前列表为空。
- 五个 B 站账号已核验 UID 并实现公开 WBI 签名；LimX 与 RobotEra 的视频元数据复测通过，其余三个仍被风控拒绝。视频只收标题、简介、原链接和日期，不下载或生成字幕。原清单中 WeChat/Bilibili 的 **微信部分均未因此接通**，需另外提供公众号 ID 和授权服务。
- 36氪综合订阅、TRI 综合研究博客、ModelScope 社区等仍由原后端机器人相关性预筛筛选。没有擅自修改重要性标准或门槛。

## 尚未接通的外部条件

| 范围 | 数量 | 阻碍与需要的动作 |
|---|---:|---|
| X 账号 | 10 | 已有查询；缺 SOCIALDATA_API_KEY 和用户确认的付费预算 |
| 独立公众号 | 3 | 已有昵称；缺唯一 ghid/wxid、DAJIALA_KEY 和付费预算 |
| B 站宇树、智元、古月居 | 3 | 已有 UID 与签名；真实 API 返回 -352 或 HTTP 412，需要已授权 Cookie 或获准出口后复测 |
| ANYbotics、ROS Discourse、NVIDIA 论坛 | 3 | HTTP 403；两个 Discourse 响应明确为 IP 临时限制，需获准代理/解除限制 |
| Physical Intelligence、亿欧 | 2 | HTTP 429/202 浏览器挑战，需允许访问的出口或授权接口；PI 空的代码 releases 不冒充博客接通 |
| 高工机器人 | 1 | 登记域名 TLS 证书过期，HTTP 不通；需确认有效官方域名或等上游修复 |
| Stanford Robotics | 1 | 老首页无当前有可靠日期的新闻流，论文仅年份/PDF；需有效的官方日期入口 |
| Gitee Robotics | 1 | 目录 WAF、匿名搜索连已知仓库也返回空，需有效授权发现接口或用户指定具体仓库 |

第三方凭据需放服务器 `.env` 或 `collectors.env`，不要在聊天/版本库中提交。既有 `EGRESS_PROXY_URL` 可用于已获准的代理；B 站新增可选 `BILIBILI_COOKIE` 已写入 `.env.example`。提供 Cookie 不保证平台解除风控，必须再跑真实检查。付费 X/公众号仍使用框架原有回执和预算；用户未确认服务/预算前保持暂停。

## 应用到已有数据库

seed 只新增不存在的 ID，不覆盖现有配置。本次提供 [同步脚本](../modules/robotics-sources/scripts/sync.ts)，默认只显示待变更计划，且要求显式 `DATABASE_URL`，不使用隐含数据库目标：

```bash
# 先在服务器设置正确的 DATABASE_URL，并核对下列只读计划
COLLECT_ENABLED=false MODEL_CALLS_ENABLED=false node --env-file-if-exists=.env modules/robotics-sources/scripts/sync.ts
# 核对后应用；命令不启动 worker、不请求源或模型
COLLECT_ENABLED=false MODEL_CALLS_ENABLED=false node --env-file-if-exists=.env modules/robotics-sources/scripts/sync.ts --apply
```

现有源仅同步采集类型、配置、启停与参与模式，重置抓取健康/到期状态，记录审计；源名、分级、主体、间隔、全文许可、资料、游标及无关源保留。类型/参与模式改变时按既有机制排队重投影；不删除旧文章或数据库状态，没有新迁移。已有运营者自改的级别、频率、全文许可仍需在后台核对。无关的旧 AI 示例源不会被自动删除或暂停，应由运营者确认。

当前 `.env` 没有显式 DATABASE_URL，Compose 仅 Caddy 在运行；没有对生产数据库执行同步，也没有启动生产 worker。模型/采集开关原已为 true，测试和冒烟都用进程环境覆盖为 false，不修改现有 `.env`。需明确实际数据库与运行方式，再执行生产同步、部署和站点冒烟。

## 逐源结果

“启用”只指 `industry/sources.json` 的种子配置。各源具体样本、时间、范围和下一步见 JSON。

| 信源 ID | 类型 | 配置启用 | 验收状态 | 实际入口 / 未通过原因 |
|---|---|---|---|---|
| `boston-dynamics` | web_list | 是 | 样本通过 | [入口](https://bostondynamics.com/blog/) |
| `figure-ai` | web_list | 是 | 样本通过 | [入口](https://www.figure.ai/news) |
| `agility-robotics` | web_list | 是 | 样本通过 | [入口](https://www.agilityrobotics.com/latest-press) |
| `apptronik` | web_list | 是 | 样本通过 | [入口](https://apptronik.com/company/press-releases) |
| `sanctuary-ai` | rss | 是 | 样本通过 | [新闻页](https://sanctuary.ai/news/) · [采集 RSS](https://sanctuary.ai/feed/) |
| `anybotics` | rss | 否 | 访问被拒绝 | [入口](https://www.anybotics.com/feed/) |
| `dexterity` | web_list | 是 | 样本通过 | [入口](https://dexterity.ai/blog) |
| `intrinsic` | web_list | 是 | 样本通过 | [入口](https://www.intrinsic.ai/blog) |
| `fourier-intelligence` | external | 是 | 有效空列表，官网也暂无内容 | [新闻中心](https://www.fftai.com/fourier/newsroom)；原 `/news` 显示页面不存在 |
| `ubtech-robotics` | web_list | 是 | 样本通过 | [入口](https://www.ubtrobot.com/en/news-list) |
| `unitree-robotics` | web_list | 是 | 样本通过 | [入口](https://www.unitree.com/cn/news/) |
| `agibot` | web_list | 是 | 样本通过 | [入口](https://www.agibot.com/news) |
| `galbot` | web_list | 是 | 样本通过 | [入口](https://www.galbot.com/news) |
| `limx-dynamics` | web_list | 是 | 样本通过 | [入口](https://www.limxdynamics.com/zh/news) |
| `leju-robotics` | json_list | 是 | 样本通过 | [入口](https://www.lejurobot.com/api/news?type=latest&page=1&limit=30&locale=zh) |
| `astribot` | external | 是 | 样本通过 | [入口](https://www.astribot.com/news) |
| `engineai` | web_list | 是 | 样本通过 | [入口](https://www.engineai.com.cn/about-news-media.html) |
| `beijing-humanoid-robot-innovation-center` | web_list | 是 | 样本通过 | [入口](https://www.x-humanoid.com/news.html) |
| `robotera` | json_list | 是 | 样本通过 | [入口](https://www.robotera.com/prod-api/api/v1/robotera/getNewsList?pageNum=1&pageSize=30&site=1) |
| `mit-csail` | web_list | 是 | 样本通过 | [入口](https://www.csail.mit.edu/news) |
| `cmu-robotics-institute` | rss | 是 | 样本通过 | [入口](https://www.ri.cmu.edu/feed/) |
| `stanford-robotics` | external | 否 | 缺当前日期入口 | 原 robotics.stanford.edu 首页最新动态停留在 2015 年，论文页只提供年份/PDF；官方新闻替代入口被挑战或拒绝访问，不能伪造发布日期。 |
| `berkeley-autolab` | external | 是 | 样本通过 | [入口](https://autolab.berkeley.edu/publications.shtml) |
| `toyota-research-institute-robotics` | rss | 是 | 样本通过 | [入口](https://medium.com/feed/toyotaresearch) |
| `eth-zurich-robotic-systems-lab` | web_list | 是 | 样本通过 | [入口](https://rsl.ethz.ch/) |
| `physical-intelligence` | external | 否 | 浏览器挑战 | 官网博客返回 HTTP 429 / Vercel 浏览器挑战。官方 openpi releases.atom 可访问但为空，且仅代表代码发布，不能证明博客接通。 |
| `skild-ai` | web_list | 是 | 样本通过 | [入口](https://www.skild.ai/blogs) |
| `fieldai` | web_list | 是 | 样本通过 | [入口](https://www.fieldai.com/blog-archive) |
| `tum-mirmi` | web_list | 是 | 样本通过 | [入口](https://www.mirmi.tum.de/en/mirmi/home/) |
| `tsinghua-embodied-intelligence-and-robotics-institute` | web_list | 是 | 样本通过 | [入口](https://eir.tsinghua.edu.cn/xwdt.htm) |
| `pku-epic-lab` | external | 是 | 样本通过 | [入口](https://pku-epic.github.io/) |
| `pku-intelligent-robotics-open-laboratory` | web_list | 是 | 样本通过 | [入口](https://robotics.pkusz.edu.cn/) |
| `shanghai-ai-laboratory-embodied-intelligence` | web_list | 是 | 样本通过 | [入口](https://www.shlab.org.cn/info) |
| `shenyang-institute-of-automation-cas` | web_list | 是 | 样本通过 | [入口](https://sia.cas.cn/xwzx/zhxw/) |
| `fudan-multimodal-embodied-intelligence` | web_list | 是 | 样本通过 | [智能机器人与先进制造创新学院新闻](https://ciram.fudan.edu.cn/xwdt/list.htm) |
| `zhejiang-university-robotics` | web_list | 是 | 样本通过 | [入口](https://rob.zju.edu.cn/) |
| `harbin-institute-of-technology-robotics` | web_list | 是 | 样本通过 | [入口](https://robot.hit.edu.cn/tpxw/list.htm) |
| `the-robot-report` | rss | 是 | 样本通过 | [入口](https://www.therobotreport.com/feed/) |
| `ieee-spectrum-robotics` | rss | 是 | 样本通过 | [入口](https://spectrum.ieee.org/feeds/topic/robotics.rss) |
| `robotics-24-7` | web_list | 是 | 样本通过 | [入口](https://www.robotics247.com/news) |
| `automated-warehouse` | rss | 是 | 样本通过 | [入口](https://www.automatedwarehouseonline.com/feed/) |
| `robotics-automation-news` | rss | 是 | 样本通过 | [入口](https://roboticsandautomationnews.com/feed/) |
| `robohub` | rss | 是 | 样本通过 | [入口](https://robohub.org/feed/) |
| `asian-robotics-review` | rss | 是 | 有效空列表 | [入口](https://asianroboticsreview.com/feed) |
| `ggii-robotics` | external | 否 | 上游 TLS 失效 | 登记域名 www.gg-robot.com 的 TLS 证书过期；HTTP 入口连接被拒绝。未关闭 TLS 校验。 |
| `leaderobot` | web_list | 是 | 样本通过 | [入口](https://www.leaderobot.com/) |
| `ofweek-robotics` | web_list | 是 | 样本通过 | [入口](https://robot.ofweek.com/) |
| `leiphone-robotics` | web_list | 是 | 样本通过 | [入口](https://www.leiphone.com/category/robot) |
| `jazzyear` | web_list | 是 | 样本通过 | [入口](https://www.jazzyear.com/article_list.html) |
| `36kr-embodied-intelligence` | rss | 是 | 样本通过 | [入口](https://www.36kr.com/feed) |
| `eo-intelligence-robotics` | external | 否 | 浏览器挑战 | 官网与订阅探测返回 HTTP 202 JavaScript 挑战页，未取得文章列表。 |
| `new-strategy-robotics` | web_list | 是 | 样本通过 | [入口](https://www.chinaagv.com/news/) |
| `ros-discourse` | rss | 否 | IP 被限制 | [入口](https://discourse.openrobotics.org/latest.rss) |
| `robotics-stack-exchange` | json_list | 是 | 样本通过 | [入口](https://api.stackexchange.com/2.3/questions?site=robotics&sort=creation&order=desc&pagesize=30) |
| `nvidia-robotics-developer-forum` | rss | 否 | IP 被限制 | [入口](https://forums.developer.nvidia.com/c/agx-autonomous-machines/isaac/67.rss) |
| `github-robotics-topic` | external | 是 | 样本通过 | [入口](https://api.github.com/search/repositories?q=topic:robotics) |
| `github-embodied-ai-topic` | external | 是 | 样本通过 | [入口](https://api.github.com/search/repositories?q=topic:embodied-ai) |
| `reddit-r-robotics` | rss | 是 | 样本通过 | [入口](https://www.reddit.com/r/robotics/.rss) |
| `reddit-r-humanoidrobotics` | rss | 是 | 样本通过 | [入口](https://www.reddit.com/r/humanoidrobotics/.rss?sort=new) |
| `ros-index` | json_list | 是 | 样本通过 | [入口](https://api.github.com/repos/ros/rosdistro/releases?per_page=30) |
| `open-robotics-github` | external | 是 | 样本通过 | [入口](https://api.github.com/orgs/osrf/repos) |
| `hugging-face-lerobot` | rss | 是 | 样本通过 | [入口](https://github.com/huggingface/lerobot/releases.atom) |
| `guyuehome` | external | 是 | 样本通过 | [入口](https://www.guyuehome.com/) |
| `agiros` | json_list | 是 | 样本通过 | [入口](https://gitee.com/api/v5/repos/agiros/agiros/releases?per_page=30) |
| `gitee-robotics` | external | 否 | 缺有效发现接口 | 公开 topics 页面被 WAF 拒绝；匿名官方搜索对 robotics/robot/AimRT 均返回空数组，不能据此证明目录有效。AGIROS 的具体仓库 releases 已单独接入。 |
| `openi-community` | rss | 是 | 样本通过 | [入口](https://www.openi.org.cn/feed/) |
| `modelscope-robotics` | web_list | 是 | 样本通过 | [入口](https://modelscope.csdn.net/) |
| `d-robotics-developer-community` | json_list | 是 | 样本通过 | [入口](https://forum.d-robotics.cc/latest.json) |
| `chelsea-finn` | x_search | 否 | 缺凭据/预算 | [入口](https://x.com/chelseabfinn) |
| `sergey-levine` | x_search | 否 | 缺凭据/预算 | [入口](https://x.com/svlevine) |
| `pieter-abbeel` | x_search | 否 | 缺凭据/预算 | [入口](https://x.com/pabbeel) |
| `russ-tedrake` | x_search | 否 | 缺凭据/预算 | [入口](https://x.com/RussTedrake) |
| `ken-goldberg` | x_search | 否 | 缺凭据/预算 | [入口](https://x.com/Ken_Goldberg) |
| `deepak-pathak` | x_search | 否 | 缺凭据/预算 | [入口](https://x.com/pathak2206) |
| `physical-intelligence-social` | x_search | 否 | 缺凭据/预算 | [入口](https://x.com/physical_int) |
| `the-humanoid-hub` | x_search | 否 | 缺凭据/预算 | [入口](https://x.com/TheHumanoidHub) |
| `agility-robotics-social` | x_search | 否 | 缺凭据/预算 | [入口](https://x.com/agilityrobotics) |
| `apptronik-social` | x_search | 否 | 缺凭据/预算 | [入口](https://x.com/Apptronik) |
| `unitree-wechat-bilibili` | external | 否 | B 站风控 | [入口](https://space.bilibili.com/521974986) |
| `agibot-wechat-bilibili` | external | 否 | B 站风控 | [入口](https://space.bilibili.com/3494380742642452) |
| `galbot-wechat` | mp_account | 否 | 缺账号 ID/凭据/预算 | 公众号名称已配置；缺唯一 ghid/wxid、DAJIALA_KEY 和付费预算，不能靠昵称确定账号。 |
| `limx-dynamics-wechat-bilibili` | external | 是 | 样本通过 | [入口](https://space.bilibili.com/1172054289) |
| `leju-robotics-wechat` | mp_account | 否 | 缺账号 ID/凭据/预算 | 公众号名称已配置；缺唯一 ghid/wxid、DAJIALA_KEY 和付费预算，不能靠昵称确定账号。 |
| `robotera-social` | external | 是 | 样本通过 | [入口](https://space.bilibili.com/3546561487309464) |
| `guyuehome-wechat-bilibili` | external | 否 | B 站风控 | [入口](https://space.bilibili.com/386919562) |
| `leaderobot-wechat` | mp_account | 否 | 缺账号 ID/凭据/预算 | 公众号名称已配置；缺唯一 ghid/wxid、DAJIALA_KEY 和付费预算，不能靠昵称确定账号。 |

## 本地检查

- `npm run typecheck`：通过。
- `PGHOST=/var/run/postgresql DATABASE_URL=postgres:///robohot_test npm test`：完整最终复跑 **701/701** 通过（包含模块读取、首次归档/去重/旧文边界/健康、调度、安全阀、数据库同步与行业配置检查）。
- `npm run build -w @aihot/web`：通过；对应前端测试 44/44 通过（包含 Chromium/WebKit 原生视频）。
- 使用同步后的独立测试库启动 API 与生产构建网页，`node scripts/smoke.ts --base http://127.0.0.1:3000`：30/30 通过，结束后停止临时进程。
- 在 `robohot_sources_20261010_ci` 导入原 86 条配置，CLI 只读预览准确显示 63 条更新；应用后 86 条/启用 62 条，再次预览变更为 0。源全文许可关闭、文章 0、付费回执及尝试 0；审计 149 条对应基线导入 86 + 更新 63。该库仅用于本次演练。
- 测试与冒烟均关闭模型、通知、IndexNow，采集测试只使用注入的本地数据或本地假服务，真实公开源另用只读检查脚本验证。

最终复跑前，一次并行运行期间既有 `error-logging.test.ts` 子进程超过其 10 秒退出期限；它已输出预期脱敏日志，单独原样复测 3/3 通过（总耗时约 3.1 秒）。随后完整复跑 701/701 通过；没有调整测试期限或业务代码。


`git diff --check` 通过。登记清单 SHA-256 仍为 `5a9cce02e2a091c4452c3002ae479db62033f54d440b13941301c914f105a034`，未改原始信源名单或历史 active 建议。没有启动生产采集、模型处理、推送或部署；真实模型质量、人工门槛校准、条款确认及生产上线属于后续验收。

## 三个信源链接复核（2026-10-10）

- Sanctuary AI：原登记的带 www 新闻链接正常跳转至 [现新闻页](https://sanctuary.ai/news/)，[RSS](https://sanctuary.ai/feed/) 复测取得 10 条候选，前三条样本有效。网页与 XML 订阅是不同用途的地址，无须修改采集入口。
- 傅利叶：原 `/news` 虽然 HTTP 200，但 Chromium 实际页面为“页面不存在 / 404”。[当前新闻中心](https://www.fftai.com/fourier/newsroom) 的页面标题为“新闻中心”，正文为“暂无内容 / 敬请期待更新”。捕获其真实请求，全部及 1/2/3/4 各分类、中文 `lang=zh_CN`、`Accept-Language=zh_CN` 返回总数 0，与当前模块 API 一致；无 www 主机与连字符语言探测也为空。当前证据支持官网公开新闻接口暂无内容，不能断言上游永久无新闻，也不能把它描述为文章采集已经验收。未增加浏览器渲染兜底、重试或付费服务。
- 复旦：原登记为学校主页，实际采集的是 [复旦大学智能机器人与先进制造创新学院（CIRAM）新闻页](https://ciram.fudan.edu.cn/xwdt/list.htm)。复测取得 15 条候选、前三条有效。明确限于该学院新闻，不将其称为全校或某个特定实验室的完整研究更新。

逐源 JSON 增补 `currentWebsiteUrl`，用于区分当前可供人阅读的官方页面、原始登记 URL 与采集接口。原登记副本保留原样，运行配置和采集代码均未改变；没有修改生产数据库。最新复核时间与样本已同步至 JSON。
