import { useEffect, useRef, useState } from "react";
import { FiImage, FiSearch, FiX } from "react-icons/fi";

import "./VisionSearchBar.css";

const api = () => window.electronAPI?.vision;

const IMAGE_FILE = /\.(jpe?g|png|tiff?|webp|bmp)$/i;

/**
 * Text search that also takes an image: drop a file on it, paste one with
 * Ctrl+V, or pick one. The image is only read, never copied anywhere shared.
 */
const VisionSearchBar = ({ search, toImage, active }) => {
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef(null);
  const fileRef = useRef(null);
  const depth = useRef(0);

  const takeFile = async (file) => {
    if (!file) return;
    const filePath = api()?.pathForFile(file);
    if (filePath && IMAGE_FILE.test(filePath)) {
      search.setQueryImage({ path: filePath, url: toImage(filePath), name: file.name });
      return;
    }
    if (file.type?.startsWith("image/")) {
      const bytes = await file.arrayBuffer();
      search.setQueryImage({ bytes, url: URL.createObjectURL(file), name: file.name || "Pasted image" });
    }
  };

  useEffect(() => {
    if (!active) return undefined;
    // Ctrl+V anywhere in the section pastes an image query.
    const onPaste = (event) => {
      const item = [...(event.clipboardData?.items ?? [])].find((i) => i.type.startsWith("image/"));
      if (!item) return;
      event.preventDefault();
      takeFile(item.getAsFile());
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  });

  const onDrop = (event) => {
    event.preventDefault();
    depth.current = 0;
    setDragging(false);
    const file = [...(event.dataTransfer?.files ?? [])][0];
    takeFile(file);
  };

  return (
    <div
      className={`vision-search ${dragging ? "is-dragging" : ""} ${search.queryImage ? "has-image" : ""}`}
      onDragEnter={(event) => {
        event.preventDefault();
        depth.current += 1;
        setDragging(true);
      }}
      onDragOver={(event) => event.preventDefault()}
      onDragLeave={() => {
        depth.current -= 1;
        if (depth.current <= 0) setDragging(false);
      }}
      onDrop={onDrop}
    >
      {search.queryImage ? (
        <span className="vision-search__image" title={search.queryImage.name || search.queryImage.path}>
          <img src={search.queryImage.url} alt="" />
          <button type="button" aria-label="Remove image" onClick={search.clearImage}>
            <FiX size={12} />
          </button>
        </span>
      ) : (
        <FiSearch className="vision-search__icon" size={15} aria-hidden="true" />
      )}

      <input
        ref={inputRef}
        type="search"
        className="vision-search__input"
        value={search.text}
        onChange={(event) => search.setText(event.target.value)}
        placeholder={
          search.queryImage
            ? "Searching by image — filters still apply"
            : "Search renders: “oficina de noche con sillas azules”, or drop an image…"
        }
        disabled={Boolean(search.queryImage)}
        aria-label="Search renders"
      />

      <button
        type="button"
        className="vision-search__pick"
        title="Search by an image file (or drop / paste one)"
        onClick={() => fileRef.current?.click()}
      >
        <FiImage size={16} />
      </button>
      <input
        ref={fileRef}
        type="file"
        accept="image/*,.tif,.tiff"
        hidden
        onChange={(event) => {
          takeFile(event.target.files?.[0]);
          event.target.value = "";
        }}
      />

      {dragging ? <div className="vision-search__drop">Drop to find similar renders</div> : null}
    </div>
  );
};

export default VisionSearchBar;
