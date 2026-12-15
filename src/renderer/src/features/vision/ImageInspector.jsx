import { useEffect, useState } from "react";

import { ImageDescription } from "./ImageDescription";

import ModalShell from "@/components/Modal/ModalShell";
import { handleImageError } from "@/lib/imageSrc";

import { cleanError } from "./errors";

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
const ImageInspector = ({ item, toImage, thumbOf, hideClients, onClose, onOpen, onSimilar }) => {
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    setDetail(null);
    api()
      .getImage(item.hash)
      .then((next) => !cancelled && setDetail(next))
      .catch((err) => !cancelled && setError(cleanError(err)));
    return () => {
      cancelled = true;
    };
  }, [item.hash]);

  const mainFile = detail?.files?.find((f) => !f.missing) ?? detail?.files?.[0];
  const fileName = mainFile?.path?.split(/[\\/]/).pop() ?? "";
  // Cached images only, so it opens at once: this PC's 1536 px preview, else the
  // library thumbnail. The original is opened from its folder ("Show").
  const src = detail?.preview ? toImage(detail.preview, "lib") : thumbOf(item.hash);

  const versions = (detail?.group ?? []).filter(
    (version) => !version.clients.some((client) => hideClients.includes(client)),
  );

  const tagsByGroup = {};
  for (const tag of detail?.tags ?? []) (tagsByGroup[tag.grp] ??= []).push(tag);

  return (
    <ModalShell title={fileName || item.name} onClose={onClose} variant="detail">
      <div className="inspector">
        <div className="inspector__stage">
          <div className="inspector__frame">
            <div
              className="inspector__canvas"
              style={{ "--ar": detail?.width && detail?.height ? detail.width / detail.height : 4 / 3 }}
            >
            <img src={src} alt="" onError={handleImageError} />
            </div>
          </div>
          <div className="inspector__toolbar">
            {mainFile?.seq_frames ? (
              <span
                className="inspector__kind"
                title={`Frame ${mainFile.seq_index} of the sequence ${mainFile.seq_name}`}
              >
                {mainFile.seq_frames.toLocaleString()} frames
              </span>
            ) : null}
            <button
              type="button"
              className="btn"
              disabled={!mainFile}
              title={mainFile?.path}
              onClick={() => api().showInFolder(mainFile.path)}
            >
              Open in folder
            </button>
            <button type="button" className="btn" onClick={() => onSimilar(item)}>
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

              {Object.entries(tagsByGroup).map(([group, tags]) => (
                <div key={group} className="inspector__tags">
                  <span className="section-label">{GROUP_LABELS[group] ?? group}</span>
                  <div>
                    {tags.map((tag) => (
                      <span
                        key={tag.label}
                        className="inspector__chip"
                        title={`${Math.round(tag.score * 100)}% · ${tag.sources}`}
                      >
                        {tag.text}
                      </span>
                    ))}
                  </div>
                </div>
              ))}

              {detail.colors.length ? (
                <div className="inspector__tags">
                  <span className="section-label">Colores</span>
                  <div className="inspector__palette">
                    {detail.colors.map((color) => (
                      <span
                        key={color.hex}
                        title={`${color.text} · ${Math.round(color.ratio * 100)}%`}
                        style={{ "--swatch": color.hex, flexGrow: Math.max(color.ratio * 100, 4) }}
                      />
                    ))}
                  </div>
                </div>
              ) : null}

              {versions.length ? (
                <div className="inspector__tags">
                  <span className="section-label">Other versions ({versions.length})</span>
                  <div className="inspector__versions">
                    {versions.map((version) => (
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
