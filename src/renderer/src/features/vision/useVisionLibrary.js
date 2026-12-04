import { useCallback, useEffect, useState } from "react";

const api = () => (typeof window !== "undefined" ? window.electronAPI?.vision : undefined);

const EMPTY = { library: null, libraryPath: "", recentLibraries: [], error: "" };

/**
 * The vision library folder (the one with a `.projectexplorer` file).
 *
 * `ready` stays false until the main process has answered, so the start-up
 * gate never flashes before the saved library is recognised.
 */
export const useVisionLibrary = () => {
  const [status, setStatus] = useState(EMPTY);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  // "Switch library" only shows the picker: the current library stays open
  // (and saved) until another one is actually chosen, so it can be cancelled.
  const [switching, setSwitching] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const bridge = api();
    if (!bridge) {
      setReady(true);
      return undefined;
    }

    bridge
      .getLibraryStatus()
      .then((next) => {
        if (!cancelled) setStatus({ ...EMPTY, ...next });
      })
      .catch((err) => {
        if (!cancelled) setStatus({ ...EMPTY, error: String(err?.message || err) });
      })
      .finally(() => {
        if (!cancelled) setReady(true);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const run = useCallback(async (call) => {
    setBusy(true);
    try {
      const next = await call();
      if (next && !next.cancelled) {
        setStatus({ ...EMPTY, ...next });
        if (next.library) setSwitching(false);
      }
      return next;
    } catch (err) {
      // Errors cross IPC as "Error invoking remote method '…': Error: <message>".
      const message = String(err?.message || err).replace(/^.*Error: /, "");
      setStatus((current) => ({ ...current, error: message }));
      return null;
    } finally {
      setBusy(false);
    }
  }, []);

  return {
    ...status,
    ready,
    busy,
    switching,
    open: () => run(() => api().openLibrary()),
    create: () => run(() => api().createLibrary()),
    useRecent: (libraryPath) => run(() => api().useRecentLibrary(libraryPath)),
    forgetRecent: (libraryPath) => run(() => api().forgetRecentLibrary(libraryPath)),
    close: () => {
      setStatus((current) => ({ ...current, error: "" }));
      setSwitching(true);
    },
    cancelSwitch: () => {
      setStatus((current) => ({ ...current, error: "" }));
      setSwitching(false);
    },
  };
};
