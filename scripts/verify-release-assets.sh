#!/usr/bin/env bash
set -euo pipefail

fail() {
  echo "Release asset smoke test failed: $*" >&2
  exit 1
}

require_command() {
  command -v "$1" >/dev/null 2>&1 || fail "missing required command: $1"
}

release_tag="${RELEASE_TAG:-${1:-}}"
if [[ -z "$release_tag" ]]; then
  fail "set RELEASE_TAG or pass a release tag argument"
fi

if [[ ! "$release_tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+([+-][0-9A-Za-z.-]+)?$ ]]; then
  fail "release tag must look like v1.2.3, got: $release_tag"
fi

version="${release_tag#v}"
repo="${GITHUB_REPOSITORY:-sungback/MyCommander}"
smoke_dir="${RELEASE_SMOKE_DIR:-$(mktemp -d)}"
release_json="${RELEASE_JSON:-$smoke_dir/release.json}"
download_assets="${DOWNLOAD_RELEASE_ASSETS:-1}"
require_draft="${REQUIRE_DRAFT_RELEASE:-1}"
verify_asset_contents="${VERIFY_RELEASE_ASSET_CONTENTS:-1}"
# 검증 범위: all(전체, 기본값) / macos(dmg·app tarball만, macOS 빌드 잡에서) / cross(그 외 자산, ubuntu에서).
verify_scope="${VERIFY_RELEASE_SCOPE:-all}"
github_retry_attempts="${GITHUB_RELEASE_RETRY_ATTEMPTS:-6}"
github_retry_delay_seconds="${GITHUB_RELEASE_RETRY_DELAY_SECONDS:-10}"

required_assets=(
  "MyCommander-${version}-1.x86_64.rpm"
  "MyCommander_${version}_amd64.AppImage"
  "MyCommander_${version}_amd64.deb"
  "MyCommander_${version}_aarch64.dmg"
  "MyCommander_${version}_x64-portable.exe"
  "MyCommander_${version}_x64-setup.exe"
  "MyCommander_${version}_x64_en-US.msi"
  "MyCommander_aarch64.app.tar.gz"
)

case "$verify_scope" in
  all|macos|cross) ;;
  *) fail "VERIFY_RELEASE_SCOPE must be all, macos or cross, got: $verify_scope" ;;
esac

# macOS 전용 자산. 서명·공증·dmg 검증은 macOS에서만 가능하다.
mac_assets=(
  "MyCommander_${version}_aarch64.dmg"
  "MyCommander_aarch64.app.tar.gz"
)

is_mac_asset() {
  local candidate
  for candidate in "${mac_assets[@]}"; do
    [[ "$1" == "$candidate" ]] && return 0
  done
  return 1
}

# 이번 실행에서 내려받고 검사할 자산 목록.
scope_assets=()
for asset in "${required_assets[@]}"; do
  case "$verify_scope" in
    all) scope_assets+=("$asset") ;;
    macos) if is_mac_asset "$asset"; then scope_assets+=("$asset"); fi ;;
    cross) if ! is_mac_asset "$asset"; then scope_assets+=("$asset"); fi ;;
  esac
done

is_scope_asset() {
  local candidate
  for candidate in "${scope_assets[@]}"; do
    [[ "$1" == "$candidate" ]] && return 0
  done
  return 1
}

require_command awk
require_command jq

# macOS는 shasum, ubuntu는 sha256sum이 기본이라 있는 쪽을 쓴다.
if command -v shasum >/dev/null 2>&1; then
  sha256_of() { shasum -a 256 "$1" | awk '{print $1}'; }
elif command -v sha256sum >/dev/null 2>&1; then
  sha256_of() { sha256sum "$1" | awk '{print $1}'; }
else
  fail "missing required command: shasum or sha256sum"
fi

if [[ "$download_assets" == "1" ]]; then
  require_command gh
fi

if [[ "$verify_asset_contents" == "1" ]]; then
  if [[ "$verify_scope" != "macos" ]]; then
    require_command file
    require_command grep
  fi

  if [[ "$verify_scope" != "cross" ]]; then
    require_command codesign
    require_command hdiutil
    require_command lipo
    require_command plutil
    require_command spctl
    require_command tar
    require_command xcrun
  fi
fi

mkdir -p "$smoke_dir"

retry_github_command() {
  local description="$1"
  shift

  local attempt=1
  local delay="$github_retry_delay_seconds"

  while true; do
    if "$@"; then
      return 0
    fi

    if (( attempt >= github_retry_attempts )); then
      fail "$description failed after $attempt attempts"
    fi

    echo "$description failed on attempt $attempt/$github_retry_attempts; retrying in ${delay}s" >&2
    sleep "$delay"

    attempt=$((attempt + 1))
    if (( delay < 60 )); then
      delay=$((delay * 2))
      if (( delay > 60 )); then
        delay=60
      fi
    fi
  done
}

fetch_release_json() {
  local tmp_json="$release_json.tmp"

  fetch_release_json_once() {
    gh release view "$release_tag" \
      --repo "$repo" \
      --json assets,isDraft,isPrerelease,name,publishedAt,tagName,targetCommitish,url \
      > "$tmp_json"
  }

  retry_github_command "fetch release metadata for $release_tag" \
    fetch_release_json_once

  mv "$tmp_json" "$release_json"
}

download_release_asset() {
  local asset="$1"

  download_release_asset_once() {
    gh release download "$release_tag" \
      --repo "$repo" \
      --dir "$smoke_dir" \
      --clobber \
      --pattern "$asset" \
      && [[ -f "$smoke_dir/$asset" ]]
  }

  retry_github_command "download release asset $asset" \
    download_release_asset_once
}

assert_release_is_draft() {
  if [[ "$require_draft" == "1" ]]; then
    [[ "$(jq -r '.isDraft' "$release_json")" == "true" ]] \
      || fail "$release_tag must remain draft until smoke tests pass"
  fi
}

if [[ "$download_assets" == "1" ]]; then
  fetch_release_json

  assert_release_is_draft

  for asset in "${scope_assets[@]}"; do
    download_release_asset "$asset"
  done

  fetch_release_json
fi

[[ -f "$release_json" ]] || fail "release metadata not found: $release_json"
assert_release_is_draft

# macos 범위는 다른 플랫폼 빌드가 끝나기 전에 실행되므로 전체 개수는 cross·all에서만 확인한다.
if [[ "$verify_scope" == "macos" ]]; then
  metadata_assets=("${scope_assets[@]}")
else
  asset_count="$(jq '.assets | length' "$release_json")"
  [[ "$asset_count" == "${#required_assets[@]}" ]] \
    || fail "expected ${#required_assets[@]} assets, found $asset_count"
  metadata_assets=("${required_assets[@]}")
fi

for asset in "${scope_assets[@]}"; do
  [[ -f "$smoke_dir/$asset" ]] || fail "missing asset: $asset"
done

for asset in "${metadata_assets[@]}"; do
  jq -e --arg name "$asset" '.assets[] | select(.name == $name)' "$release_json" >/dev/null \
    || fail "release metadata does not include asset: $asset"
done

while IFS=$'\t' read -r name digest; do
  [[ -n "$name" ]] || continue
  is_scope_asset "$name" || continue
  [[ "$digest" == sha256:* ]] || fail "missing sha256 digest for asset: $name"

  expected="${digest#sha256:}"
  actual="$(sha256_of "$smoke_dir/$name")"
  [[ "$actual" == "$expected" ]] || fail "sha256 mismatch for $name"
done < <(jq -r '.assets[] | [.name, (.digest // "")] | @tsv' "$release_json")

if [[ "$verify_asset_contents" != "1" ]]; then
  echo "Release asset metadata and digest checks passed for $release_tag"
  exit 0
fi

if [[ "$verify_scope" != "macos" ]]; then
file "$smoke_dir/MyCommander-${version}-1.x86_64.rpm" | grep -q "RPM" \
  || fail "rpm asset does not look like an RPM package"
file "$smoke_dir/MyCommander_${version}_amd64.AppImage" | grep -q "ELF 64-bit" \
  || fail "AppImage asset does not look like an ELF binary"
file "$smoke_dir/MyCommander_${version}_amd64.deb" | grep -q "Debian binary package" \
  || fail "deb asset does not look like a Debian package"
file "$smoke_dir/MyCommander_${version}_x64-setup.exe" | grep -q "PE32 executable" \
  || fail "exe asset does not look like a Windows installer"
file "$smoke_dir/MyCommander_${version}_x64-portable.exe" | grep -Eq "PE32\+? executable" \
  || fail "portable exe asset does not look like a Windows executable"
file "$smoke_dir/MyCommander_${version}_x64_en-US.msi" | grep -q "MSI Installer" \
  || fail "msi asset does not look like a Windows installer"
fi

if [[ "$verify_scope" == "cross" ]]; then
  echo "Release asset smoke test passed for $release_tag (scope: cross)"
  exit 0
fi

verify_macos_app() {
  local app_path="$1"
  local label="$2"
  local plist="$app_path/Contents/Info.plist"
  local executable="$app_path/Contents/MacOS/mycommander"

  [[ -d "$app_path" ]] || fail "$label app bundle not found"
  [[ -f "$plist" ]] || fail "$label Info.plist not found"
  [[ -x "$executable" ]] || fail "$label executable not found or not executable"

  [[ "$(plutil -extract CFBundleShortVersionString raw -o - "$plist")" == "$version" ]] \
    || fail "$label version does not match $version"
  [[ "$(plutil -extract CFBundleIdentifier raw -o - "$plist")" == "com.mycommander.desktop" ]] \
    || fail "$label bundle identifier is not com.mycommander.desktop"

  lipo "$executable" -verify_arch arm64 >/dev/null \
    || fail "$label executable is not arm64"
  codesign --verify --deep --strict --verbose=2 "$app_path" \
    || fail "$label code signature is invalid"
  xcrun stapler validate "$app_path" \
    || fail "$label notarization ticket is invalid or missing"
  spctl --assess --type execute --verbose=4 "$app_path" \
    || fail "$label Gatekeeper assessment failed"
}

app_extract_dir="$smoke_dir/app-tar-extract"
rm -rf "$app_extract_dir"
mkdir -p "$app_extract_dir"
tar -xzf "$smoke_dir/MyCommander_aarch64.app.tar.gz" -C "$app_extract_dir"
verify_macos_app "$app_extract_dir/MyCommander.app" "app tarball"

dmg_path="$smoke_dir/MyCommander_${version}_aarch64.dmg"
hdiutil verify "$dmg_path"

dmg_mount_dir="$smoke_dir/dmg-mount"
rm -rf "$dmg_mount_dir"
mkdir -p "$dmg_mount_dir"
dmg_device=""
cleanup_dmg() {
  if [[ -n "$dmg_device" ]]; then
    hdiutil detach "$dmg_device" >/dev/null 2>&1 || true
  fi
}
trap cleanup_dmg EXIT

attach_output="$(hdiutil attach -nobrowse -readonly -mountpoint "$dmg_mount_dir" "$dmg_path")"
dmg_device="$(printf '%s\n' "$attach_output" | awk '/Apple_HFS/ {print $1; exit}')"
[[ -n "$dmg_device" ]] || fail "could not determine mounted DMG device"

verify_macos_app "$dmg_mount_dir/MyCommander.app" "DMG"

echo "Release asset smoke test passed for $release_tag (scope: $verify_scope)"
