import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { StoryImages } from "./StoryImages";

it("keeps the active text draft and remembers the preference across mounts",()=>{
  const content=<section className="story-document-workspace"><StoryImages><form><textarea/></form></StoryImages></section>;
  const view=render(content);
  const draft=screen.getByRole("textbox") as HTMLTextAreaElement;
  draft.focus();
  fireEvent.change(draft,{target:{value:"Unfinished"}});
  const toggle=()=>screen.getByTitle("Show illustrations");
  expect(fireEvent.mouseDown(toggle())).toBe(false);
  fireEvent.click(toggle());
  expect(document.activeElement).toBe(draft);
  expect(draft.value).toBe("Unfinished");
  view.unmount();
  render(content);
  expect(toggle().getAttribute("aria-pressed")).toBe("false");
  fireEvent.click(toggle());
});
