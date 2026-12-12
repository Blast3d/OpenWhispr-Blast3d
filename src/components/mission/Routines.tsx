import { useState } from "react";
import { layouts, steps, routines, routineKey, normalize } from "./routineLogic";
import { persist, type Snapshot } from "./model";

// Keep the stored step name compatible with existing voice routines.
function stepLabel(step: string) {
  return step === "Open Home" ? "Open Mission Control" : step;
}

export default function Routines({
  data,
  play,
}: {
  data: Snapshot;
  play: (list: string[]) => void;
}) {
  const [items, setItems] = useState(routines);
  const [name, setName] = useState("");
  const [list, setList] = useState<string[]>(["Open Home", "Check allowance", "Read briefing"]);
  const [error, setError] = useState("");
  const [original, setOriginal] = useState("");
  function update(next: typeof items) {
    if (!persist(routineKey, next)) {
      setError("Could not save routines on this device.");
      return;
    }
    setItems(next);
    setName("");
    setOriginal("");
    setError("");
    setList(["Open Home"]);
  }
  const valid =
    normalize(name) &&
    list.length > 0 &&
    items.every((i) => i.name === original || normalize(i.name) !== normalize(name));
  return (
    <div className="mc-duo">
      <section className="mc-card mc-stack">
        <h3>{original ? "Edit routine" : "New voice routine"}</h3>
        <p>Say “Clanker run routine {normalize(name) || "coding session"}” with the panel open.</p>
        <input
          dir="auto"
          aria-label="Routine name"
          className="mc-field"
          placeholder="Coding session"
          value={name}
          maxLength={52}
          onChange={(e) => setName(e.target.value)}
        />
        {list.map((s, i) => (
          <div className="mc-row" key={i}>
            <select
              style={{ flex: 1 }}
              aria-label={"Step " + (i + 1)}
              className="mc-field"
              value={s}
              onChange={(e) => setList(list.map((old, j) => (i === j ? e.target.value : old)))}
            >
              {steps.map((a) => (
                <option key={a} value={a}>{stepLabel(a)}</option>
              ))}
              <optgroup label="Saved layouts">
                {layouts().map((x) => (
                  <option key={x}>Layout · {x}</option>
                ))}
              </optgroup>
              <optgroup label="Select project run">
                {data.runs.map((x) => (
                  <option key={x.id} value={"Run · " + x.id}>
                    {x.project} · {x.title}
                  </option>
                ))}
              </optgroup>
            </select>
            <button
              className="mc-btn"
              aria-label={"Remove step " + (i + 1)}
              onClick={() => setList(list.filter((_, j) => j !== i))}
            >
              Remove
            </button>
          </div>
        ))}
        <div className="mc-tags">
          <button
            className="mc-btn"
            disabled={list.length === 8}
            onClick={() => setList([...list, "Read run status"])}
          >
            + Step
          </button>
          <button className="mc-btn" disabled={!list.length} onClick={() => play(list)}>
            Run once
          </button>
          <button
            className="mc-btn"
            data-primary
            disabled={!valid}
            onClick={() =>
              update([
                ...items.filter((x) => x.name !== original),
                { name: name.trim(), steps: list },
              ])
            }
          >
            Save routine
          </button>
        </div>
        {error && <p role="alert">{error}</p>}
        <small>
          Only the actions shown here can run. The last navigation step determines the visible page.
          Spoken steps use local readback.
        </small>
      </section>
      <section className="mc-card mc-stack">
        <h3>Saved on this device</h3>
        {!items.length && (
          <p>
            Create your first routine with the steps on the left. Save custom layouts on Overview
            first.
          </p>
        )}
        {items.map((x) => (
          <div key={x.name} className="mc-line mc-stack">
            <b>{x.name}</b>
            <small>{x.steps.map(stepLabel).join(" → ")}</small>
            <div className="mc-tags">
              <button className="mc-btn" onClick={() => play(x.steps)}>
                Run
              </button>
              <button
                className="mc-btn"
                onClick={() => {
                  setName(x.name);
                  setList(x.steps);
                  setOriginal(x.name);
                }}
              >
                Edit
              </button>
              <button
                className="mc-btn"
                onClick={() => {
                  if (window.confirm("Remove " + x.name + "?"))
                    update(items.filter((t) => x !== t));
                }}
              >
                Remove
              </button>
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}
