import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { createDefaultProjectSettings, withDefaultAgentProvider } from "@something-to-tell/contracts/project-manifest";
import type { RuntimeCanonPersistence } from "../../runtime/apiClient";
import { AgentProviderSettings } from "./AgentProviderSettings";

it("filters image models and commits only complete profile overrides", async () => {
  const profiles = ["shared", "art"].map(profile_id => ({ profile_id, provider: "openai", label: profile_id }));
  const persistence = {
    listCanonProviderProfiles: vi.fn().mockResolvedValue({profiles}),
    listCanonProviderModels: vi.fn().mockResolvedValue({ models: [
      {id: "gpt-4o", label: "Text", capabilities: ["text_generation", "structured_output"]},
      {id: "gpt-image-1", label: "Art", capabilities: ["image_generation"]}
    ] })
  } as unknown as RuntimeCanonPersistence;
  const change = vi.fn();
  function Settings() {
    const [settings, update] = useState(withDefaultAgentProvider(createDefaultProjectSettings(), "shared"));
    return <AgentProviderSettings agentId="image_generator" persistence={persistence} settings={settings}
      onChange={next => { change(next.agent_providers.agents.image_generator); update(next); }}/>;
  }
  render(<Settings/>);
  await screen.findByRole("option", {name: "Art"});
  expect(screen.queryByRole("option", {name: "Text"})).toBeNull();
  fireEvent.change(screen.getByLabelText("Image model"), {target: {value: "gpt-image-1"}});
  expect(change).toHaveBeenLastCalledWith(expect.objectContaining({provider_source: "project_default", model_id: "gpt-image-1"}));
  fireEvent.change(screen.getByLabelText("Provider source"), {target: {value: "override"}});
  expect(change).toHaveBeenCalledTimes(1);
  fireEvent.change(screen.getByLabelText("Image provider profile"), {target: {value: "art"}});
  await waitFor(() => expect(persistence.listCanonProviderModels).toHaveBeenLastCalledWith(undefined, "art"));
  expect(change).toHaveBeenLastCalledWith({provider_source: "override", provider_profile_override_id: "art", model_id: null});
});
