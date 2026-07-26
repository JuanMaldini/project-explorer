import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useTicker } from "@/hooks/useImageTicker";
import { FALLBACK_IMAGE_SRC, handleImageError, toImageSrc } from "@/lib/imageSrc";

import "./ImageCarousel.css";

const CROSSFADE_MS = 180;
const MANUAL_PAUSE_MS = 20_000;
const MAX_DOTS = 8;

/**
 * Image strip with crossfade, dot navigation and optional auto-advance.
 *
 * Only three <img> elements ever exist: the one leaving, the one showing and
 * the next one, which sits at zero opacity purely so the browser has it ready
 * before the fade starts.
 */
const ImageCarousel = ({
  images,
  alt,
  kind = "thumb",
  autoAdvance = false,
  showDots = true,
  arrowKeys = false,
}) => {
  const [index, setIndex] = useState(0);
  const [leaving, setLeaving] = useState(null);
  const [visible, setVisible] = useState(false);

  const rootRef = useRef(null);
  const hoveredRef = useRef(false);
  const pausedUntilRef = useRef(0);
  const firstTickRef = useRef(true);
  const previousIndexRef = useRef(0);

  const count = images.length;

  useEffect(() => {
    // The list changed under us (edited, filtered, images removed).
    setIndex((current) => (current < count ? current : 0));
  }, [count]);

  const goTo = useCallback((next) => setIndex(next), []);

  /**
   * Relative moves go through the updater form so two presses landing in the
   * same frame still advance twice instead of both reading the same index.
   */
  const step = useCallback(
    (delta) => {
      setIndex((current) => (count ? (current + delta + count) % count : 0));
    },
    [count],
  );

  // The index lives here, so arrow keys are handled here too rather than in a
  // parent that could only observe it, never drive it.
  useEffect(() => {
    if (!arrowKeys || count < 2) return undefined;

    const onKeyDown = (event) => {
      if (event.key === "ArrowLeft") step(-1);
      else if (event.key === "ArrowRight") step(1);
      else return;
      pausedUntilRef.current = Date.now() + MANUAL_PAUSE_MS;
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [arrowKeys, count, step]);

  // Whatever moved the index, the previous image becomes the fading-out layer.
  useEffect(() => {
    if (previousIndexRef.current === index) return undefined;

    setLeaving(previousIndexRef.current);
    previousIndexRef.current = index;

    const timer = setTimeout(() => setLeaving(null), CROSSFADE_MS + 40);
    return () => clearTimeout(timer);
  }, [index]);

  /* ------------------------------------------------------- auto-advance */

  const tick = useTicker();

  // Cards scrolled out of view neither advance nor pull thumbnails.
  useEffect(() => {
    const node = rootRef.current;
    if (!node || !autoAdvance || typeof IntersectionObserver === "undefined") {
      return undefined;
    }

    const observer = new IntersectionObserver(
      ([entry]) => setVisible(entry.isIntersecting),
      { rootMargin: "120px" },
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [autoAdvance]);

  useEffect(() => {
    if (firstTickRef.current) {
      firstTickRef.current = false;
      return;
    }
    if (!autoAdvance || count < 2 || !visible) return;
    if (hoveredRef.current) return;
    if (Date.now() < pausedUntilRef.current) return;

    step(1);
    // Advancing is driven by the shared tick alone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick]);

  /* ---------------------------------------------------------- rendering */

  const layers = useMemo(() => {
    if (!count) return [];

    const wanted = new Set([index]);
    if (leaving !== null) wanted.add(leaving);
    if (count > 1) wanted.add((index + 1) % count);

    return [...wanted]
      .filter((position) => position < count)
      .map((position) => ({
        position,
        src: toImageSrc(images[position], kind),
        state: position === index ? "current" : position === leaving ? "leaving" : "next",
      }));
  }, [count, index, leaving, images, kind]);

  if (!count) {
    return (
      <div className="carousel carousel--empty" ref={rootRef}>
        <img className="carousel__img is-placeholder" src={FALLBACK_IMAGE_SRC} alt="" />
      </div>
    );
  }

  const pauseAfterManualUse = () => {
    pausedUntilRef.current = Date.now() + MANUAL_PAUSE_MS;
  };

  return (
    <div
      className="carousel"
      ref={rootRef}
      onMouseEnter={() => {
        hoveredRef.current = true;
      }}
      onMouseLeave={() => {
        hoveredRef.current = false;
      }}
    >
      <div className="carousel__stage">
        {layers.map((layer) => (
          <img
            key={layer.position}
            className={`carousel__img carousel__img--${layer.state}`}
            src={layer.src}
            alt={layer.state === "current" ? alt : ""}
            loading="lazy"
            decoding="async"
            draggable="false"
            onError={handleImageError}
          />
        ))}
      </div>

      {showDots && count > 1 ? (
        count <= MAX_DOTS ? (
          <div
            className="carousel__dots"
            // Changing image must not also open the project.
            onClick={(event) => event.stopPropagation()}
          >
            {images.map((image, position) => (
              <button
                key={image}
                type="button"
                className={`carousel__dot ${position === index ? "is-active" : ""}`}
                aria-label={`Image ${position + 1} of ${count}`}
                aria-current={position === index}
                onClick={() => {
                  pauseAfterManualUse();
                  goTo(position);
                }}
              />
            ))}
          </div>
        ) : (
          <div className="carousel__counter">
            {index + 1} / {count}
          </div>
        )
      ) : null}
    </div>
  );
};

export default ImageCarousel;
