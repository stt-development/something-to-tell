import { expect, it } from "vitest";
import type { Asset } from "../../runtime/imageClient";
import { fitScale } from "./ImageViewer";

it("fits either orientation without enlarging small icons",()=>{
  const fit=(width:number,height:number)=>fitScale(800,600,{content:{width,height}} as Asset);
  expect(fit(400,1200)).toEqual(.5);
  expect(fit(3200,600)).toEqual(.25);
  expect(fit(80,60)).toEqual(1);
});
