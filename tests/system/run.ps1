param(
  [string]$Dataset,
  [string]$UnknownLabels = '',
  [string]$FirmwareCompiler,
  [string]$RecorderPython
)
$ErrorActionPreference = 'Stop'
$taskRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$taskResults = Join-Path $PSScriptRoot 'results'
New-Item -ItemType Directory -Path $taskResults -Force | Out-Null
$taskStages = [Collections.Generic.List[object]]::new()
$taskFailed = $false
$taskPreviousApi = $env:VITE_API_URL
$taskPreviousZig = $env:ZIG_GLOBAL_CACHE_DIR
function Invoke-SystemCheck([string]$Name, [scriptblock]$Action, [int]$ExpectedExit = 0) {
  Write-Host "Running $Name..."
  $taskLog = Join-Path $taskResults ($Name + '.log')
  & $Action *> $taskLog
  $taskExit = $LASTEXITCODE
  $taskPass = $taskExit -eq $ExpectedExit
  $taskStages.Add([pscustomobject]@{name=$Name;passed=$taskPass;exit=$taskExit;expected_exit=$ExpectedExit;log=$taskLog})
  Get-Content -LiteralPath $taskLog -Tail 5 | Write-Host
  if (!$taskPass) { throw "$Name failed. See $taskLog" }
}
Push-Location $taskRoot
try {
  Invoke-SystemCheck 'backend' { Push-Location Backend; try { & npm test } finally { Pop-Location } }
  Invoke-SystemCheck 'frontend-unit' { Push-Location Frontend; try { & npm test } finally { Pop-Location } }
  Invoke-SystemCheck 'frontend-lint' { Push-Location Frontend; try { & npm run lint } finally { Pop-Location } }
  $env:VITE_API_URL = '/backend'
  Invoke-SystemCheck 'frontend-build' { Push-Location Frontend; try { & npm run build } finally { Pop-Location } }
  Invoke-SystemCheck 'frontend-api' { & node (Join-Path $PSScriptRoot 'frontend_api.cjs') }
  Invoke-SystemCheck 'frontend-preview' { & node (Join-Path $PSScriptRoot 'preview_smoke.cjs') }
  Invoke-SystemCheck 'ml-pipeline' { & node (Join-Path $PSScriptRoot 'ml_pipeline.cjs') }
  Invoke-SystemCheck 'capture-quality' { & node --test (Join-Path $PSScriptRoot 'capture_quality.test.cjs') }
  if ($RecorderPython) {
    Invoke-SystemCheck 'recorder-serial-cleanup' { & $RecorderPython -m unittest discover -s $PSScriptRoot -p 'serial_*_test.py' }
  }
  Invoke-SystemCheck 'ml-evaluation' { & node (Join-Path $PSScriptRoot 'evaluate_ml.cjs') --dataset (Join-Path $taskResults 'synthetic-dataset.json') --include-simulated --unknown-labels 'mystery load' }
  Invoke-SystemCheck 'reject-synthetic-as-real' { & node (Join-Path $PSScriptRoot 'evaluate_ml.cjs') --dataset (Join-Path $taskResults 'synthetic-dataset.json') } 2
  Invoke-SystemCheck 'live-scenarios' { & node (Join-Path $PSScriptRoot 'live_smoke.cjs') --start }
  if ($Dataset) {
    Invoke-SystemCheck 'real-dataset' { & node (Join-Path $PSScriptRoot 'evaluate_ml.cjs') --dataset $Dataset --unknown-labels $UnknownLabels }
  }
  if ($FirmwareCompiler) {
    $env:ZIG_GLOBAL_CACHE_DIR = Join-Path $taskResults 'zig-cache'
    Invoke-SystemCheck 'firmware-policy-and-v1-contract' { & (Join-Path $taskRoot 'Firmware\test\run_local_tests.ps1') -Compiler $FirmwareCompiler -Backend (Join-Path $taskRoot 'Backend') }
    foreach ($taskNativeSuite in @('battery','parked_channel2','two_pzem','dual_demo','fault_reporting','protection','remote_control')) {
      $taskNativeArgs = @{Compiler=$FirmwareCompiler}
      if ($taskNativeSuite -in @('fault_reporting','protection','remote_control')) {
        $taskNativeArgs.ArduinoJson = Join-Path $taskRoot 'Firmware\.pio\libdeps\esp32dev\ArduinoJson\src'
      }
      Invoke-SystemCheck "firmware-$taskNativeSuite" { & (Join-Path $taskRoot "Firmware\test\run_$($taskNativeSuite)_tests.ps1") @taskNativeArgs }
    }
  }
} catch {
  $taskFailed = $true
  Write-Host $_.Exception.Message
} finally {
  Pop-Location
  if ($null -eq $taskPreviousApi) { Remove-Item Env:VITE_API_URL -ErrorAction SilentlyContinue } else { $env:VITE_API_URL = $taskPreviousApi }
  if ($null -eq $taskPreviousZig) { Remove-Item Env:ZIG_GLOBAL_CACHE_DIR -ErrorAction SilentlyContinue } else { $env:ZIG_GLOBAL_CACHE_DIR = $taskPreviousZig }
  $taskSummary = [ordered]@{passed=(!$taskFailed);scope='Isolated local backend/frontend/ML and simulated controller. No Railway writes or hardware access.';stages=$taskStages.ToArray();real_dataset_supplied=[bool]$Dataset;firmware_native_checks_requested=[bool]$FirmwareCompiler;real_accuracy= $(if($Dataset){'See ml-real-report.json'}else{'NOT EVALUATED: no labeled real dataset supplied'});report_folder=$taskResults}
  $taskSummary | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $taskResults 'system-summary.json') -Encoding utf8
}
if ($taskFailed) { exit 1 }
Write-Host "PASS: local system checks. Reports: $taskResults"
if (!$Dataset) { Write-Host 'Real-world accuracy remains unmeasured until a labeled real dataset is supplied.' }
