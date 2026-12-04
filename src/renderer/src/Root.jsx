import { useState } from "react";

import App from "./App";
import LibraryGate from "@/features/vision/LibraryGate";
import ViewSwitch from "@/features/vision/ViewSwitch";
import VisionView from "@/features/vision/VisionView";
import { useVisionLibrary } from "@/features/vision/useVisionLibrary";

/**
 * Start-up gate plus the two sections. The projects view stays mounted while
 * the vision section is in front, so switching back is instant and keeps its
 * filters, scroll position and undo history.
 */
const Root = () => {
  const library = useVisionLibrary();
  const [view, setView] = useState("projects");
  const [visionOpened, setVisionOpened] = useState(false);

  if (!library.ready) return null;
  if (!library.library || library.switching) return <LibraryGate library={library} />;

  const changeView = (next) => {
    if (next === "vision") setVisionOpened(true);
    setView(next);
  };

  const viewSwitch = <ViewSwitch view={view} onChange={changeView} />;

  return (
    <>
      <App hidden={view !== "projects"} viewSwitch={viewSwitch} />
      {visionOpened ? (
        <VisionView hidden={view !== "vision"} viewSwitch={viewSwitch} library={library} />
      ) : null}
    </>
  );
};

export default Root;
