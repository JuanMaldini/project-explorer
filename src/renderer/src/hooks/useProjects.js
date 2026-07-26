import { useCallback, useEffect, useRef, useState } from "react";

import {
  createProjectId,
  needsHealing,
  normalizeProject,
  normalizeProjects,
  parseProjectsText,
} from "@shared/projects.js";

import { useHistory } from "./useHistory";

const PERSIST_DELAY_MS = 350;

const api = () => (typeof window !== "undefined" ? window.electronAPI : undefined);

const shortLabel = (project) => {
  const title = String(project?.title ?? "").trim();
  return title ? `"${title}"` : "the project";
};

/**
 * Owns the project list: loading, editing, undo/redo, persistence and the
 * shared-folder subscription. Components stay presentational.
 */
export const useProjects = ({ showMessage }) => {
  const [projects, setProjects] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const history = useHistory(10);

  const projectsRef = useRef(projects);
  projectsRef.current = projects;

  const persistTimer = useRef(null);
  const pendingPayload = useRef(null);
  const saveSeq = useRef(0);

  /* ------------------------------------------------------------ persist */

  const flushSave = useCallback(async () => {
    const payload = pendingPayload.current;
    if (!payload) return;
    pendingPayload.current = null;

    const seq = (saveSeq.current += 1);

    try {
      const result = await api()?.saveProjects?.(payload);

      // In shared mode the main process merges in other people's changes, so
      // the authoritative list can differ from what we sent. Adopt it — unless
      // the user has already made a newer edit.
      if (result?.projects && seq === saveSeq.current && !pendingPayload.current) {
        setProjects(normalizeProjects(result.projects));
      }
    } catch {
      // Keep the UI state; the next edit retries.
    }
  }, []);

  const persist = useCallback(
    (next) => {
      pendingPayload.current = normalizeProjects(next);
      if (!api()?.saveProjects) return;

      if (persistTimer.current) clearTimeout(persistTimer.current);
      persistTimer.current = setTimeout(flushSave, PERSIST_DELAY_MS);
    },
    [flushSave],
  );

  useEffect(
    () => () => {
      if (persistTimer.current) clearTimeout(persistTimer.current);
    },
    [],
  );

  /** Single funnel for every user-driven change, so history stays consistent. */
  const commit = useCallback(
    (nextProjects, label) => {
      history.push(projectsRef.current, label);
      const normalized = normalizeProjects(nextProjects);
      setProjects(normalized);
      persist(normalized);
    },
    [history, persist],
  );

  /** Applied when the shared file changes: replaces state without touching history. */
  const adoptExternal = useCallback(
    (nextProjects) => {
      setProjects(normalizeProjects(nextProjects));
      history.clear();
    },
    [history],
  );

  /* --------------------------------------------------------------- load */

  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const raw = await api()?.readDataJson?.();
        if (raw == null) {
          if (!cancelled) setIsLoading(false);
          return;
        }

        const parsed = parseProjectsText(raw);
        const normalized = normalizeProjects(parsed);
        if (cancelled) return;

        setProjects(normalized);
        setIsLoading(false);

        // Write back ids and normalized paths once, quietly.
        if (needsHealing(parsed, normalized)) {
          await api()?.saveProjects?.(normalized);
        }
      } catch {
        if (cancelled) return;
        setProjects([]);
        setIsLoading(false);
        showMessage?.({
          type: "error",
          title: "Failed to load data.json",
          message: "Could not read or parse the current data.json. Starting empty.",
          detail:
            "If you use server sync, check the shared folder. Otherwise use Import to restore a backup.",
        });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [showMessage]);

  /* ------------------------------------------------------------ actions */

  const addProject = useCallback(
    (draft) => {
      const project = normalizeProject({ ...draft, id: createProjectId() });
      commit([...projectsRef.current, project], `add ${shortLabel(project)}`);
    },
    [commit],
  );

  const updateProject = useCallback(
    (id, draft) => {
      const next = projectsRef.current.map((project) =>
        project.id === id ? normalizeProject({ ...project, ...draft, id }) : project,
      );
      const target = projectsRef.current.find((project) => project.id === id);
      commit(next, `edit ${shortLabel(target)}`);
    },
    [commit],
  );

  const deleteProject = useCallback(
    (id) => {
      const target = projectsRef.current.find((project) => project.id === id);
      commit(
        projectsRef.current.filter((project) => project.id !== id),
        `delete ${shortLabel(target)}`,
      );
    },
    [commit],
  );

  const replaceAll = useCallback(
    (nextProjects, label = "import") => {
      commit(nextProjects, label);
    },
    [commit],
  );

  /* ------------------------------------------------------------- history */

  const undo = useCallback(() => {
    const snapshot = history.undo(projectsRef.current);
    if (!snapshot) return false;
    setProjects(snapshot);
    persist(snapshot);
    return true;
  }, [history, persist]);

  const redo = useCallback(() => {
    const snapshot = history.redo(projectsRef.current);
    if (!snapshot) return false;
    setProjects(snapshot);
    persist(snapshot);
    return true;
  }, [history, persist]);

  return {
    projects,
    isLoading,
    addProject,
    updateProject,
    deleteProject,
    replaceAll,
    adoptExternal,
    undo,
    redo,
    canUndo: history.canUndo,
    canRedo: history.canRedo,
    undoLabel: history.undoLabel,
    redoLabel: history.redoLabel,
  };
};
