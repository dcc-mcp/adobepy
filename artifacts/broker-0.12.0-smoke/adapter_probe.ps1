param(
    [Parameter(Mandatory = $true)][string]$Exe,
    [Parameter(Mandatory = $true)][string]$AdapterSrc,
    [string]$Bind = '127.0.0.1:47399',
    [string]$Token = 'qa-smoke-token-0f3c'
)

$ErrorActionPreference = 'Stop'
$base = "http://$Bind"
$outLog = Join-Path (Split-Path $Exe -Parent) 'adapter-probe-broker.out.log'
$errLog = Join-Path (Split-Path $Exe -Parent) 'adapter-probe-broker.err.log'

$proc = Start-Process -FilePath $Exe `
    -ArgumentList 'broker', '--bind', $Bind, '--token', $Token `
    -PassThru -WindowStyle Hidden `
    -RedirectStandardOutput $outLog -RedirectStandardError $errLog

try {
    for ($i = 0; $i -lt 60; $i++) {
        if ($proc.HasExited) { throw "broker exited early with code $($proc.ExitCode)" }
        try { Invoke-RestMethod -Uri "$base/health" -TimeoutSec 2 | Out-Null; break }
        catch { Start-Sleep -Milliseconds 250 }
    }

    $env:ADOBEPY_TOKEN = $Token
    $env:PYTHONPATH = $AdapterSrc

    Write-Output "===== probe_broker WITH ADOBEPY_TOKEN ====="
    python -c "import json; from dcc_mcp_photoshop.runtime_probe import probe_broker; print(json.dumps(probe_broker('$base', 5.0), indent=2))"

    Write-Output ""
    Write-Output "===== probe_broker WITHOUT ADOBEPY_TOKEN (identity must be null, ok must stay true) ====="
    Remove-Item Env:\ADOBEPY_TOKEN -ErrorAction SilentlyContinue
    python -c "import json; from dcc_mcp_photoshop.runtime_probe import probe_broker; print(json.dumps(probe_broker('$base', 5.0), indent=2))"
}
finally {
    if (-not $proc.HasExited) { Stop-Process -Id $proc.Id -Force; Start-Sleep -Milliseconds 300 }
    Write-Output ""
    Write-Output "broker_exited=$($proc.HasExited)"
}
