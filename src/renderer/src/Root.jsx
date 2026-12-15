import { useState } from "react";

import App from "./App";
import LibraryGate from "@/features/vision/LibraryGate";
import ViewSwitch from "@/features/vision/ViewSwitch";
import VisionView from "@/features/vision/VisionView";
import { useVisionLibrary } from "@/features/vision/useVisionLibrary";
import { useNda } from "@/hooks/useNda";

/**
 * Start-up gate plus the two sections. The projects view stays mounted while
 * the vision section is in front, so switching back is instant and keeps its
 * filters, scroll position and undo history.
 */
const Root = () => {
  const library = useVisionLibrary();
  const nda = useNda(library.library?.path ?? "");
  // The app opens on Vision; Projects stays mounted behind it.
  const [view, setView] = useState("vision");
  const [visionOpened, setVisionOpened] = useState(true);

  if (!library.ready) return null;
  if (!library.library || library.switching) return <LibraryGate library={library} />;
  // Nothing is drawn before the list is known: NDA projects must not flash by.
  if (!nda.ready) return null;

  const changeView = (next) => {
    if (next === "vision") setVisionOpened(true);
    setView(next);
  };

  const viewSwitch = <ViewSwitch view={view} onChange={changeView} />;

  return (
    <>
      <App hidden={view !== "projects"} viewSwitch={viewSwitch} nda={nda} />
      {visionOpened ? (
        <VisionView hidden={view !== "vision"} viewSwitch={viewSwitch} library={library} nda={nda} />
      ) : null}
    </>
  );
};

export default Root;
