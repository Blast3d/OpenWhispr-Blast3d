  // Follow the camera after orbit fitting. The buttons never move a speaker,
  // change playback, or select a conversation. The fixed list also lets users
  // reach workers behind one another or behind an activity panel.
  const workerInspector = (() => {
    const targets = $('workerTargets'), list = $('workerList'), panel = $('workerDetail');
    const bridge = window.openWhisprVisualizer;
    const point = new THREE.Vector3(), edge = new THREE.Vector3();
    const items = new Map();
    let selected = null, previousFocus, revision = 0, timer, task, lastRender;
    const set = (el, value) => {
      if (el.textContent !== value) el.textContent = value;
    };

    function close(restore = true) {
      ++revision;
      clearTimeout(timer);
      if (!selected) return;
      items.get(selected)?.button.setAttribute('aria-expanded', 'false');
      selected = null;
      task = null;
      panel.hidden = true;
      list.setAttribute('aria-expanded', 'false');
      if (restore) (previousFocus?.isConnected ? previousFocus : list.hidden ? $('visualizerTab') : list).focus();
      previousFocus = null;
    }

    function render() {
      const helper = items.get(selected)?.helper;
      if (!helper) return;
      const dispatch = helper.dispatch;
      const status = task?.status || (dispatch?.active ? 'working'
        : dispatch?.status === 'in_progress' ? 'last seen working' : dispatch?.status);
      const speaking = speakerVisuals.active === helper;
      const phase = speaking ? 'Speaking' : status === 'review' ? 'Awaiting review' : status || 'In orbit';
      lastRender = { dispatch, speaking, active: dispatch?.active, count: items.size };
      const job = /^orchestrator:([a-f\d]{32})$/.exec(selected)?.[1];
      const observation = Date.parse(dispatch?.updatedAt) - Date.parse(dispatch?.startedAt);
      const seconds = task?.elapsed ?? (observation >= 0 ? observation / 1000 : null);
      const count = items.size;
      set($('workerName'), helper.name || 'Worker');
      set($('workerStatus'), [phase[0].toUpperCase() + phase.slice(1), job?.slice(0, 8)].filter(Boolean).join(' · '));
      set($('workerTask'), task?.title || (job ? 'Assignment unavailable' : 'Voice helper'));
      set($('workerModel'), task?.model && task.model !== 'unknown' ? task.model : 'Not reported');
      set($('workerElapsed'), Number.isFinite(seconds) ? Math.floor(seconds / 60) + 'm ' + Math.floor(seconds % 60) + 's' : 'Not reported');
      set($('workerProgress'), task?.progress || status || 'Not reported');
      set($('workerPosition'), ([...items.keys()].indexOf(selected) + 1) + ' of ' + count);
      $('workerNext').disabled = $('workerPrev').disabled = count < 2;
    }

    function refresh() {
      const ticket = ++revision, id = selected;
      clearTimeout(timer);
      const job = /^orchestrator:([a-f\d]{32})$/.exec(id)?.[1];
      if (document.hidden || !job || typeof bridge?.getMissionSummary !== 'function') return;
      async function read() {
        let summary;
        try { summary = await bridge.getMissionSummary(job); } catch { /* Keep the activity fallback. */ }
        if (ticket !== revision) return;
        const provider = items.get(id)?.helper.dispatch?.provider;
        const result = summary?.task;
        task = result?.id === job && (!provider || provider === result.worker) ? result : null;
        render();
        timer = setTimeout(read, 5000);
      }
      void read();
    }

    function inspect(id, opener) {
      const item = items.get(id);
      if (!item) return;
      if (opener) previousFocus = opener;
      items.get(selected)?.button.setAttribute('aria-expanded', 'false');
      selected = id;
      task = null;
      item.button.setAttribute('aria-expanded', 'true');
      list.setAttribute('aria-expanded', 'true');
      panel.hidden = false;
      render();
      if (opener) $('workerClose').focus();
      refresh();
    }

    function step(by) {
      const ids = [...items.keys()];
      inspect(ids[(ids.indexOf(selected) + ids.length + by) % ids.length]);
    }
    list.addEventListener('click', () => selected ? close() : inspect(items.keys().next().value, list));
    $('workerClose').addEventListener('click', () => close());
    $('workerNext').addEventListener('click', () => step(1));
    $('workerPrev').addEventListener('click', () => step(-1));
    $('toggleControls').addEventListener('click', () => close(false));
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('keydown', event => {
      if (event.key === 'Escape' && selected) {
        event.preventDefault();
        close();
      }
    });

    function add(helper) {
      const id = helper.id;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'worker-target';
      button.dataset.name = helper.name;
      button.setAttribute('aria-controls', 'workerDetail');
      button.setAttribute('aria-expanded', 'false');
      button.setAttribute('aria-label', 'Inspect ' + helper.name + ' · worker ' + (helper.index + 1));
      // Keep the click bound to the object under the pointer at press time.
      button.addEventListener('pointerdown', event => button.setPointerCapture(event.pointerId));
      button.addEventListener('click', () => inspect(id, button));
      targets.append(button);
      const item = { button, helper };
      items.set(id, item);
      return item;
    }

    function prune(all) {
      for (const [id, { button, helper }] of items) {
        // A returned dispatch may leave its GPU objects available to another
        // job. Never transfer the inspector, focus, or its data to that job.
        if (all || !helper.root.visible || helper.id !== id) {
          items.delete(id);
          button.remove();
        }
      }
      list.hidden = items.size === 0;
      if (selected && !items.has(selected)) close(panel.contains(document.activeElement));
    }
    speakerVisuals.onReset(() => prune(true));
    function update() {
      if (window.visualizerDashboardMenu?.open) {
        if (selected) close(false);
        return;
      }
      if (!speakerVisuals.helpers.length && !items.size) return;
      prune(false);
      for (const helper of speakerVisuals.helpers) {
        if (!helper.root.visible) continue;
        const item = items.get(helper.id) || add(helper);
        point.copy(helper.root.position).project(camera);
        edge.copy(helper.root.position);
        edge.x += Math.max(helper.root.scale.x, helper.root.scale.y) * 1.3;
        edge.project(camera);
        const size = Math.round(clamp(Math.abs(edge.x - point.x) * innerWidth, 36, Math.max(170, innerHeight * .38)));
        const x = Math.round((point.x + 1) * innerWidth / 2 - size / 2);
        const y = Math.round((1 - point.y) * innerHeight / 2 - size / 2);
        const style = item.button.style, depth = Math.round((1 - point.z) * 100000);
        if (x !== item.x || y !== item.y) {
          style.transform = 'translate3d(' + x + 'px,' + y + 'px,0)';
          item.x = x;
          item.y = y;
        }
        if (size !== item.size) {
          style.width = style.height = size + 'px';
          item.size = size;
        }
        if (depth !== item.depth) {
          style.zIndex = String(depth);
          item.depth = depth;
        }
        if (helper.state.palette !== item.palette) {
          item.palette = helper.state.palette;
          style.setProperty('--worker-color', item.palette.highlight);
        }
      }
      list.hidden = items.size === 0;
      set(list, 'Workers · ' + items.size);
      if (selected) {
        const helper = items.get(selected).helper;
        if (lastRender.dispatch !== helper.dispatch || lastRender.active !== helper.dispatch?.active ||
            lastRender.count !== items.size || (speakerVisuals.active === helper) !== lastRender.speaking) render();
      }
    }
    return { update };
  })();
