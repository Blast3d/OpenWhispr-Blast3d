import { useState } from "react";
import WorkspacePanel from "../WorkspacePanel";
import { workspaceTools, type ControlSection } from "./model";

export default function RunControls({
  run,
  section,
  openPage,
}: {
  run: string;
  section: ControlSection;
  openPage: (id: string) => void;
}) {
  const [tool, setTool] = useState("");
  return (
    <>
      <form
        className="mc-tools"
        aria-label="Workspace tools"
        onSubmit={(event) => {
          event.preventDefault();
          if (Object.hasOwn(workspaceTools, tool)) openPage(tool);
          setTool("");
        }}
      >
        <select className="mc-field" aria-label="Workspace tool" value={tool}
          onChange={(event) => setTool(event.target.value)}>
          <option value="">Workspace tools</option>
          {Object.entries(workspaceTools).map(([id, label]) => (
            <option key={id} value={id}>{label}</option>
          ))}
        </select>
        <button className="mc-btn" type="submit" disabled={!tool}>Open</button>
      </form>
      <div className="mc-controls-host">
        <WorkspacePanel id="orchestrator" run={run} section={section} mission />
      </div>
    </>
  );
}
