export type ForegroundRefreshLoader = () => Promise<void>;

export interface ForegroundRefreshCoordinator {
  register(id: string, loader: ForegroundRefreshLoader): () => void;
  startWakeCycle(): void;
  noteOffline(): void;
  trigger(isOnline: boolean): Promise<void>;
  refresh(isOnline: boolean): Promise<void>;
}

// Timer locks decide whether Home shows another caregiver's running timer. They
// refresh first so a timer stopped while this app was suspended clears before the
// activity reloads compete with the lock read for the JS thread.
const PRIORITY_LOADER_IDS = new Set(["active_timers"]);
// A stalled lock read must not hold the activity reloads back for long.
const PRIORITY_HEAD_START_MS = 1500;

function runLoaders(
  entries: [string, ForegroundRefreshLoader][]
): Promise<PromiseSettledResult<void>[]> {
  return Promise.allSettled(
    entries.map(([, loader]) => Promise.resolve().then(loader))
  );
}

function headStart(priority: Promise<unknown>): Promise<void> {
  return new Promise(resolve => {
    const timer = setTimeout(resolve, PRIORITY_HEAD_START_MS);
    void priority.finally(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}

export function createForegroundRefreshCoordinator(): ForegroundRefreshCoordinator {
  const loaders = new Map<string, ForegroundRefreshLoader>();
  let onlineSatisfied = false;
  let inFlight: { online: boolean; promise: Promise<void> } | null = null;

  const runPass = (online: boolean): Promise<void> => {
    const entries = [...loaders.entries()];
    const priorityEntries = entries.filter(([id]) => PRIORITY_LOADER_IDS.has(id));
    const otherEntries = entries.filter(([id]) => !PRIORITY_LOADER_IDS.has(id));
    const priority = runLoaders(priorityEntries);
    const others = priorityEntries.length === 0
      ? runLoaders(otherEntries)
      : headStart(priority).then(() => runLoaders(otherEntries));
    const pass = Promise.all([priority, others]).then(([first, rest]) => {
      if (online && [...first, ...rest].every(result => result.status === "fulfilled")) {
        onlineSatisfied = true;
      }
    });
    const flight = { online, promise: pass };
    inFlight = flight;
    void pass.finally(() => {
      if (inFlight === flight) inFlight = null;
    });
    return pass;
  };

  const trigger = (isOnline: boolean): Promise<void> => {
    if (isOnline && onlineSatisfied) return Promise.resolve();
    if (inFlight) {
      const joined = inFlight;
      return joined.promise.then(() => {
        if (isOnline && !onlineSatisfied && !joined.online) {
          return trigger(true);
        }
      });
    }
    return runPass(isOnline);
  };

  return {
    register(id, loader) {
      loaders.set(id, loader);
      return () => {
        if (loaders.get(id) === loader) loaders.delete(id);
      };
    },
    startWakeCycle() {
      onlineSatisfied = false;
    },
    noteOffline() {
      onlineSatisfied = false;
    },
    trigger,
    async refresh(isOnline) {
      // A subscription starts observing changes after an older pull's snapshot was taken.
      await inFlight?.promise;
      onlineSatisfied = false;
      await trigger(isOnline);
    },
  };
}
