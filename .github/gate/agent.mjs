// Shared attribution semantics for task CI and the milestone review gate.
// Read the whole message: blank lines can prevent Git recognising a trailer block.
// This is attribution metadata, not a cryptographic signature.
export const AGENTS = new Set(["claude", "sol", "gemini"]);

export function agentFromMessage(body) {
  const named = [...body.matchAll(/^Agent:[ \t]*([A-Za-z]+)/gim)].map((m) => m[1].toLowerCase());
  const name = named.at(-1) ?? "";
  return AGENTS.has(name) ? name : "unknown";
}

// A recovering runner must name both itself (Agent/Runner) and every
// original contributing runner. Recovered provenance adds authors; it
// cannot replace the actual committer's attribution or make it valid.
export function authorsFromMessage(body) {
  const authors = new Set([agentFromMessage(body)]);
  for (const match of body.matchAll(/^Recovered-From-Runner:[ \t]*([^\r\n]*)/gim)) {
    const name = match[1].trim().toLowerCase();
    authors.add(name === "claude-a" || name === "claude-b" ? "claude"
      : name === "sol" || name === "gemini" ? name : "unknown");
  }
  return authors;
}
