import { useEffect, useRef, useState } from "react";
import { CiExport, CiImport } from "react-icons/ci";
import { FiSearch } from "react-icons/fi";
import { IoIosAddCircleOutline } from "react-icons/io";
import { LuRedo2, LuUndo2 } from "react-icons/lu";
import { RiSignalTowerLine } from "react-icons/ri";

import IconButton from "@/components/ui/IconButton";
import { FALLBACK_IMAGE_SRC } from "@/lib/imageSrc";

import "./AppHeader.css";

const LTR = "\u200E";
const fileName = (filePath) => String(filePath ?? "").split("\\").pop();

const formatDate = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString();
};

/**
 * The projects live in the open library (`records/projects.json`). The old
 * shared file can still be re-imported, which only reads it, to pick up what
 * people on older versions of the app changed there.
 */
const LibraryRecordsMenu = ({ library, onImported, onClose }) => {
  const ref = useRef(null);

  useEffect(() => {
    const onPointerDown = (event) => {
      if (!ref.current?.contains(event.target)) onClose();
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [onClose]);

  const last = library.lastImport;
  const source = last?.source || library.importSource;

  const importFrom = async (sourcePath) => {
    onClose();
    const summary = await library.importIntoLibrary(sourcePath);
    if (summary) onImported(summary);
  };

  return (
    <div className="library-menu" ref={ref}>
      <div className="library-menu__section">
        <span className="section-label">Projects stored in the library</span>
        <p className="library-menu__current" title={library.filePath}>
          {LTR}
          {library.filePath}
          {LTR}
        </p>
      </div>

      {last ? (
        <div className="library-menu__section">
          <span className="section-label">Last import</span>
          <p className="library-menu__note" title={last.source}>
            {fileName(last.source)} · {formatDate(last.importedAt)} · {last.count} projects
          </p>
        </div>
      ) : null}

      <div className="library-menu__actions">
        {source ? (
          <button
            type="button"
            className="btn"
            title={`Reads ${source} and applies what changed there since the last import`}
            onClick={() => importFrom(source)}
          >
            Re-import {fileName(source)}
          </button>
        ) : null}
        <button type="button" className="btn" onClick={() => importFrom("")}>
          Import a file…
        </button>
      </div>
    </div>
  );
};

/** Recent libraries, so switching between them is two clicks. */
const LibraryMenu = ({ library, onClose }) => {
  const ref = useRef(null);

  useEffect(() => {
    const onPointerDown = (event) => {
      if (!ref.current?.contains(event.target)) onClose();
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [onClose]);

  const others = library.recentFiles.filter((file) => file !== library.filePath);

  return (
    <div className="library-menu" ref={ref}>
      <div className="library-menu__section">
        <span className="section-label">Library</span>
        <p className="library-menu__current" title={library.filePath || "Local library"}>
          {library.enabled ? library.filePath : "Local (this PC only)"}
        </p>
      </div>

      {others.length ? (
        <div className="library-menu__section">
          <span className="section-label">Recent</span>
          {others.map((file) => (
            <div className="library-menu__row" key={file}>
              <button
                type="button"
                className="library-menu__item"
                title={file}
                onClick={() => {
                  onClose();
                  library.useRecent(file);
                }}
              >
                {file.split("\\").pop()}
              </button>
              <button
                type="button"
                className="library-menu__forget"
                title="Remove from this list"
                onClick={() => library.forgetRecent(file)}
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      ) : null}

      <div className="library-menu__actions">
        <button
          type="button"
          className="btn"
          onClick={() => {
            onClose();
            library.connect();
          }}
        >
          {library.enabled ? "Switch file…" : "Choose shared file…"}
        </button>

        {library.enabled ? (
          <button
            type="button"
            className="btn"
            onClick={() => {
              onClose();
              library.disconnect();
            }}
          >
            Work locally
          </button>
        ) : null}
      </div>
    </div>
  );
};

const AppHeader = ({
  viewSwitch = null,
  query,
  onQueryChange,
  onAdd,
  onExport,
  onImport,
  library,
  onImported,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  undoLabel,
  redoLabel,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);

  const syncVariant = library.enabled ? "sync-on" : library.filePath ? "sync-ready" : "sync-off";
  const inLibrary = library.mode === "library";
  const syncTitle = inLibrary
    ? `Projects stored in the library\n${library.filePath}`
    : library.enabled
      ? `Shared library\n${library.filePath}`
      : "Local library — click to choose a shared file";

  return (
    <header className="app-header">
      <div className="app-header__brand">
        <img className="app-header__logo" src={FALLBACK_IMAGE_SRC} alt="" />
        <span className="app-header__wordmark">Project Explorer</span>
        {viewSwitch}
      </div>

      <div className="app-header__search">
        <FiSearch className="app-header__search-icon" size={15} aria-hidden="true" />
        <input
          type="search"
          className="app-header__search-input"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder="Search projects, tags, categories…"
          aria-label="Search projects"
        />
      </div>

      <div className="app-header__actions">
        <IconButton
          icon={LuUndo2}
          label="Undo"
          title={canUndo ? `Undo: ${undoLabel}  (Ctrl+Z)` : "Nothing to undo"}
          onClick={onUndo}
          disabled={!canUndo}
        />
        <IconButton
          icon={LuRedo2}
          label="Redo"
          title={canRedo ? `Redo: ${redoLabel}  (Ctrl+Y)` : "Nothing to redo"}
          onClick={onRedo}
          disabled={!canRedo}
        />

        <span className="divider-v" />

        <IconButton
          icon={IoIosAddCircleOutline}
          label="Add project"
          title="Add project  (Ctrl+N)"
          size={20}
          variant="primary"
          onClick={onAdd}
        />

        <span className="divider-v" />

        <IconButton
          icon={CiImport}
          label="Import projects"
          title="Import projects (replaces the current list)"
          size={20}
          onClick={onImport}
        />
        <IconButton
          icon={CiExport}
          label="Export projects"
          title="Export projects to a JSON file"
          size={20}
          onClick={onExport}
        />

        <span className="divider-v" />

        <div className="app-header__library-button">
          <IconButton
            icon={RiSignalTowerLine}
            label="Library file"
            title={syncTitle}
            variant={syncVariant}
            onClick={() => setMenuOpen((open) => !open)}
          />
          {menuOpen && inLibrary ? (
            <LibraryRecordsMenu
              library={library}
              onImported={onImported}
              onClose={() => setMenuOpen(false)}
            />
          ) : null}
          {menuOpen && !inLibrary ? (
            <LibraryMenu library={library} onClose={() => setMenuOpen(false)} />
          ) : null}
        </div>
      </div>
    </header>
  );
};

export default AppHeader;
