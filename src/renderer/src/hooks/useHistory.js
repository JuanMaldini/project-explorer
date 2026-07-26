import { useCallback, useMemo, useState } from "react";

const DEFAULT_LIMIT = 3;

/**
 * Bounded undo/redo over whole-list snapshots.
 *
 * Snapshots are cheap here (a few dozen plain objects) and far simpler to
 * reason about than inverse operations, especially once server sync can
 * replace the list from underneath us.
 */
export const useHistory = (limit = DEFAULT_LIMIT) => {
  const [past, setPast] = useState([]);
  const [future, setFuture] = useState([]);

  /** Records the state *before* a change, together with what to call it. */
  const push = useCallback(
    (snapshot, label) => {
      setPast((entries) => [...entries, { snapshot, label }].slice(-limit));
      setFuture([]);
    },
    [limit],
  );

  const undo = useCallback(
    (current) => {
      if (!past.length) return null;
      const entry = past[past.length - 1];
      setPast((entries) => entries.slice(0, -1));
      setFuture((entries) =>
        [{ snapshot: current, label: entry.label }, ...entries].slice(0, limit),
      );
      return entry.snapshot;
    },
    [past, limit],
  );

  const redo = useCallback(
    (current) => {
      if (!future.length) return null;
      const entry = future[0];
      setFuture((entries) => entries.slice(1));
      setPast((entries) =>
        [...entries, { snapshot: current, label: entry.label }].slice(-limit),
      );
      return entry.snapshot;
    },
    [future, limit],
  );

  /**
   * Dropped whenever the shared file changes underneath us: undoing onto a
   * state that a teammate has already moved past would discard their work.
   */
  const clear = useCallback(() => {
    setPast([]);
    setFuture([]);
  }, []);

  return useMemo(
    () => ({
      push,
      undo,
      redo,
      clear,
      canUndo: past.length > 0,
      canRedo: future.length > 0,
      undoLabel: past[past.length - 1]?.label ?? "",
      redoLabel: future[0]?.label ?? "",
    }),
    [push, undo, redo, clear, past, future],
  );
};
