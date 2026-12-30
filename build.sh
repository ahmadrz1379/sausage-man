#!/bin/sh
# macOS and Linux build. `./build.sh test` builds sausage-man-test with the smoke-test hook.
set -eu
cd "$(dirname "$0")"
mkdir -p build

# one self-contained page: scripts are inlined into ui.html
{
  sed '/<!--SCRIPTS-->/,$d' src/ui.html
  echo '<script>'
  cat src/core.js; echo
  cat src/sandbox.js; echo
  cat src/app.js; echo
  echo '</script>'
} > build/ui.html
(cd build && xxd -i ui.html > ui.h)

name=sausage-man
define=
if [ "${1:-}" = test ]; then name=sausage-man-test; define=-DSAUSAGE_TEST; fi
include="-Ideps/webview/webview-master/core/include -Ibuild"

if [ "$(uname)" = Darwin ]; then
  clang++ -std=c++17 -Os -flto -DNDEBUG $define $include src/main.cpp -framework WebKit -ldl -o "build/$name"
else
  libs="gtk+-3.0 webkit2gtk-4.1"
  # shellcheck disable=SC2046
  g++ -std=c++17 -Os -flto -DNDEBUG $define $include $(pkg-config --cflags $libs) src/main.cpp \
    -o "build/$name" $(pkg-config --libs $libs) -ldl -pthread
fi
strip "build/$name"

if [ "$(uname)" = Darwin ] && [ "$name" = sausage-man ]; then
  app="build/SausageMan.app/Contents"
  mkdir -p "$app/MacOS"
  cp "build/$name" "$app/MacOS/$name"
  cat > "$app/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>SausageMan</string>
  <key>CFBundleIdentifier</key><string>app.sausageman</string>
  <key>CFBundleExecutable</key><string>sausage-man</string>
  <key>CFBundleIconFile</key><string>app</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
PLIST
  mkdir -p build/app.iconset "$app/Resources"
  for s in 16 32 128 256 512; do
    sips -z $s $s src/icon.png --out "build/app.iconset/icon_${s}x${s}.png" >/dev/null
    sips -z $((s * 2)) $((s * 2)) src/icon.png --out "build/app.iconset/icon_${s}x${s}@2x.png" >/dev/null
  done
  iconutil -c icns build/app.iconset -o "$app/Resources/app.icns"
  codesign --force --sign - build/SausageMan.app
fi
echo "$name: $(($(wc -c < "build/$name") / 1024)) KB"
