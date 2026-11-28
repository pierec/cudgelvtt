/** Who may open a chamber on this server, as the landing page declares it ([CONF-8]). */
export type CreationMode = "free" | "danake";

export function creationMode(declared: string | undefined): CreationMode {
  return declared === "danake" ? "danake" : "free";
}

export const GENERIC_CREATE_FAILURE = "Could not create the chamber. Try again.";

const CREATE_FAILURES: Record<string, string> = {
  chamber_limit: "This server holds no more chambers.",
  invalid_danake: "The ferryman does not take that coin.",
};

export function createFailure(code: string | undefined): string {
  return (code && CREATE_FAILURES[code]) ?? GENERIC_CREATE_FAILURE;
}

/** The body of `POST /chambers`: a danake only where the mode asks for one. */
export function creationRequest(name: string, mode: CreationMode, danake: string): { name: string; danake?: string } {
  return mode === "free" ? { name } : { name, danake };
}
