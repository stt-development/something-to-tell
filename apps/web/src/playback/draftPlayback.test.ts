import { expect, it, vi } from "vitest";
import type { RuntimePlaybackPersistence } from "../runtime/apiTypes";
import { DraftPlayback, prepareDraft, type DraftContext } from "./draftPlayback";

const context: DraftContext = { project: "p", state: null, nodes: [{ id: "quest", position: { x: 0, y: 0 },
  data: { title: "Gate", kind: "Quest", summary: "", label: "", tags: [] } }] };
const draft = { quest_version: 1 as const, quest_giver_node_id: null, prerequisite_node_ids: [], reward_node_ids: [],
  entry_stage_id: "one", objective: "Pass", stages: ["one", "two"].map(id => ({ id, title: id, description: "", branches: [] })) };
const command = prepareDraft(context, "quest", draft, "two", { permit: true });

it("bounds a temporary entry and flags without altering the authored graph", () => {
  expect(command.draftRoot).toBe("one");
  expect(command.snapshot.transitions).toEqual([]);
  expect(command.quest_documents.quest?.entry_stage_id).toBe("two");
  expect(command.initial_state.flags).toEqual({ permit: true });
  expect(draft.entry_stage_id).toBe("one");
  expect(context.nodes[0]?.data.questDocument).toBeUndefined();
});

it("reclaims late sessions after the editor leaves without touching main playback", async () => {
  const closePlayback = vi.fn();
  const api = { preparePlayback: async () => ({ definition: {} }), closePlayback,
    startPlayback: async () => { await run.close(); return { id: "private" }; } };
  const run = new DraftPlayback(api as unknown as RuntimePlaybackPersistence);
  expect(await run.start(command, true)).toBeUndefined();
  await run.close();
  expect(closePlayback).toHaveBeenCalledTimes(1);
  expect(closePlayback).toHaveBeenCalledWith("private");
});

for (const quest of [false,true]) {
  it("skips only entry effects for a later " + (quest ? "stage" : "reply") + " and restores them on restart",()=>{
    const version = quest ? {...draft,entry_stage_id:"two"} : {
      dialogue_version:1 as const, participants:[], entry_element_id:"two",
      elements:["one","two"].map(id=>({id,kind:"choice" as const,prompt:id,
        options:[{id:"option-"+id,text:"Show permit",condition:"flags.permit",next_element_id:null}]}))
    };
    const source: DraftContext = {
      ...context, nodes:context.nodes.map(node=>({...node,data:{...node.data,kind:quest?"Quest":"Dialogue"}})),
      state:{project_id:"p",initial_states:[],integrity:{project_id:"p",facts:[]},
        effects:["entry","choice"].map(id=>({id,project_id:"p",effect_version:1,repeat_policy:"once",
          operation:"set_flag",payload:{flag:id},explanation:id})),
        bindings:["entry","choice"].map((id,index)=>({
          id,project_id:"p",binding_version:1,effect_id:id,application_order:index,created_at:"",updated_at:"",
          owner: index===0 ? {owner_version:1,owner_kind:"node_entry",owner_id:"quest"}
            : {owner_version:1,owner_kind:quest?"quest_branch":"dialogue_option",owner_id:"option-one",context_node_id:"quest"}
        }))}
    };
    const start = (entry:string)=>prepareDraft(source,"quest",version,entry,{permit:true});
    const middle = start("one");
    expect(middle.draftRoot).toBe("two");
    expect(middle.typed_effects.map(effect=>effect.id)).toEqual(["choice"]);
    expect(middle.initial_state.flags).toEqual({permit:true});
    expect(start("two").typed_effects.map(effect=>effect.id)).toEqual(["entry","choice"]);
    expect(source.state?.bindings).toHaveLength(2);
  });
}
