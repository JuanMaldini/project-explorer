import { useEffect, useState } from "react";

import { ImageAsk, ImageDescription } from "./ImageAsk";

import ModalShell from "@/components/Modal/ModalShell";
import { handleImageError } from "@/lib/imageSrc";

import { cleanError } from "./useVisionSearch";

import "./ImageInspector.css";

const api = () => window.electronAPI?.vision;

const GROUP_LABELS = {
  setting: "Ubicación",
  time: "Momento",
  space: "Espacio",
  style: "Estilo",
  lighting: "Iluminación",
  material: "Materiales",
  objects: "Objetos",
  program: "Programa",
  camera: "Toma",
  imagetype: "Tipo de imagen",
  people: "Gente y vehículos",
  weather: "Clima y estación",
  format: "Formato",
  resolution: "Resolución",
  media: "Medio",
};

/**
 * One render in detail: large preview with detected objects, tags (click to
 * filter), palette, caption, where the file lives, and its other versions.
 */
const ImageInspector = ({ item, toImage, thumbOf, search, onClose, onOpen, onSimilar }) => {
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState("");
  const [showBoxes, setShowBoxes] = useState(false);
  const [full, setFull] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setDetail(null);
    setFull(false);
    api()
      .getImage(item.hash)
      .then((next) => !cancelled && setDetail(next))
      .catch((err) => !cancelled && setError(cleanError(err)));
    return () => {
      cancelled = true;
    };
  }, [item.hash]);

  const mainFile = detail?.files?.find((f) => !f.missing) ?? detail?.files?.[0];
  // Local preview when this PC has it; the original (read-only) when asked or when it is missing.
  const src = !detail
    ? thumbOf(item.hash)
    : full || !detail.preview
      ? toImage(mainFile?.path, "full")
      : toImage(detail.preview, "lib");

  const tagsByGroup = {};
  for (const tag of detail?.tags ?? []) (tagsByGroup[tag.grp] ??= []).push(tag);

  return (
    <ModalShell title={item.name} onClose={onClose} variant="detail">
      <div className="inspector">
        <div className="inspector__stage">
          <div className="inspector__frame">
            <div
              className="inspector__canvas"
              style={{ "--ar": detail?.width && detail?.height ? detail.width / detail.height : 4 / 3 }}
            >
            <img src={src} alt="" onError={handleImageError} />
            {showBoxes
              ? (detail?.detections ?? []).map((box, index) => (
                  <span
                    key={index}
                    className="inspector__box"
                    style={{
                      left: `${box.x * 100}%`,
                      top: `${box.y * 100}%`,
                      width: `${box.w * 100}%`,
                      height: `${box.h * 100}%`,
                    }}
                  >
                    <em>{box.text}</em>
                  </span>
                ))
              : null}
            </div>
          </div>
          <div className="inspector__toolbar">
            <label>
              <input type="checkbox" checked={showBoxes} onChange={(e) => setShowBoxes(e.target.checked)} />{" "}
              Show objects ({detail?.detections?.length ?? 0})
            </label>
            {detail?.preview && !full ? (
              <button type="button" className="btn" onClick={() => setFull(true)}>
                Load original
              </button>
            ) : null}
            <button type="button" className="btn btn--primary" onClick={() => onSimilar(item)}>
              Find similar
            </button>
          </div>
        </div>

        <div className="inspector__side">
          {error ? <p className="inspector__error">{error}</p> : null}
          {!detail && !error ? <p className="inspector__muted">Loading…</p> : null}

          {detail ? (
            <>
              <div className="inspector__facts">
                <strong>{mainFile?.project_code || "No project code"}</strong>
                <span>
                  {detail.width}×{detail.height}
                </span>
              </div>

              <ImageDescription description={detail.description} />
              {detail.caption && !detail.description ? (
                <p className="inspector__caption">{detail.caption}</p>
              ) : null}
              <ImageAsk hash={item.hash} />

              {Object.entries(tagsByGroup).map(([group, tags]) => (
                <div key={group} className="inspector__tags">
                  <span className="section-label">{GROUP_LABELS[group] ?? group}</span>
                  <div>
                    {tags.map((tag) => {
                      const entry = { group: tag.grp, label: tag.label };
                      return (
                        <button
                          type="button"
                          key={tag.label}
                          className={`inspector__chip ${search.isActive(entry) ? "is-active" : ""}`}
                          title={`${Math.round(tag.score * 100)}% · ${tag.sources} · click to filter`}
                          onClick={() => search.toggleTag(entry)}
                        >
                          {tag.text}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}

              {detail.colors.length ? (
                <div className="inspector__tags">
                  <span className="section-label">Colores</span>
                  <div className="inspector__palette">
                    {detail.colors.map((color) => (
                      <button
                        type="button"
                        key={color.hex}
                        title={`${color.text} · ${Math.round(color.ratio * 100)}% · click to filter`}
                        style={{ "--swatch": color.hex, flexGrow: Math.max(color.ratio * 100, 4) }}
                        onClick={() => search.toggleTag({ group: "color", label: color.name })}
                      />
                    ))}
                  </div>
                </div>
              ) : null}

              <div className="inspector__tags">
                <span className="section-label">Files ({detail.files.length})</span>
                {detail.files.map((file) => (
                  <div key={file.path} className={`inspector__file ${file.missing ? "is-missing" : ""}`}>
                    <span className={`inspector__kind inspector__kind--${file.kind}`}>{file.kind}</span>
                    {file.seq_frames ? (
                      <span
                        className="inspector__kind"
                        title={`Frame ${file.seq_index} of the sequence ${file.seq_name}`}
                      >
                        {file.seq_frames.toLocaleString()} frames
                      </span>
                    ) : null}
                    <span className="inspector__path" title={file.path}>
                      {/* LRM keeps the trailing backslashes in place inside the rtl ellipsis trick. */}
                      {`\u200E${file.path}\u200E`}
                    </span>
                    <button type="button" onClick={() => api().showInFolder(file.path)}>
                      Show
                    </button>
                    <button type="button" onClick={() => window.electronAPI?.copyText?.(file.path)}>
                      Copy
                    </button>
                  </div>
                ))}
              </div>

              {detail.group.length ? (
                <div className="inspector__tags">
                  <span className="section-label">Other versions ({detail.group.length})</span>
                  <div className="inspector__versions">
                    {detail.group.map((version) => (
                      <button
                        type="button"
                        key={version.hash}
                        title={version.path}
                        onClick={() =>
                          onOpen({
                            hash: version.hash,
                            name: version.path.split("\\").pop(),
                            path: version.path,
                          })
                        }
                      >
                        <img src={thumbOf(version.hash)} alt="" loading="lazy" onError={handleImageError} />
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      </div>
    </ModalShell>
  );
};

export default ImageInspector;
