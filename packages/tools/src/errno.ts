/** A Node system error's code (ENOENT, EPERM, EXDEV, ...), or undefined for any other value. */
export const errnoCode = (error: unknown): string | undefined =>
  error instanceof Error && "code" in error && typeof error.code === "string"
    ? error.code
    : undefined
