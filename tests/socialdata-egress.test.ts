// SocialData must use the configured guarded proxy when system DNS supplies fake IPs.
import "./setup.ts";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { MockAgent, getGlobalDispatcher, setGlobalDispatcher } from "undici";
import { config } from "@aihot/backend/config";
import { closeDb } from "@aihot/backend/db";
import { searchTweets } from "@aihot/backend/providers/socialdata";

test("SocialData follows the configured proxy instead of sending credentials on the direct transport", async () => {
  const previous = { dispatcher: getGlobalDispatcher(), proxy: config.egressProxyUrl, private: config.allowPrivateNetworkFetch,
    base: process.env.SOCIALDATA_BASE_URL, key: process.env.SOCIALDATA_API_KEY };
  const direct = new MockAgent(); direct.disableNetConnect();
  direct.get("https://socialdata.invalid").intercept({ path: /\/twitter\/search/ }).reply(200, { tweets: [] });
  let connects = 0;
  const proxy = createServer();
  proxy.on("connect", (_request, socket) => {
    connects++;
    socket.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
  });
  await new Promise<void>(resolve => proxy.listen(0, "127.0.0.1", resolve));
  try {
    setGlobalDispatcher(direct);
    config.egressProxyUrl = `http://127.0.0.1:${(proxy.address() as { port: number }).port}`;
    config.allowPrivateNetworkFetch = true;
    process.env.SOCIALDATA_BASE_URL = "https://socialdata.invalid";
    process.env.SOCIALDATA_API_KEY = "test-key";
    await assert.rejects(searchTweets("from:test -filter:replies", { purpose: "test_proxy_route", subject: "source:test_proxy", window: "route-test" }));
    assert.ok(connects > 0, "the configured proxy received a connection attempt");
    assert.equal(direct.pendingInterceptors().length, 1, "the direct API endpoint was never called");
  } finally {
    setGlobalDispatcher(previous.dispatcher);
    config.egressProxyUrl = previous.proxy;
    config.allowPrivateNetworkFetch = previous.private;
    for (const [name, value] of [["SOCIALDATA_BASE_URL", previous.base], ["SOCIALDATA_API_KEY", previous.key]]) {
      if (value === undefined) delete process.env[name!]; else process.env[name!] = value;
    }
    await direct.close();
    await new Promise<void>(resolve => proxy.close(() => resolve()));
    await closeDb();
  }
});
