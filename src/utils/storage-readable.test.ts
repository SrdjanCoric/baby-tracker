import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const listeners = new Set<(state: string) => void>();
  return {
    listeners,
    appState: {
      currentState: "background" as string,
      addEventListener: vi.fn((_event: string, listener: (state: string) => void) => {
        listeners.add(listener);
        return { remove: () => listeners.delete(listener) };
      }),
    },
  };
});

vi.mock("react-native", () => ({ AppState: mocks.appState }));

import { readWhenStorageReadable } from "./storage-readable";

const lockedError = new Error(
  "Failed to read storage file. The file “manifest.json” couldn’t be opened."
);

function changeAppState(state: string) {
  mocks.appState.currentState = state;
  for (const listener of [...mocks.listeners]) listener(state);
}

async function flush() {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
}

describe("readWhenStorageReadable", () => {
  beforeEach(() => {
    mocks.listeners.clear();
    mocks.appState.addEventListener.mockClear();
    mocks.appState.currentState = "background";
  });

  it("returns the value when the read succeeds", async () => {
    const read = vi.fn(async () => "dark");

    await expect(readWhenStorageReadable(read)).resolves.toBe("dark");
    expect(read).toHaveBeenCalledTimes(1);
    expect(mocks.appState.addEventListener).not.toHaveBeenCalled();
  });

  it("waits for the app to come to the foreground before retrying a read that failed in the background", async () => {
    const read = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(lockedError)
      .mockResolvedValueOnce("de");

    const result = readWhenStorageReadable(read);
    await flush();

    expect(read).toHaveBeenCalledTimes(1);
    changeAppState("inactive");
    await flush();
    expect(read).toHaveBeenCalledTimes(1);

    changeAppState("active");
    await expect(result).resolves.toBe("de");
    expect(read).toHaveBeenCalledTimes(2);
    expect(mocks.listeners.size).toBe(0);
  });

  it("rejects when the retry in the foreground also fails", async () => {
    const read = vi.fn(async () => {
      throw lockedError;
    });

    const result = readWhenStorageReadable(read);
    await flush();
    changeAppState("active");

    await expect(result).rejects.toBe(lockedError);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("rejects straight away when the read fails while the app is in the foreground", async () => {
    mocks.appState.currentState = "active";
    const read = vi.fn(async () => {
      throw lockedError;
    });

    await expect(readWhenStorageReadable(read)).rejects.toBe(lockedError);
    expect(read).toHaveBeenCalledTimes(1);
    expect(mocks.appState.addEventListener).not.toHaveBeenCalled();
  });

  it("retries straight away when the app came to the foreground while the failed read was in flight", async () => {
    let failRead: (error: Error) => void = () => undefined;
    const read = vi
      .fn<() => Promise<string>>()
      .mockImplementationOnce(
        () =>
          new Promise<string>((_resolve, reject) => {
            failRead = reject;
          })
      )
      .mockResolvedValueOnce("light");

    const result = readWhenStorageReadable(read);
    changeAppState("active");
    failRead(lockedError);

    await expect(result).resolves.toBe("light");
    expect(read).toHaveBeenCalledTimes(2);
  });
});
