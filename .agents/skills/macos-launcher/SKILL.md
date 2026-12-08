---
name: macOS Launcher
description: 'TRIGGER when a CLI/TUI tool (e.g. OpenCode) should be startable from macOS Spotlight (⌘+Space) or Launchpad through a ~/Applications/<Name>.app that opens Terminal in a fixed working directory, or when such a launcher must be Spotlight-indexed, verified, or pinned to the Dock. Hidden — load by exact ID.'
metadata:
  opencode/autoinvoke: false
---

# macOS Launcher — a CLI tool in Spotlight and Launchpad

macOS has no Start menu. The equivalent of a Windows Start-menu entry is a
minimal **`.app` bundle** in `~/Applications/`: Spotlight indexes app bundles,
so ⌘+Space plus the app name finds it and Launchpad lists it. A bare script or
`.command` file somewhere in the home directory is not reliably findable.

This skill is hidden (`opencode/autoinvoke: false`): load it by exact ID,
`macos-launcher`. The concrete OpenCode example lives in
[`references/opencode-example.md`](references/opencode-example.md).

## 1. Resolve three values first

| Value | Meaning | How to get it |
|---|---|---|
| `$APP` | App name, e.g. `OpenCode` | Ask the user; the folder is `$APP.app`, the ID is the same name |
| `$DIR` | Working directory for the tool | Ask the user; use an **absolute** path (GUI launches inherit no shell `cd`) |
| `$BIN` | Absolute path to the tool's binary | `command -v <tool>` in a login shell; verify with `<bin> --version` |

Check `~/Applications/$APP.app` before writing — existing user files are not
ours to overwrite. Use `~/Applications` (no admin needed), not `/Applications`.

## 2. Bundle layout

```
~/Applications/$APP.app/
└── Contents/
    ├── Info.plist
    ├── MacOS/$APP            # launcher: opens Terminal with the command file
    └── Resources/
        ├── Start $APP.command  # what Terminal actually executes
        └── <Icon>.icns         # optional
```

Create it with `mkdir -p`; keep the `.app` extension and the exact `Contents/`
case.

## 3. `Info.plist` — minimal, valid bundle

Keep `CFBundleExecutable` equal to the file name in `MacOS/`, and the bundle ID
reverse-DNS and unique:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>CFBundleName</key><string>$APP</string>
	<key>CFBundleDisplayName</key><string>$APP</string>
	<key>CFBundleIdentifier</key><string>de.<user>.$APP</string>
	<key>CFBundleExecutable</key><string>$APP</string>
	<key>CFBundlePackageType</key><string>APPL</string>
	<key>CFBundleShortVersionString</key><string>1.0</string>
	<key>CFBundleVersion</key><string>1.0</string>
</dict>
</plist>
```

Validate with `plutil -lint <path>` before anything else. An optional
`CFBundleIconFile` plus a copied `.icns` in `Resources/` gives a recognisable
Spotlight result; e.g. Terminal's icon lives at
`/System/Applications/Utilities/Terminal.app/Contents/Resources/Terminal.icns`.

## 4. The two scripts

`MacOS/$APP` — resolve the bundle from the script's own location, then hand the
command file to Terminal:

```sh
#!/bin/sh
DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
exec open -a Terminal "$DIR/../Resources/Start <Name>.command"
```

`Resources/Start $APP.command` — this is what runs inside the new Terminal
window, with **absolute** `$DIR`/`$BIN`:

```sh
#!/bin/sh
cd <absolute-DIR> || exit 1
exec <absolute-BIN>
```

Substitutions happen **before running**: in every snippet here, including §5,
replace `<Name>` with the resolved `$APP` and both `<absolute-…>` values with
the real paths. `$APP` is notation in this document, not a shell variable in
any script or command; `$DIR` in the launcher is a real shell variable resolved
at runtime from the bundle's own location.

Use `open -a Terminal <file>`, not `osascript`/AppleScript `do script`: the
latter triggers a one-time Automation permission prompt. `cd ... || exit 1`
prevents launching the tool in the wrong directory; `exec` keeps the TUI in the
foreground so closing the window ends the process.

Make both executable (`chmod +x`) — a non-executable `.command` fails in
Terminal with a permissions error.

## 5. Register with Spotlight and verify

Spotlight may not index a freshly created bundle immediately:

```sh
mdimport ~/Applications/<Name>.app                     # ask Spotlight to index it
mdls -name kMDItemFSName ~/Applications/<Name>.app     # must print the app name
mdfind "kMDItemFSName == '<Name>.app'"                 # must print its path
```

If `mdls` prints `(null)`, re-run `mdimport` and check with
`mdimport -t -d1 <app>`; also confirm `mdutil -s /` says indexing is enabled.

Then launch once and prove both the process **and** its working directory:

```sh
open ~/Applications/<Name>.app
pgrep -fl '<tool-name>'                               # the tool is running
lsof -a -p <pid> -d cwd -Fn                           # cwd is the expected <absolute-DIR>
```

Finally confirm ⌘+Space finds `<Name>`. The user can drag the app to the Dock or
add it to Login Items if wanted — neither is needed for Spotlight.
