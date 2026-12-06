// Loaded by the root's existing head hook; development visits never load the cloud tracker.
export const bootScript = String.raw`(() => {
  const domains = ["robohot.news", "www.robohot.news"];
  if (!domains.includes(window.location.hostname)) return;
  const campaignKeys = ["utm_source", "utm_medium", "utm_campaign", "utm_content"];
  window.robohotUmamiBeforeSend = (_type, payload) => {
    try {
      if (window.localStorage.getItem("robohot.analytics.exclude") === "true") return false;
    } catch {
      // Storage restrictions must not turn analytics into a page error.
      return false;
    }
    const page = new URL(payload.url || window.location.href, window.location.origin);
    if (page.pathname === "/admin" || page.pathname.startsWith("/admin/")) return false;
    const campaign = new URLSearchParams();
    for (const key of campaignKeys) {
      const value = page.searchParams.get(key);
      if (value && /^[a-zA-Z0-9_-]{1,64}$/.test(value)) campaign.set(key, value);
    }
    const event = { ...payload, url: page.pathname + (campaign.size ? "?" + campaign : "") };
    if (typeof payload.referrer === "string" && payload.referrer) {
      const referrer = new URL(payload.referrer, window.location.origin);
      event.referrer = referrer.origin + referrer.pathname;
    }
    return event;
  };
  const script = document.createElement("script");
  script.defer = true;
  script.src = "https://cloud.umami.is/script.js";
  script.setAttribute("data-website-id", "3f3b2f0a-f89b-40ad-ae7b-651b950e1c17");
  script.setAttribute("data-domains", domains.join(","));
  script.setAttribute("data-before-send", "robohotUmamiBeforeSend");
  document.head.appendChild(script);
  const actions = new Set(["source_open", "rss_copy", "share_copy", "agent_config_copy"]);
  const track = (name) => {
    if (!actions.has(name)) return;
    const path = window.location.pathname;
    window.umami?.track(name, {
      page_type: path.replace(/^\/en(?=\/|$)/, "").split("/")[1] || "home",
      language: /^\/en(?:\/|$)/.test(path) ? "en" : "zh-CN",
    });
  };
  window.addEventListener("robohot:action", (event) => track(event.detail));
  document.addEventListener("click", (event) => {
    const link = event.target.closest?.("main article a[href], main section[aria-label='近期进展'] a[href]");
    if (!link) return;
    const url = new URL(link.href, window.location.origin);
    if (/^https?:$/.test(url.protocol) && url.origin !== window.location.origin) track("source_open");
  });
})();`;
