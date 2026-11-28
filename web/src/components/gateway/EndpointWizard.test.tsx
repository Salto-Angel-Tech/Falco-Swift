import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { EndpointWizard, type EndpointTargets } from "./EndpointWizard";

const targets: EndpointTargets = {
  model: [{ id: "support-v3", label: "support-v3", detail: "active" }],
  agent: [{ id: "a1", label: "billing", detail: "Billing and refunds" }],
  graph: [{ id: "g1", label: "Support router", detail: "3 agents" }],
};

function setup() {
  const onSubmit = vi.fn();
  render(<EndpointWizard targets={targets} questionSets={["default", "triage"]} onSubmit={onSubmit} />);
  return { onSubmit, user: userEvent.setup() };
}

const next = () => screen.getByRole("button", { name: /next/i });

describe("EndpointWizard", () => {
  it("publishes a graph endpoint in four steps", async () => {
    const { onSubmit, user } = setup();

    await user.click(next());

    await user.click(screen.getByRole("radio", { name: /support router/i }));
    await user.click(screen.getByRole("radio", { name: /route & answer/i }));
    await user.click(next());

    const slug = screen.getByLabelText(/slug/i);
    expect(slug).toHaveValue("support-router");
    await user.click(screen.getByRole("checkbox", { name: /log payload previews/i }));
    await user.click(next());

    expect(screen.getByTestId("endpoint-summary")).toHaveTextContent("/v1/endpoints/support-router");
    await user.click(screen.getByRole("button", { name: /publish endpoint/i }));

    expect(onSubmit).toHaveBeenCalledWith({
      slug: "support-router",
      kind: "graph",
      target_id: "g1",
      mode: "invoke",
      config: {},
      enabled: true,
      log_payloads: true,
    });
  });

  it("preselects the recommended kind, so the first step can move on at once", () => {
    setup();

    expect(screen.getByRole("radio", { name: /graph/i })).toBeChecked();
    expect(next()).toBeEnabled();
  });

  it("explains why Next is disabled until a target is chosen", async () => {
    const { user } = setup();
    await user.click(next());

    expect(next()).toBeDisabled();
    expect(screen.getByText(/choose which one to expose/i)).toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: /support router/i }));

    expect(next()).toBeEnabled();
    expect(screen.queryByText(/choose which one to expose/i)).not.toBeInTheDocument();
  });

  it("explains why Next is disabled while the slug is empty", async () => {
    const { user } = setup();
    await user.click(next());
    await user.click(screen.getByRole("radio", { name: /support router/i }));
    await user.click(next());
    await user.clear(screen.getByLabelText(/slug/i));

    expect(next()).toBeDisabled();
    expect(screen.getByText(/1-63 lowercase letters/i)).toBeInTheDocument();
  });

  it("asks a model endpoint for its question set", async () => {
    const { onSubmit, user } = setup();

    await user.click(screen.getByRole("radio", { name: /model/i }));
    await user.click(next());
    await user.click(screen.getByRole("radio", { name: /support-v3/i }));
    await user.selectOptions(screen.getByLabelText(/question set/i), "triage");
    await user.click(next());
    await user.clear(screen.getByLabelText(/slug/i));
    await user.type(screen.getByLabelText(/slug/i), "triage");
    await user.click(next());
    await user.click(screen.getByRole("button", { name: /publish endpoint/i }));

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "model", mode: "decide", config: { question_set: "triage" } }),
    );
  });

  it("blocks an invalid slug", async () => {
    const { user } = setup();

    await user.click(screen.getByRole("radio", { name: /agent/i }));
    await user.click(next());
    await user.click(screen.getByRole("radio", { name: /billing/i }));
    await user.click(next());
    await user.clear(screen.getByLabelText(/slug/i));
    await user.type(screen.getByLabelText(/slug/i), "Not OK");

    expect(next()).toBeDisabled();
    expect(screen.getByText(/lowercase letters/i)).toBeInTheDocument();
  });

  it("explains when there is nothing of a kind to expose", async () => {
    const onSubmit = vi.fn();
    render(<EndpointWizard targets={{ ...targets, agent: [] }} questionSets={[]} onSubmit={onSubmit} />);

    await userEvent.click(screen.getByRole("radio", { name: /agent/i }));
    await userEvent.click(next());

    expect(screen.getByText(/no agents yet/i)).toBeInTheDocument();
  });
});
