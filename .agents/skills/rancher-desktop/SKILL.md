---
name: Rancher Desktop
description: 'TRIGGER when a task on this Mac needs local Docker containers via Rancher Desktop/Lima and that lifecycle (start, use, stop) must be managed on demand. NOT for CI/E2E image baking (the docker-test-image skill) or Kubernetes cluster administration beyond local container use. Hidden — load by exact ID.'
metadata:
  opencode/autoinvoke: false
---

# Rancher Desktop — local Docker on demand, off otherwise

**Core rule:** Rancher Desktop runs ONLY on demand for a task that needs local
containers; never enable autostart (user-confirmed 2026-12-12: autostart OFF
for both Tart and Rancher). Keep `application.autoStart` in
`~/Library/Preferences/rancher-desktop/settings.json` at `false` (it is).

**Measured cost (2026-12-12 evidence, cite as measured):** configured VM
6 GB RAM / 2 CPUs; `com.apple.Virtualization.VirtualMachine` footprint 3375M
in `top`; app + `limactl hostagent` together only ~200 MB RSS. Rule of thumb:
the VM reservation, not app/hostagent RSS, is the cost — start only if needed.

## Check before starting

```sh
pgrep -fl 'Rancher Desktop'
pgrep -fl 'limactl hostagent'   # rancher-desktop instance
docker context show
```

If already running and usable, use it and do NOT stop it afterwards
("stop only what you started").

## Start only if the task genuinely needs local Docker

Verify the app name in `/Applications` (`Rancher Desktop.app`), then:

```sh
open -a "Rancher Desktop"   # CLI alternative verified: rdctl start --wait
docker ps                   # wait until the docker client answers
```

(`rdctl start --help`: `--wait` waits "until the backend has finished
starting" — re-check `rdctl --help` before use.) While working, use the
existing context if already `rancher-desktop`; if you must switch, note the
previous one (`docker context show`) and restore it afterwards
(`docker context use <previous>`).

## Stop (only if this task started it)

```sh
osascript -e 'tell application "Rancher Desktop" to quit'
```

Never kill the VM/XPC process. Verify no app and no `limactl hostagent`
(rancher-desktop) remain. Orphan: hostagent with PPID 1 but no app =
orphaned; launching the app is the fix path, ending the app is the cleanup.

**Scope:** NOT for CI/E2E image baking (the `docker-test-image` skill) and
NOT for Kubernetes cluster administration beyond local container use.
