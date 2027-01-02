import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { example, finishDraft, startDraft } from "./draft";
import { RulesMigration } from "./RulesMigration";

const requestJson = vi.hoisted(() => vi.fn());
vi.mock("../../runtime/transport", () => ({ createRuntimeTransport: () => ({ requestJson }) }));

test("comparison alone never authorizes library writes or an update", async () => {
  const approve = vi.fn();
  const source = { system_id: "rules", revision_id: "r2" };
  const entry = { ...source, name: example.name, number: 2, archived: false };
  requestJson.mockResolvedValueOnce([entry]).mockResolvedValueOnce({
    common: true, rows: [], fingerprint: "review", invalid: false, history_revision: 2
  });
  const system = finishDraft(startDraft(example))!;
  render(<RulesMigration sessionId="session" assigned={{ version: 1, system, language: "en", bilingual: false }}
    approve={approve} />);
  expect(requestJson).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Compare with library"));
  fireEvent.change(await screen.findByLabelText("Select a template"), { target: { value: "rules" } });
  const confirm = await screen.findByRole("checkbox");
  expect(requestJson).toHaveBeenCalledTimes(2);
  expect(approve).toHaveBeenLastCalledWith(null);
  fireEvent.click(confirm);
  expect(approve).toHaveBeenLastCalledWith({ source, decisions: {}, fingerprint: "review" });
  fireEvent.click(screen.getByLabelText("Cancel"));
  expect(approve).toHaveBeenLastCalledWith(undefined);
  expect(requestJson).toHaveBeenCalledTimes(2);
});

test("actor corrections require a new preview and travel with its approval", async () => {
  const approve = vi.fn();
  const assigned = { version: 1, system: finishDraft(startDraft(example))!, language: "en", bilingual: false } as const;
  const row = { id: "cha", name: { en: "Charm" }, previous: 18, maximum: 16, writable: true, issue: true };
  requestJson.mockResolvedValueOnce({ rows: [], actors: [{ id: "hero", title: "Mara", rows: [row] }] })
    .mockResolvedValueOnce({ rows: [], actors: [], fingerprint: "converted" });
  render(<RulesMigration sessionId="session" assigned={assigned} draft={assigned} approve={approve} />);
  fireEvent.change(await screen.findByLabelText("Charm"), { target: { value: "15" } });
  expect(approve).toHaveBeenLastCalledWith(null);
  fireEvent.click(screen.getByText("Set value"));
  await waitFor(() => expect(approve).toHaveBeenLastCalledWith(expect.objectContaining({ fingerprint: "converted" })));
  const actor_values = { hero: { cha: 15 } };
  expect(JSON.parse(requestJson.mock.calls.at(-1)![1].body).actor_values).toEqual(actor_values);
  expect(approve).toHaveBeenLastCalledWith({ decisions: {}, actor_values, fingerprint: "converted" });
});
