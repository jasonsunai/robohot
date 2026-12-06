import { load } from "cheerio";
import { parseLooseDate } from "@aihot/backend/sources/dates";
import type { Candidate } from "@aihot/backend/sources/types";

// Scan literal boundaries only. Publisher JavaScript, including template strings, is never executed.
export function literalRecords(script: string, variable: string): string[] {
  const marker = new RegExp(`\\b${variable}\\s*=\\s*\\[`).exec(script);
  if (!marker) throw new Error("Official script news array is missing");
  const records: string[] = []; let arrayDepth=1, objectDepth=0, start=-1, quote="", escape=false;
  for(let i=marker.index+marker[0].length;i<script.length;i++) {
    const ch=script[i]!;
    if(quote){if(escape)escape=false;else if(ch==='\\')escape=true;else if(ch===quote)quote="";continue;}
    if(['"',"'",'`'].includes(ch)){quote=ch;continue;}
    if(ch==='[')arrayDepth++;
    else if(ch===']'&&--arrayDepth===0){if(objectDepth)break;return records;}
    else if(ch==='{'){if(objectDepth++===0)start=i;}
    else if(ch==='}'&&--objectDepth===0){records.push(script.slice(start,i+1));start=-1;}
    else if(arrayDepth===1&&objectDepth===0&&!/[\s,]/.test(ch))throw new Error("Official script news structure changed");
  }
  throw new Error("Official script news array is incomplete");
}
export function field(record:string,name:string):string {
  const value=new RegExp('(?:^|[,{}])\\s*'+name+':\\s*("(?:[^"\\\\]|\\\\.)*"|`[^`\\\\$]*`)').exec(record)?.[1];
  if(!value)throw new Error(`Official script news field missing: ${name}`);
  return value.startsWith('`') ? value.slice(1,-1) : JSON.parse(value);
}
function candidates(records:string[],mode:"lightwheel"|"spirit-ai"):Candidate[] {
  const seen=new Set<string>();
  return records.flatMap(record=>{
    const title=field(record,"title").replace(/\s+/g," ").trim(),dateText=field(record,mode==='lightwheel'?'time':'date');
    const link=field(record,mode==='lightwheel'?'url':'id');
    const publishedAt=parseLooseDate(dateText,"+08:00");
    if(!title||!publishedAt)throw new Error("Invalid script news title or publication date");
    if(mode==='spirit-ai'&&!/^[a-z0-9-]+$/i.test(link))throw new Error("Invalid Spirit article identity");
    const url=mode==='lightwheel'?new URL(link,'https://www.lightwheel.ai').href:`https://www.spirit-ai.com/blog/${link}`;
    if(!["https:","http:"].includes(new URL(url).protocol))throw new Error("Invalid script article URL");
    if(seen.has(url))return []; seen.add(url);
    return [{title,url,publishedAt,raw:{dateText,dateField:mode==='lightwheel'?'official blog card.time':'official blog.date'}}];
  });
}
export function lightwheelNews(script:string):Candidate[] {
  const variable=/\bD:\(\)=>\s*(\w+)/.exec(script)?.[1];
  if(!variable)throw new Error("Lightwheel blog export changed");
  return candidates(literalRecords(script,variable),'lightwheel');
}
export function spiritNews(script:string):Candidate[] {
  const variable=/function \w+\(\w+\)\{return (\w+)\.find\(\w+=>\w+\.id===\w+\)\}/.exec(script)?.[1];
  if(!variable)throw new Error("Spirit blog lookup changed");
  return candidates(literalRecords(script,variable),'spirit-ai');
}
export function haribitNews(script:string):Candidate[] {
  // The hero cards link to products. Only the separate list has datetime and article permalinks.
  const variable=/\b\w+\((\w+),(\w+)=>\w+\(`a`,\{key:\2\.title,href:\2\.href,class:`latest-news-card/.exec(script)?.[1];
  if(!variable)throw new Error('Haribit dated article list changed');
  const seen=new Set<string>();
  return literalRecords(script,variable).flatMap(record=>{
    const title=field(record,'title').trim(),dateText=field(record,'datetime'),href=field(record,'href');
    const publishedAt=parseLooseDate(dateText,'+08:00');
    if(!title||!publishedAt||!/^\/news-detail\/[a-z0-9]+$/.test(href))throw new Error('Invalid Haribit article');
    if(seen.has(href))return [];seen.add(href);
    return [{title,url:new URL(href,'https://www.haribit.com').href,publishedAt,raw:{dateText,dateField:'official latest-news datetime'}}];
  });
}
export async function readScriptNews(id:"lightwheel"|"spirit-ai"|"haribit",read:(url:string)=>Promise<string>):Promise<Candidate[]> {
  if(id==='haribit') {
    const base='https://www.haribit.com', $=load(await read(base+'/news-center'));
    const entry=$('script[src]').toArray().map(e=>$(e).attr('src')!).find(url=>/^\/assets\/index-[\w-]+\.js$/.test(url));
    if(!entry)throw new Error('Haribit entry script changed');
    const bundle=await read(new URL(entry,base).href);
    const data=/["`](assets\/news-center-[\w-]+\.js)["`]/.exec(bundle)?.[1];
    if(!data)throw new Error('Haribit news script changed');
    return haribitNews(await read(new URL(data,base).href));
  }
  if(id==='lightwheel') {
    const $=load(await read('https://www.lightwheel.ai/blogs'));
    const script=$('script[src]').toArray().map(e=>$(e).attr('src')!).find(url=>/\/8333-[a-z0-9]+\.js$/.test(url));
    const asset = script ? new URL(script, 'https://www.lightwheel.ai/blogs') : null;
    if (asset?.protocol !== 'https:' || !['lw-cdn.lightwheel.net', 'website-static.lightwheel.ai'].includes(asset.hostname)) {
      throw new Error('Lightwheel official blog data script changed');
    }
    return lightwheelNews(await read(asset.href));
  }
  const $=load(await read('https://www.spirit-ai.com/blog/'));
  const entry=$('script[src]').toArray().map(e=>$(e).attr('src')!).find(url=>/\/blog\/assets\/index-[\w-]+\.js$/.test(url));
  if(!entry)throw new Error('Spirit official blog script changed');
  const bundle=await read(new URL(entry,'https://www.spirit-ai.com').href);
  const data=/"(assets\/blogs-[\w-]+\.js)"/.exec(bundle)?.[1];
  if(!data)throw new Error('Spirit official blog data script changed');
  return spiritNews(await read(new URL(data,'https://www.spirit-ai.com/blog/').href));
}
