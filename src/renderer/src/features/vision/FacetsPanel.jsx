import { useMemo, useState } from "react";

import "./FacetsPanel.css";

const KIND_LABELS = { final: "Finals", preview: "Previews", other: "Renders" };

const Group = ({ title, children, defaultOpen = true }) => {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className={`facets__group ${open ? "is-open" : ""}`}>
      <button type="button" className="facets__group-title" onClick={() => setOpen(!open)}>
        <span className="section-label">{title}</span>
        <span aria-hidden="true">{open ? "−" : "+"}</span>
      </button>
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

/** Filters from the taxonomy, colours, projects and preview/final, with counts. */
const FacetsPanel = ({ facets, search }) => {
  const [projectQuery, setProjectQuery] = useState("");

  const projects = useMemo(() => {
    const needle = projectQuery.trim().toUpperCase();
    const list = facets?.projects ?? [];
    return needle ? list.filter((p) => p.code.includes(needle)) : list;
  }, [facets, projectQuery]);

  if (!facets) return <aside className="facets facets--loading">Loading filters…</aside>;

  const { filters } = search;
  const activeCount =
    filters.tags.length + filters.colors.length + filters.projects.length + filters.kinds.length;

  return (
    <aside className="facets">
      {activeCount ? (
        <button type="button" className="facets__clear" onClick={search.clearFilters}>
          Clear {activeCount} filter{activeCount > 1 ? "s" : ""}
        </button>
      ) : null}

      <Group title="Type">
        {Object.entries(KIND_LABELS).map(([kind, label]) =>
          facets.kinds?.[kind] ? (
            <Item
              key={kind}
              label={label}
              count={facets.kinds[kind]}
              active={filters.kinds.includes(kind)}
              onClick={() => search.toggleIn("kinds", kind)}
            />
          ) : null,
        )}
      </Group>

      {facets.groups.map((group) => {
        const items = group.items
          .filter((item) => item.count || search.isActive({ group: group.id, label: item.id }))
          .sort((a, b) => b.count - a.count);
        if (!items.length) return null;
        return (
          <Group key={group.id} title={group.label} defaultOpen={group.id !== "material"}>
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

      <Group title="Colors">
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

      <Group title={`Projects (${facets.projects.length})`} defaultOpen={false}>
        <input
          className="facets__project-search"
          value={projectQuery}
          onChange={(event) => setProjectQuery(event.target.value)}
          placeholder="ARC029…"
          spellCheck={false}
        />
        {projects.slice(0, 200).map((project) => (
          <Item
            key={project.code}
            label={project.code}
            count={project.n}
            active={filters.projects.includes(project.code)}
            onClick={() => search.toggleIn("projects", project.code)}
          />
        ))}
      </Group>
    </aside>
  );
};

export default FacetsPanel;
