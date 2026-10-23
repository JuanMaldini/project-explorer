import { useCallback, useEffect, useState } from "react";

import { normalizeProjects, readProjectsText } from "@shared/projects.js";

const api = () => (typeof window !== "undefined" ? window.electronAPI : undefined);

const EMPTY_STATUS = {
  /** "library" (records inside the open library), "shared" (a loose .json) or "local". */
  mode: "local",
  enabled: false,
  filePath: "",
  fileName: "",
  recentFiles: [],
  libraryPath: "",
  importSource: "",
  lastImport: null,
};

/**
 * The shared library file.
 *
 * A library is a single `.json` the user picks — not a folder with a fixed
 * name — so several libraries can live side by side and the recent list makes
 * switching between them cheap.
 */
export const useLibrary = ({ getProjects, onRemoteProjects, showMessage }) => {
  const [status, setStatus] = useState(EMPTY_STATUS);

  useEffect(() => {
    let cancelled = false;

    api()
      ?.getSyncStatus?.()
      .then((next) => {
        if (!cancelled && next) setStatus({ ...EMPTY_STATUS, ...next });
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const bridge = api();
    if (!bridge?.onSyncDataChanged || !bridge?.onSyncStatus) return undefined;

    const offData = bridge.onSyncDataChanged(async (payload) => {
      try {
        onRemoteProjects(readProjectsText(String(payload?.text ?? "")));
      } catch {
        await showMessage?.({
          type: "error",
          title: "The shared library file is invalid",
          message: "Could not parse it. Switching back to local mode.",
          detail: "Fix the JSON in the shared folder, or use Import to overwrite it.",
        });
        await bridge.disconnectLibrary?.({ copyToLocal: false }).catch(() => {});
      }
    });

    const offStatus = bridge.onSyncStatus(async (next) => {
      setStatus({ ...EMPTY_STATUS, ...next });

      if (next?.type === "error") {
        await showMessage?.({
          type: "error",
          title: "Disconnected from the shared library",
          message: next?.message || "Lost connection to the shared file.",
          detail: "You can keep working locally and reconnect later.",
        });
      }
    });

    return () => {
      offData?.();
      offStatus?.();
    };
  }, [onRemoteProjects, showMessage]);

  const applyResult = useCallback(
    (result) => {
      if (!result || result.cancelled) return;
      setStatus({ ...EMPTY_STATUS, ...result });
      if (typeof result.text === "string") {
        onRemoteProjects(readProjectsText(result.text));
      }
    },
    [onRemoteProjects],
  );

  const reportError = useCallback(
    (err, title) =>
      showMessage?.({
        type: "error",
        title,
        message: String(err?.message || err || "Unknown error"),
        detail: "Check that the folder is reachable and that you can write to it.",
      }),
    [showMessage],
  );

  const connect = useCallback(async () => {
    const bridge = api();
    if (!bridge?.chooseLibraryFile) return;

    try {
      applyResult(await bridge.chooseLibraryFile(normalizeProjects(getProjects())));
    } catch (err) {
      await reportError(err, "Could not open that library file");
    }
  }, [applyResult, getProjects, reportError]);

  const useRecent = useCallback(
    async (filePath) => {
      try {
        applyResult(
          await api()?.useRecentLibrary?.(filePath, normalizeProjects(getProjects())),
        );
      } catch (err) {
        await reportError(err, "Could not open that library file");
      }
    },
    [applyResult, getProjects, reportError],
  );

  const forgetRecent = useCallback(async (filePath) => {
    const next = await api()?.forgetRecentLibrary?.(filePath);
    if (next) setStatus({ ...EMPTY_STATUS, ...next });
  }, []);

  const disconnect = useCallback(async () => {
    try {
      const result = await api()?.disconnectLibrary?.({ copyToLocal: true });
      if (result) setStatus({ ...EMPTY_STATUS, ...result });
    } catch (err) {
      setStatus((current) => ({ ...current, enabled: false }));
      await reportError(err, "Disconnected with errors");
    }
  }, [reportError]);

  /**
   * Moves a project list into the library (`sourcePath` empty = pick a file).
   * The source is only read; resolves to the import summary, or null.
   */
  const importIntoLibrary = useCallback(
    async (sourcePath = "") => {
      try {
        const result = await api()?.importIntoLibrary?.(sourcePath);
        if (!result || result.cancelled) return null;
        setStatus({ ...EMPTY_STATUS, ...result });
        onRemoteProjects(readProjectsText(result.text), { imported: true });
        return result.summary ?? null;
      } catch (err) {
        await reportError(err, "Could not import into the library");
        return null;
      }
    },
    [onRemoteProjects, reportError],
  );

  const startLibraryRecords = useCallback(async () => {
    try {
      applyResult(await api()?.startLibraryRecords?.());
    } catch (err) {
      await reportError(err, "Could not start the library's project list");
    }
  }, [applyResult, reportError]);

  return {
    ...status,
    connect,
    useRecent,
    forgetRecent,
    disconnect,
    importIntoLibrary,
    startLibraryRecords,
  };
};
