# macOS VM UI Testing — observations and failure modes

These are measurements from a proven Tart run, not guarantees about other Tart
versions, VM images, or apps. Re-check the installed environment before relying
on them.

## Observed environment

- A proven end-to-end run on this host used the Cirrus Labs Tahoe base image, with guest
  macOS 26.6.2.
- The headless guest exposed a virtual 1024×768 display; the Dock still ran.
- The Cirrus image had Accessibility and Screen Recording already authorized
  for the tested helper. `AXIsProcessTrusted()` reported the former; the
  `screencapture -x` PNG-signature check was a heuristic for the latter.
- `tart 2.43.0 run` accepted `--no-graphics`; it had no `--cpu`, `--memory`, or
  `--display` options.
- An app registered as `LSUIElement` still exposed an `AXWindow` in the AX tree.
- Resource cost (measured 2026-12-12): a Tart VM found orphaned to PID 1 after
  23.7 h (4 CPU / 8192 MB configured) held a `top` footprint
  of 8165M for `com.apple.Virtualization.VirtualMachine` (~1.5 GB RSS in `ps`,
  ~10 GB compressed in `top`); stopping it dropped compressor pages
  771768 → 516534 (~4 GB) within seconds. Rancher Desktop's Lima VM for
  comparison (configured 6 GB, `autoStart: false`, manually started) measured
  a 3375M footprint. Rule of thumb: a running VM costs roughly its configured
  RAM; check `tart list` and `top -o mem` before starting another.

## Failure modes and cautions

- GHCR image cloning was observed to stall around 47% and enter timeout retries.
  Stopping with SIGTERM and restarting `tart clone --concurrency 1` succeeded in
  the observed run. Partial downloads in Tart's temporary area were discarded;
  allow disk space and time for a fresh transfer.
- An SSH-session TCC bypass dialog can overlay the guest screenshot. Do not
  dismiss it by automation and do not grant broad `sshd` Accessibility or Screen
  Recording access. If needed, use one visible boot to authorize the intended
  helper/test process in System Settings, then return to headless operation.
- NAT is not network isolation: the guest can reach the host through its
  gateway. The isolation guarantee here is that UI operations target the guest,
  not host windows, focus, mouse, or keyboard.
- App names containing spaces must be consistently quoted in local and remote
  commands. Use a fixed rsync staging path and an exact app-name allow-list;
  do not accept arbitrary guest destinations.
- SSH success, a passing permission heuristic, or a nonempty AX JSON document
  does not prove the target UI is usable. Assert the bundle ID, expected
  accessibility roles/elements, visible window, actions, and actual screenshot.

## Operational snippets

These are adaptable command patterns, not guarantees. Substitute the resolved
values from `SKILL.md`; keep UI interaction and app launch inside the guest.

### Safe deploy

Use an exact app-name allow-list and a fixed staging directory. The generic
example requires replacing the two sample bundle names with the expected names:

```sh
APP_NAME=$(basename "$APP_PATH")
case "$APP_NAME" in 'Example.app'|'Example QA.app') ;; *) exit 2 ;; esac
ssh -i "$SSH_KEY" "$VM_USER@$VM_IP" \
  'mkdir -p "$HOME/VMTestStaging/App" "$HOME/Applications"'
rsync -a --delete -- "$APP_PATH/" \
  "$VM_USER@$VM_IP:/Users/$VM_USER/VMTestStaging/App/"
ssh -i "$SSH_KEY" "$VM_USER@$VM_IP" \
  "test ! -e '/Users/$VM_USER/Applications/$APP_NAME' && mv -- '/Users/$VM_USER/VMTestStaging/App' '/Users/$VM_USER/Applications/$APP_NAME'"
```

For redeploy, verify and remove only the prior test bundle in the disposable
guest. The allow-list makes the quoted remote rename predictable; quote names
with spaces consistently. Do not accept a caller-supplied remote path.

### Semantic AX validation

Save `"$HOME/bin/ax-helper" tree --bundle-id "$BUNDLE_ID"` output from the guest as
`$AX_JSON`, then validate JSON structure rather than grepping serialized text:

```sh
python3 - "$BUNDLE_ID" "$AX_JSON" <<'PY'
import json
import sys

expected_bundle, path = sys.argv[1:]
with open(path, encoding="utf-8") as source:
    result = json.load(source)
assert result.get("bundleID") == expected_bundle, "wrong bundle ID"
root = result.get("tree")
assert isinstance(root, dict), "missing AX root"
def walk(node):
    yield node
    for child in node.get("children", []):
        yield from walk(child)
assert any(node.get("role") == "AXWindow" for node in walk(root)), "no AXWindow"
assert root.get("children") or root.get("role") == "AXWindow", "empty AX tree"
PY
```

Also check helper action JSON (`success`), screenshot size on the host, and
inspect the copied screenshot. Capture in the guest with
`"$HOME/bin/ax-helper" screenshot --out /tmp/ui.png`, then copy with `scp`; do not use host
`screencapture` or open the app on the host.
