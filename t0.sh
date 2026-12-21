set -u
echo "BASH_OK $(bash --version | head -1)"
command -v gh || echo "NO_GH"
command -v jq || echo "NO_JQ"
echo "PATH_HEAD=${PATH%%:*}"
