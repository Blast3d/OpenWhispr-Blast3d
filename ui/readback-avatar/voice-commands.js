(() => {
  const byId = id => document.getElementById(id);
  const dialog = byId("voiceCommands"), list = byId("commandList"), search = byId("commandSearch");
  let sequence = -1;
  let preferences = null;
  const sections = __VOICE_COMMAND_SECTIONS__;
  function add(parent, tag, text) {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    parent.append(element);
    return element;
  }
  function render() {
    const words = search.value.trim().toLowerCase().split(/\s+/);
    const content = document.createDocumentFragment();
    let count = 0;
    for (const [heading, note, rows] of sections(preferences)) {
      const matches = rows.filter(row => words.every(word =>
        (heading+" "+row.join(" ")).toLowerCase().includes(word)));
      if (!matches.length) continue;
      add(content, "h3", heading);
      if (note) add(content, "p", note);
      const dl = add(content, "dl");
      for (const [phrase, description] of matches) {
        const row = add(dl, "div");
        add(row, "dt", phrase);
        add(row, "dd", description);
        count++;
      }
    }
    if (!count) add(content,"p","No matching phrases. Try “readback” or “switch” instead.");
    byId("commandCount").textContent = count+" "+(count===1?"phrase":"phrases");
    list.replaceChildren(content);
    list.scrollTop = 0;
  }
  function show(settings) {
    preferences = settings;
    search.value = "";
    render();
    if (!dialog.open) dialog.showModal();
  }
  byId("commandsButton").addEventListener("click", () => show(null));
  byId("closeCommands").addEventListener("click", () => dialog.close());
  search.addEventListener("input", render);
  dialog.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      dialog.close();
    }
  });
  const off = window.openWhisprVisualizer?.onCommands?.(packet => {
    if (!Number.isSafeInteger(packet?.sequence) || packet.sequence <= sequence) return;
    sequence = packet.sequence;
    if (typeof packet.show !== "boolean" || !Number.isFinite(packet.at) ||
        Math.abs(Date.now()-packet.at)>10000) return;
    if (packet.show) show(packet);
    else dialog.close();
  });
  window.addEventListener("pagehide", () => off?.(), {once:true});
})();
