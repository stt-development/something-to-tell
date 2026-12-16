import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useAuthoringDraft } from "./useAuthoringDraft";

describe("local document history", () => {
  it("limits undo to ten edits and drops redo only on a real edit", () => {
    const { result } = renderHook(() => useAuthoringDraft({ n: 0 }));
    for (let i = 0; i < 12; i++) act(() => result.current.setDraft(({ n }) => ({ n: n + 1 })));
    for (let i = 0; i < 10; i++) act(() => result.current.undo());
    expect(result.current.draft.n).toBe(2);
    expect(result.current.canUndo).toBe(false);
    act(() => result.current.setDraft({ n: 2 }));
    act(() => result.current.redo());
    expect(result.current.draft.n).toBe(3);
    act(() => result.current.setDraft({ n: 42 }));
    expect(result.current.canRedo).toBe(false);
  });

  it("groups text within a focus session and restores clean state", () => {
    const input = document.body.appendChild(document.createElement("textarea"));
    try {
      const { result } = renderHook(() => useAuthoringDraft({ text: "" }));
      input.focus();
      for (const text of ["a", "ab"]) act(() => result.current.setDraft({ text }));
      act(() => result.current.endTyping());
      act(() => result.current.setDraft({ text: "abc" }));
      act(() => result.current.undo());
      expect(result.current.draft.text).toBe("ab");
      act(() => result.current.undo());
      expect(result.current.dirty).toBe(false);
    } finally { input.remove(); }
  });

  it("starts a fresh timeline only when the outcome write is acknowledged", () => {
    const { result, rerender } = renderHook((graph) => useAuthoringDraft({ n: 0 }, { n: graph }), { initialProps: 0 });
    act(() => result.current.setDraft({ n: 1 }));
    rerender(1);
    expect(result.current.dirty).toBe(true);
    act(() => result.current.acknowledge());
    expect(result.current.canUndo).toBe(false);
    act(() => result.current.setDraft({ n: 2 }));
    expect(result.current.stale).toBe(false);
    expect(result.current.dirty).toBe(true);
  });

  it("hydrates when clean and keeps edits on a stale base or rejected optimistic write", () => {
    const { result, rerender } = renderHook(({ loaded, graph }) =>
      useAuthoringDraft({ n: loaded }, { n: graph }), { initialProps: { loaded: 0, graph: 0 } });
    rerender({ loaded: 1, graph: 0 });
    expect(result.current.draft.n).toBe(1);
    act(() => result.current.setDraft({ n: 2 }));
    rerender({ loaded: 1, graph: 2 });
    rerender({ loaded: 1, graph: 0 });
    expect(result.current.dirty).toBe(true);
    expect(result.current.stale).toBe(false);
    rerender({ loaded: 1, graph: 3 });
    expect(result.current.stale).toBe(true);
    expect(result.current.draft.n).toBe(2);
    act(() => result.current.undo());
    expect(result.current.draft.n).toBe(3);
    expect(result.current.canRedo).toBe(false);
  });
});
