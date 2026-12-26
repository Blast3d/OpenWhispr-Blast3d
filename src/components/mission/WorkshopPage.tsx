import { useState } from "react";
import Workshop from "./Workshop";
import { drafts, saveDrafts, type Draft } from "./ideas";
export default function WorkshopPage({
  project,
  skills,
  goal,
  prompt,
}: {
  project: string;
  skills: (id: string) => void;
  goal: (text: string) => void;
  prompt: (text: string) => void;
}) {
  const [items, setItems] = useState(() => drafts(project));
  const [notice, setNotice] = useState("");
  function save(rows: Draft[]) {
    if (!saveDrafts(project, rows)) return false;
    setItems(rows);
    return true;
  }
  return (
    <div className="mc-stack">
      <section className="mc-card mc-stack" aria-label="Task tools">
        <h3>Task tools</h3>
        <small>Explore the OpenWhispr catalog. Opening a pack sends nothing.</small>
        <div className="mc-row">
          <button className="mc-btn" onClick={() => skills("skills-video")}>Video skills</button>
          <button className="mc-btn" onClick={() => skills("skills-modeling")}>Blender and 3D skills</button>
          <button className="mc-btn" onClick={() => skills("skills-engineering")}>Coding skills</button>
        </div>
      </section>
      <Workshop
        project={project}
        goal={goal}
        prompt={prompt}
        handoff={async (brief) => {
          if (
            !save([
              {
                id: crypto.randomUUID(),
                brief,
                status: "Ready",
                created: new Date().toISOString(),
              },
              ...items,
            ])
          )
            throw Error("Could not save the task draft.");
        }}
      />
      <section className="mc-card mc-stack">
        <h3>Reviewed tasks · {items.length}</h3>
        <small>
          Stored in this project's Workshop. Copy a brief and open Skill packs to choose
          instructions and review a worker request.
        </small>
        {items.map((d) => (
          <details className="mc-line" key={d.id}>
            <summary>
              {d.status} · {d.brief.split("\n")[0].slice(0, 100)}
            </summary>
            <pre>{d.brief}</pre>
            <div className="mc-tags">
              <button className="mc-btn" onClick={() => prompt(d.brief)}>
                Prepare prompt
              </button>
              <select
                className="mc-field"
                aria-label="Task status"
                value={d.status}
                onChange={(e) => {
                  if (
                    !save(
                      items.map((t) =>
                        t.id === d.id ? { ...t, status: e.target.value as Draft["status"] } : t
                      )
                    )
                  )
                    setNotice("Could not save status.");
                }}
              >
                <option>Ready</option>
                <option>Working</option>
                <option>Done</option>
              </select>
              <button
                className="mc-btn"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(d.brief);
                    setNotice("Brief copied.");
                  } catch {
                    setNotice("Select the text to copy it manually.");
                  }
                }}
              >
                Copy brief
              </button>
              <button className="mc-btn" onClick={() => skills("skills")}>
                Open Skill packs
              </button>
            </div>
          </details>
        ))}
        <small role="status">{notice}</small>
      </section>
    </div>
  );
}
