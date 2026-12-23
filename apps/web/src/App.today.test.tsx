import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { App } from "./App";
import { initContentSource } from "./content/source";

/** Today against the real demo Book: what it offers follows the progress. */
describe("Today", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("bb.started", "1");
    window.location.hash = "";
  });
  afterEach(cleanup);

  async function launch() {
    const contentInit = await initContentSource();
    if (!("source" in contentInit.result)) {
      throw new Error("the demo Book did not load");
    }
    const demo = await contentInit.result.source.loadBook("demo");
    render(<App contentInit={contentInit} />);
    return demo;
  }

  it("moves on once a unit is done, however the learner came back", async () => {
    const demo = await launch();
    const [first] = demo.units;
    await screen.findByRole("heading", { name: first!.title });
    screen.getByRole("button", { name: "Start" });

    screen.getByRole("button", { name: "Settings" }).click();
    await screen.findByRole("heading", { name: "Settings" });
    // Every word of the unit answered, and due again in the far future.
    for (const id of demo.items.map((item) => item.id)) {
      localStorage.setItem(
        `bb.item.${id}`,
        JSON.stringify({
          due: "2999-01-01",
          intervalDays: 1,
          ease: 2,
          reps: 1,
        }),
      );
    }
    window.history.back();

    await screen.findByRole("heading", { name: "Today" });
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: first!.title })).toBeNull(),
    );
  });
});
