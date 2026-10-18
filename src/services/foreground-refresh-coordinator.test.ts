import { describe, expect, it, vi } from "vitest";
import { createForegroundRefreshCoordinator } from "./foreground-refresh-coordinator";

function deferred() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("foreground refresh coordinator", () => {
  it('starts a fresh subscription catch-up after an older foreground pull finishes', async () => {
    const coordinator = createForegroundRefreshCoordinator();
    const gate = deferred();
    const loader = vi.fn().mockImplementationOnce(() => gate.promise).mockResolvedValue(undefined);
    coordinator.register('feedings', loader);
    const foreground = coordinator.trigger(true);
    await Promise.resolve();
    const subscription = coordinator.refresh(true);
    expect(loader).toHaveBeenCalledTimes(1);
    gate.resolve();
    await Promise.all([foreground, subscription]);
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it("coalesces a wake and reconnect into one successful online pass", async () => {
    const coordinator = createForegroundRefreshCoordinator();
    const gate = deferred();
    const loader = vi.fn(() => gate.promise);
    coordinator.register("feedings", loader);
    coordinator.startWakeCycle();

    const wake = coordinator.trigger(true);
    const reconnect = coordinator.trigger(true);
    await Promise.resolve();
    expect(loader).toHaveBeenCalledTimes(1);

    gate.resolve();
    await Promise.all([wake, reconnect]);
    await coordinator.trigger(true);
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it("runs one online catch-up after an offline wake pass", async () => {
    const coordinator = createForegroundRefreshCoordinator();
    const loader = vi.fn().mockResolvedValue(undefined);
    coordinator.register("feedings", loader);
    coordinator.startWakeCycle();

    await coordinator.trigger(false);
    await Promise.all([coordinator.trigger(true), coordinator.trigger(true)]);

    expect(loader).toHaveBeenCalledTimes(2);
  });

  it("runs a new catch-up after a later offline period", async () => {
    const coordinator = createForegroundRefreshCoordinator();
    const loader = vi.fn().mockResolvedValue(undefined);
    coordinator.register("feedings", loader);

    await coordinator.trigger(true);
    coordinator.noteOffline();
    await coordinator.trigger(true);

    expect(loader).toHaveBeenCalledTimes(2);
  });

  it("waits for every loader and retries after any loader rejects", async () => {
    const coordinator = createForegroundRefreshCoordinator();
    const slow = deferred();
    const first = vi.fn(() => slow.promise);
    const failing = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
    coordinator.register("slow", first);
    coordinator.register("failing", failing);
    coordinator.startWakeCycle();

    let settled = false;
    const pass = coordinator.trigger(true).then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    slow.resolve();
    await pass;

    await coordinator.trigger(true);
    expect(first).toHaveBeenCalledTimes(2);
    expect(failing).toHaveBeenCalledTimes(2);
  });

  it("deduplicates online joiners when their catch-up pass fails", async () => {
    const coordinator = createForegroundRefreshCoordinator();
    const offlinePass = deferred();
    const loader = vi.fn()
      .mockImplementationOnce(() => offlinePass.promise)
      .mockRejectedValue(new Error("still offline"));
    coordinator.register("feedings", loader);
    coordinator.startWakeCycle();

    const wake = coordinator.trigger(false);
    const firstReconnect = coordinator.trigger(true);
    const secondReconnect = coordinator.trigger(true);
    offlinePass.resolve();

    await Promise.all([wake, firstReconnect, secondReconnect]);
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it("unregisters loaders without disturbing other providers", async () => {
    const coordinator = createForegroundRefreshCoordinator();
    const removed = vi.fn().mockResolvedValue(undefined);
    const retained = vi.fn().mockResolvedValue(undefined);
    const unregister = coordinator.register("feedings", removed);
    coordinator.register("sleep", retained);
    unregister();
    coordinator.startWakeCycle();

    await coordinator.trigger(true);

    expect(removed).not.toHaveBeenCalled();
    expect(retained).toHaveBeenCalledTimes(1);
  });

  it("refreshes timer locks before the activity loaders start", async () => {
    const coordinator = createForegroundRefreshCoordinator();
    const locks = deferred();
    const order: string[] = [];
    const timerLocks = vi.fn(() => {
      order.push("active_timers");
      return locks.promise;
    });
    const feedings = vi.fn(async () => {
      order.push("feedings");
    });
    coordinator.register("feedings", feedings);
    coordinator.register("active_timers", timerLocks);
    coordinator.startWakeCycle();

    const pass = coordinator.trigger(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(timerLocks).toHaveBeenCalledTimes(1);
    expect(feedings).not.toHaveBeenCalled();

    locks.resolve();
    await pass;
    expect(order).toEqual(["active_timers", "feedings"]);
  });

  it("starts the activity loaders when the timer lock refresh stalls", async () => {
    vi.useFakeTimers();
    try {
      const coordinator = createForegroundRefreshCoordinator();
      const locks = deferred();
      const feedings = vi.fn().mockResolvedValue(undefined);
      coordinator.register("active_timers", () => locks.promise);
      coordinator.register("feedings", feedings);
      coordinator.startWakeCycle();

      let settled = false;
      const pass = coordinator.trigger(true).then(() => { settled = true; });
      await vi.advanceTimersByTimeAsync(1499);
      expect(feedings).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(feedings).toHaveBeenCalledTimes(1);
      expect(settled).toBe(false);

      locks.resolve();
      await pass;
      expect(settled).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("retries the activity loaders after a failed timer lock refresh", async () => {
    const coordinator = createForegroundRefreshCoordinator();
    const timerLocks = vi.fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(undefined);
    const feedings = vi.fn().mockResolvedValue(undefined);
    coordinator.register("active_timers", timerLocks);
    coordinator.register("feedings", feedings);
    coordinator.startWakeCycle();

    await coordinator.trigger(true);
    expect(feedings).toHaveBeenCalledTimes(1);
    await coordinator.trigger(true);

    expect(timerLocks).toHaveBeenCalledTimes(2);
    expect(feedings).toHaveBeenCalledTimes(2);
  });
});
