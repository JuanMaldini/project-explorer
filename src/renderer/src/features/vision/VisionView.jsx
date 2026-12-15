import { useCallback, useEffect, useRef, useState } from "react";
import { LuDatabase } from "react-icons/lu";

import ErrorBar from "@/components/ui/ErrorBar";
import IconButton from "@/components/ui/IconButton";
import { EmptyState } from "@/components/ui/States";
import { FALLBACK_IMAGE_SRC, toImageSrc } from "@/lib/imageSrc";

import FacetsPanel from "./FacetsPanel";
import ImageInspector from "./ImageInspector";
import IndexerControls from "./IndexerControls";
import IndexerPanel from "./IndexerPanel";
import ResultsGrid from "./ResultsGrid";
import VisionSearchBar from "./VisionSearchBar";
import { cleanError } from "./errors";
import { useVisionSearch } from "./useVisionSearch";

import "./VisionView.css";

const api = () => window.electronAPI?.vision;
/** Indexing exists only in dev builds on the indexing PC; the installed app only searches. */
const canIndex = () => api()?.canIndex === true;

/** What the typed text was recognised as: "project FMG002", "3 projects", "client FMG". */
const matchName = ({ kind, codes }) => {
  if (kind === "client") return `client ${codes[0].slice(0, -3)}`;
  if (codes.length === 1) return `project ${codes[0]}`;
  return codes.length ? `${codes.length} projects` : "this project";
};

/**
 * The vision section: search renders across every indexed project by text,
 * by image and by facets. Everything shown comes from the library; project
 * folders are only read (by the indexer, or when opening an original).
 */
const VisionView = ({ hidden, viewSwitch, library, nda }) => {
  const [service, setService] = useState({ phase: "starting", status: null, error: "" });
  const [facets, setFacets] = useState(null);
  const [inspected, setInspected] = useState(null);
  const [showIndexer, setShowIndexer] = useState(false);
  const wasRunning = useRef(false);

  const ready = service.phase === "ready";
  const search = useVisionSearch({ enabled: ready, hideClients: nda.hideClients });
  const libraryPath = library.library.path;

  const thumbOf = useCallback(
    (hash) => toImageSrc(`${libraryPath}\\thumbs\\${hash.slice(0, 2)}\\${hash}.webp`, "lib"),
    [libraryPath],
  );
  const toImage = useCallback((value, kind = "full") => toImageSrc(value, kind), []);

  const facetsRequest = useRef(0);
  const loadFacets = useCallback(() => {
    const id = ++facetsRequest.current;
    api()
      ?.getFacets({ hideClients: nda.hideClients })
      .then((next) => id === facetsRequest.current && setFacets(next))
      .catch(() => {});
  }, [nda.hideClients]);

  const refreshStatus = useCallback(async () => {
    try {
      const status = await api().getStatus();
      setService({ phase: "ready", status, error: "" });
      return status;
    } catch (err) {
      const log = await api()
        .getServiceLog()
        .catch(() => []);
      // Once the service is up, a failed refresh is shown as a message and the
      // last known status stays on screen (the indexer keeps running behind it).
      setService((current) =>
        current.phase === "ready" && current.status
          ? { ...current, error: cleanError(err) }
          : { phase: "error", status: null, error: cleanError(err), log },
      );
      return null;
    }
  }, []);

  // Start the service (and open the library in it) the first time the section is shown.
  useEffect(() => {
    if (hidden || service.phase !== "starting") return;
    refreshStatus().then((status) => {
      if (status && !status.counts.images && canIndex()) setShowIndexer(true);
    });
  }, [hidden, service.phase, refreshStatus]);

  // Counts for the filters: once the service is up, and again when NDA is switched.
  useEffect(() => {
    if (ready) loadFacets();
  }, [ready, loadFacets]);

  // Library switched from the header: start over.
  useEffect(() => {
    setService({ phase: "starting", status: null, error: "" });
    setFacets(null);
  }, [libraryPath]);

  const running = Boolean(service.status?.job?.running);

  // Live progress while indexing, slower refresh while the panel is open.
  useEffect(() => {
    if (!ready || hidden || (!running && !showIndexer)) return undefined;
    const timer = setInterval(refreshStatus, running ? 1000 : 5000);
    return () => clearInterval(timer);
  }, [ready, hidden, running, showIndexer, refreshStatus]);

  // While indexing, each finished batch adds tags: refresh the filter counts now and then.
  useEffect(() => {
    if (!ready || hidden || !running) return undefined;
    const timer = setInterval(loadFacets, 30_000);
    return () => clearInterval(timer);
  }, [ready, hidden, running, loadFacets]);

  // When a job ends, new tags and images become searchable.
  useEffect(() => {
    if (wasRunning.current && !running) {
      loadFacets();
      search.refresh();
    }
    wasRunning.current = running;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running]);

  useEffect(() => {
    if (hidden) return undefined;
    const onKeyDown = (event) => {
      if (event.key !== "Escape") return;
      if (inspected) setInspected(null);
      else if (showIndexer) setShowIndexer(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [hidden, inspected, showIndexer]);

  const job = (call) => async (options) => {
    try {
      await call(options);
    } catch (err) {
      setService((current) => ({ ...current, error: cleanError(err) }));
    }
    refreshStatus();
  };

  const findSimilar = (item) => {
    setInspected(null);
    search.setQueryImage({ hash: item.hash, url: thumbOf(item.hash), name: item.name });
  };

  const renderBody = () => {
    if (service.phase === "starting") {
      return (
        <div className="vision__center">
          <div className="vision__spinner" />
          <p>Starting the vision service…</p>
          <p className="vision__muted">The first start loads the AI models and can take a few seconds.</p>
        </div>
      );
    }
    if (service.phase === "error") {
      return (
        <div className="vision__center">
          <h2>The vision service could not start</h2>
          <p className="vision__error">{service.error}</p>
          {service.log?.length ? <pre className="vision__log">{service.log.slice(-20).join("\n")}</pre> : null}
          <button type="button" className="btn btn--primary" onClick={() => setService({ phase: "starting" })}>
            Try again
          </button>
        </div>
      );
    }

    const counts = service.status?.counts;
    return (
      <div className="vision__body">
        <FacetsPanel facets={facets} search={search} nda={nda} />

        <main className="vision__results">
          <div className="vision__summary">
            <span>
              {search.loading && !search.results.length
                ? "Searching…"
                : `${search.total.toLocaleString()} ${search.collapse ? "renders" : "images"}`}
              {search.match?.only && search.results.length ? (
                <>
                  {` in ${matchName(search.match)}`}
                  <button type="button" className="vision__everywhere" onClick={search.searchEverywhere}>
                    Search all renders
                  </button>
                </>
              ) : null}
            </span>
            <label className="vision__collapse" title="Show one card per render instead of every preview/final/version">
              <input
                type="checkbox"
                checked={search.collapse}
                onChange={(event) => search.setCollapse(event.target.checked)}
              />{" "}
              Group versions
            </label>
          </div>

          {search.queryTags.length ? (
            <div className="vision__query-tags">
              <span className="section-label">Detected in your image</span>
              {search.queryTags.map((tag) => (
                <button
                  type="button"
                  key={`${tag.group}:${tag.label}`}
                  className={`vision__query-tag ${search.isActive(tag) ? "is-active" : ""}`}
                  onClick={() => search.toggleTag(tag)}
                  title="Click to also filter by this"
                  style={tag.hex ? { "--swatch": tag.hex } : undefined}
                >
                  {tag.hex ? <i /> : null}
                  {tag.text}
                </button>
              ))}
            </div>
          ) : null}

          {!counts?.images ? (
            canIndex() ? (
              <EmptyState
                title="Nothing indexed yet"
                message="Add the folders that hold your projects and run the indexer. Project folders are only read."
                actionLabel="Open indexer"
                onAction={() => setShowIndexer(true)}
              />
            ) : (
              <EmptyState
                title="Nothing indexed yet"
                message="The renders appear here once the indexing PC publishes them to this library."
              />
            )
          ) : search.match?.hidden && !search.results.length && !search.loading ? (
            <EmptyState
              title={`Hidden by NDA: ${matchName(search.match)}`}
              message="Untick NDA, below Colors, to see these renders."
              actionLabel="Search all renders"
              onAction={search.searchEverywhere}
            />
          ) : !search.results.length && !search.loading ? (
            <EmptyState
              title="No renders match"
              message="Try other words, remove a filter, or search with an image."
              actionLabel="Clear filters"
              onAction={search.clearFilters}
            />
          ) : (
            <ResultsGrid
              results={search.results}
              thumbOf={thumbOf}
              onOpen={setInspected}
              hasMore={search.hasMore}
              onLoadMore={search.loadMore}
              autoLoad={!search.error}
              loading={search.loading}
            />
          )}
        </main>
      </div>
    );
  };

  return (
    <div className="app vision" hidden={hidden}>
      <header className="app-header vision__header">
        <div className="app-header__brand">
          <img className="app-header__logo" src={FALLBACK_IMAGE_SRC} alt="" />
          <span className="app-header__wordmark">Project Explorer</span>
          {viewSwitch}
        </div>

        <VisionSearchBar search={search} toImage={toImage} active={!hidden && ready} />

        <div className="vision__header-actions">
          {canIndex() ? (
            <IconButton
              icon={LuDatabase}
              label="Indexer"
              title={running ? `Indexing: ${service.status.job.stage}` : "Folders and indexing"}
              variant={running ? "sync-on" : ""}
              onClick={() => setShowIndexer((open) => !open)}
            />
          ) : null}
          <div className="vision__library" title={libraryPath}>
            <span className="vision__library-name">{library.library.manifest.name}</span>
            <button type="button" className="btn" onClick={library.close}>
              Switch library
            </button>
          </div>
        </div>
      </header>

      {renderBody()}

      {ready ? (
        <ErrorBar
          message={search.error || service.error}
          onClose={search.error ? search.dismissError : () => setService((current) => ({ ...current, error: "" }))}
        />
      ) : null}

      {showIndexer && ready && canIndex() ? (
        <div className="vision__drawer" role="dialog" aria-label="Indexer">
          <div className="vision__drawer-head">
            <h2>Indexer</h2>
            <button type="button" className="btn" onClick={() => setShowIndexer(false)}>
              Close
            </button>
          </div>
          <IndexerPanel>
            <IndexerControls
              status={service.status}
              onStart={job((options) => api().startIndex(options))}
              onPause={job(() => api().pauseIndex())}
              onResume={job(() => api().resumeIndex())}
              onCancel={job(() => api().cancelIndex())}
            />
          </IndexerPanel>
        </div>
      ) : null}

      {inspected ? (
        <ImageInspector
          item={inspected}
          toImage={toImage}
          thumbOf={thumbOf}
          hideClients={nda.hideClients}
          onClose={() => setInspected(null)}
          onOpen={setInspected}
          onSimilar={findSimilar}
        />
      ) : null}
    </div>
  );
};

export default VisionView;
