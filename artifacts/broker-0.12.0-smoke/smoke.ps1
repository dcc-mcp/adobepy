param(
    [Parameter(Mandatory = $true)][string]$Exe,
    [string]$Bind = '127.0.0.1:47399',
    [string]$Token = 'qa-smoke-token-0f3c'
)

$ErrorActionPreference = 'Stop'
$base = "http://$Bind"

# Independent Windows process-start observer (mirrors broker + adapter GetProcessTimes).
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class PsStartObs {
    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool GetProcessTimes(IntPtr h, out long creation, out long exit, out long kernel, out long user);
    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool CloseHandle(IntPtr h);
    public static string Observe(uint pid) {
        IntPtr h = OpenProcess(0x1000, false, pid); // PROCESS_QUERY_LIMITED_INFORMATION
        if (h == IntPtr.Zero) return "open-failed";
        long c, e, k, u;
        bool ok = GetProcessTimes(h, out c, out e, out k, out u);
        CloseHandle(h);
        if (!ok) return "getprocesstimes-failed";
        return "windows-filetime:" + c.ToString();
    }
}
"@

$outLog = Join-Path (Split-Path $Exe -Parent) 'broker.out.log'
$errLog = Join-Path (Split-Path $Exe -Parent) 'broker.err.log'

$proc = Start-Process -FilePath $Exe `
    -ArgumentList 'broker', '--bind', $Bind, '--token', $Token `
    -PassThru -WindowStyle Hidden `
    -RedirectStandardOutput $outLog -RedirectStandardError $errLog

$result = [ordered]@{ launched_pid = $proc.Id }
try {
    # Wait for liveness.
    $ready = $false
    for ($i = 0; $i -lt 60; $i++) {
        if ($proc.HasExited) { throw "broker exited early with code $($proc.ExitCode)" }
        try {
            $null = Invoke-RestMethod -Uri "$base/health" -TimeoutSec 2
            $ready = $true
            break
        } catch { Start-Sleep -Milliseconds 250 }
    }
    if (-not $ready) { throw 'broker did not become ready on /health' }

    # 1) /health (no auth): liveness only, must carry NO identity fields.
    $health = Invoke-RestMethod -Uri "$base/health" -TimeoutSec 5
    $result.health = $health | ConvertTo-Json -Compress
    $result.health_has_identity = [bool](
        ($health.PSObject.Properties.Name -contains 'pid') -or
        ($health.PSObject.Properties.Name -contains 'runtimeVersion') -or
        ($health.PSObject.Properties.Name -contains 'processStartIdentity') -or
        ($health.PSObject.Properties.Name -contains 'instanceId') -or
        ($health.PSObject.Properties.Name -contains 'executablePath')
    )

    # 2) /v1/broker-identity (NO auth): expect 401, no disclosure.
    try {
        $resp = Invoke-WebRequest -Uri "$base/v1/broker-identity" -TimeoutSec 5 -UseBasicParsing
        $result.identity_noauth_status = [int]$resp.StatusCode
        $result.identity_noauth_body = $resp.Content
    } catch {
        $result.identity_noauth_status = [int]$_.Exception.Response.StatusCode.value__
        $result.identity_noauth_body = '(no body captured)'
    }

    # 3) /v1/broker-identity (WITH token): expect 200 + full identity.
    $headers = @{ 'x-adobepy-token' = $token }
    $id = Invoke-RestMethod -Uri "$base/v1/broker-identity" -Headers $headers -TimeoutSec 5
    $result.identity_authed = $id | ConvertTo-Json -Compress

    # Field-level assertions against ADR 0002.
    $result.runtimeVersion = $id.runtimeVersion
    $result.runtimeVersion_is_0_12_0 = ($id.runtimeVersion -eq '0.12.0')
    $result.processStartIdentity = $id.processStartIdentity
    $result.processStartIdentity_prefix_ok = ([string]$id.processStartIdentity).StartsWith('windows-filetime:')
    $result.pid_reported = $id.pid
    $result.pid_matches_launched = ([int]$id.pid -eq [int]$proc.Id)
    $result.executablePath = $id.executablePath
    $result.instanceId = $id.instanceId
    $result.instanceId_is_uuid = ($id.instanceId -match '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')

    # 4) Independent OS observation of the SAME pid -> must equal broker self-report.
    $observed = [PsStartObs]::Observe([uint32]$proc.Id)
    $result.independent_process_start_identity = $observed
    $result.process_start_matches_independent = ($observed -eq [string]$id.processStartIdentity)
}
finally {
    if (-not $proc.HasExited) {
        Stop-Process -Id $proc.Id -Force
        Start-Sleep -Milliseconds 300
    }
    $result.broker_exited = $proc.HasExited
}

$result | ConvertTo-Json
