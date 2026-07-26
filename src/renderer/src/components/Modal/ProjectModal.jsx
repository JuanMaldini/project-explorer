import { useMemo, useState } from "react";
import { FiAlertTriangle, FiChevronLeft, FiChevronRight, FiX } from "react-icons/fi";

import { formatLabels, parseLabels } from "@shared/labels.js";
import { normalizeStoredPath } from "@shared/projects.js";
import IconButton from "@/components/ui/IconButton";
import { FALLBACK_IMAGE_SRC, handleImageError, toImageSrc } from "@/lib/imageSrc";

import LabelField from "./LabelField";
import ModalShell from "./ModalShell";
import "./ProjectModal.css";

const emptyForm = {
  title: "",
  description: "",
  images: [],
  path: "",
  categories: "",
  tags: "",
};

const formFromProject = (project) => ({
  title: String(project?.title ?? ""),
  description: String(project?.description ?? ""),
  images: Array.isArray(project?.images) ? [...project.images] : [],
  path: String(project?.path ?? ""),
  categories: formatLabels(project?.category),
  tags: formatLabels(project?.tag),
});

const ProjectModal = ({
  mode,
  project,
  categories,
  tags,
  missingPaths,
  onSave,
  onClose,
}) => {
  const isEdit = mode === "edit";
  const [form, setForm] = useState(() =>
    isEdit && project ? formFromProject(project) : emptyForm,
  );
  const [selected, setSelected] = useState(0);

  const api = typeof window !== "undefined" ? window.electronAPI : undefined;
  const canBrowse = Boolean(api?.selectImages && api?.selectFolder);

  const setField = (field) => (event) =>
    setForm((current) => ({ ...current, [field]: event.target.value }));

  const setValue = (field) => (value) =>
    setForm((current) => ({ ...current, [field]: value }));

  const isMissing = (target) => missingPaths.has(target);

  /* --------------------------------------------------------------- images */

  const addImages = (incoming) => {
    setForm((current) => {
      const seen = new Set(current.images);
      const added = [];

      for (const value of incoming) {
        const image = normalizeStoredPath(value);
        if (!image || seen.has(image)) continue;
        seen.add(image);
        added.push(image);
      }

      return added.length ? { ...current, images: [...current.images, ...added] } : current;
    });
  };

  const browseImages = async () => {
    const picked = await api?.selectImages?.().catch(() => []);
    if (picked?.length) addImages(picked);
  };

  const browseFolder = async () => {
    const picked = await api?.selectFolder?.().catch(() => null);
    if (picked) setForm((current) => ({ ...current, path: String(picked) }));
  };

  const moveImage = (from, to) => {
    setForm((current) => {
      if (to < 0 || to >= current.images.length) return current;
      const images = [...current.images];
      const [moved] = images.splice(from, 1);
      images.splice(to, 0, moved);
      return { ...current, images };
    });
    setSelected(to);
  };

  const removeImage = (position) => {
    setForm((current) => ({
      ...current,
      images: current.images.filter((_, index) => index !== position),
    }));
    setSelected((current) => Math.max(0, current > position ? current - 1 : current));
  };

  const activeImage = useMemo(
    () => form.images[Math.min(selected, form.images.length - 1)] ?? "",
    [form.images, selected],
  );

  /* ----------------------------------------------------------------- save */

  const handleSubmit = (event) => {
    event.preventDefault();

    const draft = {
      title: form.title.trim(),
      description: form.description.trim(),
      images: form.images.map(normalizeStoredPath).filter(Boolean),
      path: form.path.trim(),
      category: parseLabels(form.categories),
      tag: parseLabels(form.tags),
    };

    if (!draft.title) return;
    onSave(draft);
  };

  return (
    <ModalShell title={isEdit ? "Edit project" : "Add project"} onClose={onClose}>
      <form className="project-form" onSubmit={handleSubmit}>
        <div className="project-form__grid">
          {/* ------------------------------------------------ image column */}
          <div className="project-form__media">
            <div className="project-form__preview">
              {activeImage ? (
                <img
                  className="project-form__preview-img"
                  src={toImageSrc(activeImage, "thumb")}
                  alt=""
                  onError={handleImageError}
                />
              ) : (
                <img
                  className="project-form__preview-img is-placeholder"
                  src={FALLBACK_IMAGE_SRC}
                  alt=""
                />
              )}
            </div>

            {form.images.length ? (
              <ul className="image-list">
                {form.images.map((image, position) => (
                  <li
                    key={image}
                    className={`image-list__item ${
                      position === selected ? "is-selected" : ""
                    } ${isMissing(image) ? "is-missing" : ""}`}
                    onClick={() => setSelected(position)}
                  >
                    <img
                      className="image-list__thumb"
                      src={toImageSrc(image, "thumb")}
                      alt=""
                      loading="lazy"
                      onError={handleImageError}
                    />

                    <span className="image-list__name" title={image}>
                      {isMissing(image) ? (
                        <FiAlertTriangle
                          size={12}
                          className="image-list__warning"
                          aria-hidden="true"
                        />
                      ) : null}
                      {position === 0 ? <b>Cover · </b> : null}
                      {image.split("\\").pop()}
                    </span>

                    <span className="image-list__tools">
                      <IconButton
                        icon={FiChevronLeft}
                        label="Move earlier"
                        size={14}
                        disabled={position === 0}
                        onClick={() => moveImage(position, position - 1)}
                      />
                      <IconButton
                        icon={FiChevronRight}
                        label="Move later"
                        size={14}
                        disabled={position === form.images.length - 1}
                        onClick={() => moveImage(position, position + 1)}
                      />
                      <IconButton
                        icon={FiX}
                        label="Remove image"
                        size={14}
                        variant="danger"
                        onClick={() => removeImage(position)}
                      />
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="project-form__empty">No images yet.</p>
            )}

            <button
              type="button"
              className="btn"
              onClick={browseImages}
              disabled={!canBrowse}
            >
              Add images
            </button>
          </div>

          {/* ----------------------------------------------- fields column */}
          <div className="project-form__fields">
            <div className="field">
              <label className="section-label" htmlFor="project-title">
                Title
              </label>
              <input
                id="project-title"
                type="text"
                value={form.title}
                onChange={setField("title")}
                placeholder="Project title"
                required
                autoFocus
              />
            </div>

            <div className="field field--grow">
              <label className="section-label" htmlFor="project-description">
                Description
              </label>
              <textarea
                id="project-description"
                value={form.description}
                onChange={setField("description")}
                placeholder="Short description (optional)"
              />
            </div>

            <div className="field">
              <label className="section-label" htmlFor="project-path">
                Folder
              </label>
              <div className="field__row">
                <input
                  id="project-path"
                  type="text"
                  value={form.path}
                  onChange={setField("path")}
                  placeholder="C:\Projects\001   or   \\server\share\Project"
                  spellCheck="false"
                />
                <button
                  type="button"
                  className="btn"
                  onClick={browseFolder}
                  disabled={!canBrowse}
                >
                  Browse
                </button>
              </div>
              {form.path && isMissing(normalizeStoredPath(form.path)) ? (
                <span className="field__warning">
                  <FiAlertTriangle size={12} aria-hidden="true" /> This folder was not
                  found
                </span>
              ) : null}
            </div>

            {/* Categories and tags are the same field, twice. */}
            <LabelField
              id="project-categories"
              label="Categories"
              hint="separate with , or ;"
              value={form.categories}
              options={categories}
              placeholder="desks, patio"
              onChange={setValue("categories")}
            />

            <LabelField
              id="project-tags"
              label="Tags"
              hint="separate with , or ;"
              value={form.tags}
              options={tags}
              placeholder="wood, table; brown"
              onChange={setValue("tags")}
            />
          </div>
        </div>

        <div className="project-form__footer">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            className="btn btn--primary"
            disabled={!form.title.trim()}
          >
            Save
          </button>
        </div>
      </form>
    </ModalShell>
  );
};

export default ProjectModal;
