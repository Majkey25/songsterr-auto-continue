(() => {
  "use strict";

  // The page requires trusted input. Retry only until the prompt disappears or the budget expires.
  const retryMs = 50;
  const budgetMs = 12000;

  let attempt = null;
  let pending = 0;
  let active = false;
  let point = null;

  function activeTarget() {
    if (!active || attempt.path !== location.pathname) return null;
    return findContinueTarget() === attempt.target ? attempt.target : null;
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message?.type !== "arm" || sender.id !== chrome.runtime.id) return false;
    point = null;
    const target = activeTarget();
    const valid = target && Number.isFinite(message.x) && Number.isFinite(message.y) &&
      target.contains(document.elementFromPoint(message.x, message.y));
    if (valid) point = { x: message.x, y: message.y };
    respond(Boolean(valid));
    return false;
  });

  // Block stale-coordinate input if the dialog moves or is replaced during the request.
  for (const type of ["pointerdown", "pointerup", "mousedown", "mouseup", "click"]) {
    window.addEventListener(type, (event) => {
      if (!active || !point || Math.abs(event.clientX - point.x) > 1 || Math.abs(event.clientY - point.y) > 1) return;
      const target = activeTarget();
      if (!target || !target.contains(event.target)) {
        event.preventDefault();
        event.stopImmediatePropagation();
      } else if (type === "click") event.preventDefault();
      if (type === "click") point = null;
    }, true);
  }

  function schedule(delay) {
    // A request or queued scan already covers mutations. Keep its retry deadline.
    if (active || pending) return;
    pending = setTimeout(run, delay);
  }

  async function run() {
    pending = 0;
    const target = findContinueTarget(watchPage);
    if (!target) {
      // Nothing to do, and the next prompt starts from a clean slate.
      attempt = null;
      return;
    }
    // A song change can leave the old prompt mounted after the debugger detaches.
    if (!attempt || attempt.target !== target) {
      attempt = { target, path: location.pathname, until: Date.now() + budgetMs };
    }
    if (attempt.path !== location.pathname || Date.now() > attempt.until) return;

    let delay = retryMs;
    active = true;
    try {
      const response = await chrome.runtime.sendMessage("continue");
      if (response?.error) throw new Error(response.error);
      if (typeof response?.ok !== "boolean") throw new Error("Continuation worker unavailable");
      if (response.exhausted) attempt.until = 0;
      if (response.ok && !target.isConnected) delay = 0;
    } catch (error) {
      observer.disconnect();
      attempt = null;
      console.warn("Songsterr Auto Continue:", error.message);
      return;
    } finally {
      active = false;
      point = null;
    }
    schedule(delay);
  }

  const observer = new MutationObserver(() => schedule(0));
  let watchingDialog;

  function watchPage(hasDialog) {
    if (watchingDialog === hasDialog) return;
    watchingDialog = hasDialog;
    // Until a dialog exists, only insertion or a new dialog role can create one.
    observer.observe(document, {
      childList: true,
      subtree: true,
      characterData: hasDialog,
      attributes: true,
      attributeFilter: hasDialog
        ? ["class", "style", "hidden", "inert", "aria-hidden", "aria-disabled", "disabled", "href", "open", "role", "aria-modal", "type"]
        : ["role", "aria-modal"],
    });
  }

  schedule(0);
})();
