// Access rules are independent of provider visibility and alias generation.
// No project-local file is read. An exception is for an exact OpenCode project
// ID, not a path substring, session title or working directory alias.
const object = value => value !== null && typeof value === "object" && !Array.isArray(value)

export function resolveAccessRules(raw) {
  if (!Array.isArray(raw)) throw new Error("accessRules must be an array")
  return raw.map(rule => {
    if (!object(rule) || Object.keys(rule).some(k => !["effect", "pattern", "projectID"].includes(k)) ||
        !["allow", "deny"].includes(rule.effect) ||
        typeof rule.pattern !== "string" || !rule.pattern.trim() ||
        (Object.hasOwn(rule, "projectID") && (typeof rule.projectID !== "string" ||
          !rule.projectID.trim() || rule.projectID.trim() !== rule.projectID)))
      throw new Error("invalid access rule (effect, pattern, optional exact projectID)")
    return { ...rule }
  })
}

// No regular expressions from configuration. glob '*' means any sequence,
// '?' means one character; the match covers the entire string. A dynamic-programming
// match avoids regex backtracking.
export function globMatch(pattern, value) {
  const p = Array.from(pattern.toLowerCase()), v = Array.from(value.toLowerCase())
  let prev = new Uint8Array(v.length + 1)
  prev[0] = 1
  for (const token of p) {
    const next = new Uint8Array(v.length + 1)
    if (token === "*") {
      next[0] = prev[0]
      for (let i = 1; i <= v.length; i++) next[i] = prev[i] || next[i - 1]
    } else {
      for (let i = 1; i <= v.length; i++)
        next[i] = prev[i - 1] && (token === "?" || token === v[i - 1])
    }
    prev = next
  }
  return Boolean(prev[v.length])
}

const key = (providerID, id) => JSON.stringify([providerID, id])

export function accessDecision(rules, model, projectID, originalName) {
  const values = [model.id, model.modelID, model.name, originalName]
    .filter(v => typeof v === "string" && v.length)
    .flatMap(v => [v, `${model.providerID}/${v}`])
  let allow = true
  for (const rule of rules) {
    if (rule.projectID !== undefined && rule.projectID !== projectID) continue
    if (values.some(v => globMatch(rule.pattern, v))) allow = rule.effect === "allow"
  }
  return allow
}

export function createAccessRuntime(rules = [], projectID, aliases = false, directory) {
  let source = new Map(), current = new Map()
  const capture = editor => {
    source = new Map()
    for (const record of editor?.list() ?? []) {
      const providerID = record.provider?.id ?? record.providerID
      for (const m of record.models?.values() ?? []) source.set(key(providerID, m.id), { ...m, providerID })
    }
  }
  const permits = (row, scope = projectID, rows = current) => {
    const seen = new Set()
    let model = row
    while (model) {
      const identity = key(model.providerID, model.id)
      if (seen.has(identity)) return false
      seen.add(identity)
      if (!accessDecision(rules, model, scope, source.get(identity)?.name)) return false
      if (model.id === model.modelID) return true
      if (typeof model.modelID !== "string" || !model.modelID) return false
      const target = key(model.providerID, model.modelID)
      model = rows.get(target) ?? source.get(target)
    }
    return false // Unknown alias target: cannot establish permission.
  }
  return {
    capture, permits,
    filter(editor) {
      if ((!aliases || !source.size) && editor.provider) capture(editor.provider)
      current = new Map(editor.list().map(m => [key(m.providerID, m.id), { ...m }]))
      for (const row of current.values())
        if ((!projectID && rules.some(r => r.projectID !== undefined)) || !permits(row)) editor.update(row.providerID, row.id, draft => { draft.enabled = false })
    },
    async install(ctx) {
      // Scope exceptions by the actual session's project, not plugin location.
      const permittedRequest = async event => {
        let scope, location
        try {
          const result = await ctx.session.get({ sessionID: event.sessionID })
          const session = result.data ?? result
          scope = session.projectID
          location = session.location
          if (typeof scope !== "string" || !scope || typeof location?.directory !== "string" ||
              !location.directory || (directory && directory !== location.directory)) return false
        } catch { return false }
        // Observe registry overlays after our transform. The catalog snapshot
        // retains hidden/removed native targets, including original names.
        let rows
        try {
          const values = await ctx.model.list({ location: { directory: location.directory } })
          if (values.location?.directory !== location.directory) return false
          const listed = values.data
          if (!Array.isArray(listed)) return false
          rows = new Map(current)
          for (const m of listed) rows.set(key(m.providerID, m.id), m)
        } catch { return false }
        const row = rows.get(key(event.model.providerID, event.model.id))
        return Boolean(row && permits(row, scope, rows))
      }
      const guard = async event => {
        if (!await permittedRequest(event))
          throw new Error("Model denied by model-policy")
      }
      await ctx.session.hook("experimental.model.resolve", guard)
      await ctx.session.hook("model.request", guard)
      // HTTP native transport explicitly supports a synthetic response, so
      // avoid throwing a hook defect or forwarding to a different endpoint.
      // Covers all session request kinds; not raw provider calls or WebSocket.
      await ctx.session.hook("http.request", async event => {
        if (!await permittedRequest(event))
          event.response = new Response(JSON.stringify({ error: {
            message: "Model denied by model-policy", type: "model_policy_denied"
          } }), { status: 403, headers: { "content-type": "application/json" } })
      })
    },
  }
}
