<#
  Sets up Vision search on a team PC. Run by the installer (and safe to run again).

  Everything goes into %LOCALAPPDATA%\ProjectExplorer (survives app updates):
    runtime\python    Python managed by uv
    runtime\venv      search-only libraries (torch CUDA with a recent NVIDIA driver, CPU otherwise)
    models\           SigLIP 2, downloaded from Hugging Face (same folder the app reads)
    runtime\setup.json / setup.log

  Steps already done are skipped, so an update only downloads what changed.
  Exit code 0 = ready.
#>
param(
  [Parameter(Mandatory = $true)][string]$ServiceDir,
  [string]$Root = $(if ($env:PE_VISION_LOCAL) { $env:PE_VISION_LOCAL } else { Join-Path $env:LOCALAPPDATA 'ProjectExplorer' }),
  [ValidateSet('auto', 'cpu', 'cu130')][string]$Backend = 'auto'
)

$ErrorActionPreference = 'Stop'
$PythonVersion = '3.11'
$MinCudaDriver = [version]'580.0'   # CUDA 13 (cu130 wheels) needs driver 580+
$MinCompute = [version]'7.5'        # ...and a Turing card or newer (RTX 20xx, GTX 16xx and up)

$runtime = Join-Path $Root 'runtime'
$venv = Join-Path $runtime 'venv'
$venvPython = Join-Path $venv 'Scripts\python.exe'
$marker = Join-Path $runtime 'setup.json'
$logFile = Join-Path $runtime 'setup.log'
$uv = Join-Path $ServiceDir 'runtime\uv.exe'
$requirements = Join-Path $ServiceDir 'runtime\requirements-search.txt'

New-Item -ItemType Directory -Force -Path $runtime | Out-Null
"=== $(Get-Date -Format s) setup from $ServiceDir" | Out-File -FilePath $logFile -Encoding utf8

# Straight to stdout (the installer reads it), never to the pipeline: Write-Output
# inside a function would become part of that function's return value.
function Log([string]$text) {
  [Console]::Out.WriteLine($text)
  Add-Content -Path $logFile -Value $text -Encoding utf8
}

# Runs a program, streaming its output (stdout and stderr) to the installer and the log.
function Invoke-Logged([string]$exe, [string[]]$argList) {
  $previous = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    & $exe @argList 2>&1 | ForEach-Object {
      # stderr lines arrive as ErrorRecords; an empty one prints as its type name.
      $line = if ($_ -is [System.Management.Automation.ErrorRecord]) { $_.Exception.Message } else { "$_" }
      if ($line -and $line.Trim()) { Log "  $line" }
    }
    $code = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $previous
  }
  if ($code -ne 0) { throw "$([IO.Path]::GetFileName($exe)) failed with exit code $code" }
}

function Get-TorchBackend {
  if ($Backend -ne 'auto') { return $Backend }
  try {
    $line = & nvidia-smi --query-gpu=name,compute_cap,driver_version --format=csv,noheader 2>$null | Select-Object -First 1
  } catch {
    $line = $null
  }
  if (-not $line) {
    Log 'No NVIDIA GPU found: search will run on the CPU.'
    return 'cpu'
  }
  try {
    $parts = $line -split ','
    $name = $parts[0].Trim()
    $compute = [version]($parts[1].Trim())
    $driver = [version]($parts[-1].Trim())
  } catch {
    Log "Could not read the NVIDIA GPU details ($line): search will run on the CPU."
    return 'cpu'
  }
  if ($compute -lt $MinCompute) {
    Log "NVIDIA GPU found: $name (compute $compute), too old for the CUDA libraries. Search will run on the CPU."
    return 'cpu'
  }
  if ($driver -ge $MinCudaDriver) {
    Log "NVIDIA GPU found: $name (driver $driver): installing the CUDA libraries."
    return 'cu130'
  }
  Log "NVIDIA GPU found: $name, but driver $driver is older than $MinCudaDriver. Search will run on the CPU (update the driver and run the installer again to use the GPU)."
  return 'cpu'
}

try {
  if (-not (Test-Path $uv)) { throw "Missing $uv" }
  if (-not (Test-Path $requirements)) { throw "Missing $requirements" }

  $env:UV_PYTHON_INSTALL_DIR = Join-Path $runtime 'python'
  $env:UV_CACHE_DIR = Join-Path $runtime 'uv-cache'
  $env:UV_PYTHON_PREFERENCE = 'only-managed'   # never pick up a Python installed on the PC
  $env:UV_NO_PROGRESS = '1'

  $torch = Get-TorchBackend
  if ($torch -notin @('cpu', 'cu130')) { throw "Unexpected torch backend: $torch" }
  $hash = (Get-FileHash -Algorithm SHA256 -Path $requirements).Hash
  $state = $null
  if (Test-Path $marker) {
    try { $state = Get-Content $marker -Raw | ConvertFrom-Json } catch { $state = $null }
  }

  # 1. Python and the search libraries.
  if ($state -and $state.requirements -eq $hash -and $state.torch -eq $torch -and (Test-Path $venvPython)) {
    Log 'Search libraries are up to date.'
  } else {
    Log "Installing Python $PythonVersion..."
    Invoke-Logged $uv @('python', 'install', $PythonVersion, '--no-bin')
    if (-not (Test-Path $venvPython)) {
      Invoke-Logged $uv @('venv', $venv, '--python', $PythonVersion)
    }
    Log "Installing the search libraries ($torch). This is the largest download..."
    Invoke-Logged $uv @('pip', 'sync', '--python', $venvPython, '--torch-backend', $torch, $requirements)
    # The downloaded wheels are no longer needed: the venv has its own copy.
    Invoke-Logged $uv @('cache', 'clean')
  }

  # 2. Check the libraries load (GPU or CPU), then the SigLIP model: the only model
  #    search uses. It is public on Hugging Face: no account or token needed.
  $env:PE_VISION_LOCAL = $Root
  $env:PYTHONIOENCODING = 'utf-8'
  $env:PYTHONUNBUFFERED = '1'
  Push-Location $ServiceDir
  try {
    Invoke-Logged $venvPython @('-m', 'pe_vision.fetch_models')
  } finally {
    Pop-Location
  }

  @{ requirements = $hash; torch = $torch; python = $PythonVersion; finishedAt = (Get-Date -Format s) } |
    ConvertTo-Json | Out-File -FilePath $marker -Encoding utf8
  Log 'Vision search is ready.'
  exit 0
} catch {
  Log "ERROR: $($_.Exception.Message)"
  exit 1
}
