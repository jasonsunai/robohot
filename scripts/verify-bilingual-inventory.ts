// Usage: node scripts/verify-bilingual-inventory.ts /tmp/bilingual-inventory-YYYY-MM-DD.json
import { readFileSync } from "node:fs";
import { bilingualInventoryErrors } from "./bilingual-readiness.ts";

const file = process.argv[2];
if (!file || process.argv.length !== 3) {
  process.stderr.write("用法：node scripts/verify-bilingual-inventory.ts <T_open 盘点 JSON>\n");
  process.exit(2);
}
try {
  const errors = bilingualInventoryErrors(JSON.parse(readFileSync(file, "utf8")));
  if (errors.length) {
    process.stderr.write(`${errors.map((error) => `- ${error}`).join("\n")}\n`);
    process.exitCode = 1;
  } else {
    process.stdout.write("盘点中的英文稿、事件、期刊及引用帖均就绪；仍须完成法律文本、全部出口与生产代理验收。\n");
  }
} catch (error) {
  process.stderr.write(`无法读取盘点：${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 2;
}
