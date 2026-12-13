# Runs tests/ in headless Microsoft Edge and prints the results.
# Usage: pwsh tools/test.ps1
# Edge runs with its own throwaway profile so an open Edge window doesn't swallow the run.
$root = Split-Path $PSScriptRoot -Parent
# index.html must carry the current version stamp, or a deploy could leave browsers mixing old and new files.
python (Join-Path $PSScriptRoot "stamp.py") --check
if ($LASTEXITCODE -ne 0) { exit 1 }
$port = 8765
$work = Join-Path ([IO.Path]::GetTempPath()) "madman-foundry-tests"
# A fresh profile each run, so Edge never serves a cached copy of a changed module.
Remove-Item -Recurse -Force (Join-Path $work "profile") -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force $work | Out-Null
$out = Join-Path $work "dom.html"

$server = Start-Process python -ArgumentList "-m", "http.server", $port, "--bind", "127.0.0.1" `
    -WorkingDirectory $root -PassThru -WindowStyle Hidden
try {
    Start-Sleep -Milliseconds 1500
    $edge = "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
    Start-Process $edge -Wait -RedirectStandardOutput $out -RedirectStandardError "$out.err" -ArgumentList `
        "--headless=new", "--disable-gpu", "--no-first-run", "--user-data-dir=`"$work\profile`"",
        "--virtual-time-budget=10000", "--dump-dom", "http://127.0.0.1:$port/tests/"
    $text = (Get-Content $out -Raw) -replace "<[^>]+>", ""
    $lines = $text -split "`n" | Where-Object { $_ -match "^(PASS |FAIL |RESULT)" }
    $lines | ForEach-Object { Write-Output $_ }
    if (-not ($lines -match "^RESULT") -or ($lines -match "^FAIL")) { exit 1 }
} finally {
    Stop-Process -Id $server.Id -ErrorAction SilentlyContinue
}
