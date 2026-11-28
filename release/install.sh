#!/usr/bin/env sh
set -eu

profile="${1:-web}"
case "$profile" in
  web|desktop) ;;
  *) echo "usage: $0 [web|desktop]" >&2; exit 2 ;;
esac

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
package="$script_dir/dsh-purge-__VERSION__.tgz"
expected_sha256="__SHA256__"

if [ ! -f "$package" ]; then
  echo "Package not found: $package" >&2
  exit 1
fi

if command -v sha256sum >/dev/null 2>&1; then
  actual_sha256=$(sha256sum "$package" | awk '{print $1}')
elif command -v shasum >/dev/null 2>&1; then
  actual_sha256=$(shasum -a 256 "$package" | awk '{print $1}')
else
  echo "sha256sum or shasum is required to verify the package." >&2
  exit 1
fi

if [ "$actual_sha256" != "$expected_sha256" ]; then
  echo "SHA-256 mismatch. Expected $expected_sha256, got $actual_sha256" >&2
  exit 1
fi

if ! command -v dsh >/dev/null 2>&1; then
  echo "The official 'dsh' command was not found on PATH. Install DeepSeek Harness first." >&2
  exit 1
fi

temp=$(mktemp -d "${TMPDIR:-/tmp}/dsh-purge-install.XXXXXX")
trap 'rm -rf "$temp"' EXIT HUP INT TERM

tar -xzf "$package" -C "$temp"
package_root="$temp/package"
if [ ! -f "$package_root/package.json" ]; then
  echo "The npm tarball does not contain the expected package root." >&2
  exit 1
fi

echo "Installing dsh-purge __VERSION__ into the '$profile' profile..."
dsh plugin --profile "$profile" add "$package_root"

echo ""
echo "Installed. Completely quit and reopen DeepSeek Harness ($profile)."
echo "Then open dsh-purge -> Clean/清洗 -> Apply/应用."
echo "Verify with: /purge status"
