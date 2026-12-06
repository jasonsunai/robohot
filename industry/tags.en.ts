/** Display names for this site's controlled tag vocabulary; query keys remain stable. */
export const ENGLISH_TAGS: Readonly<Record<string, string>> = {
  "产品更新": "Product updates", "模型发布": "Model releases", "论文/研究": "Research",
  "开源/仓库": "Open source", "教程/实践": "Guides and practice", "现象/趋势": "Trends",
  "大佬观点": "Opinions", "评测/基准": "Evaluations and benchmarks", "安全/对齐": "Safety and alignment",
  "行业动态": "Industry news", "政策/监管": "Policy and regulation", "非机器人/通用工具": "General tools", "其他": "Other",
  "感知与定位": "Perception and localization", "规划与决策": "Planning and decision-making", "运动控制": "Motion control",
  "抓取与操作": "Grasping and manipulation", "机器人模型与学习": "Robot models and learning", "数据与仿真": "Data and simulation",
  "本体与核心部件": "Robot hardware and key components", "软件与计算系统": "Software and compute systems",
  "人机交互与协作": "Human-robot interaction and collaboration", "安全与可靠性": "Safety and reliability",
};
export const TAG_KEYS_EN = new Map(Object.entries(ENGLISH_TAGS).map(([key, name]) => [name, key]));
