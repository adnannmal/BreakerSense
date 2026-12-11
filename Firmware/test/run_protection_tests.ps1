param(
    [Parameter(Mandatory=$true)][string]$Compiler,
    [string]$Backend=(Join-Path $PSScriptRoot '..\..\Backend'),
    [string]$ArduinoJson=(Join-Path $PSScriptRoot '..\.pio\libdeps\esp32dev_dual_protection\ArduinoJson\src')
)
$ErrorActionPreference='Stop'
$taskFirmware=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$taskPrefix=@()
if([IO.Path]::GetFileNameWithoutExtension($Compiler) -eq 'zig'){$taskPrefix=@('c++','-target','x86_64-windows-gnu')}
foreach($taskName in @('protection_policy_test','fault_reporting_test')){
 $taskExe=Join-Path $PSScriptRoot "$taskName.exe"
 & $Compiler @taskPrefix '-std=c++11' '-Wall' '-Wextra' '-Werror' '-DBREAKER_LOCAL_PROTECTION=1' '-DBREAKER_FAULT_REPORTING=1' '-DBREAKER_REPORT_PARKED_CHANNEL2=1' '-DBREAKER_ENABLE_SECOND_PZEM=1' "-I$taskFirmware\include" "-I$ArduinoJson" (Join-Path $PSScriptRoot "$taskName.cpp") '-o' $taskExe
 if($LASTEXITCODE -ne 0){throw "$taskName compilation failed"}
 if($taskName -eq 'fault_reporting_test'){
  $taskPackets=& $taskExe
  if($LASTEXITCODE -ne 0){throw 'Protection/reporting assertions failed'}
  $taskFixtures=Join-Path $PSScriptRoot 'protection_fixtures.json'
  [IO.File]::WriteAllLines($taskFixtures,[string[]]$taskPackets,[Text.UTF8Encoding]::new($false))
 }else{& $taskExe;if($LASTEXITCODE -ne 0){throw 'Policy assertions failed'}}
}
foreach($taskContract in @('fault_event_contract.cjs','protection_demo_contract.cjs')){
 & node (Join-Path $PSScriptRoot $taskContract) ([IO.Path]::GetFullPath($Backend)) $taskFixtures
 if($LASTEXITCODE -ne 0){throw "$taskContract failed"}
}
