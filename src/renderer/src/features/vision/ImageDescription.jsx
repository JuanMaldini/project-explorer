import "./ImageDescription.css";

const LIST_FIELDS = [
  ["materials", "Materials"],
  ["style", "Style"],
  ["text", "Text in image"],
];

/** The Qwen3-VL description stored at indexing time. */
export const ImageDescription = ({ description }) => {
  if (!description?.description) return null;
  const facts = [
    ["Space", description.space],
    ["Lighting", description.lighting],
    ["Camera", description.camera],
    ["People", description.people],
  ].filter(([, value]) => value);

  return (
    <div className="image-description__description">
      <span className="section-label">Description</span>
      {description.summary_es ? <p className="image-description__summary">{description.summary_es}</p> : null}
      <p>{description.description}</p>
      {facts.length ? (
        <dl className="image-description__facts">
          {facts.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {LIST_FIELDS.map(([key, label]) =>
        description[key]?.length ? (
          <p key={key} className="image-description__list">
            <strong>{label}:</strong> {description[key].join(", ")}
          </p>
        ) : null,
      )}
    </div>
  );
};
