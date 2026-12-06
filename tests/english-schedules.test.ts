import "./setup.ts";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { PgBoss } from "pg-boss";
import { getBoss, ensureQueue, stopBoss } from "@aihot/backend/jobs/queue";
import { closeDb } from "@aihot/backend/db";
import { registerSchedules } from "../apps/worker/src/schedules.ts";

const previous=process.env.ENGLISH_PUBLIC_ENABLED;
after(async()=>{if(previous===undefined)delete process.env.ENGLISH_PUBLIC_ENABLED;else process.env.ENGLISH_PUBLIC_ENABLED=previous;await stopBoss();await closeDb();});

test("restarting a closed Worker removes old English timers and queued work; opening registers increments",async()=>{
  const boss=await getBoss();
  const english=["content.translate-en","content.localize-en","stories.localize-en","reports.localize-en"].map((name)=>`cron.${name}`);
  for(const name of english){
    await ensureQueue(name,{policy:"singleton",retryLimit:1,expireInSeconds:3600});
    await boss.schedule(name,"*/5 * * * *",{}, {tz:"Asia/Shanghai"});
    await boss.send(name,{}, {startAfter:3600});
  }
  const registered:string[]=[];
  const fake={
    schedule:async(name:string)=>{registered.push(name);},work:async()=>{},
    getQueues:()=>boss.getQueues(),deleteQueue:(name:string)=>boss.deleteQueue(name),
  } as unknown as PgBoss;
  process.env.ENGLISH_PUBLIC_ENABLED="false";
  await registerSchedules(fake);
  assert.ok(english.every((name)=>!registered.includes(name)));
  assert.ok((await boss.getQueues()).every((queue)=>!english.includes(queue.name)));
  process.env.ENGLISH_PUBLIC_ENABLED="true";
  await registerSchedules(fake);
  assert.ok(english.every((name)=>registered.includes(name)));
});
