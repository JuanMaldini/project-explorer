import "./ViewSwitch.css";

const VIEWS = [
  { id: "projects", label: "Projects" },
  { id: "vision", label: "Vision" },
];

/** Segmented control in the header that swaps between the two sections. */
const ViewSwitch = ({ view, onChange }) => (
  <div className="view-switch" role="tablist" aria-label="Section">
    {VIEWS.map((item) => (
      <button
        key={item.id}
        type="button"
        role="tab"
        aria-selected={view === item.id}
        className={`view-switch__item ${view === item.id ? "is-active" : ""}`}
        onClick={() => onChange(item.id)}
      >
        {item.label}
      </button>
    ))}
  </div>
);

export default ViewSwitch;
