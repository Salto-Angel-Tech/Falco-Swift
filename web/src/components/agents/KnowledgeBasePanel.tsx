import { BookOpen, Search, Upload } from "lucide-react";
import { useState, type ChangeEvent, type FormEvent } from "react";
import { toast } from "sonner";
import { errorMessage } from "@/api/client";
import type { AdkAgent, AdkDocument } from "@/api/types";
import { ErrorAlert } from "@/components/common/ErrorAlert";
import { Field } from "@/components/common/Field";
import { SectionCard } from "@/components/common/SectionCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useConfirm } from "@/hooks/confirm";
import { useAddDocument, useAgentDocuments, useDeleteDocument, useSearchAgent } from "@/hooks/adk";
import { DocumentList, SearchResults } from "./DocumentList";

/** Container: upload, list and search one agent's knowledge base. */
export function KnowledgeBasePanel({ agent }: { agent: AdkAgent }) {
  const documents = useAgentDocuments(agent.id);
  const add = useAddDocument(agent.id);
  const remove = useDeleteDocument(agent.id);
  const confirm = useConfirm();
  const search = useSearchAgent(agent.id);
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [fileError, setFileError] = useState<string | null>(null);

  const readFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      setText(await file.text());
      setName(file.name);
      setFileError(null);
    } catch (error) {
      setFileError(`Could not read ${file.name}: ${errorMessage(error)}`);
    }
  };

  const upload = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || !text.trim()) return;
    add.mutate(
      { name: name.trim(), text },
      {
        onSuccess: (document) => {
          toast.success(`Added ${document.name}`, { description: `${document.chunk_count} chunks indexed` });
          setName("");
          setText("");
        },
      },
    );
  };

  const onDelete = async (document: AdkDocument) => {
    const confirmed = await confirm({
      title: "Delete document?",
      description: `Delete document "${document.name}"?`,
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!confirmed) return;
    remove.mutate(document.id, {
      onError: (error) => toast.error("Could not delete the document", { description: errorMessage(error) }),
    });
  };

  const runSearch = (event: FormEvent) => {
    event.preventDefault();
    if (query.trim()) search.mutate({ query: query.trim(), topK: agent.top_k });
  };

  return (
    <SectionCard
      title="Knowledge base"
      icon={BookOpen}
      description="Documents this agent retrieves from when answering."
      actions={documents.data ? <Badge variant="muted">{documents.data.length} docs</Badge> : undefined}
    >
      <form className="flex flex-col gap-3 rounded-md bg-surface-low p-3" onSubmit={upload}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Document name">
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="faq.md" className="font-mono" />
          </Field>
          <Field label="Load from file" hint=".txt or .md, read in the browser and sent as text.">
            <Input type="file" accept=".txt,.md,.markdown,text/plain,text/markdown" onChange={readFile} />
          </Field>
        </div>
        <Field label="Text">
          <Textarea
            rows={5}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Paste the document text here."
            className="font-mono text-code-base md:text-code-base"
          />
        </Field>
        {fileError && <ErrorAlert error={fileError} />}
        <ErrorAlert error={add.error} title="Upload failed" />
        <div className="flex justify-end">
          <Button type="submit" disabled={add.isPending || !name.trim() || !text.trim()}>
            <Upload />
            {add.isPending ? "Uploading..." : "Upload document"}
          </Button>
        </div>
      </form>

      <ErrorAlert error={documents.error} />
      {documents.isPending ? (
        <Skeleton className="h-16 w-full" />
      ) : (
        documents.data && (
          <DocumentList documents={documents.data} agent={agent} onDelete={onDelete} deleting={remove.isPending} />
        )
      )}

      <form className="flex flex-col gap-3" onSubmit={runSearch} role="search" aria-label="Search preview">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <Field label="Search preview" className="flex-1" hint={`Returns the top ${agent.top_k} chunks for a query.`}>
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="How long do refunds take?" />
          </Field>
          <Button type="submit" variant="secondary" className="sm:mb-6" disabled={search.isPending || !query.trim()}>
            <Search />
            {search.isPending ? "Searching..." : "Search"}
          </Button>
        </div>
        <ErrorAlert error={search.error} />
        {search.data && <SearchResults results={search.data.results} />}
      </form>
    </SectionCard>
  );
}
