import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { Meta, ParamValue } from "@/api/types";
import { LabellingWizard } from "./LabellingWizard";

// The model picker is a catalog container; a plain input keeps the wizard test offline.
vi.mock("@/components/common/ModelPicker", () => ({
  ModelPicker: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
    <input aria-label="Model" value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));

const meta: Meta = {
  providers: ["openai", "anthropic"],
  default_models: { openai: "gpt-x", anthropic: "claude-x" },
  efforts: ["none", "minimal", "low", "medium", "high", "xhigh", "max"],
  question_types: [],
  defaults: { tag: {}, train: {} },
};

const initial: Record<string, ParamValue> = {
  provider: "openai",
  model: "gpt-x",
  effort: "",
  generate: "50",
  domain: "",
  states: "",
  generated_pool: "generated",
  questions: "default",
  dataset: "default",
  threads: "4",
  max_retries: "3",
  base_url: "",
  api_key_env: "",
};

function Harness({
  onStart = vi.fn(),
  append = null,
  blocked = false,
}: {
  onStart?: (params: Record<string, ParamValue>) => void;
  append?: string | null;
  blocked?: boolean;
}) {
  const [values, setValues] = useState(append ? { ...initial, dataset: append } : initial);
  return (
    <LabellingWizard
      values={values}
      meta={meta}
      names={{ questions: ["default"], data: ["default"], states: ["pool_1"], cases: [] }}
      append={append}
      blocked={blocked}
      onChange={(key, value) => setValues((v) => ({ ...v, [key]: value }))}
      onStart={onStart}
    />
  );
}

const next = () => userEvent.click(screen.getByRole("button", { name: /next/i }));

describe("LabellingWizard", { timeout: 15_000 }, () => {
  it("starts on the questions step with the dataset to fill", () => {
    render(<Harness />);
    expect(screen.getByRole("heading", { name: /which questions/i })).toBeInTheDocument();
    expect(screen.getByLabelText("Dataset")).toHaveValue("default");
  });

  it("in append mode skips to the examples, with the dataset fixed", async () => {
    render(<Harness append="support-v1" />);
    expect(screen.getByRole("heading", { name: /where do the examples come from/i })).toBeInTheDocument();
    expect(screen.getByText(/adding rows to/i)).toHaveTextContent("support-v1");
    await userEvent.click(screen.getByRole("button", { name: /questions/i }));
    expect(screen.getByLabelText("Dataset")).toBeDisabled();
  });

  it("needs a stored pool when using existing examples", async () => {
    render(<Harness />);
    await next();
    await userEvent.click(screen.getByRole("radio", { name: /use stored examples/i }));
    expect(screen.getByRole("button", { name: /next/i })).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Stored examples (state pool)"), "pool_1");
    expect(screen.getByRole("button", { name: /next/i })).toBeEnabled();
  });

  it("chooses the teacher from cards and starts with cleaned params", async () => {
    const onStart = vi.fn();
    render(<Harness onStart={onStart} />);
    await next();
    await userEvent.type(screen.getByLabelText("What are the examples about?"), "bank support chats");
    await next();

    await userEvent.click(screen.getByRole("radio", { name: /anthropic/i }));
    expect(screen.getByLabelText("Model")).toHaveValue("claude-x");
    await userEvent.click(screen.getByRole("radio", { name: /^high/i }));
    await next();

    expect(screen.getByTestId("labelling-summary")).toHaveTextContent(
      "Anthropic claude-x will write 50 new examples about “bank support chats”, answer the questions in default for each, and save the rows to the dataset default.",
    );
    await userEvent.click(screen.getByRole("button", { name: /start labelling/i }));
    expect(onStart).toHaveBeenCalledWith({
      provider: "anthropic",
      model: "claude-x",
      effort: "high",
      generate: 50,
      domain: "bank support chats",
      generated_pool: "generated",
      questions: "default",
      dataset: "default",
      threads: 4,
      max_retries: 3,
    });
  });

  it("blocks starting while another labelling job runs", async () => {
    render(<Harness blocked />);
    for (let i = 0; i < 3; i++) await next();
    expect(screen.getByRole("button", { name: /a labelling job is running/i })).toBeDisabled();
  });
});
