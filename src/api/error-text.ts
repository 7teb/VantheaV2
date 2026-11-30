export const error_text = (error: unknown) => (error instanceof Error ? error.message : String(error));
