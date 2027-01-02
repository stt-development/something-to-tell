import type { TableMove, TableResult, TableTools } from "../campaign/tableEvents";
import type { Template, Encounter, Turn, TurnEvent } from "../campaign/encounter";
import type { DiceRoll, SystemDefinition } from "@something-to-tell/contracts/game-system";
import type { CheckReport, PlaybackStep, RollInput } from "../playback/contracts";
import type { RuntimeTransport } from "./transport";

type Dice = Extract<SystemDefinition, {kind:"dice"}>;
export type DiceRequest = {dice:Dice; source:"virtual"|"manual"; faces?:number[]};
export type DiceEvent = {meeting:number; sides:number; mode:Dice["mode"]; roll:DiceRoll};

type Item = { id: string; name: string };
export type Actor = Item & { resources: (ItemLabel & { value:number; minimum:number; maximum:number })[] };
type ItemLabel = { id:string; name:{en:string;ru:string} };
export type Holder = {kind:"character"|"party"|"player"|"location"|"faction"|"unowned";node_id?:string|null;equipped?:boolean};
export type PartyEdit =
  | {kind:"resource";actor_id:string;resource_id:string;action:{operation:"increase"|"decrease"|"set"|"restore";amount?:number}}
  | {kind:"speaker";actor_id:string}
  | {kind:"item";item_id:string;holder:Holder};
export type PartyEvent = {meeting:number;edit:PartyEdit;before:Holder|string|number;after:Holder|string|number};
export type GmNote = {meeting:number;scene:string;time:string;text:string};
export type Intervention = GmNote & {
  action:"action"|"jump"|"override"|"return";destination:string;skipped:string[];effects:string[];
  frames_before:string[];frames_after:string[];
};
export type ImprovInput = Stamp & {action:Intervention["action"]|"note";target?:string;text?:string};
type Meeting = { id: string; number: number; ended: boolean };
export type Catalog = {
  checksum: string | null; actors: Item[]; flows: Item[];
  parties: (Item & { archived: boolean; removable: boolean; revision: number; scene: string; meeting: Meeting })[];
};
export type Management =
  | { action:"rename"; name:string }
  | { action:"rewind"; number:number }
  | { action:"archive"|"restore"|"delete"|"restart" };
export type JournalValue = null | boolean | string | string[] | Holder;
export type JournalEntry = {
  index:number; meeting:number; cancelled:boolean; correction?:"undo"|"redo"; target?:number; blocked?:boolean;
  table?:TableResult; encounter?:TurnEvent;
  changes?:{explanation:string;before:JournalValue;after:JournalValue}[];
  improv?:Intervention; party?: PartyEvent; dice?: DiceEvent; scene: string;
  action: string | null; time: string; result: CheckReport | null;
};
export type Table = Item & TableTools & {
  archived: boolean;
  revision: number; meeting: Meeting; labels: Record<string, string>; status: string;
  active_actor:string; members:Actor[]; npcs:Actor[];
  items:(Item & {holder:Holder})[]; places:(Item & {kind:"location"|"faction"})[];
  quests: string[]; step: PlaybackStep | null; pending: CheckReport | null; art: string | null; body: string;
  encounter_template:Partial<Template>|null; encounter:Encounter|null;
  destinations:Item[]; can_return:boolean;
  trace_count: number;
  undo:number|null; redo:number|null; log:JournalEntry[];
};
type Stamp = { session_id: string; expected_revision: number };
export type Move = { kind: "transition" | "dialogue"; owner_id: string; check?: RollInput; allow_visit_threshold?: boolean };
export type PartyInput = Stamp & {edit:PartyEdit};
export type Command =
  | { path: `/${string}/table`; data: Stamp & TableMove }
  | { path: `/${string}/encounter`; data: Stamp & Turn }
  | { path: `/${string}/corrections`; data: Stamp & {action:'undo'|'redo'} }
  | { path: `/${string}/improvise`; data: ImprovInput }
  | { path: `/${string}/party`; data: PartyInput }
  | { path: `/${string}/dice`; data: Stamp & { request:DiceRequest } }
  | { path: `/${string}/manage`; data: Management & { expected_revision:number } }
  | { path: ""; data: { expected_checksum: string; flow_id: string; party: Item & { members: string[] } } }
  | { path: `/${string}/decisions`; data: Stamp & Move }
  | { path: `/${string}/meetings`; data: Stamp & { action: "begin" | "end" } };

/** Retrying the same envelope reads today's cursor, never the older receipt as the new state. */
export function createCampaignClient(transport: RuntimeTransport) {
  const root = "/campaigns";
  const resume = (id: string) => transport.getJson<Table>(root + "/" + id);
  return {
    campaignCatalog: () => transport.getJson<Catalog>(root),
    resumeCampaign: resume,
    privateNotes(id:string) {
      return transport.getJson<GmNote[]>(root + "/" + id + "/notes");
    },
    previewImprov(id:string, input:ImprovInput) {
      return transport.sendJson<Intervention>("POST", root + "/" + id + "/improvise/preview",
        {...input,command_id:crypto.randomUUID()});
    },
    previewParty(id:string, input:PartyInput) {
      return transport.sendJson<PartyEvent>("POST", root + "/" + id + "/party/preview",
        {...input, command_id:crypto.randomUUID()});
    },
    async campaignCommand(command: Command, command_id: string) {
      const result = await transport.sendJson<{id: string | null}>("POST", root + command.path, { ...command.data, command_id });
      return result.id ? resume(result.id) : transport.getJson<Catalog>(root);
    },
    campaignArt(id: string, asset: string, signal: AbortSignal) {
      return transport.requestJson<Blob>(root + "/" + id + "/art?asset_id=" + encodeURIComponent(asset), { signal });
    }
  };
}
export type CampaignClient = ReturnType<typeof createCampaignClient>;
