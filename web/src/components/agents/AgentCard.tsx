import { Bot, KeyRound } from "lucide-react";
import { m } from "motion/react";
import { Link } from "react-router-dom";
import type { AdkAgent } from "@/api/types";
import { Badge } from "@/components/ui/badge";
import { fadeUp, SPRING } from "@/lib/motion";

/** The embedder an agent indexes its knowledge base with, e.g. "local:hashing-512". */
function embedder(agent: AdkAgent): string {
  return agent.embedding_model ? `${agent.embedding_provider}:${agent.embedding_model}` : agent.embedding_provider;
}

/** Presentational: one agent in the grid; the whole card opens the agent's page. */
export function AgentCard({ agent }: { agent: AdkAgent }) {
  return (
    <m.li variants={fadeUp} exit="exit" className="min-w-0">
      <m.div className="h-full" whileHover={{ y: -2 }} transition={SPRING}>
        <Link
          to={`/agents/${encodeURIComponent(agent.id)}`}
          className="flex h-full min-w-0 flex-col gap-3 glass-subtle rounded-xl border p-4 outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <span className="flex min-w-0 items-start gap-2.5">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-brand-tint text-primary">
              <Bot aria-hidden="true" className="size-4" />
            </span>
            <span className="min-w-0 flex-1 truncate pt-1 text-headline-sm text-foreground">{agent.name}</span>
            {agent.has_api_key && (
              <Badge variant="success" className="mt-1">
                <KeyRound aria-hidden="true" />
                Key stored
              </Badge>
            )}
          </span>
          <span className="line-clamp-2 min-h-10 text-body text-muted-foreground">{agent.description}</span>
          <span className="mt-auto flex min-w-0 flex-wrap items-center gap-1.5">
            <Badge variant="muted" className="max-w-full truncate">
              {agent.provider} · {agent.model}
            </Badge>
            <span className="truncate font-mono text-code-sm text-text-3" title="Knowledge base embedder">
              {embedder(agent)}
            </span>
          </span>
        </Link>
      </m.div>
    </m.li>
  );
}
