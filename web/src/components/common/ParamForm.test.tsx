import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "@/api/client";
import type { ModelCatalog } from "@/api/types";
import { ParamForm, type FieldSpec } from "./ParamForm";

const catalog: ModelCatalog = {
  kind: "chat",
  provider: "groq",
  models: [
    { id: "llama-3.3-70b-versatile", label: "Llama 3.3 70B", source: "catalog" },
    { id: "llama-3.1-8b-instant", label: "Llama 3.1 8B", source: "catalog" },
  ],
  default: "llama-3.3-70b-versatile",
  live: false,
  warning: "GROQ_API_KEY is not set",
};

function renderForm(fields: FieldSpec[], values: Record<string, string>, onChange = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ParamForm fields={fields} values={values} onChange={onChange} />
    </QueryClientProvider>,
  );
  return onChange;
}

describe("ParamForm model fields", () => {
  afterEach(() => vi.restoreAllMocks());

  it("renders a model select wired to the provider's catalog, never a text input", async () => {
    const spy = vi.spyOn(api, "modelCatalog").mockResolvedValue(catalog);
    const onChange = renderForm(
      [{ key: "model", label: "Model", kind: "model", modelKind: "chat", provider: "groq" }],
      { model: "llama-3.3-70b-versatile" },
    );

    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("GROQ_API_KEY is not set")).toBeInTheDocument());
    expect(spy).toHaveBeenCalledWith("chat", "groq");

    await userEvent.click(screen.getByRole("combobox", { name: "Model" }));
    await userEvent.click(screen.getByRole("option", { name: /llama-3.1-8b-instant/ }));
    expect(onChange).toHaveBeenCalledWith("model", "llama-3.1-8b-instant");
  });

  it("pre-selects the catalog default when the value is empty", async () => {
    vi.spyOn(api, "modelCatalog").mockResolvedValue(catalog);
    const onChange = renderForm(
      [{ key: "model", label: "Model", kind: "model", modelKind: "chat", provider: "groq" }],
      { model: "" },
    );
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("model", "llama-3.3-70b-versatile"));
  });
});
