import { afterEach, describe, expect, it, vi } from "vite-plus/test";

function createStorage(overrides: Partial<Storage> = {}): Storage {
  const store = new Map<string, string>();
  return {
    clear: () => store.clear(),
    getItem: (key) => store.get(key) ?? null,
    key: (index) => [...store.keys()][index] ?? null,
    get length() {
      return store.size;
    },
    removeItem: (key) => {
      store.delete(key);
    },
    setItem: (key, value) => {
      store.set(key, value);
    },
    ...overrides,
  };
}

afterEach(() => {
  vi.doUnmock("react");
  vi.resetModules();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("primary hue failure handling", () => {
  it("preserves exact storage causes and operation context", async () => {
    const readCause = new Error("storage read blocked");
    const writeCause = new Error("storage quota exceeded");
    vi.stubGlobal("window", {
      localStorage: createStorage({
        getItem: () => {
          throw readCause;
        },
        setItem: () => {
          throw writeCause;
        },
      }),
    });

    const { PrimaryHueStorageError, readPrimaryHuePreference, writePrimaryHuePreference } =
      await import("./usePrimaryHue");

    try {
      readPrimaryHuePreference();
      expect.unreachable("expected the primary hue read to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(PrimaryHueStorageError);
      expect(error).toMatchObject({
        operation: "read",
        storageKey: "t3code:primary-hue",
        cause: readCause,
      });
    }

    try {
      writePrimaryHuePreference(42);
      expect.unreachable("expected the primary hue write to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(PrimaryHueStorageError);
      expect(error).toMatchObject({
        operation: "write",
        storageKey: "t3code:primary-hue",
        hue: 42,
        cause: writeCause,
      });
    }
  });

  it("falls back during initial hue application and logs only safe attributes", async () => {
    const cause = new Error("private browsing storage failure");
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    const setProperty = vi.fn();
    vi.stubGlobal("window", {
      localStorage: createStorage({
        getItem: () => {
          throw cause;
        },
      }),
    });
    vi.stubGlobal("document", {
      documentElement: {
        style: { setProperty },
      },
    });

    await expect(import("./usePrimaryHue")).resolves.toBeDefined();

    expect(errorLog).toHaveBeenCalledWith(
      "Failed to read primary hue preference for t3code:primary-hue.",
      expect.objectContaining({
        operation: "read",
        storageKey: "t3code:primary-hue",
        errorTag: "PrimaryHueStorageError",
      }),
    );
    const attributes = errorLog.mock.calls[0]?.[1];
    expect(attributes).not.toHaveProperty("cause");
    expect(JSON.stringify(attributes)).not.toContain(cause.message);
    expect(setProperty).toHaveBeenCalledWith("--primary-hue", "5.8");
  });

  it("retries a failed storage read only after a relevant storage event", async () => {
    const cause = new Error("persistent storage failure");
    const getItem = vi.fn(() => {
      throw cause;
    });
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    let readSnapshot: (() => unknown) | undefined;
    let subscribeToHue: ((listener: () => void) => () => void) | undefined;
    let storageHandler: ((event: StorageEvent) => void) | undefined;
    vi.doMock("react", () => ({
      useCallback: <A>(callback: A) => callback,
      useEffect: () => undefined,
      useSyncExternalStore: (
        subscribe: (listener: () => void) => () => void,
        getSnapshot: () => unknown,
      ) => {
        subscribeToHue = subscribe;
        readSnapshot = getSnapshot;
        return getSnapshot();
      },
    }));
    vi.stubGlobal("window", {
      addEventListener: (type: string, listener: (event: StorageEvent) => void) => {
        if (type === "storage") storageHandler = listener;
      },
      localStorage: createStorage({ getItem }),
      removeEventListener: () => undefined,
    });
    vi.stubGlobal("document", {
      documentElement: {
        style: { setProperty: vi.fn() },
      },
    });

    const { usePrimaryHue } = await import("./usePrimaryHue");
    usePrimaryHue();
    readSnapshot?.();
    readSnapshot?.();

    expect(getItem).toHaveBeenCalledTimes(1);
    expect(errorLog).toHaveBeenCalledTimes(1);

    const unsubscribe = subscribeToHue?.(() => undefined);
    storageHandler?.({ key: "t3code:primary-hue" } as StorageEvent);
    readSnapshot?.();

    expect(getItem).toHaveBeenCalledTimes(2);
    expect(errorLog).toHaveBeenCalledTimes(2);
    unsubscribe?.();
  });

  it("applies a stored hue on module load", async () => {
    const setProperty = vi.fn();
    const storage = createStorage();
    storage.setItem("t3code:primary-hue", "120");
    vi.stubGlobal("window", { localStorage: storage });
    vi.stubGlobal("document", {
      documentElement: {
        style: { setProperty },
      },
    });

    await import("./usePrimaryHue");

    expect(setProperty).toHaveBeenCalledWith("--primary-hue", "120");
  });
});
