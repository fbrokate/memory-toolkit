export interface VerifyError {
  /** Root-relative path. */
  file: string;
  line?: number;
  category: string;
  message: string;
  /** The dangling target, for reference errors. */
  ref?: string;
}

export interface VerifyResult {
  errors: VerifyError[];
  warnings: VerifyError[];
}

/** `file:line: [category] message`, which editors and terminals can navigate. */
export function renderError(e: VerifyError): string {
  return `${e.file}${e.line === undefined ? "" : `:${e.line}`}: [${e.category}] ${e.message}`;
}
