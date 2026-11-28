import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HowItWorks } from "./HowItWorks";

describe("HowItWorks", () => {
  it("shows the request flow and the training flow in order", () => {
    render(<HowItWorks />);

    const request = screen.getByRole("list", { name: /request flow/i });
    expect(request).toHaveTextContent(/Request.*Falco decides.*Agent \(RAG \+ LLM\).*Answer/);
    const training = screen.getByRole("list", { name: /training flow/i });
    expect(training).toHaveTextContent(/Questions.*Teacher labels.*Train.*Model/);
  });
});
