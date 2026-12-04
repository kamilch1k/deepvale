const POLL_MS = 50;

// Polls after a short delay first, so a condition is never read before the next frame has run.
export function waitFor(condition, onPoll, timeoutMs = Infinity) {
  const start = performance.now();
  return new Promise((resolve) => {
    const poll = () => {
      onPoll?.();
      if (condition() || performance.now() - start > timeoutMs) resolve();
      else setTimeout(poll, POLL_MS);
    };
    setTimeout(poll, POLL_MS);
  });
}
