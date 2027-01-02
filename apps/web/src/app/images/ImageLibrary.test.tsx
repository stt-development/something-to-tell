import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { filterAssets, ImageLibrary } from "./ImageLibrary";
import type { Asset, Binding, Catalog } from "../../runtime/imageClient";

const art: Asset = { id:"art", name:"Northern Gate", description:"", creator:"", license:"", source:"",
  content: { sha256:"a".repeat(64), width:8, height:8, byte_length:1024, mime:"image/png" } };
function binding(node_id: string): Binding {
  return { node_id, asset_id:"art", stage_id:null, order:0, primary:true, role:"cover",
    crop:{left:0, top:0, right:1, bottom:1} };
}
const catalog: Catalog = {revision:4, library:{project_id:"demo",
  bindings:[binding("scene"),binding("location")], assets:[art,{...art, id:"free", name:"Southern Gate"}]}};

it("filters by title, usage and file format without changing the catalog", () => {
  expect(filterAssets(catalog,"  GATE ","image/png",true).map(item=>item.id)).toEqual(["free"]);
  expect(filterAssets(catalog,"north","image/webp",false)).toEqual([]);
  expect(catalog.library.assets).toHaveLength(2);
});

it("shows both owners before a replacement and refuses deletion", async () => {
  const change = vi.fn().mockResolvedValue(catalog);
  const api = {generateImage:vi.fn(), loadImages:vi.fn().mockResolvedValue(catalog), editImages:change, readImage:vi.fn().mockRejectedValue(new Error())};
  const {container} = render(<ImageLibrary api={api} onClose={vi.fn()} locate={vi.fn()} ownerName={b=>b.node_id}/>);
  await screen.findByText("Northern Gate");
  expect(screen.getByText("scene")).toBeVisible();
  expect(screen.getByText("location")).toBeVisible();
  expect(screen.getByRole("button",{name:"Delete"})).toBeDisabled();
  fireEvent.click(screen.getByRole("button",{name:"Replace everywhere"}));
  const file = new File(["test"], "new.png", {type:"image/png"});
  fireEvent.change(container.querySelector("input[type=file]")!, {target:{files:[file]}});
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:"Replace everywhere"}));
  await waitFor(()=>expect(change).toHaveBeenCalledWith(4, {
    action:"replace", asset_id:"art", previous_digest:art.content.sha256, reviewed:catalog.library.bindings
  },file));
});
