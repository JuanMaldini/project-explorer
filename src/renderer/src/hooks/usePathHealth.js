import { useCallback, useEffect, useMemo, useRef, useState } from "react";

const api = () => (typeof window !== "undefined" ? window.electronAPI : undefined);

export const MISSING = "missing";

/**
 * Knows which stored paths still exist on disk.
 *
 * A missing image is hidden from the project entirely, with only a quiet
 * warning left behind. Anything the main process reports as *unreachable* is
 * deliberately left alone: when the share or the VPN goes down every path looks
 * gone at once, and marking the whole library as broken would be wrong.
 */
export const usePathHealth = (projects) => {
  const [statuses, setStatuses] = useState({});
  const requestSeq = useRef(0);

  const watchedPaths = useMemo(() => {
    const paths = new Set();
    for (const project of projects) {
      for (const image of project.images ?? []) paths.add(image);
      if (project.path) paths.add(project.path);
    }
    return [...paths];
  }, [projects]);

  // Joined key: re-checking only when the set of paths actually changes keeps
  // this off the hot path of every edit.
  const watchKey = watchedPaths.join("\0");

  const run = useCallback(
    async (paths, { force = false } = {}) => {
      const bridge = api();
      const check = force ? bridge?.recheckPaths : bridge?.checkPaths;
      if (!check || !paths.length) return;

      const seq = (requestSeq.current += 1);
      try {
        const result = await check(paths);
        if (seq !== requestSeq.current) return;
        setStatuses((current) => (force ? result : { ...current, ...result }));
      } catch {
        // Leave the previous answers in place.
      }
    },
    [],
  );

  useEffect(() => {
    run(watchKey ? watchKey.split("\0") : []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watchKey, run]);

  const recheck = useCallback(
    () => run(watchKey ? watchKey.split("\0") : [], { force: true }),
    [watchKey, run],
  );

  /** Per project: the images worth showing, plus what is wrong. */
  const health = useMemo(() => {
    const byId = new Map();

    for (const project of projects) {
      const images = project.images ?? [];
      const visibleImages = images.filter((image) => statuses[image] !== MISSING);
      const missingImages = images.length - visibleImages.length;
      const folderMissing = Boolean(project.path) && statuses[project.path] === MISSING;

      byId.set(project.id, {
        visibleImages,
        missingImages,
        folderMissing,
        hasWarning: missingImages > 0 || folderMissing,
      });
    }

    return byId;
  }, [projects, statuses]);

  const brokenCount = useMemo(() => {
    let count = 0;
    for (const entry of health.values()) if (entry.hasWarning) count += 1;
    return count;
  }, [health]);

  return { health, brokenCount, recheck };
};
