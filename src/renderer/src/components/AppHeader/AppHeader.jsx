import { useEffect, useRef, useState } from "react";
import { CiExport, CiImport } from "react-icons/ci";
import { FiSearch } from "react-icons/fi";
import { IoIosAddCircleOutline } from "react-icons/io";
import { LuRedo2, LuUndo2 } from "react-icons/lu";
import { RiSignalTowerLine } from "react-icons/ri";

import IconButton from "@/components/ui/IconButton";
import { FALLBACK_IMAGE_SRC } from "@/lib/imageSrc";

import "./AppHeader.css";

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
  query,
  onQueryChange,
  onAdd,
  onExport,
  onImport,
  library,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  undoLabel,
  redoLabel,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);

  const syncVariant = library.enabled ? "sync-on" : library.filePath ? "sync-ready" : "sync-off";
  const syncTitle = library.enabled
    ? `Shared library\n${library.filePath}`
    : "Local library — click to choose a shared file";

  return (
    <header className="app-header">
      <div className="app-header__brand">
        <img className="app-header__logo" src={FALLBACK_IMAGE_SRC} alt="" />
        <span className="app-header__wordmark">Project Explorer</span>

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
          {menuOpen ? (
            <LibraryMenu library={library} onClose={() => setMenuOpen(false)} />
          ) : null}
        </div>
      </div>
    </header>
  );
};

export default AppHeader;
