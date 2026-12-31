import { expect, it } from "vitest";
import type { ProjectTabletop } from "@something-to-tell/contracts/game-system";
import { invalidPresets, tableCopy, tableError } from "./tableEvents";

it("requires complete inclusive intervals and reports the broken face", () => {
  const ranges = (low:number,high:number,text="Storm") => tableError({sides:6,rows:[
    {low:1,high:3,text:"Calm"}, {low,high,text}
  ]});
  expect(ranges(4,6)).toBe("");
  expect(ranges(5,6)).toBe(tableCopy().gap+": 4");
  expect(ranges(3,6)).toBe(tableCopy().overlap+": 3");
  expect(ranges(4,5)).toBe(tableCopy().gap+": 6");
  expect(ranges(4,7)).toBe(tableCopy().invalid);
  expect(ranges(4,6," ")).toBe(tableCopy().invalid);
});

it("uses the system target unless the check explicitly calls for a difficulty", () => {
  const rules = {system:{definitions:[
    {id:"hp",kind:"resource"}, {id:"notice",kind:"check",target:"caller"},
    {id:"tools",kind:"check",target:{kind:"constant",value:10}}
  ]}} as unknown as ProjectTabletop;
  const trap = {resource:"hp",loss:1,detect:{check:"notice",target:10},disarm:{check:"tools"}};
  expect(invalidPresets({trap},rules)).toBe(false);
  for (const patch of [{loss:0},{resource:"deleted"},{detect:{check:"notice",target:null}},
    {disarm:{check:"tools",target:5}},{disarm:{check:"missing"}}]) {
    expect(invalidPresets({trap:{...trap,...patch}},rules)).toBe(true);
  }
});
