import { FaRegEdit, FaRegFolderOpen } from "react-icons/fa";
import { FiAlertTriangle, FiCopy } from "react-icons/fi";

import IconButton from "@/components/ui/IconButton";
import ImageCarousel from "@/components/ProjectCard/ImageCarousel";

import ModalShell from "./ModalShell";
import "./ProjectDetailModal.css";

/**
 * What opens when a card is clicked: the image at full size with everything
 * known about the project in a fixed strip underneath. The strip never grows,
 * so the dialog always fits the window without scrolling.
 */
const ProjectDetailModal = ({
  project,
  health,
  onClose,
  onEdit,
  onOpenFolder,
  onCopyPath,
}) => {
  const { visibleImages, folderMissing, missingImages, hasWarning } = health;

  const tags = Array.isArray(project.tag) ? project.tag : [];
  const projectCategories = Array.isArray(project.category) ? project.category : [];
  const hasPath = Boolean(String(project.path ?? "").trim());

  return (
    <ModalShell title={project.title || "Project"} variant="detail" onClose={onClose}>
      <div className="detail__stage">
        <ImageCarousel
          key={project.id}
          images={visibleImages}
          alt={project.title}
          kind="full"
          arrowKeys
        />
      </div>

      <div className="detail__info">
        <div className="detail__labels">
          {projectCategories.map((item) => (
            <span className="detail__chip detail__chip--category" key={item}>
              {item}
            </span>
          ))}
          {tags.map((tag) => (
            <span className="detail__chip" key={tag}>
              {tag}
            </span>
          ))}
          {hasWarning ? (
            <span className="detail__warning">
              <FiAlertTriangle size={13} aria-hidden="true" />
              {missingImages ? `${missingImages} image(s) not found` : null}
              {missingImages && folderMissing ? " · " : null}
              {folderMissing ? "folder not found" : null}
            </span>
          ) : null}
        </div>

        {String(project.description ?? "").trim() ? (
          <p className="detail__description" title={project.description}>
            {project.description}
          </p>
        ) : null}

        <div className="detail__footer">
          <span className="detail__path" title={project.path || "No folder set"}>
            {project.path || "No folder set"}
          </span>

          <div className="detail__actions">
            <IconButton
              icon={FaRegFolderOpen}
              label="Open folder"
              title={folderMissing ? "This folder no longer exists" : "Open folder"}
              onClick={onOpenFolder}
              disabled={!hasPath || folderMissing}
            />
            <IconButton
              icon={FiCopy}
              label="Copy path"
              title="Copy the folder path"
              onClick={onCopyPath}
              disabled={!hasPath}
            />
            <IconButton icon={FaRegEdit} label="Edit project" onClick={onEdit} />
          </div>
        </div>
      </div>
    </ModalShell>
  );
};

export default ProjectDetailModal;
