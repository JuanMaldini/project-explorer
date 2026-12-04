import { handleImageError } from "@/lib/imageSrc";

import "./ResultsGrid.css";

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
