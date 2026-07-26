import { useEffect, useMemo, useRef, useState } from "react";
import { FiX } from "react-icons/fi";

import { formatLabels, labelKey, parseLabels } from "@shared/labels.js";

const MAX_SUGGESTIONS = 10;

/**
 * The one field used for both tags and categories.
 *
 * They are the same kind of data, so they get the same behaviour: split on
 * commas or semicolons, autocomplete against what the library already has, and
 * a live row of chips underneath showing exactly what will be saved — including
 * which labels are new, which is what stops "marron" and "Marrón" from becoming
 * two different filters across the team.
 */
const LabelField = ({ id, label, hint, value, options, placeholder, onChange }) => {
  const [showSuggestions, setShowSuggestions] = useState(false);
  const blurTimer = useRef(null);

  useEffect(
    () => () => {
      if (blurTimer.current) clearTimeout(blurTimer.current);
    },
    [],
  );

  // Everything before the last separator is committed; the tail is completed.
  const state = useMemo(() => {
    const raw = String(value ?? "");
    if (/[,;]\s*$/.test(raw)) return { committed: parseLabels(raw), token: "" };

    const lastSeparator = Math.max(raw.lastIndexOf(","), raw.lastIndexOf(";"));
    if (lastSeparator === -1) return { committed: [], token: raw.trim() };

    return {
      committed: parseLabels(raw.slice(0, lastSeparator)),
      token: raw.slice(lastSeparator + 1).trim(),
    };
  }, [value]);

  // Recomputed on every keystroke, so a label typed a second ago already counts.
  const parsed = useMemo(() => parseLabels(value), [value]);
  const knownKeys = useMemo(() => new Set(options.map(labelKey)), [options]);

  const suggestions = useMemo(() => {
    const token = labelKey(state.token);
    const used = new Set(state.committed.map(labelKey));

    return options
      .filter((option) => !used.has(labelKey(option)))
      .filter((option) => !token || labelKey(option).includes(token))
      .slice(0, MAX_SUGGESTIONS);
  }, [options, state]);

  const apply = (option) => {
    onChange(`${formatLabels([...state.committed, option])}, `);
    setShowSuggestions(false);
  };

  const remove = (target) => {
    onChange(
      formatLabels(parsed.filter((item) => labelKey(item) !== labelKey(target))),
    );
  };

  const newCount = parsed.filter((item) => !knownKeys.has(labelKey(item))).length;

  return (
    <div className="field">
      <label className="section-label" htmlFor={id}>
        {label}
        {hint ? <span className="field__hint">{hint}</span> : null}
        {newCount ? <span className="field__new">{newCount} new</span> : null}
      </label>

      <div className="tags-field">
        <input
          id={id}
          type="text"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onFocus={() => {
            if (blurTimer.current) clearTimeout(blurTimer.current);
            setShowSuggestions(true);
          }}
          onBlur={() => {
            // Delay so a click on a suggestion still registers.
            blurTimer.current = setTimeout(() => setShowSuggestions(false), 120);
          }}
          placeholder={placeholder}
          autoComplete="off"
        />

        {showSuggestions && suggestions.length ? (
          <div className="tags-field__suggestions" role="listbox">
            {suggestions.map((option) => (
              <button
                key={option}
                type="button"
                className="tags-field__suggestion"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => apply(option)}
                role="option"
                aria-selected="false"
              >
                {option}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {parsed.length ? (
        <div className="tags-preview">
          {parsed.map((item) => {
            const isNew = !knownKeys.has(labelKey(item));
            return (
              <span
                key={item}
                className={`tags-preview__chip ${isNew ? "is-new" : ""}`}
                title={isNew ? `${item} — new, check the spelling` : item}
              >
                {item}
                <button
                  type="button"
                  aria-label={`Remove ${item}`}
                  onClick={() => remove(item)}
                >
                  <FiX size={11} aria-hidden="true" />
                </button>
              </span>
            );
          })}
        </div>
      ) : null}
    </div>
  );
};

export default LabelField;
