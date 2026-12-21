#!/bin/sh
set -eu

REPO="OpenKodo/openkodo-cli"
VERSION="${OPENKODO_VERSION:-}"

case "$(uname -s)" in
  Darwin) os="darwin" ;;
  Linux) os="linux" ;;
  *)
    echo "OpenKodo CLI: this installer supports macOS and Linux." >&2
    echo "On Windows run install.ps1 from the latest GitHub release." >&2
    exit 1
    ;;
esac
case "$(uname -m)" in
  x86_64|amd64) arch="x64" ;;
  arm64|aarch64) arch="arm64" ;;
  *)
    echo "OpenKodo CLI: unsupported architecture $(uname -m)" >&2
    exit 1
    ;;
esac

asset="openkodo-cli-${os}-${arch}.tar.gz"
if [ -n "${OPENKODO_DOWNLOAD_BASE:-}" ]; then
  base="${OPENKODO_DOWNLOAD_BASE%/}"
elif [ -n "$VERSION" ]; then
  base="https://github.com/${REPO}/releases/download/v${VERSION#v}"
else
  base="https://github.com/${REPO}/releases/latest/download"
fi

tmp="$(mktemp -d "${TMPDIR:-/tmp}/openkodo-install.XXXXXX")"
cleanup() {
  rm -r "$tmp" 2>/dev/null || true
}
trap cleanup EXIT HUP INT TERM

fetch() {
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL "$1" -o "$2"
  elif command -v wget >/dev/null 2>&1; then
    wget -q "$1" -O "$2"
  else
    echo "OpenKodo CLI: curl or wget is required to install." >&2
    exit 1
  fi
}

echo "Downloading OpenKodo CLI for ${os}-${arch}…"
fetch "${base}/${asset}" "${tmp}/${asset}"
fetch "${base}/checksums.txt" "${tmp}/checksums.txt"

expected="$(awk -v name="$asset" '$2 == name { print $1; exit }' "${tmp}/checksums.txt")"
if [ -z "$expected" ]; then
  echo "OpenKodo CLI: the release checksum file is missing ${asset}." >&2
  exit 1
fi
if command -v sha256sum >/dev/null 2>&1; then
  actual="$(sha256sum "${tmp}/${asset}" | awk '{print $1}')"
elif command -v shasum >/dev/null 2>&1; then
  actual="$(shasum -a 256 "${tmp}/${asset}" | awk '{print $1}')"
else
  echo "OpenKodo CLI: sha256sum or shasum is required to verify the download." >&2
  exit 1
fi
if [ "$actual" != "$expected" ]; then
  echo "OpenKodo CLI: download checksum mismatch; nothing was installed." >&2
  exit 1
fi

payload="${tmp}/payload"
mkdir -p "$payload"
tar -xzf "${tmp}/${asset}" -C "$payload"
file_version="$(tr -d '\r\n' < "${payload}/VERSION")"

install_root="${HOME}/.openkodo/cli"
target="${install_root}/v${file_version}"
mkdir -p "$install_root"
if [ ! -x "${target}/bin/ok" ]; then
  mv "$payload" "$target"
fi

bin_dir="${HOME}/.local/bin"
mkdir -p "$bin_dir"
launcher="${bin_dir}/ok"
cat > "${launcher}.tmp" <<EOF
#!/bin/sh
exec "${target}/bin/ok" "\$@"
EOF
chmod 755 "${launcher}.tmp"
mv "${launcher}.tmp" "$launcher"

case ":${PATH}:" in
  *":${bin_dir}:"*) ;;
  *)
    shell_name="$(basename "${SHELL:-sh}")"
    case "$shell_name" in
      zsh) profile="${HOME}/.zshrc" ;;
      bash) profile="${HOME}/.bashrc" ;;
      *) profile="" ;;
    esac
    if [ -n "$profile" ] && ! grep -q "Added by OpenKodo CLI installer" "$profile" 2>/dev/null; then
      {
        printf '\n# Added by OpenKodo CLI installer\n'
        printf 'case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) export PATH="$HOME/.local/bin:$PATH" ;; esac\n'
      } >> "$profile"
    fi
    ;;
esac

"${target}/bin/ok" version
echo "Installed at ${target}."
case ":${PATH}:" in
  *":${bin_dir}:"*)
    echo "Run: ok"
    ;;
  *)
    echo "Open a new terminal, or run now with: export PATH=\"${bin_dir}:\$PATH\" && ok"
    ;;
esac
