#!/usr/bin/env bash
# Linux, curl, GNU coreutils and the fonts-liberation package.
set -euo pipefail
cd "$(dirname "$0")/../templates/shorekeeper/assets/fonts"
src=/usr/share/fonts/truetype/liberation
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
base=https://raw.githubusercontent.com/notofonts/noto-cjk/f8d157532fbfaeda587e826d4cd5b21a49186f7c
fetch() {
    local file=${1##*/}
    curl -fsSL --retry 2 "$base/$1" -o "$stage/$file"
    (cd "$stage" && printf '%s  %s\n' "$2" "$file" | sha256sum -c -)
}
cp "$src"/LiberationSerif-{Regular,Bold}.ttf "$stage/"
cp /usr/share/doc/fonts-liberation/copyright "$stage/Liberation-LICENSE"
fetch Sans/LICENSE 6a73f9541c2de74158c0e7cf6b0a58ef774f5a780bf191f2d7ec9cc53efe2bf2
fetch Sans/OTF/SimplifiedChinese/NotoSansCJKsc-Regular.otf 2c76254f6fc379fddfce0a7e84fb5385bb135d3e399294f6eeb6680d0365b74b
fetch Sans/OTF/SimplifiedChinese/NotoSansCJKsc-Bold.otf b5f0d1a190a7f9b43c310a8850630af12553df32c4c050543f9059732d9b4c0a
fetch Serif/OTF/SimplifiedChinese/NotoSerifCJKsc-Regular.otf 2a2eae2628df83556c54018c41e20fa532c1b862c5256ae8b3f23feb918d12ca
mkdir -p open
for file in "$stage"/*; do
    dest="open/${file##*/}"
    if [[ -e "$dest" || -L "$dest" ]]; then
        cmp "$file" "$dest" || { echo "已有不同的文件，保留 $dest" >&2; exit 1; }
    else
        install -m 644 "$file" "$dest"
    fi
done
