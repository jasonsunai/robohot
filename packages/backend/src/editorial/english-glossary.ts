import { ENGLISH_GLOSSARY } from "@aihot/industry/english-glossary";
import { sha256 } from "../lib/ids.ts";

export const englishGlossaryPrompt = "Use these confirmed names exactly (² means squared):\n"
  + ENGLISH_GLOSSARY.map((term) => `${term.source} => ${term.english}`
    + ("excludeFollowing" in term ? `; do not apply to ${term.excludeFollowing.map(s=>term.source+s).join(", ")}` : "")).join("\n");
export const englishGlossaryVersion = sha256(JSON.stringify(ENGLISH_GLOSSARY)).slice(0,10);
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
const namePattern = (name: string) => new RegExp(`(?<![\\p{L}\\p{N}])${escape(name)}(?![\\p{L}\\p{N}])`, "giu");
const sourcePattern = (term: typeof ENGLISH_GLOSSARY[number]) => new RegExp(escape(term.source)
  + ("excludeFollowing" in term ? `(?!${term.excludeFollowing.map(escape).join("|")})` : ""),"gu");

/** Rewrite approved variants only when that Chinese entity occurs in this source field. */
export function normalizeGlossary(source: string, translated: string): string {
  for (const term of ENGLISH_GLOSSARY) {
    if (!sourcePattern(term).test(source)) continue;
    for (const alias of [term.english,...term.aliases]) translated = translated.replace(namePattern(alias),()=>term.english);
    translated = translated.replace(sourcePattern(term),()=>term.english);
  }
  return translated;
}

/** Remove only approved name digits; quantities and unknown identifiers remain subject to checks. */
export function glossaryNumberInputs(source: string, target: string): [string,string] | null {
  for (const [index,term] of ENGLISH_GLOSSARY.entries()) {
    // A bilingual parenthetical is the same entity, not an additional numeric fact.
    const bilingual = new RegExp(`${escape(term.source)}\\s*[（(]\\s*(?:${[term.english,...term.aliases].map(escape).join("|")})\\s*[）)]`,"giu");
    source = source.replace(bilingual,term.source);
    const occurrences = [...source.matchAll(sourcePattern(term))].length;
    if (!occurrences) continue;
    const pattern = namePattern(term.english);
    if ([...target.matchAll(pattern)].length !== occurrences) return null;
    const marker = ` approvedname${String.fromCharCode(97+index)} `;
    source = source.replace(sourcePattern(term),marker);
    target = target.replace(pattern,marker);
  }
  return [source,target];
}
