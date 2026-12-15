import { useEffect, useRef } from "react";

import { handleImageError } from "@/lib/imageSrc";

import "./ResultsGrid.css";

/** How far before the end of the list the next page starts loading. */
const LOAD_AHEAD = "1200px";

/** `autoLoad` is off after an error, so a failing search is not retried in a loop. */
const ResultsGrid = ({ results, thumbOf, onOpen, hasMore, onLoadMore, loading, autoLoad }) => {
  const moreRef = useRef(null);
  const loadMoreRef = useRef(onLoadMore);
  useEffect(() => {
    loadMoreRef.current = onLoadMore;
  });

  // Observing again after each page also covers a page too short to fill the screen.
  useEffect(() => {
    const button = moreRef.current;
    if (!button || !hasMore || loading || !autoLoad) return undefined;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        loadMoreRef.current();
      },
      { root: button.closest(".vision__results"), rootMargin: `0px 0px ${LOAD_AHEAD} 0px` },
    );
    observer.observe(button);
    return () => observer.disconnect();
  }, [hasMore, loading, autoLoad, results.length]);

  return (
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
        <button ref={moreRef} type="button" className="btn results-grid__more" onClick={onLoadMore} disabled={loading}>
          {loading ? "Loading…" : "Load more"}
        </button>
      ) : null}
    </>
  );
};

export default ResultsGrid;
