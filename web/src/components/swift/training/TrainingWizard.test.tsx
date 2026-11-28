import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { ParamValue } from "@/api/types";
import { TrainingWizard } from "./TrainingWizard";

// The model picker is a catalog container; a plain input keeps the wizard test offline.
vi.mock("@/components/common/ModelPicker", () => ({
  ModelPicker: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
    <input aria-label="Base model" value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));

const defaults: Record<string, ParamValue> = {
  dataset: "default",
  base: "microsoft/mdeberta-v3-base",
  output: "model_s1",
  epochs: 4,
  lr: 2e-5,
  batch: 8,
  max_len: 384,
  pooling: "cls",
  val: 0.1,
  seed: 42,
};

function Harness({ onStart, initial = defaults }: { onStart: (p: Record<string, ParamValue>) => void; initial?: Record<string, ParamValue> }) {
  const [values, setValues] = useState(initial);
  return (
    <TrainingWizard
      values={values}
      defaults={defaults}
      datasetNames={["default"]}
      examples={120}
      onChange={(key, value) => setValues((v) => ({ ...v, [key]: value }))}
      onStart={onStart}
    />
  );
}

const next = () => screen.getByRole("button", { name: /next/i });

describe("TrainingWizard", () => {
  it("disables Next while the dataset name is invalid", async () => {
    const user = userEvent.setup();
    render(<Harness onStart={vi.fn()} />);

    const dataset = screen.getByLabelText("Dataset");
    await user.clear(dataset);
    await user.type(dataset, "bad/name");

    expect(next()).toBeDisabled();
    expect(screen.getByText("Use only A-Z a-z 0-9 _ -")).toBeInTheDocument();

    await user.clear(dataset);
    await user.type(dataset, "support-v1");
    expect(next()).toBeEnabled();
  });

  it("applies a preset's rounds, learning rate and batch size", async () => {
    const user = userEvent.setup();
    render(<Harness onStart={vi.fn()} />);

    await user.click(next());
    await user.click(next());
    expect(screen.getByRole("radio", { name: /balanced/i })).toHaveAttribute("aria-checked", "true");

    await user.click(screen.getByRole("radio", { name: /thorough/i }));
    expect(screen.getByRole("radio", { name: /thorough/i })).toHaveAttribute("aria-checked", "true");

    await user.click(screen.getByRole("button", { name: /advanced settings/i }));
    expect(screen.getByLabelText("Rounds (epochs)")).toHaveValue(8);
    expect(screen.getByLabelText("Learning rate")).toHaveValue(0.00001);
    expect(screen.getByLabelText("Batch size")).toHaveValue(8);
  });

  it("summarises the run in plain language and starts it with cleaned params", async () => {
    const user = userEvent.setup();
    const onStart = vi.fn();
    render(<Harness onStart={onStart} />);

    await user.click(next());
    await user.click(next());
    await user.click(screen.getByRole("radio", { name: /quick/i }));
    await user.click(next());

    const summary = screen.getByTestId("training-summary");
    expect(summary).toHaveTextContent(
      "Train model_s1 from microsoft/mdeberta-v3-base on default for 2 rounds, using about 120 examples.",
    );

    await user.click(screen.getByRole("button", { name: /start training/i }));
    expect(onStart).toHaveBeenCalledWith({ ...defaults, epochs: 2 });
  });

  it("goes back to the previous step", async () => {
    const user = userEvent.setup();
    render(<Harness onStart={vi.fn()} />);

    await user.click(next());
    expect(screen.getByLabelText("Output name")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /back/i }));
    expect(screen.getByLabelText("Dataset")).toBeInTheDocument();
  });

  it("blocks starting while another training runs", async () => {
    const user = userEvent.setup();
    render(
      <TrainingWizard
        values={defaults}
        defaults={defaults}
        blocked
        onChange={vi.fn()}
        onStart={vi.fn()}
      />,
    );
    for (let i = 0; i < 3; i++) await user.click(next());
    expect(screen.getByRole("button", { name: /a training job is running/i })).toBeDisabled();
  });
});
