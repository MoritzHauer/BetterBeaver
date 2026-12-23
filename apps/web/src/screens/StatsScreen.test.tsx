import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { REPS_KEY } from "../progress/local-storage";
import { StatsScreen } from "./StatsScreen";

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe("badges", () => {
  it("say what they take until they are earned", async () => {
    localStorage.setItem(REPS_KEY, "42");
    render(<StatsScreen onBack={() => {}} domains={[]} />);
    const century = (await screen.findByText("Century")).closest("li")!;
    expect(century.textContent).toContain("42 of 100 answers");
    expect(century.className).not.toContain("earned");

    cleanup();
    localStorage.setItem(REPS_KEY, "100");
    render(<StatsScreen onBack={() => {}} domains={[]} />);
    const earned = (await screen.findByText("Century")).closest("li")!;
    expect(earned.textContent).toContain("Earned");
    expect(earned.className).toContain("earned");
  });
});
