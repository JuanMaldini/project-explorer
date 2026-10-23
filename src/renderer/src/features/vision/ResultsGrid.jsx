import { handleImageError } from "@/lib/imageSrc";

import "./ResultsGrid.css";

const KIND_BADGE = { final: "F", preview: "P" };

const ResultsGrid = ({ results, thumbOf, onOpen, hasMore, onLoadMore, loading }) => (
  <>
    <div className="results-grid">
      {results.map((item) => (
        <button
          type="button"
          key={item.hash}
          className="result-card"
          onClick={() => onOpen(item)}
          title={item.path}
        >
          <img
            src={thumbOf(item.hash)}
            alt=""
            loading="lazy"
            decoding="async"
            onError={handleImageError}
          />
          <span className="result-card__meta">
            <span className="result-card__code">{item.projectCode || "—"}</span>
            <span className="result-card__name">{item.name}</span>
          </span>
          {KIND_BADGE[item.kind] ? (
            <span className={`result-card__kind result-card__kind--${item.kind}`}>{KIND_BADGE[item.kind]}</span>
          ) : null}
          {item.groupSize > 1 ? (
            <span className="result-card__group" title={`${item.groupSize} versions of this render`}>
              ×{item.groupSize}
            </span>
          ) : null}
        </button>
      ))}
    </div>
    {hasMore ? (
      <button type="button" className="btn results-grid__more" onClick={onLoadMore} disabled={loading}>
        {loading ? "Loading…" : "Load more"}
      </button>
    ) : null}
  </>
);

export default ResultsGrid;
