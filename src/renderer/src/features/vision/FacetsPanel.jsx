import { useState } from "react";

import NdaToggle from "@/components/ui/NdaToggle";

import "./FacetsPanel.css";

/**
 * A collapsible filter group, closed at first. The title shows how many of its
 * filters are selected; clicking that number deselects them.
 */
const Group = ({ title, selected = 0, onClear, children }) => {
  const [open, setOpen] = useState(false);
  return (
    <section className={`facets__group ${open ? "is-open" : ""}`}>
      <div className="facets__group-head">
        <button type="button" className="facets__group-title" onClick={() => setOpen(!open)}>
          <span className="section-label">{title}</span>
        </button>
        {selected ? (
          <button
            type="button"
            className="facets__selected"
            onClick={onClear}
            title="Deselect these filters"
            aria-label={`Deselect ${selected} filter${selected > 1 ? "s" : ""} in ${title}`}
          >
            {selected}
          </button>
        ) : null}
        <button
          type="button"
          className="facets__toggle"
          onClick={() => setOpen(!open)}
          aria-label={open ? `Close ${title}` : `Open ${title}`}
          aria-expanded={open}
        >
          {open ? "−" : "+"}
        </button>
      </div>
      {open ? <div className="facets__items">{children}</div> : null}
    </section>
  );
};

const Item = ({ label, count, active, onClick }) => (
  <button
    type="button"
    className={`facets__item ${active ? "is-active" : ""}`}
    onClick={onClick}
    disabled={!count && !active}
    aria-pressed={active}
  >
    <span>{label}</span>
    <span className="facets__count">{count}</span>
  </button>
);

/**
 * What is in the image: taxonomy groups (space, program, style, objects...) and
 * colours, with counts, then the NDA checkbox. Project and preview/final are not
 * offered as filters.
 */
const FacetsPanel = ({ facets, search, nda }) => {
  if (!facets) return <aside className="facets facets--loading">Loading filters…</aside>;

  const { filters } = search;

  return (
    <aside className="facets">
      {facets.groups.map((group) => {
        const items = group.items
          .filter((item) => item.count || search.isActive({ group: group.id, label: item.id }))
          .sort((a, b) => b.count - a.count);
        if (!items.length) return null;
        return (
          <Group
            key={group.id}
            title={group.label}
            selected={search.selectedIn(group.id)}
            onClear={() => search.clearGroup(group.id)}
          >
            {items.map((item) => (
              <Item
                key={item.id}
                label={item.label}
                count={item.count}
                active={search.isActive({ group: group.id, label: item.id })}
                onClick={() => search.toggleTag({ group: group.id, label: item.id })}
              />
            ))}
          </Group>
        );
      })}

      <Group title="Colors" selected={search.selectedIn("color")} onClear={() => search.clearGroup("color")}>
        <div className="facets__swatches">
          {facets.colors
            .filter((color) => color.count)
            .map((color) => {
              const active = filters.colors.includes(color.id);
              return (
                <button
                  key={color.id}
                  type="button"
                  className={`facets__swatch ${active ? "is-active" : ""}`}
                  style={{ "--swatch": color.hex }}
                  title={`${color.label} (${color.count})`}
                  aria-label={color.label}
                  aria-pressed={active}
                  onClick={() => search.toggleTag({ group: "color", label: color.id })}
                />
              );
            })}
        </div>
      </Group>

      <NdaToggle nda={nda} className="facets__nda" />
    </aside>
  );
};

export default FacetsPanel;
