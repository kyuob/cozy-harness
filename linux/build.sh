#!/bin/bash
# Ubuntu 24.04 amd64. Assemble a common installed tree before making either package.
set -euo pipefail
cd "$(dirname "$0")/.."
test "$(uname -sm)" = 'Linux x86_64'
out="$PWD/dist/linux"
mkdir -p "$out"
stage=$(mktemp -d "$out/pkg.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
tree="$stage/usr"
lib="$tree/lib/cozy-harness"
id=dev.cozyharness.Linux
pkg=cozy-harness-desktop
version=$(cat linux/VERSION)
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
bun run compile
bin=dist/cozy-harness-linux-x64
install -Dm755 "$bin/cozy-harness" "$lib/cozy-harness"
install -Dm755 linux/launch "$tree/bin/$pkg"
install -m644 linux/{desktop,service,board,tray}.py linux/desktop.css linux/VERSION "$lib/"
cp -R "$bin/public" "$bin/themes" "$lib/"
find "$lib" -name '.DS_Store' -delete
install -Dm644 linux/"$id.desktop" "$tree/share/applications/$id.desktop"
icon="$tree/share/icons/hicolor/128x128/apps/$id.png"
mkdir -p "$(dirname "$icon")"
convert windows/Store/Logo150.png -resize 128x128 "$icon"
mkdir -p "$tree/share/doc/$pkg"
cp LICENSE mac/Bun-LICENSE.md "$tree/share/doc/$pkg/"
cp node_modules/three/LICENSE "$tree/share/doc/$pkg/Three-LICENSE"
desktop-file-validate "$tree/share/applications/$id.desktop"
mkdir "$stage/DEBIAN"
cat >"$stage/DEBIAN/control" <<EOF
Package: $pkg
Version: $version
Section: devel
Priority: optional
Architecture: amd64
Maintainer: Cozy Harness <kyuob@kyuob.com>
Depends: python3 (>= 3.10), python3-gi, python3-pygit2, gir1.2-gtk-4.0, gir1.2-webkit-6.0, zenity
Recommends: fonts-noto-cjk, fonts-noto-color-emoji
Installed-Size: $(du -ks "$tree" | cut -f1)
Description: Cozy Harness desktop for Linux
 A living diorama for local coding agents and a native project dashboard.
EOF
chmod 755 "$stage" "$stage/DEBIAN"
install -Dm644 linux/cozy-harness-desktop.apparmor "$stage/etc/apparmor.d/$pkg"
install -m755 linux/postinst linux/prerm "$stage/DEBIAN/"
echo "/etc/apparmor.d/$pkg" > "$stage/DEBIAN/conffiles"
dpkg-deb --root-owner-group -Zzstd --build "$stage" "$out/$pkg-amd64.deb"
rm -rf "$stage/DEBIAN" "$stage/etc"

# Type 2 AppImage. Keep the distribution's WebKit and its sandbox up to date via apt.
runtime="$out/runtime-x86_64"
curl -fsSL --retry 2 --max-time 60 -H 'Accept: application/octet-stream' \
  https://api.github.com/repos/AppImage/type2-runtime/releases/assets/657374641 -o "$runtime"
echo "617aa77314d57c8b8e4fae9c3f0b35af7b30d5529cb69e98f64f92510ed98a46  $runtime" | sha256sum -c -
ln -s "usr/bin/$pkg" "$stage/AppRun"
ln -s "usr/share/applications/$id.desktop" "$stage/$id.desktop"
ln -s "usr/share/icons/hicolor/128x128/apps/$id.png" "$stage/$id.png"
ln -s "$id.png" "$stage/.DirIcon"
image="$out/CozyHarness-x86_64.AppImage"
mksquashfs "$stage" "$out/data.squashfs" -noappend -all-root -comp zstd -no-progress
cat "$runtime" "$out/data.squashfs" > "$image"
chmod 755 "$image"
install -m644 linux/cozy-harness-appimage.apparmor "$out/"
(cd "$out" && sha256sum "$pkg-amd64.deb" CozyHarness-x86_64.AppImage cozy-harness-appimage.apparmor > SHA256SUMS && sha256sum -c SHA256SUMS)
