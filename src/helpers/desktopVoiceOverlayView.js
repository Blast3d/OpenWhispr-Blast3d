const captions = {
  controls: "Click by number",
  point: "Target",
  preview: "Preview",
  working: "Working",
  listening: "Listening",
};

function overlaps(a, b) {
  return (
    a.x < b.x + b.width + 3 &&
    a.x + a.width + 3 > b.x &&
    a.y < b.y + b.height + 3 &&
    a.y + a.height + 3 > b.y
  );
}

function makeBox(className, { x, y, width, height }) {
  const box = document.createElement("div");
  box.className = className;
  Object.assign(box.style, {
    left: x + "px",
    top: y + "px",
    width: width + "px",
    height: height + "px",
  });
  return box;
}

window.drawTargets = ({ targets, selected, mode }) => {
  // Keep both the command hint and the badges off the edges of the display.
  const panel = { x: innerWidth / 2 - 150, y: 16, width: 300, height: 38 };
  if (targets.some((target) => overlaps(target, panel))) panel.y = innerHeight - 70;
  document.querySelector("header").style.top = panel.y + "px";
  document.getElementById("mode").textContent = captions[mode];
  const occupied = [panel];
  const numbers = [];
  const fragment = document.createDocumentFragment();
  for (const target of targets) {
    const { x, y, number } = target;
    if (selected) fragment.append(makeBox("target", target));
    const width = number >= 100 ? 34 : 26;
    const height = 22;
    const right = x + target.width - width + 4;
    const bottom = y + target.height - height + 4;
    // A toolbar icon can be smaller than its number. Stagger the markers above
    // and below the row so each stays aligned with its own icon.
    const center = Math.round(x + (target.width - width) / 2);
    const candidates = [];
    if (target.width < 44 && target.height < 44) {
      if (y >= height + 10) candidates.push([center, y - height - 7, "above"]);
      if (y + target.height + height + 10 <= innerHeight)
        candidates.push([center, y + target.height + 7, "below"]);
    }
    candidates.push(
      [x - 4, y - 9],
      [right, y - 9],
      [x - 4, bottom],
      [right, bottom],
      [x - width - 4, y],
      [x + target.width + 4, y]
    );
    const placements = candidates.map(([left, top, anchor]) => ({
      x: Math.max(3, Math.min(innerWidth - width - 3, left)),
      y: Math.max(3, Math.min(innerHeight - height - 3, top)),
      width,
      height,
      anchor,
    }));
    const placement = placements.find(
      (candidate) => !occupied.some((box) => overlaps(box, candidate))
    );
    // Never put an actionable number behind another number or the status strip.
    if (!placement) continue;
    const badge = makeBox("number", placement);
    if (placement.anchor) badge.classList.add(placement.anchor);
    badge.textContent = String(number);
    occupied.push(placement);
    numbers.push(number);
    fragment.append(badge);
  }
  document.querySelector("main").replaceChildren(fragment);
  return numbers;
};
