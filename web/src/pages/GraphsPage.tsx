import { Plus, Search, Workflow } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { EmptyState } from "@/components/common/EmptyState";
import { EntityGrid } from "@/components/common/EntityGrid";
import { ErrorAlert } from "@/components/common/ErrorAlert";
import { PageHeader } from "@/components/common/PageHeader";
import { SearchInput } from "@/components/common/SearchInput";
import { GraphCard } from "@/components/graph/GraphCard";
import { Button } from "@/components/ui/button";
import { useAgents, useGraphs } from "@/hooks/adk";
import { matchesName } from "@/lib/utils";

/** Container: every routing graph of the project as a grid of cards. */
export function GraphsPage() {
  const graphs = useGraphs();
  const agents = useAgents();
  const [filter, setFilter] = useState("");
  const list = graphs.data ?? [];
  const shown = list.filter((graph) => matchesName(graph.name, filter));
  const agentNames = useMemo(
    () => Object.fromEntries((agents.data ?? []).map((agent) => [agent.id, agent.name])),
    [agents.data],
  );

  const newGraph = (
    <Button asChild>
      <Link to="/graphs/new">
        <Plus />
        New graph
      </Link>
    </Button>
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="FalcoADK"
        title="Graphs"
        description="Wire routers, agents and fallbacks: Falco picks an option at each router, then the chosen agent answers."
        actions={
          <>
            {list.length > 0 && <SearchInput label="Filter graphs" value={filter} onChange={setFilter} />}
            {newGraph}
          </>
        }
      />
      <ErrorAlert error={graphs.error} title="Could not load graphs" />
      {!graphs.error && (
        <EntityGrid
          label="Graphs"
          loading={graphs.isPending}
          empty={
            list.length === 0 ? (
              <EmptyState icon={Workflow} action={newGraph}>
                No graphs yet. Build one to route queries between your agents.
              </EmptyState>
            ) : (
              <EmptyState icon={Search}>No graph matches "{filter}".</EmptyState>
            )
          }
        >
          {shown.map((graph) => (
            <GraphCard key={graph.id} graph={graph} agentNames={agentNames} />
          ))}
        </EntityGrid>
      )}
    </div>
  );
}
