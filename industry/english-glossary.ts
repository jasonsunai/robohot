// Owner-confirmed spellings and names verified against official sites, 2026-11-07.
// Additional spellings were reviewed against official sites.
export const ENGLISH_GLOSSARY = [
  { source: "双十一", english: "Double 11", aliases: ["Double11"] },
  // Includes a legacy model mistranslation solely for source-scoped correction, not as an official alias.
  { source: "智平方", english: "AI² Robotics", aliases: ["AI2 Robotics", "AI^2 Robotics", "Smartpi"] },
  { source: "三迪斯维", english: "sandisiwei", aliases: ["3D-Space Vision", "3D-SW"] },
  { source: "遥二", english: "Y2", aliases: [] },
  { source: "力箭二号", english: "PR-2", aliases: ["Lijian-2", "Lijian 2"] },
  { source: "三七互娱", english: "37 Interactive Entertainment", aliases: [] },
  { source: "影石", english: "Insta360", aliases: [] },
  { source: "五源", english: "5Y Capital", aliases: [] },
  { source: "七鲜", english: "7FRESH", aliases: ["Qixian"] },
  // Do not identify an independently named investor by a shared prefix alone.
  { source: "清科", english: "Zero2IPO", aliases: [], excludeFollowing: ["产投"] },
  { source: "险峰长青", english: "K2VC", aliases: ["K2 Ventures"] },
  // Literal translations of the company identities on their official Chinese websites.
  { source: "五八智能", english: "58 Intelligence", aliases: ["Wuba Intelligence", "58 Intelligent", "58 Intelligent Technology"] },
  { source: "中电三公司", english: "China Electronics System Engineering No. 3 Construction Co., Ltd.", aliases: [
    "China Electronics System Engineering No. 3 Company", "China Electronics Engineering No. 3 Company",
    "China Electronics Engineering Design Institute No. 3 Company", "CETC 3", "CEIEC No. 3 Company",
  ] },
  // Preserve the column's name by transliteration; do not turn it into a claimed publication time.
  { source: "8点1氪", english: "8 Dian 1 Ke", aliases: ["8 AM Briefing"] },
  { source: "新冠", english: "COVID-19", aliases: [] },
  { source: "暗黑破坏神2", english: "Diablo II", aliases: ["Diablo 2"] },
  // Match the subsidiary first so its English parent name is not counted twice.
  { source: "九号海南", english: "Ninebot Hainan", aliases: [] },
  { source: "九号公司", english: "Ninebot", aliases: ["Segway-Ninebot"] },
  { source: "四维图新", english: "NavInfo", aliases: [] },
] as const;
