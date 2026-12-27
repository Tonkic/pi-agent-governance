# Windows PowerShell 5.1+; never compiles, installs a plugin, or starts a server implicitly.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidatePattern('^[0-9]+$')][string]$RunId,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')][string]$Commit,
    [Parameter(Mandatory)][string]$Destination,
    [switch]$Smoke
)
$ErrorActionPreference = 'Stop'
$repo = 'Tonkic/pi-agent-governance'
function Api([string]$Route) {
    $json = & gh api --hostname github.com "repos/$repo/$Route"
    if ($LASTEXITCODE) { throw 'GitHub query failed' }
    return ($json | ConvertFrom-Json)
}
$run = Api "actions/runs/$RunId"
if ($run.status -ne 'completed' -or $run.conclusion -ne 'success' -or $run.head_sha -cne $Commit -or
    $run.path -cne '.github/workflows/rust-cloud.yml' -or $run.head_repository.full_name -cne $repo -or
    $run.event -notin @('push','workflow_dispatch') -or $run.head_branch -notin @('agent/rust-cloud','main')) {
    throw 'Not the expected successful native workflow'
}
$name = "governance-windows-x64-$Commit-$($run.run_attempt)"
$assets = @((Api "actions/runs/$RunId/artifacts?per_page=100").artifacts | Where-Object { $_.name -ceq $name -and !$_.expired })
if ($assets.Count -ne 1 -or $assets[0].digest -cnotmatch '^sha256:[0-9a-f]{64}$' -or $assets[0].size_in_bytes -gt 64MB) { throw 'Missing, ambiguous or invalid asset' }
$asset = $assets[0]
$dest = [IO.Path]::GetFullPath($Destination)
if (Test-Path -LiteralPath $dest) { throw 'Use a new destination; refusing to replace any existing files' }
$parent = if ($env:PI_SCRATCH_DIR) { $env:PI_SCRATCH_DIR } else { [IO.Path]::GetTempPath() }
$temp = Join-Path $parent ('native-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $temp | Out-Null
try {
    $zip = Join-Path $temp 'asset.zip'
    # PowerShell 5 redirects binary stdout as text. Copy the process byte stream instead.
    $proc = New-Object System.Diagnostics.Process
    $proc.StartInfo.FileName = (Get-Command gh.exe -CommandType Application | Select-Object -First 1).Source
    $proc.StartInfo.Arguments = "api --hostname github.com repos/$repo/actions/artifacts/$($asset.id)/zip"
    $proc.StartInfo.UseShellExecute = $false
    $proc.StartInfo.RedirectStandardOutput = $true
    $out = [IO.File]::Create($zip)
    try {
        if (!$proc.Start()) { throw 'Cannot launch GitHub CLI' }
        $proc.StandardOutput.BaseStream.CopyTo($out)
        $proc.WaitForExit()
        if ($proc.ExitCode) { throw 'Download failed' }
    } finally { $out.Dispose(); $proc.Dispose() }
    if ('sha256:' + (Get-FileHash $zip -Algorithm SHA256).Hash.ToLowerInvariant() -cne $asset.digest) { throw 'Artifact digest mismatch' }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = [IO.Compression.ZipFile]::OpenRead($zip)
    try {
        if ($archive.Entries.Count -ne 2) { throw 'Unexpected archive inventory' }
        foreach ($file in 'manifest.json','governance.exe') {
            $entry = $archive.GetEntry($file)
            if (!$entry -or $entry.Length -lt 1 -or $entry.Length -gt 64MB) { throw 'Invalid entry' }
            [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, (Join-Path $temp $file))
        }
    } finally { $archive.Dispose() }
    $manifest = Get-Content (Join-Path $temp 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    $exe = Join-Path $temp 'governance.exe'
    if ($manifest.source -cne $Commit -or $manifest.run -ne $RunId -or $manifest.attempt -ne $run.run_attempt -or
        $manifest.target -cne 'windows-x64' -or $manifest.sha256 -cne (Get-FileHash $exe -Algorithm SHA256).Hash.ToLowerInvariant()) { throw 'Manifest or executable mismatch' }
    New-Item -ItemType Directory -Path $dest | Out-Null
    foreach ($file in 'manifest.json','governance.exe') { [IO.File]::Copy((Join-Path $temp $file), (Join-Path $dest $file), $false) }
    $exe = Join-Path $dest 'governance.exe'
    if ((Get-FileHash $exe -Algorithm SHA256).Hash.ToLowerInvariant() -cne $manifest.sha256) { throw 'Final hash mismatch' }
    if ($Smoke) {
        $version = & $exe --version
        if ($LASTEXITCODE -or !$version.EndsWith(" $Commit")) { throw 'Executable source mismatch' }
        $version
    }
    Write-Output "Verified: $exe"
} finally { Remove-Item -LiteralPath $temp -Recurse -Force }
