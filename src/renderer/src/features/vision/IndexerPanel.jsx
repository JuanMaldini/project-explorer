import { useCallback, useEffect, useState } from "react";

import "./IndexerPanel.css";

const api = () => window.electronAPI?.vision;

const cleanError = (err) => String(err?.message || err).replace(/^.*Error: /, "");

/**
 * Scan roots and folder rules. Roots are read-only sources: the app lists and
 * reads them, and never writes there.
 */
const IndexerPanel = ({ children }) => {
  const [config, setConfig] = useState(null);
  const [draftRoot, setDraftRoot] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    api()
      ?.getScanConfig()
      .then(setConfig)
      .catch((err) => setError(cleanError(err)));
  }, []);

  const save = useCallback(async (next) => {
    try {
      setConfig(await api().saveScanConfig(next));
      setError("");
      return true;
    } catch (err) {
      setError(cleanError(err));
      return false;
    }
  }, []);

  const addRoot = async (root) => {
    const value = String(root ?? "").trim();
    if (!value || !config) return;
    if (await save({ ...config, roots: [...config.roots, value] })) setDraftRoot("");
  };

  const pickRoot = async () => {
    const picked = await api()?.pickScanRoot();
    if (picked) addRoot(picked);
  };

  const removeRoot = (root) => save({ ...config, roots: config.roots.filter((r) => r !== root) });

  const editList = (field, text) =>
    save({ ...config, [field]: text.split(",").map((part) => part.trim()) });

  if (!config) return <div className="indexer-panel">{error || "Loading…"}</div>;

  return (
    <div className="indexer-panel">
      <section className="indexer-panel__block">
        <span className="section-label">Folders to index (read-only)</span>
        {config.roots.length ? (
          <ul className="indexer-panel__roots">
            {config.roots.map((root) => (
              <li key={root}>
                <span title={root}>{root}</span>
                <button type="button" title="Remove" onClick={() => removeRoot(root)}>
                  ✕
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="indexer-panel__hint">No folders yet. Add the folders that hold your projects.</p>
        )}

        <form
          className="indexer-panel__add"
          onSubmit={(event) => {
            event.preventDefault();
            addRoot(draftRoot);
          }}
        >
          <input
            value={draftRoot}
            onChange={(event) => setDraftRoot(event.target.value)}
            placeholder="\\server\Jobs3\…"
            spellCheck={false}
          />
          <button type="submit" className="btn" disabled={!draftRoot.trim()}>
            Add
          </button>
          <button type="button" className="btn" onClick={pickRoot}>
            Browse…
          </button>
        </form>
      </section>

      <section className="indexer-panel__block indexer-panel__rules">
        <label>
          <span className="section-label">Only inside folders whose name contains</span>
          <input
            key={config.includeFolders.join(",")}
            defaultValue={config.includeFolders.join(", ")}
            onBlur={(event) => editList("includeFolders", event.target.value)}
            spellCheck={false}
          />
        </label>
        <label>
          <span className="section-label">Skip folders named (* = any text)</span>
          <input
            key={config.excludeFolders.join(",")}
            defaultValue={config.excludeFolders.join(", ")}
            onBlur={(event) => editList("excludeFolders", event.target.value)}
            spellCheck={false}
          />
        </label>
        <label>
          <span className="section-label">File types</span>
          <input
            key={config.extensions.join(",")}
            defaultValue={config.extensions.join(", ")}
            onBlur={(event) => editList("extensions", event.target.value)}
            spellCheck={false}
          />
        </label>
      </section>

      {error ? (
        <p className="indexer-panel__error" role="alert">
          {error}
        </p>
      ) : null}

      {children}
    </div>
  );
};

export default IndexerPanel;
