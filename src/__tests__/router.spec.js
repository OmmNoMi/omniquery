import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { bootRoute, catalogRoute, createAppRouter, projectRoute, surveyRoute } from "../router";

describe("the app's addresses (#38)", () => {
  let router;
  const read = (path) => {
    const { name, params } = router.resolve(path);
    return { name, params };
  };
  const address = (route) => router.resolve(route).href;

  beforeEach(() => {
    window.history.replaceState({}, "", "/omniquery");
    router = createAppRouter();
  });
  afterEach(() => router.options.history.destroy());

  it("reads each kind of path the portal page serves", () => {
    expect(read("/").name).toBe("catalog");
    expect(read("/project/P-1")).toEqual(projectRoute("P-1"));
    expect(read("/project/a/b"), "everything after project/ is the ID").toEqual(projectRoute("a/b"));
    expect(read("/OQS-WATER")).toEqual(surveyRoute("OQS-WATER"));
  });

  it("round-trips any ID through its address, as omniquery.py reads it", () => {
    for (const id of ["Water & Sanitation / 2026", "गाँव सर्वे", "100%", "a/b", "What?", "#1"])
      for (const route of [surveyRoute(id), projectRoute(id)]) {
        const href = address(route);
        expect(new URL(href, window.location.origin).pathname, id).toBe(href);
        expect(read(href.replace("/omniquery", "")), id).toEqual(route);
      }
  });

  it("uses a stray % in a typed address as written", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {}); // vue-router says it could not decode it
    expect(read("/100%")).toEqual(surveyRoute("100%"));
    vi.restoreAllMocks();
  });

  it.each([
    ["/omniquery/project/", "/omniquery/"],
    ["/survey/water-access", "/omniquery/water-access"],
  ])("opens %s at %s", async (path, shown) => {
    window.history.replaceState({}, "", path);
    const opened = createAppRouter();
    await opened.replace(opened.options.history.location);
    expect(window.location.pathname).toBe(shown);
    opened.options.history.destroy();
  });

  it("boots from the IDs the server resolved before the path, which may be a slug", () => {
    expect(bootRoute({ initial_project_id: "", initial_survey_id: "OQS-WATER" }, read("/water-access"))).toEqual(surveyRoute("OQS-WATER"));
    expect(bootRoute({ initial_project_id: "P-1" }, read("/project/p-1-slug"))).toEqual(projectRoute("P-1"));
    // the service worker's offline shell was rendered for /omniquery and boots no IDs
    expect(bootRoute({}, read("/project/P-1"))).toEqual(projectRoute("P-1"));
    expect(bootRoute(undefined, catalogRoute())).toEqual(catalogRoute());
  });
});
