// RSS routes. Unknown query parameters are accepted and never change content.
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { englishItemFeed, englishReportFeed, feedCacheControl, isFeedCategory, itemFeed, reportFeed, type ItemFeedKind } from "@aihot/backend/publication/feeds";
import { requestNotice, serverModules } from "@aihot/backend/modules";
import { applyPublicHeaders, sendTextWithEtag } from "../http/respond.ts";

async function sendFeed(req: FastifyRequest, reply: FastifyReply, xml: string, cacheControl: string) {
  applyPublicHeaders(reply, { cors: false });
  for (const m of serverModules()) m.on?.exitServed?.("rss", req);
  return sendTextWithEtag(req, reply, xml, { etagPrefix: "rss", cacheControl, contentType: "application/rss+xml; charset=utf-8" });
}

/** A module's reminder for the person behind the request, ahead of the feed at a path (publication/feeds). */
const noticeFor = (req: FastifyRequest) => (feedPath: string) => requestNotice("feed", req, feedPath);

function feedError(reply: FastifyReply) {
  return reply.code(503).header("Retry-After", "60").header("Cache-Control", "no-store").type("text/plain; charset=utf-8").send("Feed temporarily unavailable");
}

export function registerFeeds(app: FastifyInstance) {
  // A preflight gets 204 and the allowed methods; feeds send no CORS headers.
  for (const url of ["/feed.xml", "/feed/full.xml", "/feed/all.xml", "/feed/daily.xml", "/feed/weekly.xml", "/feed/monthly.xml", "/feed/category/:file", "/feed/full/category/:file"]) {
    app.options(url, async (_req, reply) => reply.code(204).header("Allow", "GET, HEAD, OPTIONS").send());
  }
  const item = (kind: ItemFeedKind) => async (req: FastifyRequest, reply: FastifyReply) => {
    try {
      return await sendFeed(req, reply, await itemFeed(kind, null, { notice: noticeFor(req) }), feedCacheControl(kind));
    } catch (error) {
      req.log.error({ err: error }, "feed error");
      return feedError(reply);
    }
  };
  app.get("/feed.xml", item("selected"));
  app.get("/feed/full.xml", item("selected-full"));
  app.get("/feed/all.xml", item("all"));
  for (const full of [false, true]) {
    const base = full ? "/en/feed/full" : "/en/feed";
    app.get(`${base}.xml`, async (req, reply) => {
      reply.header("X-Robots-Tag", "noindex");
      if (process.env.ENGLISH_PUBLIC_ENABLED !== "true") return reply.code(404).header("Cache-Control", "no-store").type("text/plain; charset=utf-8").send("Not found");
      try { return await sendFeed(req, reply, await englishItemFeed(full), "no-store"); }
      catch (error) { req.log.error({ err: error }, "English feed error"); return feedError(reply); }
    });
    app.get(`${base}/category/:file`, async (req, reply) => {
      reply.header("X-Robots-Tag", "noindex");
      if (process.env.ENGLISH_PUBLIC_ENABLED !== "true") return reply.code(404).header("Cache-Control", "no-store").type("text/plain; charset=utf-8").send("Not found");
      const file = (req.params as { file: string }).file;
      const category = file.endsWith(".xml") ? file.slice(0, -4) : "";
      if (!isFeedCategory(category)) return reply.code(404).header("Cache-Control", "no-store").type("text/plain; charset=utf-8").send("Not found");
      try { return await sendFeed(req, reply, await englishItemFeed(full, category), "no-store"); }
      catch (error) { req.log.error({ err: error }, "English category feed error"); return feedError(reply); }
    });
  }
  app.get("/en/feed/all.xml", async (req, reply) => {
    reply.header("X-Robots-Tag", "noindex");
    if (process.env.ENGLISH_PUBLIC_ENABLED !== "true") return reply.code(404).header("Cache-Control", "no-store").type("text/plain; charset=utf-8").send("Not found");
    try { return await sendFeed(req, reply, await englishItemFeed(false, null, new Date(), "all"), "no-store"); }
    catch (error) { req.log.error({ err: error }, "English all feed error"); return feedError(reply); }
  });
  for (const kind of ["daily", "weekly", "monthly"] as const) {
    app.get(`/en/feed/${kind}.xml`, async (req, reply) => {
      reply.header("X-Robots-Tag", "noindex");
      if (process.env.ENGLISH_PUBLIC_ENABLED !== "true") return reply.code(404).header("Cache-Control", "no-store").type("text/plain; charset=utf-8").send("Not found");
      try { return await sendFeed(req, reply, await englishReportFeed(kind), "no-store"); }
      catch (error) { req.log.error({ err: error }, "English report feed error"); return feedError(reply); }
    });
    app.get(`/feed/${kind}.xml`, async (req, reply) => {
      try {
        return await sendFeed(req, reply, await reportFeed(kind, noticeFor(req)), feedCacheControl(kind));
      } catch (error) {
        req.log.error({ err: error }, "feed error");
        return feedError(reply);
      }
    });
  }
  for (const full of [false, true]) {
    app.get(full ? "/feed/full/category/:file" : "/feed/category/:file", async (req, reply) => {
      const file = (req.params as { file: string }).file;
      const slug = file.replace(/\.xml$/, "");
      if (!file.endsWith(".xml") || !isFeedCategory(slug)) return reply.code(404).type("text/plain; charset=utf-8").send("Not found");
      const kind = full ? "selected-full" : "selected";
      try {
        return await sendFeed(req, reply, await itemFeed(kind, slug, { notice: noticeFor(req) }), feedCacheControl(kind));
      } catch (error) {
        req.log.error({ err: error }, "feed error");
        return feedError(reply);
      }
    });
  }
}
