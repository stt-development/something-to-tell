import { expect, it } from "vitest";
import { fullCrop, gallery, ordered } from "./galleryModel";

const first = {node_id:"a",stage_id:null,asset_id:"1",order:0,primary:true,role:"cover",crop:fullCrop};
const second = {...first,asset_id:"2",order:1,primary:false};

it("keeps a primary during reorder and promotes after removal without changing the draft",()=>{
  expect(ordered([second,first])).toEqual([{...second,order:0},{...first,order:1}]);
  expect(ordered([second])).toEqual([{...second,order:0,primary:true}]);
  expect(ordered([first,second],"2")[0]?.primary).toBe(false);
  expect(second.primary).toBe(false);
});

it("isolates node and stage assignments and restores their saved order",()=>{
  const stage = {...first,stage_id:"stage"};
  const catalog = {revision:1,library:{project_id:"p",assets:[],bindings:[second,stage,{...first,node_id:"b"},first]}};
  expect(gallery(catalog,"a",null)).toEqual([first,second]);
  expect(gallery(catalog,"a","stage")).toEqual([stage]);
});
