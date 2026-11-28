import { Boxes, Database, LoaderCircle } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { NEW_SEGMENT, TRAINING_PATH, breadcrumbs, currentNavItem } from "@/components/layout/nav";
import { ThemeToggle } from "@/components/layout/ThemeToggle";
import { ProjectSwitcher } from "@/components/projects/ProjectSwitcher";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useAgents, useGraph } from "@/hooks/adk";
import {
  DEFAULT_NAME,
  isActive,
  useActiveModel,
  useDataSummary,
  useJobs,
  useMeta,
} from "@/hooks/queries";
import { trainingRunLabel } from "@/lib/jobProgress";
import { cn } from "@/lib/utils";

const PILL = "inline-flex max-w-full shrink-0 items-center gap-1.5 whitespace-nowrap rounded-sm px-2 py-1 font-mono text-code-sm font-semibold [&>svg]:size-3.5 [&>svg]:shrink-0";

function Pill({ className, children }: { className?: string; children: ReactNode }) {
  return <span className={cn(PILL, className)}>{children}</span>;
}

/**
 * API reachability, derived from the /meta query every page already makes. The dot is
 * static; it only pulses while a job is running (the jobs query is shared, not refetched).
 */
function ApiStatus() {
  const meta = useMeta();
  const jobs = useJobs();
  if (meta.isPending) return null;
  const ok = meta.isSuccess;
  const busy = ok && (jobs.data?.some(isActive) ?? false);
  return (
    <Pill className={ok ? "bg-brand-tint text-primary" : "bg-error-surface text-error-text"}>
      <span className="relative flex size-1.5">
        {busy && (
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-brand-bright opacity-60 motion-reduce:animate-none" />
        )}
        <span className={cn("relative inline-flex size-1.5 rounded-full", ok ? "bg-brand-bright" : "bg-destructive")} />
      </span>
      API
      {/* The state word hides visually on phones (the dot carries it) but stays for screen readers. */}
      <span className="sr-only sm:not-sr-only">{ok ? "connected" : "unreachable"}</span>
    </Pill>
  );
}

/**
 * Container: the breadcrumb below "Falco Studio". Entity names come from queries the
 * detail pages already run, so the header adds no requests of its own.
 */
function Breadcrumb({ pathname }: { pathname: string }) {
  const section = currentNavItem(pathname)?.to;
  const [, , rawId] = pathname.split("/");
  const id = rawId && rawId !== NEW_SEGMENT ? decodeURIComponent(rawId) : null;
  const agents = useAgents({ enabled: false });
  const graph = useGraph(section === "/graphs" ? id : null);
  const jobs = useJobs();
  const crumbs = breadcrumbs(pathname, (crumbSection, entityId) => {
    if (crumbSection === "/agents") return agents.data?.find((agent) => agent.id === entityId)?.name;
    if (crumbSection === "/graphs") return graph.data?.id === entityId ? graph.data.name : undefined;
    if (crumbSection === TRAINING_PATH) {
      const job = jobs.data?.find((item) => item.id === entityId);
      return job ? trainingRunLabel(job) : undefined;
    }
    return undefined;
  });

  return (
    <nav aria-label="Breadcrumb" className="min-w-0 flex-1 truncate text-body">
      <span className="hidden text-muted-foreground md:inline">Falco Studio</span>
      {crumbs.map((crumb, index) => (
        <Fragment key={`${index}-${crumb.label}`}>
          <span className={cn("mx-1.5 text-text-3", index === 0 && "hidden md:inline")}>/</span>
          {crumb.to ? (
            <Link
              to={crumb.to}
              className="text-muted-foreground transition-colors hover:text-primary focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {crumb.label}
            </Link>
          ) : (
            <span aria-current="page" className="font-semibold text-foreground">
              {crumb.label}
            </span>
          )}
        </Fragment>
      ))}
    </nav>
  );
}

/** Container: fixed top bar with breadcrumb and live status pills. */
export function AppHeader() {
  const { pathname } = useLocation();
  const active = useActiveModel();
  const data = useDataSummary(DEFAULT_NAME);
  const jobs = useJobs();
  const running = jobs.data?.filter(isActive) ?? [];
  const model = active.data?.active;

  return (
    <header className="glass sticky top-0 z-20 flex h-14 shrink-0 items-center gap-3 border-b px-4 md:px-6">
      <SidebarTrigger className="-ml-1 text-muted-foreground" />
      <ProjectSwitcher />
      <Breadcrumb pathname={pathname} />
      <div className="flex min-w-0 shrink items-center justify-end gap-2 overflow-hidden" aria-label="Status">
        {running.length > 0 && (
          <Link to={`/jobs/${running[0].id}`} className={cn(PILL, "bg-secondary-container text-on-secondary-container")}>
            <LoaderCircle className="animate-spin" />
            {running.length} job{running.length > 1 ? "s" : ""}
            <span className="hidden sm:inline">running</span>
          </Link>
        )}
        <Tooltip>
          <TooltipTrigger asChild>
            <span
              tabIndex={0}
              className={cn(
                PILL,
                "hidden max-w-xs sm:inline-flex",
                model ? "bg-surface-container text-foreground" : "bg-surface-container text-muted-foreground",
              )}
            >
              <Boxes />
              <span className="truncate">
                <span className="text-muted-foreground">Model / </span>
                {model ? model.folder : "none loaded"}
              </span>
            </span>
          </TooltipTrigger>
          <TooltipContent>Model used by the playground and evaluation</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <span tabIndex={0} className={cn(PILL, "hidden bg-surface-container text-muted-foreground lg:inline-flex")}>
              <Database />
              {data.data?.exists ? `${data.data.usable}/${data.data.rows} usable rows` : "no labelled data"}
            </span>
          </TooltipTrigger>
          <TooltipContent>Dataset {data.data?.dataset ?? DEFAULT_NAME}</TooltipContent>
        </Tooltip>
        <ApiStatus />
      </div>
      {/* Outside the status group so it can never be clipped on narrow screens. */}
      <ThemeToggle />
    </header>
  );
}
