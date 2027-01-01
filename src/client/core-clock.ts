let offset = 0;
export const setCoreTime = (now: number) => {
  offset = now - Date.now();
};
export const coreNow = () => Date.now() + offset;
