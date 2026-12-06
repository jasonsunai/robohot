import assert from "node:assert/strict";
import test from "node:test";
import { readConnector } from "../backend/read.ts";
import { nuxtEntry } from "../backend/nuxt.ts";

const flight = (posts: unknown[]) => `<script>self.__next_f.push(${JSON.stringify([1, `20:${JSON.stringify(["$", "$L30", null, { posts }])}\n`])})</script>`;

test("Dyna pairs each short calendar date with its own year and preserves original media URLs", async () => {
  const items = await readConnector("dyna-robotics", { readText: async url => {
    assert.equal(url, "https://www.dyna.co/news");
    return flight([
      { id: "release", name: "Release", year: "2026", cardDate: "05.20.26", href: "/news/release", description: "Published summary" },
      { id: "media", name: "Media report", year: "2025", cardDate: "09.15.25", href: "https://press.example/report" },
      { id: "wrong-year", name: "Wrong year", year: "2025", cardDate: "05.20.26", href: "/news/wrong-year" },
      { id: "bad-day", name: "Invalid day", year: "2026", cardDate: "02.30.26", href: "/news/bad-day" },
      { id: "missing-date", name: "No publication", year: "2026", updatedAt: "2026-10-01", href: "/news/missing-date" },
      { id: "unsafe", name: "Unsafe URL", year: "2026", cardDate: "05.20.26", href: "javascript:alert(1)" },
    ]);
  } });
  assert.deepEqual(items.map(item => [item.title, item.url, item.publishedAt?.toISOString()]), [
    ["Release", "https://www.dyna.co/news/release", "2026-05-20T00:00:00.000Z"],
    ["Media report", "https://press.example/report", "2025-09-15T00:00:00.000Z"],
  ]);
  assert.equal(items[0]!.excerpt, "Published summary");
});

test("DexForce reads the day and year from the same news card and excludes navigation", async () => {
  const items = await readConnector("crossdim-intelligence", { readText: async () => `<a href="/media.html">Menu</a><div class="news-list">
    <a class="item" href="https://mp.weixin.qq.com/s/original"><div class="time"><div class="t3">10.09</div><div class="t4">2026</div></div><h3 class="t2">Robot deployment</h3></a>
    <a class="item" href="/news_detail.php?id=12"><div class="time"><div class="t3">09.04</div><div class="t4">2025</div></div><h3 class="t2">Local article</h3></a>
    <a class="item" href="/news_detail.php?id=13"><div class="time"><div class="t3">02.30</div><div class="t4">2026</div></div><h3 class="t2">Bad calendar day</h3></a>
    <a class="item" href="https://other.example"><div class="time"><div class="t3">09.04</div><div class="t4">2026</div></div><h3 class="t2">Unrelated destination</h3></a>
  </div>` });
  assert.deepEqual(items.map(item => [item.url, item.publishedAt?.toISOString()]), [
    ["https://mp.weixin.qq.com/s/original", "2026-10-09T00:00:00.000Z"],
    ["https://dexforce.com/news_detail.php?id=12", "2025-09-04T00:00:00.000Z"],
  ]);
  await assert.rejects(readConnector("crossdim-intelligence", { readText: async () => "<html>Challenge</html>" }), /no news cards/);
});

test("JAKA uses releaseTime rather than its later CMS creation date", async () => {
  const state = [["ShallowReactive", 1], { data: 2 }, ["ShallowReactive", 3], { newsList: 4 }, { newsData: 5 }, { rows: 6 }, [7, 13],
    { id: 8, title: 9, releaseTime: 10, createTime: 11, introduce: 12 }, 1657, "Published robot update", "2026-08-07T00:00:00.000+08:00", "2026-09-02 17:22:05", "Official summary",
    { id: 14, title: 15, createTime: 11 }, 1658, "No release date"];
  const items = await readConnector("jaka-robotics", { readText: async url => {
    assert.equal(url, "https://www.jaka.com/zh/news");
    return `<script id="__NUXT_DATA__" type="application/json">${JSON.stringify(state)}</script>`;
  } });
  assert.deepEqual(items.map(item => [item.url, item.publishedAt?.toISOString(), item.excerpt]), [["https://www.jaka.com/zh/newsDetail/1657", "2026-08-06T16:00:00.000Z", "Official summary"]]);
});

test("Boshi limits Nuxt content to its company news group and retains article text", async () => {
  const state = [["ShallowReactive", 1], { data: 2 }, ["ShallowReactive", 3], { introList: 4 }, [5], { children: 6 }, [7, 18],
    { key: 8, dataContainer: 9 }, "37", [10], { id: 11, type: 12, title: 13, createTime: 14, contentHtml: 15 }, "204123978162848256", "content", "Company news", "2026-09-07 09:17:41", "<p>Published article text.</p>", null, null,
    { key: 19, dataContainer: 9 }, "other"];
  const items = await readConnector("boshi", { readText: async () => `<script id="__NUXT_DATA__" type="application/json">${JSON.stringify(state)}</script>` });
  assert.equal(items.length, 1);
  assert.equal(items[0]!.publishedAt?.toISOString(), "2026-09-07T01:17:41.000Z");
  assert.equal(items[0]!.bodyText, "Published article text.");
  assert.equal(items[0]!.bodyStatus, "ok");
  assert.throws(() => nuxtEntry("<html>Loading...</html>", "introList"), /missing/);
  assert.throws(() => nuxtEntry('<script id="__NUXT_DATA__">[["ShallowReactive",1],{"data":2},["ShallowReactive",3],{}]</script>', "introList"), /key introList is missing/);
});

test("Holiday discovers the current public bundle and reads literal cards without executing JavaScript", async () => {
  const calls: string[] = [];
  const items = await readConnector("holiday-robotics", { readText: async url => {
    calls.push(url);
    if (url.endsWith("/newsroom")) return '<script type="module" src="/assets/index-new.js"></script>';
    assert.equal(url, "https://holiday-robotics.com/assets/index-new.js");
    return `throw new Error("must not run"); const cards=[{id:13,image:"/newsroom/image13.jpg",title:"Robot update",date:"2026-08-28",url:"https://press.example/one"},{id:7,image:"/newsroom/image7.jpg",title:'"Quoted headline"',date:"2025-11-04",url:"https://press.example/two"},{id:1,image:"/newsroom/image1.jpg",title:"Invalid day",date:"2026-02-30",url:"https://press.example/three"}];`;
  } });
  assert.equal(calls.length, 2);
  assert.deepEqual(items.map(item => [item.title, item.publishedAt?.toISOString()]), [["Robot update", "2026-08-28T00:00:00.000Z"], ['"Quoted headline"', "2025-11-04T00:00:00.000Z"]]);
  await assert.rejects(readConnector("holiday-robotics", { readText: async () => "<html>Challenge</html>" }), /bundle is missing/);
});
