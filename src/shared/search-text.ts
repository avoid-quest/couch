/** Text as search compares it: case and accents folded, so "dj ale" finds "DJ Alé". Sources get the text as typed. */
export const fold = (value: string) => value.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
