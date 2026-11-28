import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { AdkDocument } from "@/api/types";
import { DocumentList, SearchResults } from "./DocumentList";

const doc = (id: string, embedder: string): AdkDocument => ({
  id,
  agent_id: "a1",
  name: `${id}.md`,
  chars: 1200,
  chunk_count: 3,
  embedder,
  created_at: "2026-11-20T10:00:00Z",
});

describe("DocumentList", () => {
  it("lists documents with chunk counts and warns when the embedder changed", () => {
    render(
      <DocumentList
        documents={[doc("faq", "local:hashing-512"), doc("old", "openai:text-embedding-3-small")]}
        agent={{ embedding_provider: "local", embedding_model: null }}
        onDelete={vi.fn()}
      />,
    );
    expect(screen.getAllByText("3 chunks")).toHaveLength(2);
    expect(screen.getAllByText("re-upload needed")).toHaveLength(1);
  });

  it("deletes a document from its icon button", async () => {
    const onDelete = vi.fn();
    render(
      <DocumentList documents={[doc("faq", "local:x")]} agent={{ embedding_provider: "local", embedding_model: null }} onDelete={onDelete} />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Delete faq.md" }));
    expect(onDelete).toHaveBeenCalledWith(expect.objectContaining({ id: "faq" }));
  });

  it("shows an empty state", () => {
    render(<DocumentList documents={[]} agent={{ embedding_provider: "local", embedding_model: null }} onDelete={vi.fn()} />);
    expect(screen.getByText(/No documents yet/)).toBeInTheDocument();
  });
});

describe("SearchResults", () => {
  it("shows scored chunks", () => {
    render(
      <SearchResults
        results={[{ chunk_id: "c1", document_id: "faq", document_name: "faq.md", text: "Refunds take 5 days.", score: 0.8123 }]}
      />,
    );
    expect(screen.getByText("Refunds take 5 days.")).toBeInTheDocument();
    expect(screen.getByText("0.812")).toBeInTheDocument();
  });
});
