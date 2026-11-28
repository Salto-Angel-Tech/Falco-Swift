import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import type { ModelEntry } from "@/api/types";
import { ModelCard } from "./ModelCard";

const model: ModelEntry = {
  folder: "models/default/model_s1",
  name: "model_s1",
  base: "distilbert-base-multilingual-cased",
  config: { max_len: 384 },
  metrics: { accuracy: 0.912, ece: 0.031, loss: 0.4, epochs: 3 },
  complete: true,
  mtime: 1_800_000_000,
  active: false,
};

function renderCard(overrides: Partial<ModelEntry> = {}, onLoad = vi.fn()) {
  render(
    <MemoryRouter>
      <ul>
        <ModelCard model={{ ...model, ...overrides }} onLoad={onLoad} />
      </ul>
    </MemoryRouter>,
  );
  return onLoad;
}

describe("ModelCard", () => {
  it("shows the name, base encoder and validation metrics", () => {
    renderCard();

    expect(screen.getByText("model_s1")).toBeInTheDocument();
    expect(screen.getByText("distilbert-base-multilingual-cased")).toBeInTheDocument();
    expect(screen.getByText("91.2%")).toBeInTheDocument();
    expect(screen.getByText("0.031")).toBeInTheDocument();
  });

  it("links to the model's page", () => {
    renderCard();

    expect(screen.getByRole("link", { name: /model_s1/i })).toHaveAttribute(
      "href",
      "/swift/models/model_s1",
    );
  });

  it("omits the metrics of a model trained without them", () => {
    renderCard({ metrics: null });

    expect(screen.queryByText(/accuracy/i)).not.toBeInTheDocument();
  });

  it("loads the model from the card", () => {
    const onLoad = renderCard();

    fireEvent.click(screen.getByRole("button", { name: /load/i }));

    expect(onLoad).toHaveBeenCalledWith("models/default/model_s1");
  });

  it("marks the active model instead of offering to load it", () => {
    renderCard({ active: true });

    expect(screen.getByText("Active")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /load/i })).not.toBeInTheDocument();
  });

  it("flags an incomplete folder and cannot load it", () => {
    renderCard({ complete: false });

    expect(screen.getByText("incomplete")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /load/i })).toBeDisabled();
  });
});
