// Shared attribution semantics for task CI and the milestone review gate.
// Read the whole message: blank lines can prevent Git recognising a trailer block.
// This is attribution metadata, not a cryptographic signature.
export const AGENTS = new Set(["claude", "sol", "gemini"]);

export function agentFromMessage(body) {
  const named = [...body.matchAll(/^Agent:[ \t]*([A-Za-z]+)/gim)].map((m) => m[1].toLowerCase());
  const name = named.at(-1) ?? "";
  return AGENTS.has(name) ? name : "unknown";
}

// A recovery commit must name its actual Agent and every
// original contributing runner. Recovered provenance adds authors; it
// cannot replace the actual committer's attribution or make it valid.
export function authorsFromMessage(body) {
  const authors = new Set([agentFromMessage(body)]);
  for (const line of body.split(/\r?\n/)) {
    if (!/^\s*recovered[\s_-]*from/i.test(line)) continue;
    const match = line.match(/^Recovered-From-Runner:[ \t]*(claude-a|claude-b|claude-c|sol|gemini)[ \t]*$/i);
    if (!match) { authors.add("unknown"); continue; }
    const name = match[1].toLowerCase();
    authors.add(name === "claude-a" || name === "claude-b" || name === "claude-c" ? "claude" : name);
  }
  return authors;
}
