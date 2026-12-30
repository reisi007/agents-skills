# Model policy plugin — setup and verification detail

The [operational README](../../../plugins/model-policy/README.md) is the
single source for installation, external config, module behavior, migration,
selection, verification and the complete alias/policy semantics. One
directory `.agents/plugins/model-policy/` contains five files (index.ts, access.mjs,
policy.mjs, config.json, README.md), and one ID. Native family selection
precedes allowlist visibility; the alias module owns all generated aliases.
The final model policy hook creates no alias. This ordering avoids duplicate
rows and preserves the curated OpenAI aliases while hiding original models.

Keep the machine/user JSON outside the plugin. Use the absolute environment
path or optional XDG/home config, with a positive integer token cap.
Derive suffixes from the cap, and migrate root/agent reference strings
explicitly after changing the cap. Invalid config denies all models with no aliases.
See README for the three module switches, central access rules and full replacement
semantics of external `policies`; no project config discovery or network
policy lookup. The one quota-evidence fetch only occurs when aliases run.

For changing family rules, use the anchored named numeric `version` pattern,
not release dates. The shared Go rules use unsuffixed alias/name stems and
`sharedContextCap: true` so they follow one cap. Leave the fixed OpenAI
272000 context/input caps separate; no manually defined generated alias may
reappear in the late global model overlay. Tests exercise actual setup hooks
using synthetic editors, and live picker verification follows restart.
