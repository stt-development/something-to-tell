import { Position } from "@xyflow/react";
import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { mapPath, tracePath, useMapLayout } from "./AuthoringMap";

it("traces one parallel answer and terminates on return", () => {
  const routes = [
    { source: "start", target: "gate", origin: "start" },
    { source: "gate", target: "exit", origin: "show" },
    { source: "gate", target: "exit", origin: "persuade" },
    { source: "exit", target: "start", origin: "again" }
  ];
  expect([...tracePath(routes, "start", "gate", "show")]).toEqual(["start", "show", "again"]);
  expect(tracePath(routes, "start", "gate", "persuade").has("show")).toBe(false);
  expect(tracePath(routes, "start", undefined, null).size).toBe(0);
});

it("routes a loop above both endpoints", () => {
  const path = mapPath({ sourceX: 260, sourceY: 40, targetX: 0, targetY: 60,
    sourcePosition: Position.Right, targetPosition: Position.Left });
  expect(path).toContain("-90");
  expect(path).toMatch(/0 60$/);
});

it("only edits local positions and clears them on arrange", () => {
  const { result } = renderHook(useMapLayout);
  act(() => result.current.move([{ type: "position", id: "turn", position: { x: 30, y: 40 } }]));
  expect(result.current.offsets.get("turn")).toEqual({ x: 30, y: 40 });
  act(() => result.current.arrange());
  expect(result.current.offsets.size).toBe(0);
});

it("places the card centre at the original map point, independent of subsequent viewport changes", () => {
  const { result } = renderHook(useMapLayout);
  result.current.init({ screenToFlowPosition: p => ({ x: (p.x - 100) / 2, y: (p.y - 20) / 2 }) });
  const point = result.current.capture({ x: 200, y: 80 });
  result.current.init({ screenToFlowPosition: p => p });
  act(() => result.current.placeCard("new", point, 270, 70));
  expect(result.current.offsets.get("new")).toEqual({ x: -85, y: -5 });
});
