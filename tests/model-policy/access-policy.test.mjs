import { test } from "node:test"
import assert from "node:assert/strict"
import { resolveAccessRules, accessDecision, createAccessRuntime, globMatch } from "../../.agents/plugins/model-policy/access.mjs"
import { readBundledConfig, resolveModelConfig } from "../../.agents/plugins/model-policy/policy.mjs"

const row = (id, name = id, modelID = id, providerID = "fixture") => ({ id, name, modelID, providerID, enabled: true })
const denyContributor = { effect: "deny", pattern: "*contributor*" }
const native = row("good-id", "Contributor Free")
const alias = row("short-350k", "Friendly name", native.id)
const allowed = row("allowed")
const makeEditor = models => ({
  list: () => models,
  update: (p, id, update) => update(models.find(m => m.providerID === p && m.id === id)),
  provider: { list: () => [{ providerID: "fixture", models: new Map(models.map(m => [m.id, m])) }] },
})

test("ordered rules use whole string glob grammar, literal punctuation, case insensitive", () => {
  for (const [pattern, input, result] of [["*Contributor*", "ABC contributor free", true],
    ["fixture/?ood-id", "fixture/good-id", true], ["good.id", "good-id", false],
    ["*a*a*a*b", "aaaaaaaaa", false], ["[x]", "[x]", true], ["go", "good", false]])
    assert.equal(globMatch(pattern, input), result)
  assert.equal(accessDecision([denyContributor], native), false)
  assert.equal(accessDecision([{ effect:"deny", pattern:"fixture/good-id"}], native), false)
  assert.equal(accessDecision([{ effect:"deny", pattern:"other/*"}], native), true)
  assert.equal(accessDecision([denyContributor, { effect:"allow", pattern:"*contributor*" }], native), true)
  assert.equal(accessDecision([{ effect:"allow", pattern:"*contributor*" }, denyContributor], native), false)
})

test("explicit project exception does not apply to other projects or unknown scope", () => {
  const rules = [denyContributor, { effect:"allow", pattern:"*contributor*", projectID:"project-A" }]
  assert.equal(accessDecision(rules, native, "project-A"), true)
  assert.equal(accessDecision(rules, native, "project-B"), false)
  assert.equal(accessDecision(rules, native), false)
  assert.equal(accessDecision(rules, native, "project-a"), false)
})

test("native display name retained across renames and aliases; alias allow cannot override denied source", () => {
  const a = createAccessRuntime([denyContributor, {effect:"allow",pattern:"short-350k"}], "project-A", true)
  a.capture(makeEditor([native]).provider)
  const rows = [row("good-id", "Cleaned"), { ...alias }, {...allowed}, row("chain","Chain",alias.id), row("orphan","Orphan","missing")]
  a.filter(makeEditor(rows))
  assert.deepEqual(rows.map(m => m.enabled), [false,false,true,false,false])
})

test("disabled access is the default, validation rejects malformed rules including Ask", () => {
  assert.equal(resolveModelConfig(readBundledConfig()).modules.access,false)
  for (const rules of [null, {}, [{effect:"ask",pattern:"*"}], [{effect:"deny",pattern:""}],
    [{effect:"deny",pattern:"*",projectID:""}], [{effect:"deny",pattern:"*",projectID:3}],
    [{effect:"deny",pattern:"*",extra:true}]])
    assert.throws(() => resolveAccessRules(rules))
  assert.throws(() => resolveModelConfig(readBundledConfig(),{modules:{access:"yes"}}))
  assert.equal(resolveModelConfig(readBundledConfig(),{modules:{access:true},accessRules:[denyContributor]}).accessRules[0].effect,"deny")
})

test("actual hook contract: selected and final model checks for every kind, late overlays, HTTP veto and project scope", async () => {
  let projectID = "project-B", fail = false, listed = [native, alias, allowed]
  const runtime = createAccessRuntime([denyContributor,{effect:"allow",pattern:"*contributor*",projectID:"project-A"}],"project-A")
  runtime.filter(makeEditor(listed.map(r => ({...r}))))
  const hooks = new Map()
  await runtime.install({
    model:{list:async () => ({location:{directory:"/fixture"},data:listed})},
    session:{get:async () => {if(fail) throw Error("offline");return {projectID,location:{directory:"/fixture"}}},
      hook:async(name, callback)=>hooks.set(name,callback)},
  })
  for (const kind of ["primary","title","compaction","generate"]) {
    const event = {sessionID:"fixture",kind,model:{providerID:"fixture",id:alias.id}}
    for (const hook of ["experimental.model.resolve","model.request"]) await assert.rejects(hooks.get(hook)(event),/Model denied/)
    await hooks.get("http.request")(event)
    assert.equal(event.response.status,403)
    const okay = {...event,model:{providerID:"fixture",id:"allowed"},response:undefined}
    await hooks.get("model.request")(okay); await hooks.get("http.request")(okay)
    assert.equal(okay.response,undefined)
  }
  projectID = "project-A"
  await hooks.get("model.request")({sessionID:"fixture",kind:"primary",model:{providerID:"fixture",id:alias.id}})
  fail = true
  await assert.rejects(hooks.get("model.request")({sessionID:"fixture",kind:"primary",model:{providerID:"fixture",id:alias.id}}),/Model denied/)
  fail = false
  listed = [row("allowed", "Contributor hidden rename"),native,alias]
  projectID = "project-B"
  await assert.rejects(hooks.get("model.request")({sessionID:"fixture",kind:"primary",model:{providerID:"fixture",id:"allowed"}}),/Model denied/)
})

test("access rules do not change enabled/disabled states without the module", () => {
  const config = resolveModelConfig(readBundledConfig(),{
    modules:{allowlist:false,aliases:false},accessRules:[denyContributor]
  })
  assert.equal(config.modules.access,false)
  assert.equal(config.accessRules[0].effect,"deny")
})
