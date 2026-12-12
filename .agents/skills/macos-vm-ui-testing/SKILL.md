---
name: macOS VM UI Testing
description: 'TRIGGER when a macOS desktop app must be launched, inspected, controlled, or tested through screenshots/Accessibility WITHOUT touching host windows or focus, or when an existing Tart VM setup for this purpose must be configured or debugged. Hidden — load by exact ID.'
metadata:
  opencode/autoinvoke: false
---

# macOS VM UI Testing — isolated guest, untouched host

Run the app and every UI operation inside a disposable macOS Tart VM. The host
may build, transfer, issue SSH commands, and inspect copied evidence; never
launch the target app, activate a host window, or use host mouse/keyboard
automation. Headless UI isolation is not network isolation: NAT reaches the host.

The workflow was proven end-to-end on this host; that is evidence, not an
app-specific setup requirement.

## Resolve these values first

| Value | Resolve before running |
|---|---|
| `$VM` | Unique disposable Tart VM name, purpose-based (e.g. `macos-ui-test`), not named after a project — this host's Tart VMs serve several apps. |
| `$IMAGE` / `$DIGEST` | Trusted macOS VM OCI image and its immutable SHA-256 digest; use `…@sha256:$DIGEST`, never `:latest`. |
| `$APP_PATH` | Absolute host path to the built `.app` bundle. |
| `$BUNDLE_ID` | Exact bundle identifier from `defaults read "$APP_PATH/Contents/Info" CFBundleIdentifier`; verify it is the intended app. |
| `$BUILD_CMD` | Explicit project build command that produces `$APP_PATH`; resolve from that project's instructions. |
| `$SSH_KEY` | Host path to a dedicated SSH private key for this guest (public key is `$SSH_KEY.pub`). Never copy the private key into the VM. |
| `$VM_USER` | Guest account with SSH access and permission to install/launch the test app. |

Use the target project's build and UI assertions; keep live credentials out of
this general skill.

## 1. Host prerequisites

Use an Apple Silicon (`arm64`) Mac with at least 50 GB free. Install Tart and
check the installed CLI; do not assume options:

```sh
uname -m
df -h .
brew install cirruslabs/cli/tart
tart --version
tart run --help
```

## 2. Clone and headlessly boot the VM

Resolve and record the image digest first; clone the immutable reference:

```sh
tart clone "$IMAGE" "$VM"
```

If GHCR is flaky, retry with `tart clone --concurrency 1 "$IMAGE" "$VM"` (check
`tart clone --help`). Boot headless. Tart 2.43 `run` has no CPU, memory, or
display sizing flags; do not pass guessed options:

```sh
mkdir -p "$HOME/Library/Logs"
tart run --no-graphics "$VM" >"$HOME/Library/Logs/$VM.log" 2>&1 &
tart list
tart ip "$VM"                    # wait until an address is available
```

On-demand lifecycle, owned by this run: start only for the test, stop as the
last step, and verify stopped (`tart list`; no `tart run` PID left). Put a
`trap 'tart stop "$VM"' EXIT` in the driving script — a bare `&` boot is
orphaned to PID 1 when the session ends and keeps its full configured RAM
(measured 2026-12-12: ~8 GB footprint for an 8 GB VM, plus compression
pressure; see `references/notes.md`). Reuse an already-running VM only if
this task started it; check `tart list` before every start.

## 3. Bootstrap SSH

Use documented guest credentials. If the one-time default is `admin/admin`, use
`expect` or `sshpass` for first login, then install the public key (never reuse that password):

```sh
ssh-keygen -t ed25519 -f "$SSH_KEY" -N ""   # only if this dedicated key is absent
VM_IP=$(tart ip "$VM")
SSHPASS=admin sshpass -e ssh -o StrictHostKeyChecking=accept-new \
  "$VM_USER@$VM_IP" true
cat "$SSH_KEY.pub" | SSHPASS=admin sshpass -e ssh "$VM_USER@$VM_IP" \
  'umask 077; mkdir -p ~/.ssh; cat >> ~/.ssh/authorized_keys; chmod 700 ~/.ssh; chmod 600 ~/.ssh/authorized_keys'
ssh -i "$SSH_KEY" -o BatchMode=yes "$VM_USER@$VM_IP" 'id -un && sw_vers'
```

Use the documented bootstrap if credentials differ. Later commands use key auth
and `BatchMode=yes`; never send the private key to the guest.

## 4. Keep the guest awake and unlocked

Run in the guest over SSH to prevent idle sleep and screensaver/password locks:

```sh
sudo pmset -a sleep 0 displaysleep 0
defaults -currentHost write com.apple.screensaver idleTime -int 0
defaults write com.apple.screensaver askForPassword -int 0
defaults write com.apple.screensaver askForPasswordDelay -int 0
```

Re-check after image changes; these are guest settings, not Tart flags.

## 5. Build the AX helper inside the guest

Copy `templates/ax-helper.swift` to the guest, verify Swift Command Line Tools,
and compile there—never transfer a host-compiled binary:

```sh
scp -i "$SSH_KEY" templates/ax-helper.swift "$VM_USER@$VM_IP:/tmp/ax-helper.swift"
ssh -i "$SSH_KEY" "$VM_USER@$VM_IP" '
  xcode-select -p
  mkdir -p "$HOME/bin"
  swiftc -O /tmp/ax-helper.swift -o "$HOME/bin/ax-helper"
  "$HOME/bin/ax-helper" check-permissions
'
```

If `xcode-select -p` fails, install guest Command Line Tools. Helper commands:
`check-permissions`, `tree`, `action`, `screenshot`.

## 6. Check TCC (Accessibility and Screen Recording)

Run `"$HOME/bin/ax-helper" check-permissions` in the guest first. Accessibility uses `AXIsProcessTrusted()`; Screen Recording is a heuristic (`screencapture -x`
creates a readable, nonempty PNG with a valid signature), not a guarantee of
target-app capture.

An SSH-session TCC bypass dialog may cover the guest. Do not interact with it or
grant broad `sshd` access. If needed, boot visibly once and grant the helper or
test process in **System Settings → Privacy & Security → Accessibility** and
**Screen Recording**, then return to headless mode; re-check and inspect a real
capture.

## 7. Host orchestration (all UI work stays in the guest)

Run `$BUILD_CMD` on the host; verify `$APP_PATH`. Lifecycle: `up` = `tart run
--no-graphics "$VM"`; `down` = `tart stop "$VM"`; `status` = `tart list`, `tart
ip "$VM"` and key-auth SSH. Deploy with rsync to a fixed guest staging path and
an exact app-name allow-list—never accept an arbitrary destination. See
[`references/notes.md`](references/notes.md) for safe deploy and validation
snippets.

Launch only in the guest (`open -n -b "$BUNDLE_ID"` over SSH) and empirically
verify that the app appears in AX. `ui-tree`: `"$HOME/bin/ax-helper" tree --bundle-id "$BUNDLE_ID"`; `click`:
`"$HOME/bin/ax-helper" action --bundle-id "$BUNDLE_ID" --query "$QUERY" --role AXButton --action AXPress`; `type`:
`"$HOME/bin/ax-helper" action --bundle-id "$BUNDLE_ID" --query "$QUERY" --role AXTextField --action setValue --value "$TEXT"` (AX value, not keystrokes); `screenshot`: capture in guest, `scp` to host. Check action
results and inspect the copied image; never use host `open`, UI automation, or
`screencapture`. `check`: validate AX JSON semantically with `python3` (mandatory, no
grep fallback): assert bundle ID, nonempty tree, and an `AXWindow`.

## 8. Verification checklist

- [ ] Guest AX JSON identifies `$BUNDLE_ID`, has a nonempty tree and an `AXWindow`.
- [ ] Guest screenshot was copied to the host, is larger than zero bytes, and was inspected.
- [ ] Host `pgrep -fl "$APP_NAME"` output is unchanged from the pre-test baseline.
- [ ] No host `open` of the target app, host UI automation, or host screenshot ran.
- [ ] Stop the VM when finished and verify it is stopped (`tart list`, no
  `tart run` PID left); retain only the evidence needed by the test.

Measured observations and failure modes (not guarantees): see [`references/notes.md`](references/notes.md).
