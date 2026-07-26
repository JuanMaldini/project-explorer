import { memo } from "react";
import { FaRegEdit, FaRegFolderOpen } from "react-icons/fa";
import { FiAlertTriangle, FiCopy } from "react-icons/fi";
import { MdDeleteOutline } from "react-icons/md";

import IconButton from "@/components/ui/IconButton";

import ImageCarousel from "./ImageCarousel";
import "./ProjectCard.css";

const warningText = ({ missingImages, folderMissing }) => {
  const parts = [];
  if (missingImages === 1) parts.push("1 image not found");
  else if (missingImages > 1) parts.push(`${missingImages} images not found`);
  if (folderMissing) parts.push("folder not found");
  return parts.join(" · ");
};

/**
 * Memoized: the search box filters on every keystroke, and without this every
 * card in the grid would re-render for each character typed.
 */
const ProjectCard = memo(
  ({ project, health, onOpen, onEdit, onDelete, onOpenFolder, onCopyPath }) => {
    const { title, description, category, tag } = project;
    const { visibleImages, folderMissing, hasWarning } = health;

    const tags = Array.isArray(tag) ? tag : [];
    const projectCategories = Array.isArray(category) ? category : [];
    const hasPath = Boolean(String(project.path ?? "").trim());
    const canOpenFolder = hasPath && !folderMissing;

    // Buttons live inside a clickable card: without this every action would
    // also open the detail view behind it.
    const stop = (handler) => (event) => {
      event.stopPropagation();
      handler?.();
    };

    return (
      <article
        className="project-card"
        onClick={onOpen}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onOpen?.();
          }
        }}
        role="button"
        tabIndex={0}
        aria-label={`Open ${title || "project"}`}
      >
        <div className="project-card__media">
          <ImageCarousel images={visibleImages} alt={title} kind="thumb" autoAdvance />

          {hasWarning ? (
            <span
              className="project-card__warning"
              title={warningText(health)}
              aria-label={warningText(health)}
            >
              <FiAlertTriangle size={13} aria-hidden="true" />
            </span>
          ) : null}
        </div>

        <div className="project-card__body">
          <h3 className="project-card__title" title={title}>
            {title || "Untitled"}
          </h3>

          {String(description ?? "").trim() ? (
            <p className="project-card__description">{description}</p>
          ) : null}
        </div>

        {projectCategories.length || tags.length ? (
          <div className="project-card__meta">
            {projectCategories.map((item) => (
              <span className="project-card__tag project-card__tag--category" key={item}>
                {item}
              </span>
            ))}
            {tags.map((item) => (
              <span className="project-card__tag" key={item}>
                {item}
              </span>
            ))}
          </div>
        ) : null}

        <div className="project-card__actions">
          <IconButton
            icon={FaRegFolderOpen}
            label="Open folder"
            title={
              folderMissing
                ? "This folder no longer exists"
                : canOpenFolder
                  ? `Open ${project.path}`
                  : "No folder set for this project"
            }
            onClick={stop(onOpenFolder)}
            disabled={!canOpenFolder}
          />
          <IconButton
            icon={FiCopy}
            label="Copy path"
            title={hasPath ? "Copy the folder path" : "No folder set for this project"}
            onClick={stop(onCopyPath)}
            disabled={!hasPath}
          />
          <IconButton icon={FaRegEdit} label="Edit project" onClick={stop(onEdit)} />
          <IconButton
            icon={MdDeleteOutline}
            label="Delete project"
            variant="danger"
            onClick={stop(onDelete)}
          />
        </div>
      </article>
    );
  },
);

ProjectCard.displayName = "ProjectCard";

export default ProjectCard;
