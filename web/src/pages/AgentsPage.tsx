import { Bot, Plus, Search } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { AgentCard } from "@/components/agents/AgentCard";
import { EmptyState } from "@/components/common/EmptyState";
import { EntityGrid } from "@/components/common/EntityGrid";
import { ErrorAlert } from "@/components/common/ErrorAlert";
import { PageHeader } from "@/components/common/PageHeader";
import { SearchInput } from "@/components/common/SearchInput";
import { Button } from "@/components/ui/button";
import { useAgents } from "@/hooks/adk";
import { matchesName } from "@/lib/utils";

/** Container: every agent of the project as a grid of cards. */
export function AgentsPage() {
  const agents = useAgents();
  const [filter, setFilter] = useState("");
  const list = agents.data ?? [];
  const shown = list.filter((agent) => matchesName(agent.name, filter));

  const newAgent = (
    <Button asChild>
      <Link to="/agents/new">
        <Plus />
        New agent
      </Link>
    </Button>
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="FalcoADK"
        title="Agents"
        description="LLM agents the routing graph can hand a query to, each with its own provider, key and knowledge base."
        actions={
          <>
            {list.length > 0 && <SearchInput label="Filter agents" value={filter} onChange={setFilter} />}
            {newAgent}
          </>
        }
      />
      <ErrorAlert error={agents.error} title="Could not load agents" />
      {!agents.error && (
        <EntityGrid
          label="Agents"
          loading={agents.isPending}
          empty={
            list.length === 0 ? (
              <EmptyState icon={Bot} action={newAgent}>
                No agents yet. Create one to give the router something to pick.
              </EmptyState>
            ) : (
              <EmptyState icon={Search}>No agent matches "{filter}".</EmptyState>
            )
          }
        >
          {shown.map((agent) => (
            <AgentCard key={agent.id} agent={agent} />
          ))}
        </EntityGrid>
      )}
    </div>
  );
}
