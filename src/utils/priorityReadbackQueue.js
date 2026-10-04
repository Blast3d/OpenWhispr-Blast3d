// The short call conversation can borrow playback without discarding ordinary replies.
export function createPriorityReadbackQueue({
  run,
  complete = () => {},
  interrupt = () => {},
  isCancelled = () => false,
  onActivity = () => {},
}) {
  const pending = [];
  let active = null;
  let held = false;
  let draining = false;
  const notify = () =>
    onActivity({
      waiting: !!active || pending.some((item) => item.priority || !held),
    });
  const insertPriority = (item) => {
    const index = pending.findIndex((entry) => !entry.priority);
    pending.splice(index < 0 ? pending.length : index, 0, item);
  };
  async function drain() {
    if (draining) return;
    draining = true;
    try {
      while (pending.length) {
        const index = pending.findIndex((item) => item.priority || !held);
        if (index < 0) break;
        const item = pending.splice(index, 1)[0];
        const attempt = { preempted: false, interruption: null };
        active = { item, attempt };
        notify();
        let status;
        try {
          status = await run(item, attempt);
        } catch {
          status = "error";
        }
        // A late stop IPC must finish before the greeting begins.
        if (attempt.interruption) await attempt.interruption;
        active = null;
        if (attempt.preempted && status === "deferred" && !isCancelled(item)) {
          const priorityEnd = pending.findIndex((entry) => !entry.priority);
          pending.splice(priorityEnd < 0 ? pending.length : priorityEnd, 0, item);
        } else {
          complete(item, status === "deferred" ? "skipped" : status || "skipped");
        }
        notify();
      }
    } finally {
      draining = false;
      notify();
    }
  }
  return {
    push(item) {
      if (item.priority) {
        insertPriority(item);
        if (active && !active.item.priority && !active.attempt.preempted) {
          active.attempt.preempted = true;
          active.attempt.interruption = Promise.resolve(interrupt(active.item)).catch(() => {});
        }
      } else pending.push(item);
      notify();
      void drain();
    },
    setHeld(value) {
      held = value === true;
      notify();
      void drain();
    },
  };
}
