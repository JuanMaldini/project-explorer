import { useEffect } from "react";

import { FALLBACK_IMAGE_SRC } from "@/lib/imageSrc";

import "./LibraryGate.css";

/**
 * Start-up screen shown until a library folder is open. The library is where
 * everything the app generates is stored; project folders are only read.
 */
const LibraryGate = ({ library }) => {
  const others = library.recentLibraries.filter((entry) => entry !== library.libraryPath);
  // Where the X (or Esc) goes back to: the library that is still open while
  // switching, or else the last library used.
  const switchingBack = Boolean(library.switching && library.library);
  const lastUsed = !switchingBack ? library.recentLibraries[0] || "" : "";
  const canCancel = switchingBack || Boolean(lastUsed);
  const backName = switchingBack
    ? library.library.manifest?.name || library.libraryPath
    : lastUsed.split(/[\\/]/).filter(Boolean).pop() || lastUsed;
  const goBack = () => (switchingBack ? library.cancelSwitch() : library.useRecent(lastUsed));

  useEffect(() => {
    if (!canCancel) return undefined;
    const onKey = (event) => {
      if (event.key === "Escape") goBack();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canCancel, library, lastUsed, switchingBack]);

  return (
    <div className="library-gate">
      <div className="library-gate__panel">
        {canCancel ? (
          <button
            type="button"
            className="library-gate__close"
            title={`Back to ${backName} (Esc)`}
            aria-label="Close"
            disabled={library.busy}
            onClick={goBack}
          >
            ✕
          </button>
        ) : null}
        <img className="library-gate__logo" src={FALLBACK_IMAGE_SRC} alt="" />
        <h1 className="library-gate__title">Choose a library</h1>
        <p className="library-gate__lead">
          A library is a folder marked with a <code>.projectexplorer</code> file. The index,
          tags and thumbnails are stored there. Project folders are only ever read.
        </p>

        {library.error ? (
          <p className="library-gate__error" role="alert">
            {library.libraryPath ? `${library.libraryPath}: ` : ""}
            {library.error}
          </p>
        ) : null}

        <div className="library-gate__options">
          <section className="library-gate__option">
            <span className="section-label">Existing</span>
            <p>Open a folder that already has a <code>.projectexplorer</code> file.</p>
            <button
              type="button"
              className="btn btn--primary"
              disabled={library.busy}
              onClick={library.open}
            >
              Open library…
            </button>
          </section>

          <section className="library-gate__option">
            <span className="section-label">New</span>
            <p>Pick a folder: the library files are created inside it, no subfolder is added.</p>
            <button
              type="button"
              className="btn btn--primary"
              disabled={library.busy}
              onClick={library.create}
            >
              Use a folder…
            </button>
          </section>
        </div>

        {others.length ? (
          <div className="library-gate__recent">
            <span className="section-label">Recent</span>
            {others.map((entry) => (
              <div className="library-gate__recent-row" key={entry}>
                <button
                  type="button"
                  className="library-gate__recent-item"
                  title={entry}
                  disabled={library.busy}
                  onClick={() => library.useRecent(entry)}
                >
                  {entry}
                </button>
                <button
                  type="button"
                  className="library-gate__forget"
                  title="Remove from this list"
                  onClick={() => library.forgetRecent(entry)}
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        ) : null}

        {canCancel ? (
          <div className="library-gate__cancel">
            <button
              type="button"
              className="btn"
              disabled={library.busy}
              onClick={goBack}
              title={switchingBack ? library.libraryPath : lastUsed}
            >
              Back to {backName}
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
};

export default LibraryGate;
