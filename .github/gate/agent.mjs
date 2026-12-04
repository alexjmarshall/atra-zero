// Shared attribution semantics for task CI and the milestone review gate.
// Read the whole message: blank lines can prevent Git recognising a trailer block.
// This is attribution metadata, not a cryptographic signature.
export const AGENTS = new Set(["claude", "sol", "gemini"]);

export function agentFromMessage(body) {
  const named = [...body.matchAll(/^Agent:[ \t]*([A-Za-z]+)/gim)].map((m) => m[1].toLowerCase());
  const name = named.at(-1) ?? "";
  return AGENTS.has(name) ? name : "unknown";
}
