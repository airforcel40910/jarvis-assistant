#!/bin/zsh
# Build Jarvis.app from this folder. Uses only Apple's own developer tools.
#   mac/build.sh            builds mac/build/Jarvis.app
#   mac/build.sh --helper   builds only the little programs that work other apps
#   mac/build.sh --testing  builds a copy that can run a test script in the page
set -e
cd "$(dirname "$0")/.."
root="$PWD"
name=Jarvis; id=local.jarvis.wallpaper; flags=()
if [[ "$1" == --testing ]]; then name=JarvisTest; id=local.jarvis.test; flags=(-D TESTING); fi
app="mac/build/$name.app"
node="$(node -p process.execPath)"
mkdir -p mac/build
# Beside the app rather than in it, so changing it does not cost the app its
# microphone permission.
swiftc -O -swift-version 5 -target arm64-apple-macos14 mac/close-app.swift -o mac/build/close-app
swiftc -O -swift-version 5 -target arm64-apple-macos14 mac/hands.swift -o mac/build/hands
# Only looks, at Claude's windows, for prompts being watched.
swiftc -O -swift-version 5 -target arm64-apple-macos14 mac/eye.swift -o mac/build/eye
# Apple's own speech to text needs the macOS 26 tools. Without it he uses Whisper alone.
if (( ${$(xcrun --show-sdk-version)%%.*} >= 26 )); then
  swiftc -O -parse-as-library -swift-version 5 -target arm64-apple-macos14 mac/ears.swift -o mac/build/ears
else
  echo "skipped mac/build/ears: needs Command Line Tools 26 or later"
fi
# His voice on Apple's chips. Without it he uses the slower one.
if (( ${$(sw_vers -productVersion)%%.*} >= 15 )); then
  swiftc -O -parse-as-library -swift-version 5 -target arm64-apple-macos15 mac/voice.swift mac/kokoro/*.swift -o mac/build/voice
fi
[[ "$1" == --helper ]] && { echo "built the helpers in mac/build"; exit }
rm -rf "$app"; mkdir -p "$app/Contents/MacOS"
swiftc -O -swift-version 5 -target arm64-apple-macos14 $flags mac/Jarvis.swift -o "$app/Contents/MacOS/$name"
plist="$app/Contents/Info.plist"
put() { /usr/libexec/PlistBuddy -c "Add :$1 $2 $3" "$plist" >/dev/null }
put CFBundleName string $name
put CFBundleIdentifier string $id
put CFBundleExecutable string $name
put CFBundlePackageType string APPL
put CFBundleShortVersionString string 3.0
put CFBundleVersion string 3
put LSMinimumSystemVersion string 14.0
put LSUIElement bool true
put NSMicrophoneUsageDescription string "Jarvis listens for his name. Your voice is turned into text on this Mac."
put NSAppleEventsUsageDescription string "So you can ask Jarvis to play, pause and skip your music."
put NSAppTransportSecurity dict
put NSAppTransportSecurity:NSAllowsLocalNetworking bool true
put JarvisNode string "$node"
put JarvisFolder string "${root// /\\ }"
put JarvisPath string "$(dirname "$node"):$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
codesign --force --sign - "$app" 2>/dev/null
echo "built $app"
