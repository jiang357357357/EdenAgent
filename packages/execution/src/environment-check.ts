// Fixed, reviewable commands. No rc files, environment values or npm configuration are dumped.
const nodeCheck = "console.log('node',process.version);for(const p of ['playwright','playwright-core']){try{require.resolve(p);console.log(p,'resolved')}catch(e){console.log(p,e.code)}}"
const pythonCheck = "import importlib.util,sys;print('python',sys.version.split()[0],'playwright',bool(importlib.util.find_spec('playwright')))"
const dnsCheck = "require('node:dns').lookup('registry.npmjs.org',err=>{console.log('npm DNS',err?.code||'OK');process.exitCode=err?1:0})"
const ping = 'ping --registry=https://registry.npmjs.org/ --fetch-retries=0 --fetch-timeout=5000 --logs-max=0 --no-update-notifier'

const unixLocal = `
for tool in node npm python3 python chromium chromium-browser google-chrome; do
  printf '%s=' "$tool"; command -v "$tool" || echo unavailable
done
if command -v node >/dev/null; then node -e "${nodeCheck}" || echo "node probe failed"; fi
for py in python3 python; do
  if command -v "$py" >/dev/null; then "$py" -B -c "${pythonCheck}" || echo "python probe failed"; break; fi
done
cache="$HOME/.cache/ms-playwright"
if [ -n "$PLAYWRIGHT_BROWSERS_PATH" ]; then cache=$PLAYWRIGHT_BROWSERS_PATH; fi
for dir in "$cache"/chromium*; do if [ -d "$dir" ]; then echo "browser cache: $(basename "$dir")"; fi; done
if [ -r /etc/resolv.conf ]; then echo "resolv.conf readable"; else echo "resolv.conf missing or unreadable"; fi
if [ -n "$HTTP_PROXY$http_proxy$HTTPS_PROXY$https_proxy$ALL_PROXY$all_proxy" ]; then echo "proxy env set"; else echo "proxy env unset"; fi
`
const unixNetwork = `
node -e "${dnsCheck}"
dns_status=$?
npm ${ping}
npm_status=$?
echo "dnsExit=$dns_status npmExit=$npm_status"
[ "$dns_status" -eq 0 ] && [ "$npm_status" -eq 0 ]
`

const windowsLocal = `
foreach ($tool in 'node','npm.cmd','python','chrome','msedge') {
  $exe = Get-Command $tool -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($exe) { Write-Output "$tool=$($exe.Source)" } else { Write-Output "$tool=unavailable" }
}
if (Get-Command node.exe -ErrorAction SilentlyContinue) { node.exe -e "${nodeCheck}" }
$py = Get-Command python.exe -ErrorAction SilentlyContinue
if ($py -and $py.Source -notlike '*WindowsApps*') { & $py.Source -B -c "${pythonCheck}" }
$cache = if ($env:PLAYWRIGHT_BROWSERS_PATH) { $env:PLAYWRIGHT_BROWSERS_PATH } else { "$env:LOCALAPPDATA/ms-playwright" }
Get-ChildItem -LiteralPath $cache -Directory -Filter 'chromium*' -ErrorAction SilentlyContinue | ForEach-Object { "browser cache: $($_.Name)" }
if ($env:HTTP_PROXY -or $env:HTTPS_PROXY -or $env:ALL_PROXY) { "proxy env set" } else { "proxy env unset" }
`
const windowsNetwork = `
$dnsStatus = 127
$npmStatus = 127
if (Get-Command node.exe -ErrorAction SilentlyContinue) { $LASTEXITCODE = 127; node.exe -e "${dnsCheck}"; $dnsStatus = $LASTEXITCODE }
if (Get-Command npm.cmd -ErrorAction SilentlyContinue) { $LASTEXITCODE = 127; npm.cmd ${ping}; $npmStatus = $LASTEXITCODE }
Write-Output "dnsExit=$dnsStatus npmExit=$npmStatus"
if ($dnsStatus -ne 0 -or $npmStatus -ne 0) { exit 1 }
`

export function terminalEnvironmentCheck(check: 'local' | 'npm', terminal: 'host' | 'wsl') {
  const windows = terminal === 'host' && process.platform === 'win32'
  if (check === 'npm') return windows ? windowsNetwork : unixNetwork
  return windows ? windowsLocal : unixLocal
}
