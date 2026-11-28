import { FileText, Trash2, TriangleAlert } from "lucide-react";
import type { AdkAgent, AdkDocument, AdkSearchResult } from "@/api/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { embedderMismatch } from "@/lib/adkAgents";
import { fixed } from "@/lib/format";

interface DocumentListProps {
  documents: AdkDocument[];
  agent: Pick<AdkAgent, "embedding_provider" | "embedding_model">;
  onDelete: (document: AdkDocument) => void;
  deleting?: boolean;
}

/** Presentational: an agent's knowledge base documents. */
export function DocumentList({ documents, agent, onDelete, deleting = false }: DocumentListProps) {
  if (documents.length === 0) {
    return (
      <p className="rounded-md bg-surface-low px-4 py-6 text-center text-body text-text-3">
        No documents yet. Upload a .txt/.md file or paste text so this agent can cite it.
      </p>
    );
  }
  return (
    <ul className="m-0 flex list-none flex-col gap-2 p-0">
      {documents.map((document) => {
        const stale = embedderMismatch(document.embedder, agent);
        return (
          <li
            key={document.id}
            className="flex min-w-0 items-center gap-3 rounded-md bg-surface-low px-3 py-2 transition-colors hover:bg-surface-container"
          >
            <FileText aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="truncate font-mono text-code-base font-semibold text-foreground">{document.name}</span>
              <span className="flex flex-wrap items-center gap-1.5">
                <Badge variant="muted">{document.chunk_count} chunks</Badge>
                <Badge variant="muted">{document.chars.toLocaleString()} chars</Badge>
                <Badge variant="muted" title="Embedder used for this document">
                  {document.embedder}
                </Badge>
                {stale && (
                  <Badge variant="warning" title="The agent's embedder changed since this upload">
                    <TriangleAlert aria-hidden="true" />
                    re-upload needed
                  </Badge>
                )}
              </span>
            </div>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Delete ${document.name}`}
              disabled={deleting}
              onClick={() => onDelete(document)}
              className="hover:bg-error-surface hover:text-error-text"
            >
              <Trash2 />
            </Button>
          </li>
        );
      })}
    </ul>
  );
}

/** Presentational: knowledge base chunks returned by a search, best first. */
export function SearchResults({ results }: { results: AdkSearchResult[] }) {
  if (results.length === 0) return <p className="text-body text-text-3">No matching chunks.</p>;
  return (
    <ol className="m-0 flex list-none flex-col gap-2 p-0">
      {results.map((result) => (
        <li key={result.chunk_id} className="flex min-w-0 flex-col gap-1 rounded-md bg-surface-low p-3">
          <span className="flex min-w-0 items-center justify-between gap-2">
            <span className="truncate font-mono text-code-sm text-muted-foreground">{result.document_name}</span>
            <Badge variant="success" title="Similarity score">
              {fixed(result.score, 3)}
            </Badge>
          </span>
          <p className="text-body break-words whitespace-pre-wrap text-foreground">{result.text}</p>
        </li>
      ))}
    </ol>
  );
}
