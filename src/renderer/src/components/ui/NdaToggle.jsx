import "./NdaToggle.css";

/** Checked: projects of clients under NDA are hidden, in both views. */
const NdaToggle = ({ nda, className = "" }) => (
  <label className={`nda-toggle ${className}`} title="Hide projects under NDA">
    <input type="checkbox" checked={nda.hide} onChange={(event) => nda.setHide(event.target.checked)} />
    <span className="section-label">NDA</span>
  </label>
);

export default NdaToggle;
