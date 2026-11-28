import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { CreatedApiKey } from "@/api/gatewayTypes";
import { ApiKeySecret } from "./ApiKeySecret";
import { ApiKeyWizard } from "./ApiKeyWizard";

const endpoints = [
  { id: "e1", slug: "router" },
  { id: "e2", slug: "sentiment" },
];

const next = () => screen.getByRole("button", { name: /next/i });

describe("ApiKeyWizard", () => {
  it("creates a key for every endpoint that expires in 90 days by default", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<ApiKeyWizard endpoints={endpoints} onSubmit={onSubmit} />);

    expect(next()).toBeDisabled();
    await user.type(screen.getByLabelText(/name/i), "mobile app");
    await user.click(next());
    await user.click(next());
    expect(screen.getByRole("radio", { name: /90 days/i })).toHaveAttribute("aria-checked", "true");
    await user.click(screen.getByRole("button", { name: /create key/i }));

    expect(onSubmit).toHaveBeenCalledWith({ name: "mobile app", expires_in_days: 90 });
  });

  it("limits a key to picked endpoints and can never expire", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<ApiKeyWizard endpoints={endpoints} onSubmit={onSubmit} />);

    await user.type(screen.getByLabelText(/name/i), "partner");
    await user.click(next());
    await user.click(screen.getByRole("radio", { name: /only some endpoints/i }));
    expect(next()).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: /sentiment/i }));
    await user.click(next());
    await user.click(screen.getByRole("radio", { name: /never/i }));
    await user.click(screen.getByRole("button", { name: /create key/i }));

    expect(onSubmit).toHaveBeenCalledWith({ name: "partner", scopes: ["e2"] });
  });
});

const created: CreatedApiKey = {
  id: "k1",
  project_id: "default",
  name: "mobile app",
  prefix: "abcd1234",
  scopes: ["*"],
  created_at: "2026-01-01T00:00:00.000000Z",
  expires_at: null,
  revoked_at: null,
  last_used_at: null,
  token: "flk_abcd1234_secretsecretsecretsecretsecretsecretsecret1",
};

describe("ApiKeySecret", () => {
  it("shows the secret once with a warning and copies it", async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    const onDone = vi.fn();
    render(<ApiKeySecret apiKey={created} onDone={onDone} />);

    expect(screen.getByText(created.token)).toBeInTheDocument();
    expect(screen.getByText(/won't see it again/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /copy key/i }));
    expect(writeText).toHaveBeenCalledWith(created.token);

    await user.click(screen.getByRole("button", { name: /i saved it/i }));
    expect(onDone).toHaveBeenCalled();
  });
});
