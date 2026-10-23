import { useState } from "react";

import "./RecordsBanner.css";

const fileName = (filePath) => String(filePath ?? "").split("\\").pop();

/**
 * Shown while the open library does not keep the projects yet: they still come
 * from a loose shared file (vp3d.json) or from this PC. Importing copies that
 * file into the library and never modifies it.
 */
const RecordsBanner = ({ library, onImported }) => {
  const [busy, setBusy] = useState(false);

  if (!library.libraryPath || library.mode === "library") return null;

  const run = async (action) => {
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  };

  const importFrom = (sourcePath) =>
    run(async () => {
      const summary = await library.importIntoLibrary(sourcePath);
      if (summary) onImported(summary);
    });

  const source = library.importSource;

  return (
    <div className="records-banner" role="status">
      <div className="records-banner__text">
        <strong>Move the projects into the library</strong>
        <span>
          {source
            ? `They are still read from ${fileName(source)}. `
            : "They are still kept on this PC only. "}
          Importing copies the file into the library; the original is never modified.
        </span>
      </div>
      <div className="records-banner__actions">
        {source ? (
          <button
            type="button"
            className="btn btn--primary"
            disabled={busy}
            title={source}
            onClick={() => importFrom(source)}
          >
            Import {fileName(source)}
          </button>
        ) : null}
        <button type="button" className="btn" disabled={busy} onClick={() => importFrom("")}>
          Import a file…
        </button>
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => run(library.startLibraryRecords)}
        >
          Start empty
        </button>
      </div>
    </div>
  );
};

export default RecordsBanner;
