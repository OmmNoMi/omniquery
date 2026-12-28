import { describe, it, expect, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// omniquery/public/pwa/sw.js, run against a small stand-in for the browser's Cache Storage
const source = fs.readFileSync(path.resolve(__dirname, "../../../../omniquery/public/pwa/sw.js"), "utf-8")
  .replace("const BUILT_FILES = [];", 'const BUILT_FILES = ["/assets/omniquery/frontend/assets/index-NEW.js"];');
const ORIGIN = "https://omniquery.test";
const absolute = (req) => new URL(typeof req === "string" ? req : req.url, ORIGIN);

function cacheStorage(load) {
  const stores = new Map();
  const matchIn = (store, req, { ignoreSearch } = {}) => {
    const wanted = absolute(req);
    for (const [url, res] of store) {
      const u = new URL(url);
      if (u.pathname === wanted.pathname && (ignoreSearch || u.search === wanted.search)) return res.clone();
    }
  };
  return {
    stores,
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name);
      return {
        add: async (req) => {
          const res = await load(req);
          if (!res.ok) throw new TypeError("Request failed");
          store.set(absolute(req).href, res);
        },
        async addAll(reqs) {
          for (const req of reqs) await this.add(req);
        },
        put: async (req, res) => void store.set(absolute(req).href, res),
        match: async (req, opts) => matchIn(store, req, opts),
        keys: async () => [...store.keys()].map((url) => ({ url })),
        delete: async (req) => store.delete(absolute(req).href),
      };
    },
    async match(req, opts) {
      for (const store of stores.values()) {
        const hit = matchIn(store, req, opts);
        if (hit) return hit;
      }
    },
    keys: async () => [...stores.keys()],
    delete: async (name) => stores.delete(name),
  };
}

const BUILT = "/assets/omniquery/frontend/assets/";
// the app's page for a user, naming the build's script
const appPage = (user, build = "NEW") =>
  new Response(`<script>window.frappe.user = ${JSON.stringify(user)};</script><script src="${BUILT}index-${build}.js"></script>`, { status: 200 });

describe("the service worker's offline copies", () => {
  let handlers, caches, network, online;

  beforeEach(() => {
    handlers = {};
    network = () => new Response("ok", { status: 200 });
    online = true;
    const self = { addEventListener: (type, fn) => (handlers[type] = fn), skipWaiting() {}, clients: { claim() {} }, location: { origin: ORIGIN } };
    const fetch = async (req) => {
      if (!online) throw new TypeError("Failed to fetch");
      return network(absolute(req));
    };
    caches = cacheStorage(fetch);
    new Function("self", "caches", "fetch", "console", source)(self, caches, fetch, { log() {}, warn() {} });
  });

  // what the page gets: the worker's answer, or the plain network when the worker stays out of it
  async function request(url, { method = "GET", mode = "cors", headers = {} } = {}) {
    const waits = [];
    let answer;
    const req = { url: absolute(url).href, method, mode, headers: new Headers(headers), destination: mode === "navigate" ? "document" : "" };
    handlers.fetch({ request: req, respondWith: (p) => (answer = p), waitUntil: (p) => waits.push(p) });
    try {
      const res = answer ? await answer : online ? network(absolute(url)) : undefined;
      await Promise.all(waits);
      return res;
    } catch {
      return undefined;
    }
  }
  const open = (url) => request(url, { mode: "navigate" });
  const storedPaths = () => [...caches.stores.values()].flatMap((s) => [...s.keys()]).map((u) => new URL(u).pathname);
  const bodyOf = async (res) => (res ? await res.text() : null);

  it("opens the app and its files offline", async () => {
    network = (url) => (url.pathname.startsWith("/omniquery") ? appPage("asha@example.com") : new Response("bundle"));
    await open("/omniquery");
    await open("/omniquery/SURVEY-1");
    online = false;
    expect(await bodyOf(await open("/omniquery"))).toContain("asha");
    expect(await bodyOf(await open("/omniquery/SURVEY-1"))).toContain("asha");
    expect(await bodyOf(await open("/omniquery/NEVER-OPENED"))).toContain("asha");
    expect(await bodyOf(await request(`${BUILT}index-NEW.js`))).toBe("bundle");
  });

  it("keeps no copy of server data, private files or other pages", async () => {
    for (const url of ["/api/method/frappe.client.get_list?doctype=X", "/api/resource/User", "/private/files/interview.webm", "/me"]) await request(url);
    await open("/desk/omniquery-response");
    await open("/omniquery-other");
    expect(storedPaths()).toEqual([]);
  });

  it("does not open one person's pages for the next", async () => {
    network = () => appPage("asha@example.com");
    await open("/omniquery");
    await open("/omniquery/SURVEY-1");
    network = () => appPage("ravi@example.com");
    await open("/omniquery");
    online = false;
    expect(await bodyOf(await open("/omniquery/SURVEY-1"))).toContain("ravi");
  });

  it("drops the saved pages at a sign-out, by either of Frappe's ways, and keeps the app's files", async () => {
    // Desk's frappe.call, a website page's frappe.call, and a form that posts web_logout
    const signOuts = [
      () => request("/api/method/logout", { method: "POST" }),
      () => request("/", { method: "POST", headers: { "X-Frappe-CMD": "logout" } }),
      () => request("/?cmd=web_logout", { method: "POST", mode: "navigate" }),
    ];
    for (const signOut of signOuts) {
      online = true;
      network = () => appPage("asha@example.com");
      await open("/omniquery");
      await request("/assets/a.js");
      await signOut();
      online = false;
      expect(await bodyOf(await open("/omniquery"))).toBeNull();
      expect(await request("/assets/a.js")).toBeDefined();
    }
  });

  it("keeps the saved pages when a sign-out never reached the server", async () => {
    network = () => appPage("asha@example.com");
    await open("/omniquery");
    online = false;
    await request("/api/method/logout", { method: "POST" });
    expect(await bodyOf(await open("/omniquery"))).toContain("asha");
  });

  // the first visit to a new build: the page comes, its script does not
  const updateWithoutItsScript = (user) => {
    network = (url) => (url.pathname.startsWith("/omniquery") ? appPage(user, "LATER") : new Response("gone", { status: 503 }));
  };

  it("opens the saved page when the signal drops between a new page and its script", async () => {
    network = (url) => (url.pathname.startsWith("/omniquery") ? appPage("asha@example.com") : new Response("bundle"));
    await open("/omniquery");
    updateWithoutItsScript("asha@example.com");
    expect(await bodyOf(await open("/omniquery"))).toContain("index-NEW.js");
    online = false;
    expect(await bodyOf(await open("/omniquery"))).toContain("index-NEW.js");
    expect(await bodyOf(await request(`${BUILT}index-NEW.js`))).toBe("bundle");
  });

  it("does not open the last person's saved page for the next, even then", async () => {
    network = (url) => (url.pathname.startsWith("/omniquery") ? appPage("asha@example.com") : new Response("bundle"));
    await open("/omniquery");
    updateWithoutItsScript("ravi@example.com");
    expect(await bodyOf(await open("/omniquery"))).toContain("ravi");
  });

  it("asks the network once for a built file, whose name changes with its content", async () => {
    let asked = 0;
    network = () => new Response(`copy ${++asked}`);
    await request(`${BUILT}index-NEW.js`);
    expect(await bodyOf(await request(`${BUILT}index-NEW.js`))).toBe("copy 1");
    await request("/files/photo.png");
    expect(await bodyOf(await request("/files/photo.png"))).toBe("copy 3");
  });

  const install = () => {
    const waits = [];
    handlers.install({ waitUntil: (p) => waits.push(p) });
    return Promise.all(waits);
  };

  it("is ready for offline use once installed", async () => {
    network = (url) => (url.pathname === "/omniquery" ? appPage("asha@example.com") : new Response("bundle"));
    await install();
    online = false;
    expect(await bodyOf(await open("/omniquery/SURVEY-1"))).toContain("asha");
    expect(await bodyOf(await request(`${BUILT}index-NEW.js`))).toBe("bundle");
  });

  it("does not take over from the last build when a file of the new one is missing", async () => {
    network = (url) => (url.pathname.startsWith(BUILT) ? new Response("gone", { status: 503 }) : appPage("asha@example.com"));
    await expect(install()).rejects.toThrow();
    // an icon is not worth keeping a surveyor on the old build
    network = (url) => (url.pathname.includes("/pwa/") ? new Response("gone", { status: 404 }) : appPage("asha@example.com"));
    await install();
  });
});
