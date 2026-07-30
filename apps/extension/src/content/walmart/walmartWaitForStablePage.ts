export async function waitForStablePage(idleMs = 600, timeoutMs = 6000): Promise<void> {
  if (document.readyState !== "complete") {
    await new Promise<void>((resolve) => {
      window.addEventListener("load", () => resolve(), { once: true });
      window.setTimeout(resolve, timeoutMs);
    });
  }

  await new Promise<void>((resolve) => {
    let settled = false;
    let idleTimer = window.setTimeout(done, idleMs);
    const timeoutTimer = window.setTimeout(done, timeoutMs);
    const observer = new MutationObserver(() => {
      window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(done, idleMs);
    });

    function done() {
      if (settled) {
        return;
      }
      settled = true;
      window.clearTimeout(idleTimer);
      window.clearTimeout(timeoutTimer);
      observer.disconnect();
      resolve();
    }

    observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true });
  });
}
