import { describe, expect, it } from "vitest";
import {
  MODELS_PATH,
  NAV_GROUPS,
  SWIFT_TABS,
  breadcrumbs,
  currentNavItem,
  graphsPath,
  legacyModelTab,
  legacyPath,
  modelDetailPath,
  swiftOutletKey,
} from "./nav";

const names: Record<string, string> = { a1: "Billing agent", g1: "Support graph" };
const resolve = (_section: string, id: string) => names[id];

describe("breadcrumbs", () => {
  it("is the section alone on a list page", () => {
    expect(breadcrumbs("/agents", resolve)).toEqual([{ label: "Agents" }]);
  });

  it("links back to the section and names a new entity", () => {
    expect(breadcrumbs("/agents/new", resolve)).toEqual([
      { label: "Agents", to: "/agents" },
      { label: "New" },
    ]);
  });

  it("names an entity from the resolver", () => {
    expect(breadcrumbs("/agents/a1", resolve)).toEqual([
      { label: "Agents", to: "/agents" },
      { label: "Billing agent" },
    ]);
    expect(breadcrumbs("/graphs/g1", resolve)).toEqual([
      { label: "Graphs", to: "/graphs" },
      { label: "Support graph" },
    ]);
  });

  it("falls back to the id while the name is unknown", () => {
    expect(breadcrumbs("/agents/zz", resolve)).toEqual([
      { label: "Agents", to: "/agents" },
      { label: "zz" },
    ]);
  });

  it("is Overview at the root", () => {
    expect(breadcrumbs("/", resolve)).toEqual([{ label: "Overview" }]);
  });
});

describe("graphsPath", () => {
  it("maps the old /graph routes to /graphs", () => {
    expect(graphsPath("/graph")).toBe("/graphs");
    expect(graphsPath("/graph/x")).toBe("/graphs/x");
    expect(graphsPath("/graph/new")).toBe("/graphs/new");
  });
});

describe("currentNavItem", () => {
  it("keeps the section current on its detail pages", () => {
    expect(currentNavItem("/agents/a1")?.label).toBe("Agents");
    expect(currentNavItem("/graphs/g1")?.to).toBe("/graphs");
  });
});

describe("NAV_GROUPS", () => {
  it("has a single Falco-Swift entry instead of the pipeline pages", () => {
    const items = NAV_GROUPS.flatMap((group) => group.items.map((item) => item.to));
    expect(items).toEqual([
      "/",
      "/swift",
      "/agents",
      "/graphs",
      "/gateway/endpoints",
      "/gateway/keys",
      "/gateway/requests",
      "/jobs",
    ]);
    expect(NAV_GROUPS.map((group) => group.label)).toEqual(["Studio", "Agents", "API", "Operate"]);
  });

  it("keeps an API page current on its detail and new pages", () => {
    expect(currentNavItem("/gateway/endpoints/e1")?.label).toBe("Endpoints");
    expect(breadcrumbs("/gateway/endpoints/new", resolve)).toEqual([
      { label: "Endpoints", to: "/gateway/endpoints" },
      { label: "New" },
    ]);
  });

  it("keeps Falco-Swift current on every tab and detail page", () => {
    expect(currentNavItem("/swift/datasets/support-v1")?.label).toBe("Falco-Swift");
  });
});

describe("SWIFT_TABS", () => {
  it("numbers the tabs in flow order", () => {
    expect(SWIFT_TABS.map((tab) => [tab.n, tab.label, tab.to])).toEqual([
      [1, "Questions", "/swift/questions"],
      [2, "Datasets", "/swift/datasets"],
      [3, "Training", "/swift/training"],
      [4, "Models", "/swift/models"],
    ]);
  });
});

describe("breadcrumbs in Falco-Swift", () => {
  it("is the section alone at its root", () => {
    expect(breadcrumbs("/swift", resolve)).toEqual([{ label: "Falco-Swift" }]);
  });

  it("names the tab", () => {
    expect(breadcrumbs("/swift/models", resolve)).toEqual([
      { label: "Falco-Swift", to: "/swift" },
      { label: "Models" },
    ]);
  });

  it("names the entity of a detail page", () => {
    expect(breadcrumbs("/swift/datasets/support-v1", resolve)).toEqual([
      { label: "Falco-Swift", to: "/swift" },
      { label: "Datasets", to: "/swift/datasets" },
      { label: "support-v1" },
    ]);
    expect(breadcrumbs("/swift/training/new", resolve)).toEqual([
      { label: "Falco-Swift", to: "/swift" },
      { label: "Training", to: "/swift/training" },
      { label: "New" },
    ]);
  });
});

describe("legacyPath", () => {
  it.each([
    ["/label", "/swift/datasets/new"],
    ["/train", "/swift/training/new"],
    ["/models", "/swift/models"],
    ["/questions", "/swift/questions"],
    ["/evaluate", "/swift/models"],
  ])("maps %s to %s", (from, to) => {
    expect(legacyPath(from)).toBe(to);
  });

  it("leaves other routes alone", () => {
    expect(legacyPath("/agents")).toBeNull();
    expect(legacyPath("/swift/models")).toBeNull();
  });
});

describe("modelDetailPath", () => {
  it("links a model's summary, or one of its tabs as a sub-route", () => {
    expect(modelDetailPath("model_a")).toBe(`${MODELS_PATH}/model_a`);
    expect(modelDetailPath("model a", "tests")).toBe(`${MODELS_PATH}/model%20a/tests`);
    expect(modelDetailPath("m1", "chat")).toBe(`${MODELS_PATH}/m1/chat`);
    expect(modelDetailPath("m1", "settings")).toBe(`${MODELS_PATH}/m1/settings`);
  });
});

describe("legacyModelTab", () => {
  it("maps the old ?tab= values to the new tab routes", () => {
    expect(legacyModelTab("evaluate")).toBe("tests");
    expect(legacyModelTab("playground")).toBe("chat");
  });

  it("ignores unknown or missing tabs", () => {
    expect(legacyModelTab("nope")).toBeNull();
    expect(legacyModelTab(null)).toBeNull();
  });
});

describe("swiftOutletKey", () => {
  it("keeps one key for every tab of a model page", () => {
    expect(swiftOutletKey("/swift/models/m1")).toBe("/swift/models/m1");
    expect(swiftOutletKey("/swift/models/m1/chat")).toBe("/swift/models/m1");
    expect(swiftOutletKey("/swift/models/m1/tests")).toBe("/swift/models/m1");
  });

  it("is the path itself anywhere else", () => {
    expect(swiftOutletKey("/swift/models")).toBe("/swift/models");
    expect(swiftOutletKey("/swift/datasets/d1")).toBe("/swift/datasets/d1");
  });
});
