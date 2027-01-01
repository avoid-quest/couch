const holdDelay = 500;

export function startHold(onHold: () => void, delay = holdDelay) {
  let held = false;
  const timer = setTimeout(() => {
    held = true;
    onHold();
  }, delay);
  return {
    release: () => {
      clearTimeout(timer);
      return !held;
    },
  };
}
