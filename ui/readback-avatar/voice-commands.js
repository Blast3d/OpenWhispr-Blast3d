(() => {
  const byId = id => document.getElementById(id);
  const dialog = byId("voiceCommands"), list = byId("commandList"), search = byId("commandSearch");
  let sequence = -1;
  let preferences = null;
  const sections = (settings) => {
    const state = name => settings ? (settings[name] ? " · On" : " · Off") : "";
    const playback = settings && !(settings.feedback && settings.readback)
      ? "Enable spoken feedback and agent readback first." : "Requires a recent agent response.";
    return [
      ["Dictation", "", [
        ["Clanker, show commands", "Open this list in the visualizers."],
        ["Clanker, hide commands", "Close the list in both visualizers. Click × to close just this one."],
        ["Clanker where am I", "Hear the current destination."],
        ["Clanker pause", "Pause dictation while listening for resume."],
        ["Clanker resume", "Start taking dictation again."],
        ["Clanker send now", "Finish the current utterance."],
        ["Clanker clear target", "Stop sending to the selected destination."],
        ["Clanker home audio", "Use the Home audio profile."],
        ["Clanker away audio", "Use the Away audio profile."],
      ]],
      ["Workspace", "Keep the control panel open for Mission Control, search and routines.", [
        ["Clanker open tasks", "Show Tasks in VS Code."],
        ["Clanker open memory", "Show Memory in VS Code."],
        ["Clanker open orchestrator", "Show the Orchestrator in VS Code."],
        ["Clanker open mission control", "Open the Mission Control overview."],
        ["Clanker open workshop", "Open Workshop."],
        ["Clanker search workspace routing", "Replace routing with your search terms."],
        ["Clanker run routine coding session", "Replace coding session with a saved routine."],
        ["Clanker what did I miss", "Hear the selected run’s briefing."],
      ]],
      ["Switch destination", "The target app or integration must be available.", [
        ["Clanker switch to Codex", "Use Codex in VS Code. VS Code and Codex terminal also select this chat."],
        ["Clanker switch to Claude Code", "Use Claude Code in VS Code."],
        ["Clanker switch to Cursor", "Use the Cursor composer."],
        ["Clanker switch to Windsurf", "Select Windsurf."],
        ["Clanker switch to Hermes", "Send prompts to the local Hermes CLI."],
        ["Clanker switch to Antigravity", "Use the VS Code chat."],
        ["Clanker switch to Antigravity desktop", "Use the standalone app."],
        ["Clanker switch to Orchestrator", "Select the local gateway when running."],
        ["Clanker Cogo", "Bind the open Cogo chat. Clanker Relay also works."],
        ["Clanker switch to Discord", "Select Discord without choosing a contact."],
        ["Clanker switch to Notepad", "Dictate into Notepad."],
        ["Clanker switch to Teams", "Select Teams."],
        ["Clanker switch to Chrome", "Select Chrome."],
        ["Clanker switch to browser", "Select an available browser."],
        ["Clanker switch to Edge", "Select Edge."],
        ["Clanker switch to buddy", "Open an approved Discord contact without sending. Replace buddy with their alias."],
        ["Clanker message buddy Are you free?", "Send a message using an approved alias."],
        ["Here is my message. Clanker send to VS Code", "Route the words before the command."],
      ]],
      ["Readback", "Say start or stop. Use Page Down to interrupt speech before speaking.", [
        ["Clanker start readback", "Agent responses"+state("readback")],
        ["Clanker stop readback", "Stop agent speech and leave Discord unchanged."],
        ["Clanker start Discord readback", "Approved Discord contacts"+state("discord")],
        ["Clanker stop Discord readback", "Stop Discord speech."],
        ["Clanker start all readback", "Enable both channels."],
        ["Clanker stop all readback", "Disable both channels."],
      ]],
      ["Replay", playback, [
        ["Clanker give me the short version", "Hear the opening sentences."],
        ["Clanker go back two sentences", "Rewind the reply."],
        ["Clanker skip the code", "Replay without recognized code blocks."],
        ["Clanker continue where you stopped", "Resume the last response."],
      ]],
      ["Questions and notifications", "Calls and messages require an approved Discord contact.", [
        ["Clanker answer question", "Focus the active Codex question."],
        ["Clanker start questions", "Question readback"+state("questions")],
        ["Clanker stop questions", "Turn question readback off."],
        ["Clanker start question focus", "Automatic question focus"+state("focus")],
        ["Clanker stop question focus", "Keep your current focus."],
        ["Clanker busy", "Receive messages instead of calls."],
        ["Clanker call when done", "Enable completion calls."],
        ["Clanker notifications off", "Turn off completion notifications."],
      ]],
      ["Spotify via MCP", "Dictate these requests to a connected agent. They are not local voice commands.", [
        ["What is playing on Spotify?", "Check the local track and playback state."],
        ["Resume Spotify", "Play the current queue and show the equalizer."],
        ["Pause Spotify", "Pause playback and return to the blob."],
        ["Next track on Spotify", "Skip forward."],
        ["Previous track on Spotify", "Go back."],
      ]],
    ];
  };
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
