import { useEffect, useState } from "react";

import { cleanError } from "./useVisionSearch";

import "./ImageAsk.css";

const api = () => window.electronAPI?.vision;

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
    <div className="image-ask__description">
      <span className="section-label">Description</span>
      {description.summary_es ? <p className="image-ask__summary">{description.summary_es}</p> : null}
      <p>{description.description}</p>
      {facts.length ? (
        <dl className="image-ask__facts">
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
          <p key={key} className="image-ask__list">
            <strong>{label}:</strong> {description[key].join(", ")}
          </p>
        ) : null,
      )}
    </div>
  );
};

/** A free question about this image, answered on this PC's GPU. */
export const ImageAsk = ({ hash }) => {
  const [question, setQuestion] = useState("");
  const [history, setHistory] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setHistory([]);
    setError("");
  }, [hash]);

  const ask = async (event) => {
    event.preventDefault();
    const text = question.trim();
    if (!text || busy) return;
    setBusy(true);
    setError("");
    try {
      const { answer } = await api().askImage(hash, text);
      setHistory((items) => [...items, { question: text, answer }]);
      setQuestion("");
    } catch (err) {
      setError(cleanError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="image-ask">
      <span className="section-label">Ask about this image</span>
      {history.map((item, index) => (
        <div key={index} className="image-ask__turn">
          <p className="image-ask__q">{item.question}</p>
          <p className="image-ask__a">{item.answer}</p>
        </div>
      ))}
      <form className="image-ask__form" onSubmit={ask}>
        <input
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          onKeyDown={(event) => event.stopPropagation()}
          placeholder="¿Qué tipo de piso tiene? ¿Cuántas sillas hay?"
          maxLength={500}
          disabled={busy}
        />
        <button type="submit" className="btn btn--primary" disabled={busy || !question.trim()}>
          {busy ? "Thinking…" : "Ask"}
        </button>
      </form>
      {busy && !history.length ? (
        <p className="image-ask__hint">The first question loads the model (about 20 s).</p>
      ) : null}
      {error ? <p className="image-ask__error">{error}</p> : null}
    </div>
  );
};
