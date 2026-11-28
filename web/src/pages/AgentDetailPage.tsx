import { Bot, Trash2 } from "lucide-react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { errorMessage } from "@/api/client";
import type { AdkAgent, AdkAgentBody, AdkProviders } from "@/api/types";
import { AgentReady, type AgentTab } from "@/components/agents/AgentReady";
import { AgentWizard } from "@/components/agents/AgentWizard";
import { ApiKeyPanel } from "@/components/agents/ApiKeyPanel";
import { KnowledgeBasePanel } from "@/components/agents/KnowledgeBasePanel";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorAlert } from "@/components/common/ErrorAlert";
import { PageHeader } from "@/components/common/PageHeader";
import { NEW_SEGMENT } from "@/components/layout/nav";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  useAdkProviders,
  useAgentDocuments,
  useAgents,
  useClearAgentKey,
  useCreateAgent,
  useDeleteAgent,
  useSetAgentKey,
  useUpdateAgent,
} from "@/hooks/adk";
import { useConfirm } from "@/hooks/confirm";
import { useTabParam } from "@/hooks/useTabParam";
import { agentToForm, emptyAgentForm } from "@/lib/adkAgents";

const BACK = { to: "/agents", label: "Agents" };
const AGENT_TABS = ["config", "key", "knowledge"] as const;
/** Query flag set right after creating an agent: shows the "ready" checklist. */
const READY = "ready";

/** Container: the agent's API key panel, wired to its mutations. */
function AgentKey({ agent }: { agent: AdkAgent }) {
  const setKey = useSetAgentKey(agent.id);
  const clearKey = useClearAgentKey(agent.id);
  const confirm = useConfirm();
  return (
    <ApiKeyPanel
      hasKey={agent.has_api_key}
      pending={setKey.isPending || clearKey.isPending}
      error={setKey.error ?? clearKey.error}
      onSave={(apiKey) => setKey.mutate(apiKey, { onSuccess: () => toast.success("API key stored") })}
      onClear={async () => {
        const confirmed = await confirm({
          title: "Clear API key?",
          description: `Clear the stored API key of "${agent.name}"?`,
          confirmLabel: "Clear",
          destructive: true,
        });
        if (!confirmed) return;
        clearKey.mutate(undefined, { onSuccess: () => toast.success("API key cleared") });
      }}
    />
  );
}

/** Container: the wizard for a new agent; creating it opens the agent with its next steps. */
function NewAgent({ providers }: { providers: AdkProviders }) {
  const navigate = useNavigate();
  const create = useCreateAgent();
  const onCreate = (body: AdkAgentBody) =>
    create.mutate(body, {
      onSuccess: (agent) => {
        toast.success(`Created agent ${agent.name}`);
        navigate(`/agents/${encodeURIComponent(agent.id)}?${READY}=1`, { replace: true });
      },
    });
  return (
    <AgentWizard
      providers={providers}
      initial={emptyAgentForm(providers.chat)}
      onSubmit={onCreate}
      submitting={create.isPending}
      error={create.error}
    />
  );
}

/** Container: edit one agent, manage its key and knowledge base, or delete it. */
function EditAgent({ agent, providers }: { agent: AdkAgent; providers: AdkProviders }) {
  const navigate = useNavigate();
  const update = useUpdateAgent();
  const remove = useDeleteAgent();
  const confirm = useConfirm();
  const documents = useAgentDocuments(agent.id);
  const [tab, setTab] = useTabParam(AGENT_TABS, "config");
  const [params, setParams] = useSearchParams();
  const ready = params.get(READY) === "1";
  const keyEnv = agent.api_key_env ?? providers.chat.find((p) => p.id === agent.provider)?.key_env ?? null;

  const onUpdate = (body: AdkAgentBody) =>
    update.mutate({ id: agent.id, body }, { onSuccess: (saved) => toast.success(`Saved agent ${saved.name}`) });

  const dismissReady = () =>
    setParams(
      (current) => {
        const updated = new URLSearchParams(current);
        updated.delete(READY);
        return updated;
      },
      { replace: true },
    );

  const onDelete = async () => {
    const confirmed = await confirm({
      title: "Delete agent?",
      description: `Delete agent "${agent.name}" and its knowledge base?`,
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!confirmed) return;
    remove.mutate(agent.id, {
      onSuccess: () => {
        toast.success(`Deleted agent ${agent.name}`);
        navigate("/agents", { replace: true });
      },
      onError: (error) => toast.error("Could not delete the agent", { description: errorMessage(error) }),
    });
  };

  return (
    <>
      {ready && (
        <AgentReady
          name={agent.name}
          hasKey={agent.has_api_key}
          documents={documents.data?.length}
          keyEnv={keyEnv}
          onOpen={(next: AgentTab) => setTab(next)}
          onDismiss={dismissReady}
        />
      )}
      <Tabs value={tab} onValueChange={setTab} className="gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList>
            <TabsTrigger value="config">Configuration</TabsTrigger>
            <TabsTrigger value="key">API key</TabsTrigger>
            <TabsTrigger value="knowledge">Knowledge base</TabsTrigger>
          </TabsList>
          <Button variant="destructive" size="sm" onClick={onDelete} disabled={remove.isPending}>
            <Trash2 />
            Delete agent
          </Button>
        </div>
        <TabsContent value="config">
          <AgentWizard
            key={agent.updated_at}
            mode="edit"
            providers={providers}
            initial={agentToForm(agent)}
            onSubmit={onUpdate}
            submitting={update.isPending}
            error={update.error}
          />
        </TabsContent>
        <TabsContent value="key" className="flex flex-col gap-3">
          {!agent.has_api_key && (
            <p className="text-body text-muted-foreground">
              No key stored yet.{" "}
              {keyEnv ? (
                <>
                  The agent reads <code className="font-mono text-primary">{keyEnv}</code> from the server
                  environment, or you can store a key for this agent below.
                </>
              ) : (
                "Store the provider key below so the agent can answer."
              )}
            </p>
          )}
          <AgentKey agent={agent} />
        </TabsContent>
        <TabsContent value="knowledge">
          <KnowledgeBasePanel agent={agent} />
        </TabsContent>
      </Tabs>
    </>
  );
}

/** Container: /agents/new creates an agent, /agents/:id shows one. */
export function AgentDetailPage() {
  const { id = NEW_SEGMENT } = useParams<{ id: string }>();
  const providers = useAdkProviders();
  const agents = useAgents();
  const creating = id === NEW_SEGMENT;
  const agent = creating ? undefined : agents.data?.find((candidate) => candidate.id === id);
  const missing = !creating && agents.isSuccess && !agent;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        back={BACK}
        eyebrow="FalcoADK"
        title={creating ? "New agent" : (agent?.name ?? "Agent")}
        description={
          creating
            ? "Five short steps: what it answers, which AI model, how it behaves, how it reads its documents, and a final check."
            : agent?.description
        }
      />
      <ErrorAlert error={providers.error} title="Could not load providers" />
      <ErrorAlert error={agents.error} title="Could not load agents" />
      {missing ? (
        <EmptyState
          icon={Bot}
          action={
            <Button variant="secondary" asChild>
              <Link to="/agents" replace>
                Back to agents
              </Link>
            </Button>
          }
        >
          This agent does not exist anymore.
        </EmptyState>
      ) : providers.data && (creating || agent) ? (
        <div className="flex min-w-0 flex-col gap-4">
          {creating ? (
            <NewAgent providers={providers.data} />
          ) : (
            agent && <EditAgent key={agent.id} agent={agent} providers={providers.data} />
          )}
        </div>
      ) : (
        !providers.error && !agents.error && <Skeleton className="h-[480px] w-full" />
      )}
    </div>
  );
}
