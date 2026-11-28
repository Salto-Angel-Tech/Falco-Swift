import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { SampleTable as SampleTableData } from "@/lib/datasetSample";
import { SampleTable } from "./SampleTable";

const TABLE: SampleTableData = {
  questions: ["urgent", "intent"],
  rows: [
    {
      state: "My order never arrived",
      answers: { urgent: { label: "sí", p: 0.95 }, intent: { label: "refund", p: 0.4 } },
    },
    { state: "Hi", answers: { urgent: { label: "no", p: 0.8 } } },
  ],
};

describe("SampleTable", () => {
  it("renders a State column and one column per question", () => {
    render(<SampleTable table={TABLE} />);

    const headers = screen.getAllByRole("columnheader").map((h) => h.textContent);
    expect(headers).toEqual(["State", "urgent", "intent"]);
  });

  it("shows the top answer with its percentage and the full state in a title", () => {
    render(<SampleTable table={TABLE} />);

    const [, first] = screen.getAllByRole("row");
    expect(within(first).getByText("sí")).toBeInTheDocument();
    expect(within(first).getByText("95%")).toBeInTheDocument();
    expect(within(first).getByTitle("My order never arrived")).toHaveTextContent(
      "My order never arrived",
    );
  });

  it("mutes low-confidence answers and leaves missing ones empty", () => {
    render(<SampleTable table={TABLE} />);

    expect(screen.getByText("refund")).toHaveClass("text-text-3");
    expect(screen.getByText("sí")).not.toHaveClass("text-text-3");
    const [, , second] = screen.getAllByRole("row");
    expect(within(second).getAllByRole("cell")[2]).toBeEmptyDOMElement();
  });
});
