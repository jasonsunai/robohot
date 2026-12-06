# 融资榜与估值榜信源补齐

核对时间：2026-10-12T02:34:47.615680Z。只参考 [融资排行榜](https://www.robothub.app/zh/rankings/funding) 和 [估值排行榜](https://www.robothub.app/zh/rankings/valuation)，企业官网逐个读取企业详情页右上角的 Website。自由度榜不属于本次范围；原有其他企业、研究机构与信源保留。

融资榜 99 家，估值榜 38 家，去重后 99 家。原有 13 家已登记且有启用的官方信源；另外 86 家中，85 家已新增信源配置（65 家至少一个渠道采集验证通过并启用，20 家所有渠道保持暂停），1 家官网待确认。

用户确认：无法验证采集的企业先登记并暂停；灵巧科技缺少 Website，标记待确认，不猜测官网。天链机器人的英文名及 PNDbotics 的中文名未确认，主题页暂保留榜单名称；天链机器人排列在已确认英文名的企业之后。

本次也补齐了企业实体、主题与身份词典。国内企业采用“英文名/中文名”，上述两项名称待确认的企业除外。公司与产品分组按英文名 A–Z 排列，数字开头在字母之前。实体 ID 使用站内统一命名；核对表同时保留 RobotHub 原始 slug，避免因名称或路径不同漏查同一企业。

2026-10-12 网页接通复核见 [本次简报](custom/source-connection-audit-2026-10-12.md)。榜单本身沿用原快照，只有接通状态更新。

> 2026-10-15：按[129 条暂停源接通简报](custom/paused-129-reconnection-2026-10-15.md) 更新下表状态及同主体视频渠道；排行榜快照、排名与企业范围保持不变。启用只表示仓库配置通过短时读取验证，运行库未同步，持续采集未验收。

## 核对清单

“已启用”仅表示仓库配置有真实解析证据；“暂停”仅登记官方入口，不会被定时采集，也不参与精选。国家字段沿用排行榜信息，不作为注册地或总部的独立判断。详细采集证据、暂停原因见 [逐源状态](robotics-source-access.json)，完整排行榜快照及企业映射见 [核对数据](robotics-ranking-coverage.json)。

| 企业 | 融资榜 | 估值榜 | 官网 | 状态 / 信源 ID |
|---|---:|---:|---|---|
| [Figure AI](https://www.robothub.app/zh/companies/figure-ai) | 1 | 1 | [Website](https://www.figure.ai) | 原有已登记：`figure-ai` |
| [NEURA Robotics](https://www.robothub.app/zh/companies/neura-robotics) | 2 | 2 | [Website](https://neura-robotics.com/) | 新增已启用（至少一个渠道）：`neura-robotics` |
| [Galbot/银河通用机器人](https://www.robothub.app/zh/companies/galbot) | 3 | 6 | [Website](https://www.galbot.com) | 原有已登记：`galbot` |
| [Apptronik](https://www.robothub.app/zh/companies/apptronik) | 4 | 4 | [Website](https://apptronik.com) | 原有已登记：`apptronik`, `apptronik-social` |
| [X Square Robot/自变量机器人](https://www.robothub.app/zh/companies/x-square-robot) | 5 | 7 | [Website](https://x2robot.com/) | 新增已启用（至少一个渠道）：`x-square-robot` |
| [AI² Robotics/智平方](https://www.robothub.app/zh/companies/zhipingfang) | 6 | 8 | [Website](https://ai2robotics.com/) | 新增已启用（至少一个渠道）：`ai2-robotics` |
| [Unitree Robotics/宇树科技](https://www.robothub.app/zh/companies/unitree) | 7 | 3 | [Website](https://www.unitree.com) | 原有已登记：`unitree-robotics` |
| [Spirit AI/千寻智能](https://www.robothub.app/zh/companies/spirit-ai) | 8 | 10 | [Website](https://www.spirit-ai.com/) | 新增已启用（至少一个渠道）：`spirit-ai` |
| [RobotEra/星动纪元](https://www.robothub.app/zh/companies/robot-era) | 9 | 15 | [Website](https://www.robotera.com/) | 原有已登记：`robotera` |
| [Agility Robotics](https://www.robothub.app/zh/companies/agility-robotics) | 10 | 13 | [Website](https://agilityrobotics.com) | 原有已登记：`agility-robotics`, `agility-robotics-social` |
| [TARS Robotics/它石智航](https://www.robothub.app/zh/companies/homestone-intelligence) | 11 | — | [Website](https://www.tars-ai.com/) | 新增暂停：`tars-robotics` |
| [Galaxea/星海图](https://www.robothub.app/zh/companies/starmap) | 12 | 9 | [Website](https://galaxea-ai.com) | 新增暂停：`galaxea` |
| [Sharpa](https://www.robothub.app/zh/companies/sharpa) | 13 | 5 | [Website](https://www.sharpa.com/) | 新增已启用（至少一个渠道）：`sharpa` |
| [LimX Dynamics/逐际动力](https://www.robothub.app/zh/companies/limx-dynamics) | 14 | 11 | [Website](https://www.limxdynamics.com/) | 原有已登记：`limx-dynamics` |
| [Sunday Robotics](https://www.robothub.app/zh/companies/sunday-robotics) | 15 | — | [Website](https://www.sunday.ai/) | 新增已启用（至少一个渠道）：`sunday-robotics` |
| [Dobot/越疆机器人](https://www.robothub.app/zh/companies/dobot) | 16 | 19 | [Website](https://www.dobot.cn) | 新增已启用（至少一个渠道）：`dobot` |
| [EngineAI Robotics/众擎机器人](https://www.robothub.app/zh/companies/engine-ai) | 17 | 14 | [Website](https://www.engineai.com.cn) | 原有已登记：`engineai` |
| [PsiBot/灵初智能](https://www.robothub.app/zh/companies/psibot) | 18 | — | [Website](https://www.psibot.ai/) | 新增已启用（至少一个渠道）：`psibot` |
| [Keenon Robotics/擎朗智能](https://www.robothub.app/zh/companies/keenon-robotics) | 19 | 21 | [Website](https://www.keenon.com) | 新增已启用（至少一个渠道）：`keenon-robotics` |
| [Agile Robots/思灵机器人](https://www.robothub.app/zh/companies/agile-robots) | 20 | 20 | [Website](https://www.agile-robots.com) | 新增已启用（至少一个渠道）：`agile-robots` |
| [Hcfa/禾川科技](https://www.robothub.app/zh/companies/hcfa) | 21 | — | [Website](https://www.hcfa.cn) | 新增已启用（至少一个渠道）：`hcfa` |
| [YOUIBOT/优艾智合](https://www.robothub.app/zh/companies/youibot) | 22 | 33 | [Website](https://www.youibot.com) | 新增已启用（至少一个渠道）：`youibot` |
| [Simplexity Robotics/至简动力](https://www.robothub.app/zh/companies/simplexity-robotics) | 23 | — | [Website](https://www.simplexity.ai) | 新增暂停：`simplexity-robotics` |
| [Standard Bots](https://www.robothub.app/zh/companies/standard-bots) | 24 | 22 | [Website](https://standardbots.com/) | 新增已启用（至少一个渠道）：`standard-bots` |
| [Leju Robotics/乐聚机器人](https://www.robothub.app/zh/companies/leju-robot) | 25 | 25 | [Website](https://www.lejurobot.com) | 原有已登记：`leju-robotics` |
| [Fourier Intelligence/傅利叶](https://www.robothub.app/zh/companies/fourier-intelligence) | 26 | 17 | [Website](https://www.fftai.com) | 原有已登记：`fourier-intelligence` |
| [Noetix Robotics/松延动力](https://www.robothub.app/zh/companies/noetix-robotics) | 27 | 34 | [Website](https://www.noetixrobotics.com) | 新增已启用（至少一个渠道）：`noetix-robotics` |
| [GigaAI/极佳科技](https://www.robothub.app/zh/companies/extreme-vision) | 28 | — | [Website](https://www.gigaai.cc/) | 新增已启用（至少一个渠道）：`gigaai` |
| [JAKA Robotics/节卡机器人](https://www.robothub.app/zh/companies/jaka-robotics) | 29 | 28 | [Website](https://www.jaka.com) | 新增已启用（至少一个渠道）：`jaka-robotics` |
| [Pudu Robotics/普渡科技](https://www.robothub.app/zh/companies/pudu-robotics) | 30 | — | [Website](https://www.pudurobotics.com) | 新增已启用（至少一个渠道）：`pudu-robotics` |
| [Booster Robotics/加速进化](https://www.robothub.app/zh/companies/accelerobot) | 31 | — | [Website](https://www.boosterobotics.com/) | 新增已启用（至少一个渠道）：`booster-robotics` |
| [Futuring Robot/未来不远](https://www.robothub.app/zh/companies/futuring-robot) | 32 | — | [Website](https://futuringrobot.com/) | 新增暂停：`futuring-robot` |
| [PaXini/帕西尼](https://www.robothub.app/zh/companies/paxiniTech) | 33 | 16 | [Website](https://www.paxini.com/) | 新增暂停：`paxini` |
| [Boshi/博实股份](https://www.robothub.app/zh/companies/boshi) | 34 | — | [Website](https://www.boshi.cn) | 新增已启用（至少一个渠道）：`boshi` |
| [Wandercraft](https://www.robothub.app/zh/companies/wandercraft) | 35 | — | [Website](https://www.wandercraft.eu) | 新增已启用（至少一个渠道）：`wandercraft` |
| [Standard Robots/斯坦德机器人](https://www.robothub.app/zh/companies/standard-robots) | 36 | 32 | [Website](https://www.standard-robots.com/) | 新增暂停：`standard-robots` |
| [Zeroth/元点智能](https://www.robothub.app/zh/companies/zeroth) | 37 | 31 | [Website](https://www.zeroth0.com/) | 新增已启用（至少一个渠道）：`zeroth` |
| [Deep Robotics/云深处科技](https://www.robothub.app/zh/companies/deep-robotics) | 38 | 18 | [Website](https://www.deeprobotics.cn) | 新增已启用（至少一个渠道）：`deep-robotics` |
| [Lumos Robotics/鹿明机器人](https://www.robothub.app/zh/companies/luming-robotics) | 39 | — | [Website](https://www.lumosbot.tech/) | 新增已启用（至少一个渠道）：`luming-robotics` |
| [HOSON/新益昌](https://www.robothub.app/zh/companies/xinyichang) | 40 | — | [Website](http://www.szhech.com) | 新增已启用（至少一个渠道）：`xinyichang` |
| [Elite Robots/艾利特机器人](https://www.robothub.app/zh/companies/shanghai-runke-juneng) | 41 | — | [Website](https://www.elibot.com/) | 新增已启用（至少一个渠道）：`elite-robots` |
| [1X Technologies](https://www.robothub.app/zh/companies/1x-technologies) | 42 | 24 | [Website](https://www.1x.tech/) | 新增已启用（至少一个渠道）：`1x-technologies` |
| [Dyna Robotics](https://www.robothub.app/zh/companies/dyna-robotics) | 43 | 26 | [Website](https://www.dyna.co/) | 新增已启用（至少一个渠道）：`dyna-robotics` |
| [Genesis AI](https://www.robothub.app/zh/companies/genesis-ai) | 44 | — | [Website](https://www.genesis.ai/) | 新增已启用（至少一个渠道）：`genesis-ai`, `genesis-ai-youtube` |
| [Beijing Humanoid Robot Innovation Center/北京人形机器人创新中心](https://www.robothub.app/zh/companies/beijing-humanoid-robot-innovation-center) | 45 | — | [Website](https://www.x-humanoid.com/) | 原有已登记：`beijing-humanoid-robot-innovation-center` |
| [DISCOVER Robotics/求之科技](https://www.robothub.app/zh/companies/discover-robotics) | 46 | — | [Website](https://www.discover-robotics.com/) | 新增暂停：`discover-robotics` |
| [RobCo](https://www.robothub.app/zh/companies/robco) | 47 | — | [Website](https://www.rob.co/) | 新增已启用（至少一个渠道）：`robco` |
| [MagicLab/魔法原子](https://www.robothub.app/zh/companies/magiclab) | 48 | — | [Website](https://www.magiclab.top) | 新增已启用（至少一个渠道）：`magiclab` |
| [Agibot/智元机器人](https://www.robothub.app/zh/companies/agibot) | 49 | 12 | [Website](https://www.agibot.com.cn) | 原有已登记：`agibot` |
| [Robotphoenix/翼菲科技](https://www.robothub.app/zh/companies/yifei-technology) | 50 | 27 | [Website](https://www.robotphoenix.com) | 新增已启用（至少一个渠道）：`yifei-technology` |
| [Sanctuary AI](https://www.robothub.app/zh/companies/sanctuary-ai) | 51 | 29 | [Website](https://sanctuary.ai) | 原有已登记：`sanctuary-ai` |
| [RealMan/睿尔曼](https://www.robothub.app/zh/companies/realman-mmw7f1o5) | 52 | — | [Website](https://www.realman-robotics.cn) | 新增已启用（至少一个渠道）：`realman` |
| [RoboForce](https://www.robothub.app/zh/companies/roboforce) | 53 | — | [Website](https://www.roboforce.ai/) | 新增已启用（至少一个渠道）：`roboforce` |
| [UniX AI/优理奇](https://www.robothub.app/zh/companies/unix-ai) | 54 | — | [Website](https://www.unix-group.ai) | 新增已启用（至少一个渠道）：`unix-ai`, `unix-ai-youtube` |
| [TetraBOT/天创机器人](https://www.robothub.app/zh/companies/tetrabot) | 55 | — | [Website](https://tetraelc.com) | 新增已启用（至少一个渠道）：`tetrabot` |
| [DexForce/跨维智能](https://www.robothub.app/zh/companies/crossdim-intelligence) | 56 | — | [Website](https://dexforce.com/) | 新增已启用（至少一个渠道）：`crossdim-intelligence` |
| [Droidup/卓益得](https://www.robothub.app/zh/companies/zyd-robotics) | 57 | — | [Website](https://www.droidup.com) | 新增已启用（至少一个渠道）：`zyd-robotics` |
| [PNDbotics](https://www.robothub.app/zh/companies/pndbotics) | 58 | — | [Website](https://pndbotics.com/) | 新增暂停：`pndbotics` |
| [Dexmate](https://www.robothub.app/zh/companies/dexmate) | 59 | — | [Website](https://www.dexmate.ai/) | 新增已启用（至少一个渠道）：`dexmate` |
| [VinMotion](https://www.robothub.app/zh/companies/vingroup) | 60 | — | [Website](https://vinmotion.net/) | 新增已启用（至少一个渠道）：`vinmotion` |
| [Stial/斯帝尔科技](https://www.robothub.app/zh/companies/stial-technologies) | 61 | — | [Website](http://www.stial.cn) | 新增已启用（至少一个渠道）：`stial-technologies` |
| [Ati Motors](https://www.robothub.app/zh/companies/ati-motors) | 62 | — | [Website](https://atimotors.com) | 新增已启用（至少一个渠道）：`ati-motors` |
| [Yue Quan Bionics/月泉仿生](https://www.robothub.app/zh/companies/yueqan-bionic) | 63 | — | [Website](https://yqbionics.com) | 新增暂停：`yueqan-bionic` |
| [Kepler Robot/开普勒机器人](https://www.robothub.app/zh/companies/kepler-robot) | 64 | 35 | [Website](https://www.gotokepler.com) | 新增已启用（至少一个渠道）：`kepler-robot`, `kepler-robot-youtube` |
| [IPLUS MOBOT/迦智科技](https://www.robothub.app/zh/companies/gazebo-robotics) | 65 | — | [Website](http://www.iplusbot.com) | 新增已启用（至少一个渠道）：`iplusmobot` |
| [CASBOT/中科慧灵](https://www.robothub.app/zh/companies/casbot) | 66 | — | [Website](https://casbot.tech/) | 新增暂停：`casbot` |
| [West Lake Robotics/西湖机器人](https://www.robothub.app/zh/companies/west-lake-robotics) | 67 | — | [Website](https://www.wlrobo.com) | 新增暂停：`west-lake-robotics` |
| [Youbaote Robotics/优宝特](https://www.robothub.app/zh/companies/youbaote) | 68 | — | [Website](https://www.youbaote.com) | 新增暂停：`youbaote` |
| [Persona AI](https://www.robothub.app/zh/companies/persona-ai) | 69 | — | [Website](https://persona.ai/) | 新增已启用（至少一个渠道）：`persona-ai` |
| [Holiday Robotics](https://www.robothub.app/zh/companies/holiday-robotics) | 70 | — | [Website](https://holiday-robotics.com) | 新增已启用（至少一个渠道）：`holiday-robotics` |
| [Atom Robotic/阿童木机器人](https://www.robothub.app/zh/companies/atom-robotics) | 71 | 30 | [Website](https://www.atomrobot.com) | 新增已启用（至少一个渠道）：`atom-robotics` |
| [Estun Coolbot/埃斯顿酷卓](https://www.robothub.app/zh/companies/estun-coolbot) | 72 | — | [Website](https://www.codroid.ai) | 新增已启用（至少一个渠道）：`estun-coolbot` |
| [Enchanted Tools](https://www.robothub.app/zh/companies/enchanted-tools) | 73 | — | [Website](https://enchanted.tools/) | 新增暂停：`enchanted-tools`, `enchanted-tools-youtube` |
| [Mentee Robotics](https://www.robothub.app/zh/companies/mentee-robotics) | 74 | 23 | [Website](https://www.menteebot.com) | 新增已启用（至少一个渠道）：`mentee-robotics`, `mentee-robotics-youtube` |
| [Fauna Robotics](https://www.robothub.app/zh/companies/fauna-robotics) | 75 | — | [Website](https://faunarobotics.com/) | 新增已启用（至少一个渠道）：`fauna-robotics` |
| [Swancor/上纬新材](https://www.robothub.app/zh/companies/swancor) | 76 | — | [Website](https://www.swancor.com.cn) | 新增已启用（至少一个渠道）：`swancor` |
| [Andromeda Robotics](https://www.robothub.app/zh/companies/andromeda-robotics) | 77 | — | [Website](https://andromedarobotics.ai/) | 新增已启用（至少一个渠道）：`andromeda-robotics`, `andromeda-robotics-youtube` |
| [Zerith Robotics/零次方](https://www.robothub.app/zh/companies/zero-robotics) | 78 | — | [Website](https://www.zerith.com) | 新增已启用（至少一个渠道）：`zerith-robotics` |
| [Cyan Robotics/青心意创](https://www.robothub.app/zh/companies/cyan-robotics) | 79 | — | [Website](https://www.cyanborg.com/) | 新增暂停：`cyan-robotics` |
| [WIRobotics](https://www.robothub.app/zh/companies/wirobotics) | 80 | — | [Website](https://www.wirobotics.com) | 新增暂停：`wirobotics` |
| [Oversonic Robotics](https://www.robothub.app/zh/companies/oversonic-robotics) | 81 | 37 | [Website](https://www.oversonicrobotics.com/) | 新增已启用（至少一个渠道）：`oversonic-robotics`, `oversonic-robotics-youtube` |
| [Foundation Robotics](https://www.robothub.app/zh/companies/foundation) | 82 | — | [Website](https://foundation.bot) | 新增已启用（至少一个渠道）：`foundation`, `foundation-youtube` |
| [Engineered Arts](https://www.robothub.app/zh/companies/engineered-arts) | 83 | — | [Website](https://www.engineeredarts.com) | 新增暂停：`engineered-arts` |
| [Minerva Humanoids](https://www.robothub.app/zh/companies/minerva-humanoids) | 84 | — | [Website](https://www.minervahumanoids.com/) | 新增已启用（至少一个渠道）：`minerva-humanoids` |
| [天链机器人](https://www.robothub.app/zh/companies/tlibot) | 85 | — | [Website](https://www.tlibot.com/) | 新增已启用（至少一个渠道）：`tlibot` |
| [vizumtech/伟景智能](https://www.robothub.app/zh/companies/weijing-intelligence) | 86 | — | [Website](http://www.vizumtech.com) | 新增已启用（至少一个渠道）：`weijing-intelligence` |
| [Clone Robotics](https://www.robothub.app/zh/companies/clone-robotics) | 87 | — | [Website](https://www.clonerobotics.com) | 新增已启用（至少一个渠道）：`clone-robotics` |
| [K-Scale Labs](https://www.robothub.app/zh/companies/k-scale-labs) | 88 | — | [Website](https://kscale.ai) | 新增暂停：`k-scale-labs` |
| [Ti5robot/钛虎机器人](https://www.robothub.app/zh/companies/tigerbot) | 89 | — | [Website](https://www.ti5robot.com) | 新增已启用（至少一个渠道）：`tigerbot` |
| [Realbotix](https://www.robothub.app/zh/companies/realbotix) | 90 | — | [Website](https://www.realbotix.ai) | 新增已启用（至少一个渠道）：`realbotix` |
| [MirrorMe Technology/镜识科技](https://www.robothub.app/zh/companies/mirrorme-technology) | 91 | — | [Website](https://www.mirrormetech.com/) | 新增已启用（至少一个渠道）：`mirrorme-technology` |
| [DAX Robotics/大咖机器人](https://www.robothub.app/zh/companies/daka-robotics) | 92 | 36 | [Website](https://www.daxrobotics.cn/) | 新增暂停：`daka-robotics` |
| [Tangible Robots](https://www.robothub.app/zh/companies/tangible-robots) | 93 | — | [Website](https://tangiblerobots.ai) | 新增暂停：`tangible-robots` |
| [Agile Technology/灵巧科技](https://www.robothub.app/zh/companies/agile-technology-mut8p01o) | 94 | 38 | 未提供 | 官网待确认 |
| [Donut Robotics](https://www.robothub.app/zh/companies/donut-robotics) | 95 | — | [Website](https://www.donutrobotics.com/en) | 新增已启用（至少一个渠道）：`donut-robotics` |
| [Chaoneng Robot/超能机器人](https://www.robothub.app/zh/companies/chaoneng-robot) | 96 | — | [Website](http://www.hncnbot.com) | 新增暂停：`chaoneng-robot` |
| [Blinx Technology/比邻星科技](https://www.robothub.app/zh/companies/proxima-technology) | 97 | — | [Website](http://www.blinx.cn) | 新增已启用（至少一个渠道）：`proxima-technology` |
| [TeknTrash](https://www.robothub.app/zh/companies/tekntrash) | 98 | — | [Website](https://www.tekntrash.com/) | 新增已启用（至少一个渠道）：`tekntrash` |
| [Duatic](https://www.robothub.app/zh/companies/duatic) | 99 | — | [Website](https://www.duatic.com) | 新增已启用（至少一个渠道）：`duatic`, `duatic-youtube` |

## 验证与运行范围

逐家检查官网、页面中提供的新闻入口、RSS 或公开 JSON。只有实际应用采集器取得有效标题、原文链接和完整发布日期的企业才启用；检查最多使用前三条去重样本。有的企业目前只有一条发布，因此样本数会少于三条。月份、网站建站时间、数据导入时间或页面更新日期没有被代替成新闻发布日期。

暂停配置统一使用 `external`、`enabled: false` 和 `participation_mode: "isolated"`，不留下未经验证的选择器或虚构的连接器。原官网保存在 `industry/source-registry.json`；已经尝试过的采集入口与失败原因保存在逐源状态中。暂停企业的检查状态 `skipped` 对应当前占位配置，`lastAttempt` 对应之前的实际尝试。

全站配置现为 171 条信源，其中 91 条启用、80 条暂停。原有 86 条信源没有替换或删除。全文开关继续关闭；这次检查没有执行模型调用、付费采集、任务入队或内容发布。

已有数据库需要通过 [原有信源同步流程](robotics-source-integration.md#应用到已有数据库) 应用配置。同步目标必须明确，先运行 `modules/robotics-sources/scripts/sync.ts` 预览，再用 `--apply` 应用；此脚本不会启动 worker。新站的首次 seed 会导入配置，已有站单独执行 seed 不会更新已存在的信源。主题配置需要应用进程重新读取后显示。

对现有数据库及线上页面没有执行同步或发布。
## 本地检查结果

- 29 家新增启用信源：逐家运行 `scripts/check-robotics-sources.ts --id <id>`，29/29 通过；使用落盘配置及应用真实采集器，不调用模型或付费服务。
- 企业/信源行业包检查：8/8 通过，覆盖排行榜去重映射、暂停状态、实体与主题一致性、英文 A–Z 和名称待确认项。
- `npm run typecheck`、`npm run build -w @aihot/web`、`git diff --check`：通过。
- 后端全量测试：702 项中 699 通过、3 项日志相关子进程启动超时；单独重跑 `tests/api-error-logging.test.ts` 和 `tests/error-logging.test.ts`，4/4 通过。
- Web 测试：44 项中 42 通过、2 项失败。单独重跑导航文件后 10/10 通过；WebKit 视频播放用例仍失败（播放进度为 0，与上一轮检查一致），本次没有改动视频实现。
- `node scripts/smoke.ts --base http://localhost:3000`：30 项通过，针对原有正在运行的本地站点，不代表新增信源已经同步到运行库。
