import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import type { DatasetSummaryEntry } from "@/api/types";
import { DatasetCard } from "./DatasetCard";

const summary: DatasetSummaryEntry = {
  name: "support-v1",
  rows: 240,
  usable: 238,
  states: 120,
  questions: { angry: 120, urgent: 118 },
};

function renderCard(overrides: Partial<DatasetSummaryEntry> = {}) {
  return render(
    <MemoryRouter>
      <ul>
        <DatasetCard summary={{ ...summary, ...overrides }} />
      </ul>
    </MemoryRouter>,
  );
}

describe("DatasetCard", () => {
  it("shows the name and the counts", () => {
    renderCard();

    expect(screen.getByText("support-v1")).toBeInTheDocument();
    expect(screen.getByText("240")).toBeInTheDocument();
    expect(screen.getByText("238")).toBeInTheDocument();
    expect(screen.getByText("120")).toBeInTheDocument();
    expect(screen.getByText("2")).toBeInTheDocument();
  });

  it("links to the dataset's page", () => {
    renderCard();

    expect(screen.getByRole("link", { name: /support-v1/i })).toHaveAttribute(
      "href",
      "/swift/datasets/support-v1",
    );
  });

  it("warns when a question has too few rows", () => {
    renderCard({ questions: { angry: 120, refund: 3 } });

    expect(screen.getByText(/1 question with few rows/i)).toBeInTheDocument();
  });

  it("does not warn when every question has enough rows", () => {
    renderCard();

    expect(screen.queryByText(/few rows/i)).not.toBeInTheDocument();
  });
});
