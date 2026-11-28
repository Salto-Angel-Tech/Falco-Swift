import { Activity, Bot, History, KeyRound, LayoutDashboard, Plug, Workflow, Zap, type LucideIcon } from "lucide-react";

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
}

/** The Falco-Swift section: questions, datasets, training runs and models, in flow order. */
export const SWIFT_PATH = "/swift";
export const SWIFT_LABEL = "Falco-Swift";

export const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: "Studio",
    items: [
      { to: "/", label: "Overview", icon: LayoutDashboard },
      { to: SWIFT_PATH, label: SWIFT_LABEL, icon: Zap },
    ],
  },
  {
    label: "Agents",
    items: [
      { to: "/agents", label: "Agents", icon: Bot },
      { to: "/graphs", label: "Graphs", icon: Workflow },
    ],
  },
  {
    label: "API",
    items: [
      { to: "/gateway/endpoints", label: "Endpoints", icon: Plug },
      { to: "/gateway/keys", label: "API keys", icon: KeyRound },
      { to: "/gateway/requests", label: "Requests", icon: Activity },
    ],
  },
  {
    label: "Operate",
    items: [{ to: "/jobs", label: "Jobs", icon: History }],
  },
];

export interface SwiftTab {
  /** Position in the flow, shown before the label. */
  n: number;
  to: string;
  label: string;
}

export const SWIFT_TABS: SwiftTab[] = [
  { n: 1, to: `${SWIFT_PATH}/questions`, label: "Questions" },
  { n: 2, to: `${SWIFT_PATH}/datasets`, label: "Datasets" },
  { n: 3, to: `${SWIFT_PATH}/training`, label: "Training" },
  { n: 4, to: `${SWIFT_PATH}/models`, label: "Models" },
];

/** Where the pages that moved into Falco-Swift live now, so old links keep working. */
const LEGACY_PATHS: Record<string, string> = {
  "/label": `${SWIFT_PATH}/datasets/new`,
  "/train": `${SWIFT_PATH}/training/new`,
  "/models": `${SWIFT_PATH}/models`,
  "/questions": `${SWIFT_PATH}/questions`,
  "/evaluate": `${SWIFT_PATH}/models`,
};

export const LEGACY_ROUTES = Object.keys(LEGACY_PATHS);

/** The Falco-Swift route an old pipeline link stands for, or null for any other path. */
export function legacyPath(pathname: string): string | null {
  return LEGACY_PATHS[pathname] ?? null;
}

export function isCurrent(pathname: string, to: string) {
  return to === "/" ? pathname === "/" : pathname === to || pathname.startsWith(`${to}/`);
}

/** The nav entry matching the current path, for the header breadcrumb. */
export function currentNavItem(pathname: string): NavItem | undefined {
  return NAV_GROUPS.flatMap((group) => group.items).find((item) => isCurrent(pathname, item.to));
}

/** Route segment of an entity that is being created, not saved yet. */
export const NEW_SEGMENT = "new";

export interface Crumb {
  label: string;
  /** Set on every crumb but the last (the current page). */
  to?: string;
}

/** Display name of an entity in a section (e.g. an agent's name), when it is known. */
export type NameResolver = (section: string, id: string) => string | undefined;

/**
 * The header breadcrumb below "Falco Studio": the section, then the entity a detail
 * page shows ("Agents / Billing agent", "Graphs / New"). Falco-Swift adds its tab between
 * them ("Falco-Swift / Datasets / support-v1").
 */
export function breadcrumbs(pathname: string, resolveName: NameResolver): Crumb[] {
  const section = currentNavItem(pathname);
  if (!section) return [{ label: "Overview" }];
  const rest = pathname.slice(section.to.length).split("/").filter(Boolean);
  if (section.to === "/" || rest.length === 0) return [{ label: section.label }];
  if (section.to === SWIFT_PATH) return swiftCrumbs(rest, resolveName);
  return [{ label: section.label, to: section.to }, { label: entityLabel(section.to, rest[0], resolveName) }];
}

function entityLabel(section: string, segment: string, resolveName: NameResolver): string {
  const id = decodeURIComponent(segment);
  return id === NEW_SEGMENT ? "New" : (resolveName(section, id) ?? id);
}

/** "Falco-Swift / Datasets / support-v1": the section, its tab, then the entity. */
function swiftCrumbs([tabSegment, entity]: string[], resolveName: NameResolver): Crumb[] {
  const tabPath = `${SWIFT_PATH}/${tabSegment}`;
  const tab = SWIFT_TABS.find((item) => item.to === tabPath);
  const root: Crumb = { label: SWIFT_LABEL, to: SWIFT_PATH };
  const tabLabel = tab?.label ?? decodeURIComponent(tabSegment);
  if (!entity) return [root, { label: tabLabel }];
  return [root, { label: tabLabel, to: tabPath }, { label: entityLabel(tabPath, entity, resolveName) }];
}

/** The /graphs route an old /graph link stands for, so bookmarks keep working. */
export function graphsPath(pathname: string): string {
  return pathname.replace(/^\/graph(?=\/|$)/, "/graphs");
}

/** Entry points the Overview getting-started guide links to. */
export const QUESTIONS_PATH = `${SWIFT_PATH}/questions`;
export const MODELS_PATH = `${SWIFT_PATH}/models`;
export const AGENTS_PATH = "/agents";

/**
 * The key the Falco-Swift tab content animates on: the path, except that every tab of a
 * model page shares one key, so switching between them keeps the page (and its state).
 */
export function swiftOutletKey(pathname: string): string {
  const model = pathname.match(/^\/swift\/models\/[^/]+/);
  return model ? model[0] : pathname;
}

/** The tabs of a model's page besides its summary (the index route). */
export type ModelTab = "chat" | "tests" | "settings";

/** A model's page: its summary, or one of its tabs when given ("/swift/models/m1/tests"). */
export function modelDetailPath(name: string, tab?: ModelTab): string {
  const path = `${MODELS_PATH}/${encodeURIComponent(name)}`;
  return tab ? `${path}/${tab}` : path;
}

/** The old ?tab= values of a model's page and the tab routes they stand for now. */
const LEGACY_MODEL_TABS: Record<string, ModelTab> = { evaluate: "tests", playground: "chat" };

/** The tab an old "?tab=evaluate" / "?tab=playground" link stands for, or null. */
export function legacyModelTab(tab: string | null): ModelTab | null {
  return tab && Object.prototype.hasOwnProperty.call(LEGACY_MODEL_TABS, tab) ? LEGACY_MODEL_TABS[tab] : null;
}
export const GRAPHS_PATH = "/graphs";
export const DATASET_NEW_PATH = `${SWIFT_PATH}/datasets/${NEW_SEGMENT}`;
export const TRAINING_PATH = `${SWIFT_PATH}/training`;
export const TRAINING_NEW_PATH = `${TRAINING_PATH}/${NEW_SEGMENT}`;
