import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";

import { toggleLabel } from "@shared/labels.js";
import { isProjectOfClients } from "@shared/nda.js";
import {
  collectCategories,
  collectTags,
  filterProjects,
  normalizeProjects,
  pruneSelection,
  renameLabel,
} from "@shared/projects.js";

import AppHeader from "@/components/AppHeader/AppHeader";
import FilterBar from "@/components/FilterBar/FilterBar";
import ProjectDetailModal from "@/components/Modal/ProjectDetailModal";
import ProjectModal from "@/components/Modal/ProjectModal";
import ProjectCard from "@/components/ProjectCard/ProjectCard";
import RecordsBanner from "@/components/RecordsBanner/RecordsBanner";
import { EmptyState, SkeletonGrid } from "@/components/ui/States";
import { ToastStack, useToasts } from "@/components/ui/Toast";
import { TickerContext, useSharedTicker } from "@/hooks/useImageTicker";
import { usePathHealth } from "@/hooks/usePathHealth";
import { useLibrary } from "@/hooks/useLibrary";
import { useProjects } from "@/hooks/useProjects";
import { useShortcuts } from "@/hooks/useShortcuts";

const bridge = () => (typeof window !== "undefined" ? window.electronAPI : undefined);

const EMPTY_HEALTH = {
  visibleImages: [],
  missingImages: 0,
  folderMissing: false,
  hasWarning: false,
};

/** Cap on how many images we ask the main process to prepare in advance. */
const WARM_LIMIT = 150;

const App = ({ hidden = false, viewSwitch = null, nda }) => {
  const [query, setQuery] = useState("");
  const [selectedCategories, setSelectedCategories] = useState([]);
  const [selectedTags, setSelectedTags] = useState([]);
  const [modal, setModal] = useState(null);
  const [onlyBroken, setOnlyBroken] = useState(false);

  const { toasts, notify, dismiss } = useToasts();

  const showMessage = useCallback(async ({ type, title, message, detail }) => {
    const api = bridge();
    if (api?.showMessageBox) {
      await api.showMessageBox({ type, title, message, detail });
      return;
    }
    window.alert([title, message, detail].filter(Boolean).join("\n\n"));
  }, []);

  const {
    projects,
    isLoading,
    addProject,
    updateProject,
    deleteProject,
    replaceAll,
    adoptExternal,
    undo,
    redo,
    canUndo,
    canRedo,
    undoLabel,
    redoLabel,
  } = useProjects({ showMessage });

  const projectsRef = useRef(projects);
  projectsRef.current = projects;

  // A toast can outlive the render that created it; going through a ref means
  // its Undo button always runs against the current history, not a stale one.
  const undoRef = useRef(undo);
  undoRef.current = undo;

  /* ----------------------------------------------------------- disk health */

  const { health, recheck } = usePathHealth(projects);

  const healthOf = useCallback(
    (project) => health.get(project.id) ?? EMPTY_HEALTH,
    [health],
  );

  const missingPaths = useMemo(() => {
    const paths = new Set();
    for (const project of projects) {
      const entry = health.get(project.id);
      if (!entry) continue;
      const visible = new Set(entry.visibleImages);
      for (const image of project.images ?? []) {
        if (!visible.has(image)) paths.add(image);
      }
      if (entry.folderMissing && project.path) paths.add(project.path);
    }
    return paths;
  }, [projects, health]);

  /* ---------------------------------------------------------- library file */

  const handleRemoteProjects = useCallback(
    (remote, { imported = false } = {}) => {
      adoptExternal(remote);
      if (!imported) notify({ message: "Updated from the shared library", duration: 3000 });
    },
    [adoptExternal, notify],
  );

  const library = useLibrary({
    getProjects: () => projectsRef.current,
    onRemoteProjects: handleRemoteProjects,
    showMessage,
  });

  /* -------------------------------------------------------------- filters */

  // The NDA checkbox only changes what is shown: saving, exporting and importing
  // always work on the whole list.
  const shownProjects = useMemo(
    () => projects.filter((project) => !isProjectOfClients(project, nda.hideClients)),
    [projects, nda.hideClients],
  );
  const brokenCount = shownProjects.filter((project) => health.get(project.id)?.hasWarning).length;

  const categories = useMemo(() => collectCategories(shownProjects), [shownProjects]);
  const tags = useMemo(() => collectTags(shownProjects), [shownProjects]);
  // The edit dialog suggests every label in use, so hiding projects never leads to duplicates.
  const allCategories = useMemo(() => collectCategories(projects), [projects]);
  const allTags = useMemo(() => collectTags(projects), [projects]);

  // A tag or category can disappear when a project is edited or deleted; a
  // selection left pointing at it would silently show an empty grid.
  const selection = useMemo(
    () => pruneSelection({ projects: shownProjects, categories: selectedCategories, tags: selectedTags }),
    [shownProjects, selectedCategories, selectedTags],
  );

  // Search runs on every keystroke; deferring only the *grid* keeps typing
  // instant without delaying the results.
  const deferredQuery = useDeferredValue(query);

  const visibleProjects = useMemo(() => {
    const filtered = filterProjects(shownProjects, {
      query: deferredQuery,
      categories: selection.categories,
      tags: selection.tags,
    });

    return onlyBroken
      ? filtered.filter((project) => health.get(project.id)?.hasWarning)
      : filtered;
  }, [shownProjects, deferredQuery, selection, onlyBroken, health]);

  const hasFilters = Boolean(
    query || selection.categories.length || selection.tags.length || onlyBroken,
  );

  const clearFilters = useCallback(() => {
    setQuery("");
    setSelectedCategories([]);
    setSelectedTags([]);
    setOnlyBroken(false);
  }, []);

  const handleImported = useCallback(
    ({ added = 0, updated = 0, removed = 0 }) => {
      clearFilters();
      notify({
        message: `Library updated: ${added} added, ${updated} changed, ${removed} removed`,
        duration: 5000,
      });
    },
    [clearFilters, notify],
  );

  /* ------------------------------------------------------------ prefetching */

  // Tell the main process which images are about to be needed so the carousel
  // and the auto-loop never wait on a network read.
  useEffect(() => {
    const warm = bridge()?.warmThumbnails;
    if (!warm) return undefined;

    const timer = setTimeout(() => {
      const paths = [];
      for (const project of visibleProjects) {
        for (const image of health.get(project.id)?.visibleImages ?? []) {
          if (paths.length >= WARM_LIMIT) break;
          paths.push(image);
        }
        if (paths.length >= WARM_LIMIT) break;
      }
      if (paths.length) warm(paths).catch(() => {});
    }, 250);

    return () => clearTimeout(timer);
  }, [visibleProjects, health]);

  /* ------------------------------------------------------------ auto-loop */

  // Everything stops while a dialog is open: nothing should move behind it.
  const tick = useSharedTicker({ paused: Boolean(modal) || hidden });

  /* --------------------------------------------------------------- actions */

  const openAdd = useCallback(() => setModal({ mode: "add" }), []);
  const closeModal = useCallback(() => setModal(null), []);

  const handleSave = useCallback(
    (draft) => {
      if (modal?.mode === "edit" && modal.project) updateProject(modal.project.id, draft);
      else addProject(draft);
      closeModal();
      if (isProjectOfClients(draft, nda.hideClients)) {
        notify({ message: "Saved. It is hidden because NDA is checked", duration: 5000 });
      }
    },
    [modal, addProject, updateProject, closeModal, nda.hideClients, notify],
  );

  const handleDelete = useCallback(
    (project) => {
      deleteProject(project.id);
      closeModal();
      notify({
        message: `Deleted "${project.title || "project"}"`,
        actionLabel: "Undo",
        onAction: () => undoRef.current(),
      });
    },
    [deleteProject, closeModal, notify],
  );

  const openFolder = useCallback(
    async (project) => {
      const target = String(project?.path ?? "");
      if (!target) return;
      try {
        await bridge()?.openPath?.(target);
      } catch (err) {
        await showMessage({
          type: "error",
          title: "Could not open the folder",
          message: String(err?.message || err),
        });
      }
    },
    [showMessage],
  );

  const copyPath = useCallback(
    async (project) => {
      const target = String(project?.path ?? "");
      if (!target) return;
      await bridge()?.copyText?.(target);
      notify({ message: "Path copied", duration: 2000 });
    },
    [notify],
  );

  const handleRenameLabel = useCallback(
    ({ field, from, to }) => {
      const next = renameLabel(projectsRef.current, { field, from, to });
      replaceAll(next, `rename ${field} "${from}" to "${to}"`);
      notify({
        message: `Renamed "${from}" to "${to}"`,
        actionLabel: "Undo",
        onAction: () => undoRef.current(),
      });
    },
    [replaceAll, notify],
  );

  const handleExport = useCallback(async () => {
    try {
      await bridge()?.exportProjects?.(normalizeProjects(projectsRef.current));
    } catch (err) {
      await showMessage({
        type: "error",
        title: "Export failed",
        message: String(err?.message || err),
      });
    }
  }, [showMessage]);

  const handleImport = useCallback(async () => {
    try {
      const imported = await bridge()?.importProjects?.();
      if (!Array.isArray(imported)) return;

      replaceAll(imported, "import");
      clearFilters();
      notify({ message: `Imported ${imported.length} projects`, duration: 4000 });
    } catch (err) {
      await showMessage({
        type: "error",
        title: "Import failed",
        message: String(err?.message || err),
      });
    }
  }, [replaceAll, clearFilters, notify, showMessage]);

  const reviewBroken = useCallback(() => {
    setOnlyBroken(true);
    recheck();
  }, [recheck]);

  // While the vision section is in front, its keys are its own.
  useShortcuts(
    hidden
      ? {}
      : {
          onUndo: undo,
          onRedo: redo,
          onAdd: openAdd,
          onEscape: () => {
            if (!modal) return false;
            closeModal();
            return true;
          },
        },
  );

  /* ----------------------------------------------------------------- view */

  const renderGrid = () => {
    if (isLoading) return <SkeletonGrid />;

    if (!projects.length) {
      return (
        <EmptyState
          title="No projects yet"
          message="Add your first project to start building the library."
          actionLabel="Add project"
          onAction={openAdd}
        />
      );
    }

    if (!visibleProjects.length) {
      return (
        <EmptyState
          title={onlyBroken ? "Nothing is missing" : "No projects match"}
          message={
            onlyBroken
              ? "Every project's images and folders were found."
              : "Try a different search term, or clear the active filters."
          }
          actionLabel={hasFilters ? "Clear filters" : undefined}
          onAction={clearFilters}
        />
      );
    }

    return (
      <div className="project-grid">
        {visibleProjects.map((project) => (
          <ProjectCard
            key={project.id}
            project={project}
            health={healthOf(project)}
            onOpen={() => setModal({ mode: "detail", project })}
            onEdit={() => setModal({ mode: "edit", project })}
            onDelete={() => handleDelete(project)}
            onOpenFolder={() => openFolder(project)}
            onCopyPath={() => copyPath(project)}
          />
        ))}
      </div>
    );
  };

  // The dialogs read from the live list, so an undo or a remote update while
  // one is open is reflected instead of showing a frozen copy.
  const activeProject = modal?.project
    ? (projects.find((item) => item.id === modal.project.id) ?? modal.project)
    : null;

  return (
    <TickerContext.Provider value={tick}>
      <div className="app" hidden={hidden}>
        <AppHeader
          viewSwitch={viewSwitch}
          query={query}
          onQueryChange={setQuery}
          onAdd={openAdd}
          onExport={handleExport}
          onImport={handleImport}
          library={library}
          onImported={handleImported}
          onUndo={undo}
          onRedo={redo}
          canUndo={canUndo}
          canRedo={canRedo}
          undoLabel={undoLabel}
          redoLabel={redoLabel}
        />

        <main className="app__main">
          <RecordsBanner library={library} onImported={handleImported} />

          <FilterBar
            tags={tags}
            categories={categories}
            selectedTags={selection.tags}
            selectedCategories={selection.categories}
            onToggleTag={(tag) => setSelectedTags((current) => toggleLabel(current, tag))}
            onToggleCategory={(category) =>
              setSelectedCategories((current) => toggleLabel(current, category))
            }
            onClearTags={() => setSelectedTags([])}
            onClearCategories={() => setSelectedCategories([])}
            onRenameLabel={handleRenameLabel}
            brokenCount={brokenCount}
            onReviewBroken={reviewBroken}
            nda={nda}
          />

          {renderGrid()}
        </main>

        {modal?.mode === "detail" && activeProject ? (
          <ProjectDetailModal
            project={activeProject}
            health={healthOf(activeProject)}
            onClose={closeModal}
            onEdit={() => setModal({ mode: "edit", project: activeProject })}
            onOpenFolder={() => openFolder(activeProject)}
            onCopyPath={() => copyPath(activeProject)}
          />
        ) : null}

        {modal?.mode === "add" || modal?.mode === "edit" ? (
          <ProjectModal
            key={activeProject?.id ?? "new"}
            mode={modal.mode}
            project={activeProject}
            categories={allCategories}
            tags={allTags}
            missingPaths={missingPaths}
            onSave={handleSave}
            onClose={closeModal}
          />
        ) : null}

        <ToastStack toasts={toasts} onDismiss={dismiss} />
      </div>
    </TickerContext.Provider>
  );
};

export default App;
