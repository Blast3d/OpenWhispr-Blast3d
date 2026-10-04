// One read-only observation is shared by the monitor and renderer admission.
// Stopping also releases a hung check; late answers cannot revive the lease.
function createCallGuard({
  verify,
  token,
  signal,
  onLost,
  onObservation = () => {},
  intervalMs = 750,
  timeoutMs = 5000,
}) {
  const lifetime = new AbortController();
  let pending = null;
  let timer = null;
  const stop = () => {
    clearTimeout(timer);
    timer = null;
    signal.removeEventListener("abort", stop);
    lifetime.abort();
  };
  signal.addEventListener("abort", stop, { once: true });
  if (signal.aborted) stop();
  const check = (phase = "monitor") => {
    if (lifetime.signal.aborted) return Promise.resolve(false);
    if (pending) return pending;
    pending = new Promise((resolve) => {
      let settled = false;
      let timeout;
      const finish = (state) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        lifetime.signal.removeEventListener("abort", cancelled);
        if (lifetime.signal.aborted) return resolve(false);
        const valid =
          !!token &&
          state?.status === "answered" &&
          state?.token === token &&
          state?.uncertain !== true;
        let reason = state?.reason || "answer_not_verified";
        if (state?.uncertain === true) reason = "observation_uncertain";
        if (state?.token && state.token !== token) reason = "connection_changed";
        if (!token || (!state?.token && state?.status === "answered"))
          reason = "connection_unverified";
        try {
          onObservation(phase, {
            status: valid ? "answered" : "unavailable",
            reason: valid ? "remote_participant_verified" : reason,
          });
        } catch {
          stop();
          onLost("observation_record_failed");
          return resolve(false);
        }
        if (!valid) {
          stop();
          onLost(reason);
        }
        resolve(valid);
      };
      const cancelled = () => finish(null);
      lifetime.signal.addEventListener("abort", cancelled, { once: true });
      timeout = setTimeout(() => finish({ reason: "call_check_timeout" }), timeoutMs);
      Promise.resolve()
        .then(() => {
          if (lifetime.signal.aborted) return null;
          return verify();
        })
        .then(finish, () => finish({ reason: "call_check_failed" }));
    }).finally(() => {
      pending = null;
    });
    return pending;
  };
  const schedule = () => {
    if (lifetime.signal.aborted || timer !== null) return;
    timer = setTimeout(async () => {
      timer = null;
      if (await check()) schedule();
    }, intervalMs);
  };
  return { check, start: schedule, stop };
}

module.exports = { createCallGuard };
