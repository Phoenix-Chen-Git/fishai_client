# Run from any directory on a Windows runner with the MSVC Rust toolchain.
[CmdletBinding()]
param(
    [string]$OutputDir = ''
)

$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'Building fish-native-win.exe requires Windows.' }

$scriptDir = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
if (-not $OutputDir) { $OutputDir = Join-Path $scriptDir '..\..\resources\bin' }

$manifest = Join-Path $scriptDir 'Cargo.toml'
$target = Join-Path $scriptDir 'target'
$triple = rustc --print host-tuple
if ($LASTEXITCODE -ne 0 -or $triple -notlike '*-pc-windows-msvc') {
    throw 'Select a Windows MSVC Rust toolchain.'
}
$cargoArgs = @('--release', '--locked', '--manifest-path', $manifest, '--target-dir', $target, '--target', $triple)
$previousFlags = $env:RUSTFLAGS
try {
    # An explicit target keeps the static CRT flag off host-side proc macros.
    $env:RUSTFLAGS = "$previousFlags -C target-feature=+crt-static".Trim()
    cargo test @cargoArgs
    if ($LASTEXITCODE -ne 0) { throw "cargo test failed ($LASTEXITCODE)" }
    cargo build @cargoArgs
    if ($LASTEXITCODE -ne 0) { throw "cargo build failed ($LASTEXITCODE)" }
    $exe = Join-Path $target "$triple\release\fish-native-win.exe"
    New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null
    Copy-Item -LiteralPath $exe -Destination $OutputDir -Force
    Write-Host "Built $(Join-Path $OutputDir 'fish-native-win.exe')"
} finally {
    $env:RUSTFLAGS = $previousFlags
}
