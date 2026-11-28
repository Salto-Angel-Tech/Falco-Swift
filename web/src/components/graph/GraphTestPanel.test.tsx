import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { ApiError } from "@/api/client";
import { TestError } from "./GraphTestPanel";

describe("TestError", () => {
  it("links to the Models page when no Falco model is loaded", () => {
    render(
      <MemoryRouter>
        <TestError error={new ApiError(409, "no model loaded")} />
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: /load one on the Models page/ })).toHaveAttribute("href", "/swift/models");
  });

  it("shows other failures as a plain error", () => {
    render(
      <MemoryRouter>
        <TestError error={new ApiError(502, "provider failed")} />
      </MemoryRouter>,
    );
    expect(screen.getByText("provider failed")).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
  });
});
