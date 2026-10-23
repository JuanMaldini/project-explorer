import "./IndexerControls.css";

const STAGE_LABELS = {
  scan: "Scanning folders",
  ingest: "Reading images (thumbnails, colours)",
  siglip: "SigLIP 2 embeddings",
  zeroshot: "Tagging (space, style, time…)",
  florence: "Florence-2 objects + captions",
  groups: "Grouping versions",
  publish: "Publishing to the library",
};

const formatBytes = (bytes) => {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** exponent).toFixed(exponent ? 1 : 0)} ${units[exponent]}`;
};

const formatTime = (seconds) => {
  if (!seconds) return "";
  return new Date(seconds * 1000).toLocaleString();
};

/** Start/pause/cancel, live progress, counts and errors for the indexing job. */
const IndexerControls = ({ status, onStart, onPause, onResume, onCancel }) => {
  if (!status) return null;
  const { job, counts, lock, published } = status;
  const otherIndexer = lock && !job.running ? lock.host : "";
  const percent = job.total ? Math.min(100, (job.done / job.total) * 100) : 0;
  const dry = job.dryRun && job.summary?.byProject;

  return (
    <div className="indexer-controls">
      <div className="indexer-controls__stats">
        <div>
          <strong>{counts.images.toLocaleString()}</strong>
          <span>images</span>
        </div>
        <div>
          <strong>{counts.distinct_images.toLocaleString()}</strong>
          <span>distinct</span>
        </div>
        <div>
          <strong>{counts.groups_count.toLocaleString()}</strong>
          <span>renders (grouped)</span>
        </div>
        <div>
          <strong>{counts.projects.toLocaleString()}</strong>
          <span>projects</span>
        </div>
        <div>
          <strong>{counts.embedded.toLocaleString()}</strong>
          <span>analysed</span>
        </div>
        <div>
          <strong>{counts.pending.toLocaleString()}</strong>
          <span>to read</span>
        </div>
        {counts.failed ? (
          <div className="is-bad">
            <strong>{counts.failed.toLocaleString()}</strong>
            <span>unreadable</span>
          </div>
        ) : null}
        {counts.missing ? (
          <div className="is-warn">
            <strong>{counts.missing.toLocaleString()}</strong>
            <span>no longer on disk</span>
          </div>
        ) : null}
      </div>

      <p className="indexer-controls__published">
        {published
          ? `Published version ${published.version} by ${published.by} · ${formatTime(published.publishedAt)}`
          : "Nothing published to this library yet."}
        {status.scannedAt ? ` · last scan ${formatTime(status.scannedAt)}` : ""}
      </p>

      <div className="indexer-controls__actions">
        {job.running ? (
          <>
            {job.paused ? (
              <button type="button" className="btn btn--primary" onClick={onResume}>
                Resume
              </button>
            ) : (
              <button type="button" className="btn" onClick={onPause}>
                Pause
              </button>
            )}
            <button type="button" className="btn" onClick={onCancel}>
              Stop
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="btn"
              onClick={() => onStart({ dryRun: true })}
              title="Lists the folders and counts what would be indexed. Opens no file."
            >
              Dry run
            </button>
            <button
              type="button"
              className="btn btn--primary"
              disabled={Boolean(otherIndexer)}
              onClick={() => onStart({})}
              title="Scan, read new/changed images, analyse them and publish"
            >
              Index now
            </button>
          </>
        )}
        {otherIndexer ? <span className="indexer-controls__note">{otherIndexer} is indexing this library.</span> : null}
      </div>

      {job.running ? (
        <div className="indexer-controls__progress">
          <div className="indexer-controls__progress-head">
            <span>
              {STAGE_LABELS[job.stage] ?? job.stage}
              {job.paused ? " — paused" : ""}
            </span>
            <span>{job.total ? `${job.done.toLocaleString()} / ${job.total.toLocaleString()}` : job.done ? `${job.done.toLocaleString()} folders` : ""}</span>
          </div>
          <div className="indexer-controls__bar">
            <span style={{ width: job.total ? `${percent}%` : "30%" }} className={job.total ? "" : "is-indeterminate"} />
          </div>
          {job.detail ? <p className="indexer-controls__detail" title={job.detail}>{job.detail}</p> : null}
        </div>
      ) : null}

      {job.lastError ? <p className="indexer-controls__error">{job.lastError}</p> : null}

      {dry ? (
        <div className="indexer-controls__dry">
          <p>
            Dry run: <strong>{job.summary.images.toLocaleString()}</strong> images in{" "}
            <strong>{job.summary.projects.toLocaleString()}</strong> projects ({formatBytes(job.summary.bytes)}),{" "}
            {job.summary.folders.toLocaleString()} folders listed.
          </p>
          <div className="indexer-controls__table">
            {job.summary.byProject.map((row) => (
              <div key={row.project}>
                <span>{row.project}</span>
                <span>{row.final} finals</span>
                <span>{row.preview} previews</span>
                <span>{formatBytes(row.bytes)}</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {job.errorCount ? (
        <details className="indexer-controls__errors">
          <summary>{job.errorCount.toLocaleString()} problems (unreadable files or folders)</summary>
          <pre>{job.errors.join("\n")}</pre>
        </details>
      ) : null}
    </div>
  );
};

export default IndexerControls;
