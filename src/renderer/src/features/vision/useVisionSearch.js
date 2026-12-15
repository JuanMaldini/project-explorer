import { useCallback, useEffect, useRef, useState } from "react";


const api = () => window.electronAPI?.vision;

import { cleanError } from "./errors";

const PAGE = 120;
const EMPTY_FILTERS = { tags: [], colors: [], projects: [], kinds: [] };

const sameTag = (a, b) => a.group === b.group && a.label === b.label;

/**
 * Search state for the vision section: text, an optional query image, and
 * facet filters. Any change re-runs the search (text is debounced); results
 * are paged with "load more". `hideClients` (the NDA checkbox) is not one of
 * the filters: clearing them must not bring those projects back.
 */
export const useVisionSearch = ({ enabled, hideClients }) => {
  const [text, setTextState] = useState("");
  // The service answers a project or client name with only its renders, unless `everywhere`.
  const [everywhere, setEverywhere] = useState(false);
  const [match, setMatch] = useState(null); // { kind, codes, only, hidden } | null
  const [queryImage, setQueryImage] = useState(null); // { path } | { bytes, url, name } | { hash, url }
  const [queryTags, setQueryTags] = useState([]);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [results, setResults] = useState([]);
  const [total, setTotal] = useState(0);
  const [ms, setMs] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [collapse, setCollapse] = useState(true);
  const requestId = useRef(0);

  const setText = useCallback((next) => {
    setEverywhere(false);
    setTextState(next);
  }, []);

  const run = useCallback(
    async (offset = 0) => {
      const bridge = api();
      if (!bridge || !enabled) return;
      const id = ++requestId.current;
      setLoading(true);
      setError("");
      const body = { text, everywhere, filters, hideClients, collapse, offset, limit: PAGE };
      try {
        let payload;
        if (queryImage?.path) payload = await bridge.searchByImage({ ...body, path: queryImage.path });
        else if (queryImage?.bytes) payload = await bridge.searchByImageBytes(queryImage.bytes, body);
        else if (queryImage?.hash) payload = await bridge.searchSimilar({ ...body, hash: queryImage.hash });
        else payload = await bridge.search(body);
        if (id !== requestId.current) return;
        setResults((current) => (offset ? [...current, ...payload.results] : payload.results));
        setTotal(payload.total);
        setMatch(payload.match ?? null);
        setMs(payload.ms ?? 0);
        if (!offset && payload.queryTags) setQueryTags(payload.queryTags);
      } catch (err) {
        if (id === requestId.current) setError(cleanError(err));
      } finally {
        if (id === requestId.current) setLoading(false);
      }
    },
    [enabled, text, everywhere, filters, hideClients, collapse, queryImage],
  );

  // Text waits for a pause in typing; everything else searches immediately.
  const lastText = useRef(text);
  useEffect(() => {
    const typed = lastText.current !== text;
    lastText.current = text;
    const timer = setTimeout(() => run(0), typed ? 280 : 0);
    return () => clearTimeout(timer);
  }, [run, text]);

  const toggleTag = useCallback((tag) => {
    const entry = { group: tag.group, label: tag.label };
    if (tag.group === "color") {
      setFilters((current) => ({
        ...current,
        colors: current.colors.includes(tag.label)
          ? current.colors.filter((c) => c !== tag.label)
          : [...current.colors, tag.label],
      }));
      return;
    }
    setFilters((current) => ({
      ...current,
      tags: current.tags.some((t) => sameTag(t, entry))
        ? current.tags.filter((t) => !sameTag(t, entry))
        : [...current.tags, entry],
    }));
  }, []);

  const toggleIn = useCallback((field, value) => {
    setFilters((current) => ({
      ...current,
      [field]: current[field].includes(value)
        ? current[field].filter((v) => v !== value)
        : [...current[field], value],
    }));
  }, []);

  const isActive = useCallback(
    (tag) =>
      tag.group === "color"
        ? filters.colors.includes(tag.label)
        : filters.tags.some((t) => sameTag(t, tag)),
    [filters],
  );

  const clearImage = useCallback(() => {
    setQueryImage((current) => {
      if (current?.url?.startsWith("blob:")) URL.revokeObjectURL(current.url);
      return null;
    });
    setQueryTags([]);
  }, []);

  return {
    text,
    setText,
    queryImage,
    setQueryImage: (next) => {
      setQueryTags([]);
      setQueryImage(next);
    },
    clearImage,
    queryTags,
    match,
    searchEverywhere: () => setEverywhere(true),
    filters,
    clearFilters: () => setFilters(EMPTY_FILTERS),
    /** Deselects every filter of one group ("color" for the colours). */
    clearGroup: (group) =>
      setFilters((current) =>
        group === "color"
          ? { ...current, colors: [] }
          : { ...current, tags: current.tags.filter((t) => t.group !== group) },
      ),
    selectedIn: (group) =>
      group === "color" ? filters.colors.length : filters.tags.filter((t) => t.group === group).length,
    toggleTag,
    toggleIn,
    isActive,
    collapse,
    setCollapse,
    results,
    total,
    ms,
    loading,
    error,
    dismissError: () => setError(""),
    hasMore: results.length < total,
    loadMore: () => run(results.length),
    refresh: () => run(0),
  };
};
