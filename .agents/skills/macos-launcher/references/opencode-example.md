# Worked example — OpenCode in Spotlight (machine-specific)

Concrete example, created and verified on a macOS arm64 machine on 2026-12-08.
Paths below are **example values**, not placeholders for another device: resolve
`$DIR` and `$BIN` fresh on each machine (see `SKILL.md` §1).

## Resolved values

| Value | Example |
|---|---|
| `$APP` | `OpenCode` |
| `$DIR` | `/Users/florianreisinger/dev` |
| `$BIN` | `/Users/florianreisinger/.opencode/bin/opencode` (native arm64 binary, `opencode v2.4.6`) |
| Terminal | `/System/Applications/Utilities/Terminal.app` (only terminal installed) |

`~/Applications/OpenCode.app` did not exist before creation.

## Files created

`~/Applications/OpenCode.app/Contents/Info.plist`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>CFBundleName</key>
	<string>OpenCode</string>
	<key>CFBundleDisplayName</key>
	<string>OpenCode</string>
	<key>CFBundleIdentifier</key>
	<string>de.florianreisinger.opencode.launcher</string>
	<key>CFBundleExecutable</key>
	<string>OpenCode</string>
	<key>CFBundleIconFile</key>
	<string>Terminal.icns</string>
	<key>CFBundlePackageType</key>
	<string>APPL</string>
	<key>CFBundleShortVersionString</key>
	<string>1.0</string>
	<key>CFBundleVersion</key>
	<string>1.0</string>
	<key>LSMinimumSystemVersion</key>
	<string>11.0</string>
	<key>NSHighResolutionCapable</key>
	<true/>
</dict>
</plist>
```

`Contents/MacOS/OpenCode`:

```sh
#!/bin/sh
# Starts OpenCode in a new macOS Terminal window, working directory ~/dev.
DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
exec open -a Terminal "$DIR/../Resources/Start OpenCode.command"
```

`Contents/Resources/Start OpenCode.command`:

```sh
#!/bin/sh
cd /Users/florianreisinger/dev || exit 1
exec /Users/florianreisinger/.opencode/bin/opencode
```

`Contents/Resources/Terminal.icns` was copied from the system Terminal app so
the Spotlight result has a recognisable icon.

## Commands run

```sh
mkdir -p ~/Applications/OpenCode.app/Contents/MacOS ~/Applications/OpenCode.app/Contents/Resources
cp /System/Applications/Utilities/Terminal.app/Contents/Resources/Terminal.icns \
   ~/Applications/OpenCode.app/Contents/Resources/Terminal.icns
chmod +x ~/Applications/OpenCode.app/Contents/MacOS/OpenCode \
         "$HOME/Applications/OpenCode.app/Contents/Resources/Start OpenCode.command"
plutil -lint ~/Applications/OpenCode.app/Contents/Info.plist   # OK
mdimport ~/Applications/OpenCode.app
mdimport -t -d1 ~/Applications/OpenCode.app                    # imported as com.apple.application-bundle
mdls -name kMDItemFSName ~/Applications/OpenCode.app           # "OpenCode.app"
mdfind "kMDItemFSName == 'OpenCode.app'"                       # full path
open ~/Applications/OpenCode.app
pgrep -fl opencode                                             # new plain `.../.opencode/bin/opencode` process
lsof -a -p <pid> -d cwd -Fn                                    # n/Users/florianreisinger/dev
```

## Observations worth keeping

- The first `mdimport` did not make `mdls` return a value immediately; a second
  `mdimport` plus a few seconds did. Always verify with `mdls`/`mdfind` rather
  than assuming the index is current.
- `pgrep -fl opencode` also shows unrelated JetBrains `air-session` helpers and
  background `opencode serve` processes. Identify the newly launched plain
  `opencode` PID, then prove its `cwd` with `lsof` — name matching alone is not
  proof that the right launcher ran.
- The user's original question was about the Windows Start menu / Win+R. On
  macOS the equivalent is Spotlight + Launchpad; Windows "Win+Space" itself is
  the keyboard-layout switcher, not an app list.
- The comment in the launcher snippet above is the English rendering of the
  comment in the file created on the machine; this repo keeps files English.
