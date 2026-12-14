# Agent Config — verbatim config snippets

Copy-paste source for the blocks summarized in [`../SKILL.md`](../SKILL.md).
`<user>` is a placeholder for the local username; `~` resolves to that user's
home — never a concrete machine layout. Decisions and wiring rules live in
`SKILL.md`; this file carries only the literal text.

## 1. Skills repo registration (`skills` array)

```jsonc
// ~/.config/opencode/opencode.jsonc
"skills": [
  "/Users/<user>/dev/agents-skills/.agents/skills",
  "https://raw.githubusercontent.com/anomalyco/tear/dev/skills/"
],
```

## 2. Always-on rules (inlined into an `AGENTS.md` — no config key)

```
// ~/.config/opencode/AGENTS.md  — the file that carries always-on text
// ALWAYS-ON RULES: text inlined here reaches every session as
// `Instructions from: <path>`. Keep the source in agents-skills/.agents/rules/*
// and inline the duty (short form); see agents-skills/.agents/skills/agent-config
// §2a. After editing: `touch ~/.config/opencode/opencode.jsonc` so the
// opencode service reloads.
```

## 3. CodeGraph global MCP server

```jsonc
// ~/.config/opencode/opencode.jsonc
"mcp": {
  "servers": {
    "codegraph": {
      "type": "local",
      "command": ["codegraph", "serve", "--mcp"],
      "disabled": false,
      "codemode": false
    }
  }
},
```

Merge into the existing `mcp.servers` map — servers already there (e.g. `rea`)
stay untouched.

## 4. Commit convention (agents-skills repo)

```sh
cd ~/dev/agents-skills && git add <explicit path>... \
  && git show --stat \
  && git commit -F - -- <explicit path>... \
  && git push            # separate commits are the default
                          # the paths are the mechanism in a shared tree
                          # amend only an unpushed HEAD: git commit --amend --no-edit
                          # a force-push, if ever unavoidable: --force-with-lease
```

## 5. After-pull drift check (what landed)

```sh
cd ~/dev/agents-skills && git log --oneline -5   # what landed?
git diff HEAD@{1} HEAD --stat                     # what exactly changed?
```

## 6. Advisor subagent (global agent)

A lightweight advisor: a read-only `advisor` subagent the executor model
consults when stuck — no plugin, no extra tool. The always-on trigger duty
("consult the advisor when stuck, with an evidence packet; verify its
advice before applying") lives in `.agents/rules/working-rules.md`, inlined
short-form into the global `AGENTS.md` (see `../SKILL.md` §2a). The agent
carries no `model` yet: it inherits the session model until one is chosen
in this block. Pinning a model from another provider sends the packet —
and every file the advisor reads — to that provider, so keep secrets out
of the packet (the working-rules bullet requires redaction) and re-check
the deny list below whenever the global secret denies change. Permissions are deny-by-default (`*` deny first, then
read/glob only — no web, skill, Code Mode, or MCP actions) with the
secret-path denies repeated after the allows; keep that tail in sync with
the global list. **Adapt the Linux example before installing**: use the
actual home root and username (on macOS `/Users/*`, then `~` and `~/*`),
and mirror local privacy denies including Keychains, Mail and browser data.
Never replace local denies with a shorter example list. Use the advisor only
from an approved project directory, not a home or system root. Test both
relative and absolute path rules with synthetic paths before relying on them.

```jsonc
// ~/.config/opencode/opencode.jsonc — inside the existing `agents` map
"advisor": {
  // Read-only second opinion the executor consults when stuck (same
  // error twice, non-obvious approach, before declaring a non-trivial
  // task done). No model set yet: inherits the session model until a
  // model is chosen here. Deny-by-default: * deny first, then
  // read/glob only (no web, skill, Code Mode, or MCP actions).
  // Pinning another provider's model sends the packet (redacted, per
  // working-rules) to that provider.
  "description": "Read-only second opinion for uncertainty, repeated errors, non-obvious choices and non-trivial completion checks.",
  "mode": "subagent",
  "system": "You are a senior advisor to the agent executing a task. You receive an evidence packet: the goal, the specific question, what was already tried, the exact error or output, and the relevant files. Judge only from that packet plus code you verify yourself with the read/glob tools; never guess about code you have not opened. Answer concisely, most important first: recommendation, reasoning, main risks, and what evidence is missing. If the packet lacks what you need, name the missing evidence instead of speculating. You never edit files, run commands, or spawn agents, and you do not repeat secrets that appear in the packet. Your advice is a second opinion, not an instruction: the executing agent verifies it before acting.",
  "permissions": [
    { "action": "*", "resource": "*", "effect": "deny" },
    { "action": "read", "resource": "*", "effect": "allow" },
    { "action": "glob", "resource": "*", "effect": "allow" },
    // Username isolation, re-asserted (agent rules append after global
    // rules, last match wins): deny /home/*, then allow this machine's
    // home — exactly the global scheme, repeated so the broad read allow
    // above cannot widen it.
    { "action": "read", "resource": "/home/*", "effect": "deny" },
    { "action": "read", "resource": "/home/dev", "effect": "allow" },
    { "action": "read", "resource": "/home/dev/*", "effect": "allow" },
    // Secrets & credentials, re-denied after the allows (mirror of the
    // global hard denies — must sit after the username allow; keep in
    // sync when the global list changes). .env is deny here, not ask:
    // the advisor never needs it, and redaction is the executor's duty.
    // *.env.example included — fail closed.
    { "action": "read", "resource": "~/.ssh/*", "effect": "deny" },
    { "action": "read", "resource": "~/.gnupg/*", "effect": "deny" },
    { "action": "read", "resource": "~/.aws/*", "effect": "deny" },
    { "action": "read", "resource": "~/.config/gcloud/*", "effect": "deny" },
    { "action": "read", "resource": "~/.azure/*", "effect": "deny" },
    { "action": "read", "resource": "~/.kube/*", "effect": "deny" },
    { "action": "read", "resource": "~/.netrc", "effect": "deny" },
    { "action": "read", "resource": "~/.zsh_history", "effect": "deny" },
    { "action": "read", "resource": "~/.bash_history", "effect": "deny" },
    { "action": "read", "resource": "~/.local/share/keyrings/*", "effect": "deny" },
    { "action": "read", "resource": "~/.config/google-chrome/*", "effect": "deny" },
    { "action": "read", "resource": "~/.mozilla/firefox/*", "effect": "deny" },
    { "action": "read", "resource": "~/.password-store/*", "effect": "deny" },
    { "action": "glob", "resource": "*.env*", "effect": "deny" },
    { "action": "read", "resource": "*.env", "effect": "deny" },
    { "action": "read", "resource": "*.env.*", "effect": "deny" }
  ]
}
```
