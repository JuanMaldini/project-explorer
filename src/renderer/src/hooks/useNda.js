import { useEffect, useMemo, useState } from "react";

import { DEFAULT_NDA_CLIENTS } from "@shared/nda.js";

const STORAGE_KEY = "pe.hideNda";
const NONE = [];

/** Hidden unless this PC last left the box unchecked. */
const readSaved = () => {
  try {
    return window.localStorage.getItem(STORAGE_KEY) !== "0";
  } catch {
    return true;
  }
};

/**
 * The NDA checkbox, shared by both views and remembered on this PC. While it is
 * checked, `hideClients` holds the codes of the clients to leave out.
 */
export const useNda = (libraryPath) => {
  const [hide, setHide] = useState(readSaved);
  const [loaded, setLoaded] = useState({ path: "", clients: DEFAULT_NDA_CLIENTS });

  useEffect(() => {
    if (!libraryPath) return undefined;
    let cancelled = false;
    const finish = (clients) => !cancelled && setLoaded({ path: libraryPath, clients });

    Promise.resolve(window.electronAPI?.vision?.getNdaClients?.())
      .then((clients) => finish(clients?.length ? clients : DEFAULT_NDA_CLIENTS))
      .catch(() => finish(DEFAULT_NDA_CLIENTS));
    return () => {
      cancelled = true;
    };
  }, [libraryPath]);

  const hideClients = useMemo(
    () => (hide ? loaded.clients.map((client) => client.code) : NONE),
    [hide, loaded],
  );

  return {
    ready: loaded.path === libraryPath,
    hide,
    setHide: (next) => {
      setHide(next);
      try {
        window.localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
      } catch {
        // Not remembered; it still works until the app closes.
      }
    },
    hideClients,
  };
};
