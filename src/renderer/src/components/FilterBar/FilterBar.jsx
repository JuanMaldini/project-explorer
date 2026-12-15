import { useEffect, useRef, useState } from "react";

import { includesLabel } from "@shared/labels.js";
import Chip from "@/components/ui/Chip";
import NdaToggle from "@/components/ui/NdaToggle";

import "./FilterBar.css";

/**
 * One row per group. Tags and categories behave identically now — multiple
 * selection, OR inside the group — so they share a component instead of being
 * two separate code paths that drift apart.
 */
const FilterGroup = ({ label, values, selected, onToggle, onClear, onRename, emptyHint }) => (
  <div className="filter-row">
    <span className="section-label">{label}</span>

    <div className="filter-row__items">
      <Chip reset active={selected.length === 0} onClick={onClear}>
        All {label.toLowerCase()}
      </Chip>

      {values.map((value) => (
        <Chip
          key={value}
          active={includesLabel(selected, value)}
          onClick={() => onToggle(value)}
          onContextMenu={(event) => {
            event.preventDefault();
            onRename(value);
          }}
          title={`${value} — right-click to rename or merge`}
        >
          {value}
        </Chip>
      ))}

      {values.length === 0 ? (
        <span className="filter-row__hint">{emptyHint}</span>
      ) : null}
    </div>
  </div>
);

/** Inline rename box; typing an existing name merges the two labels. */
const RenamePrompt = ({ target, onSubmit, onCancel }) => {
  const inputRef = useRef(null);
  const [value, setValue] = useState(target.value);

  useEffect(() => {
    inputRef.current?.select();
  }, []);

  return (
    <form
      className="filter-rename"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(value.trim());
      }}
    >
      <span className="section-label">
        Rename {target.field === "category" ? "category" : "tag"}
      </span>

      <input
        ref={inputRef}
        type="text"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") onCancel();
        }}
        aria-label="New name"
      />

      <button type="submit" className="btn btn--primary" disabled={!value.trim()}>
        Apply
      </button>
      <button type="button" className="btn" onClick={onCancel}>
        Cancel
      </button>

      <span className="filter-rename__hint">
        Using a name that already exists merges them.
      </span>
    </form>
  );
};

const FilterBar = ({
  tags,
  categories,
  selectedTags,
  selectedCategories,
  onToggleTag,
  onToggleCategory,
  onClearTags,
  onClearCategories,
  onRenameLabel,
  brokenCount,
  onReviewBroken,
  nda,
}) => {
  const [renaming, setRenaming] = useState(null);

  const submitRename = (next) => {
    if (renaming && next) onRenameLabel({ ...renaming, to: next });
    setRenaming(null);
  };

  return (
    <section className="filter-bar" aria-label="Filters">
      <div className="filter-bar__groups">
        <FilterGroup
          label="Tags"
          values={tags}
          selected={selectedTags}
          onToggle={onToggleTag}
          onClear={onClearTags}
          onRename={(value) => setRenaming({ field: "tag", value, from: value })}
          emptyHint="No tags yet"
        />

        <FilterGroup
          label="Categories"
          values={categories}
          selected={selectedCategories}
          onToggle={onToggleCategory}
          onClear={onClearCategories}
          onRename={(value) => setRenaming({ field: "category", value, from: value })}
          emptyHint="No categories yet"
        />
      </div>

      {renaming ? (
        <RenamePrompt
          target={renaming}
          onSubmit={submitRename}
          onCancel={() => setRenaming(null)}
        />
      ) : null}

      <div className="filter-bar__footer">
        <NdaToggle nda={nda} />
        {brokenCount ? (
          <button type="button" className="filter-bar__broken" onClick={onReviewBroken}>
            {brokenCount === 1
              ? "1 project has missing files"
              : `${brokenCount} projects have missing files`}
          </button>
        ) : null}
      </div>
    </section>
  );
};

export default FilterBar;
