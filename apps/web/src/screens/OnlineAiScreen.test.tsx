import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { OnlineModel } from "../ai/online";
import { OnlineAiScreen } from "./OnlineAiScreen";

/** Consent and connecting (spec 0030-2 §2). What a request does is tested in
 * `ai/online.test.ts`, and the whole way in `OnlineAi.e2e.test.ts`. */

const { user, list, send, saveKey, readKey } = vi.hoisted(() => ({
  user: { is: "learner" },
  list: vi.fn<() => Promise<OnlineModel[]>>(),
  send: vi.fn<() => Promise<string>>(),
  saveKey: vi.fn(() => Promise.resolve()),
  readKey: vi.fn<() => Promise<{ key: string; remembered: boolean } | null>>(),
}));
vi.mock("../ai/audience", async (original) => ({
  ...(await original<typeof import("../ai/audience")>()),
  audience: () => Promise.resolve(user.is),
}));
vi.mock("../ai/online", async (original) => ({
  ...(await original<typeof import("../ai/online")>()),
  listOnlineModels: list,
  sendOnline: send,
}));
vi.mock("../ai/connection", async (original) => ({
  ...(await original<typeof import("../ai/connection")>()),
  readKey,
  saveKey,
}));

const model = (id: string, free: boolean): OnlineModel => ({
  id,
  name: `Model ${id}`,
  contextTokens: 9000,
  lowEffort: false,
  forms: true,
  free,
});

function open() {
  const onDone = vi.fn();
  render(
    <OnlineAiScreen
      onDone={onDone}
      onSignIn={() => {}}
      onPrivacy={() => {}}
      onBack={() => {}}
    />,
  );
  return { onDone };
}
const button = (name: string): HTMLButtonElement =>
  screen.getByRole("button", { name });
const tick = (name: RegExp): void =>
  void fireEvent.click(screen.getByRole("checkbox", { name }));

function agree(): void {
  tick(/my questions leave this device/);
  fireEvent.click(button("Choose service"));
}

beforeEach(() => {
  localStorage.clear();
  user.is = "learner";
  list.mockReset().mockResolvedValue([model("paid", false), model("f", true)]);
  send.mockReset().mockResolvedValue("OK");
  saveKey.mockClear();
  readKey.mockReset().mockResolvedValue(null);
});
afterEach(cleanup);

describe("turning on online AI", () => {
  it("asks first, and remembers a yes only", () => {
    open();
    expect(button("Choose service").disabled).toBe(true);
    expect(localStorage.length).toBe(0);
    cleanup();
    open();
    expect(screen.getByText("Turn on online AI?")).toBeTruthy();
    agree();
    expect(screen.getByText("Choose a service")).toBeTruthy();
    cleanup();
    open();
    expect(screen.getByText("Choose a service")).toBeTruthy();
  });

  it("offers a learner only what a learner may use", async () => {
    open();
    agree();
    expect(await screen.findByText(/only for content creators/)).toBeTruthy();
    expect(screen.getAllByRole("radio")).toHaveLength(2);
    expect(screen.queryByRole("radio", { name: /Google|Claude/ })).toBeNull();
  });

  it("offers a creator Claude too, with its condition", async () => {
    user.is = "creator";
    open();
    agree();
    fireEvent.click(await screen.findByRole("radio", { name: /Claude/ }));
    expect(screen.getByText(/monthly API credits/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Your Anthropic key/), {
      target: { value: "k" },
    });
    expect(button("Test and pick a model").disabled).toBe(true);
    tick(/to make content, not for private learning/);
    expect(button("Test and pick a model").disabled).toBe(false);
    expect(screen.queryByRole("radio", { name: /Google/ })).toBeNull();
    // A yes to one service is not a yes to the next.
    fireEvent.click(screen.getByRole("radio", { name: /OpenRouter/ }));
    expect(
      screen.getByRole<HTMLInputElement>("checkbox", { name: /18 or older/ })
        .checked,
    ).toBe(false);
  });

  it("connects only after the picked model has answered", async () => {
    const { onDone } = open();
    agree();
    fireEvent.change(screen.getByLabelText(/Your OpenRouter key/), {
      target: { value: " k " },
    });
    tick(/18 or older/);
    fireEvent.click(button("Test and pick a model"));

    // The free ones first: nobody should run up a bill by not looking.
    fireEvent.click(await screen.findByRole("radio", { name: /Model f/ }));
    expect(screen.queryByRole("radio", { name: /Model paid/ })).toBeNull();
    send.mockRejectedValueOnce(new Error("No provider."));
    fireEvent.click(button("Test and use"));
    expect((await screen.findByRole("alert")).textContent).toBe("No provider.");
    expect(onDone).not.toHaveBeenCalled();
    expect(localStorage.getItem("bb.ai.online.connection")).toBeNull();

    fireEvent.click(button("Test and use"));
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    expect(saveKey).toHaveBeenCalledWith(
      "https://openrouter.ai/api/v1",
      "k",
      false,
    );
    expect(localStorage.getItem("bb.ai.model")).toBe("online");
    expect(JSON.stringify(localStorage)).not.toContain('"k"');
  });

  it("keeps the tick for remembering when the saved key is found late", async () => {
    let found: (saved: null) => void = () => {};
    readKey.mockReturnValue(
      new Promise((resolve) => {
        found = resolve;
      }),
    );
    open();
    agree();
    tick(/Remember it on this device/);
    await act(() => Promise.resolve(found(null)));
    expect(
      screen.getByRole<HTMLInputElement>("checkbox", { name: /Remember it/ })
        .checked,
    ).toBe(true);
  });

  it("knows a saved key, and whether it was to be remembered", async () => {
    readKey.mockResolvedValue({ key: "old", remembered: true });
    open();
    agree();
    expect(await screen.findByPlaceholderText(/^Saved/)).toBeTruthy();
    const remember = screen.getByRole<HTMLInputElement>("checkbox", {
      name: /Remember it/,
    });
    expect(remember.checked).toBe(true);
    fireEvent.click(remember);
    expect(remember.checked).toBe(false);
  });

  it("explains an address it can't use", async () => {
    open();
    agree();
    fireEvent.click(screen.getByRole("radio", { name: /Another address/ }));
    fireEvent.change(screen.getByLabelText(/^Address/), {
      target: { value: "http://ai.example/v1" },
    });
    fireEvent.click(button("Test and pick a model"));
    expect((await screen.findByRole("alert")).textContent).toMatch(
      /start with https/,
    );
    expect(list).not.toHaveBeenCalled();
  });
});
