import { FALLBACK_IMAGE_SRC } from "@/lib/imageSrc";
import "./States.css";

export const EmptyState = ({ title, message, actionLabel, onAction }) => (
  <div className="empty-state">
    <img className="empty-state__logo" src={FALLBACK_IMAGE_SRC} alt="" />
    <h2 className="empty-state__title">{title}</h2>
    {message ? <p className="empty-state__message">{message}</p> : null}
    {actionLabel ? (
      <button type="button" className="btn btn--primary" onClick={onAction}>
        {actionLabel}
      </button>
    ) : null}
  </div>
);

/** Mirrors the card's shape so nothing shifts when the real data arrives. */
export const SkeletonGrid = ({ count = 8 }) => (
  <div className="project-grid" aria-hidden="true">
    {Array.from({ length: count }, (_, index) => (
      <div className="skeleton-card" key={index}>
        <div className="skeleton-card__media" />
        <div className="skeleton-card__line skeleton-card__line--title" />
        <div className="skeleton-card__line" />
      </div>
    ))}
  </div>
);
