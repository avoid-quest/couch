export const isMissing = (error: unknown) =>
  error instanceof Error && "code" in error && error.code === "ENOENT";
