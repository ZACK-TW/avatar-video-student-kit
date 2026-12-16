[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$ProjectPath
)

$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path -LiteralPath $ProjectPath).Path
$manifestPath = Join-Path $projectRoot 'video.project.json'
$errors = [System.Collections.Generic.List[string]]::new()
$warnings = [System.Collections.Generic.List[string]]::new()

function Add-Error([string]$Message) { $script:errors.Add($Message) }
function Add-Warning([string]$Message) { $script:warnings.Add($Message) }
function Test-PositiveInteger($Value) {
    return $null -ne $Value -and $Value -is [ValueType] -and [double]$Value -eq [math]::Floor([double]$Value) -and [double]$Value -gt 0
}
function Test-NonNegativeInteger($Value) {
    return $null -ne $Value -and $Value -is [ValueType] -and [double]$Value -eq [math]::Floor([double]$Value) -and [double]$Value -ge 0
}
function Test-SafeRelativePath([string]$RelativePath) {
    if ([string]::IsNullOrWhiteSpace($RelativePath) -or [IO.Path]::IsPathRooted($RelativePath)) { return $false }
    $candidate = [IO.Path]::GetFullPath((Join-Path $projectRoot $RelativePath))
    $rootWithSeparator = $projectRoot.TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
    return $candidate.StartsWith($rootWithSeparator, [StringComparison]::OrdinalIgnoreCase)
}

if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) {
    Write-Error "Missing manifest: $manifestPath"
}

try {
    $manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
} catch {
    Write-Error "Invalid JSON in ${manifestPath}: $($_.Exception.Message)"
}

if ($manifest.schemaVersion -ne 1) { Add-Error 'schemaVersion must be 1.' }
if ([string]::IsNullOrWhiteSpace([string]$manifest.id)) { Add-Error 'id is required.' }
if ($null -eq $manifest.output) { Add-Error 'output is required.' }
if ($null -eq $manifest.renderer) { Add-Error 'renderer is required.' }
if ($null -eq $manifest.scenes) { Add-Error 'scenes is required.' }

if ($null -ne $manifest.output) {
    foreach ($field in @('width', 'height', 'fps', 'durationFrames')) {
        if (-not (Test-PositiveInteger $manifest.output.$field)) {
            Add-Error "output.$field must be a positive integer."
        }
    }
}

if ($null -ne $manifest.renderer) {
    if ([string]::IsNullOrWhiteSpace([string]$manifest.renderer.type)) {
        Add-Error 'renderer.type is required.'
    }
    $entry = [string]$manifest.renderer.entry
    if (-not (Test-SafeRelativePath $entry)) {
        Add-Error 'renderer.entry must be a safe relative path inside the project.'
    } elseif (-not (Test-Path -LiteralPath (Join-Path $projectRoot $entry) -PathType Leaf)) {
        Add-Error "renderer.entry does not exist: $entry"
    }
}

$sceneIds = @{}
$scenes = @($manifest.scenes)
if ($scenes.Count -eq 0) { Add-Error 'At least one scene is required.' }
foreach ($scene in $scenes) {
    $id = [string]$scene.id
    if ([string]::IsNullOrWhiteSpace($id)) {
        Add-Error 'Every scene requires an id.'
    } elseif ($sceneIds.ContainsKey($id)) {
        Add-Error "Duplicate scene id: $id"
    } else {
        $sceneIds[$id] = $true
    }

    if (-not (Test-NonNegativeInteger $scene.startFrame)) {
        Add-Error "Scene '$id' startFrame must be a non-negative integer."
    }
    if (-not (Test-PositiveInteger $scene.durationFrames)) {
        Add-Error "Scene '$id' durationFrames must be a positive integer."
    }
    if ((Test-NonNegativeInteger $scene.startFrame) -and (Test-PositiveInteger $scene.durationFrames) -and (Test-PositiveInteger $manifest.output.durationFrames)) {
        $sceneEnd = [double]$scene.startFrame + [double]$scene.durationFrames
        if ($sceneEnd -gt [double]$manifest.output.durationFrames) {
            Add-Error "Scene '$id' exceeds output.durationFrames."
        }
    }
    if ([string]::IsNullOrWhiteSpace([string]$scene.purpose)) { Add-Warning "Scene '$id' has no purpose." }
    if ([string]::IsNullOrWhiteSpace([string]$scene.visualGrammar)) { Add-Warning "Scene '$id' has no visualGrammar." }
    if ([string]::IsNullOrWhiteSpace([string]$scene.motionCurrent)) { Add-Warning "Scene '$id' has no motionCurrent." }
}

$assetIds = @{}
foreach ($asset in @($manifest.assets)) {
    $id = [string]$asset.id
    if ([string]::IsNullOrWhiteSpace($id)) {
        Add-Error 'Every asset requires an id.'
    } elseif ($assetIds.ContainsKey($id)) {
        Add-Error "Duplicate asset id: $id"
    } else {
        $assetIds[$id] = $true
    }
    $src = [string]$asset.src
    if (-not (Test-SafeRelativePath $src)) {
        Add-Error "Asset '$id' src must be a safe relative path inside the project."
    } elseif (-not (Test-Path -LiteralPath (Join-Path $projectRoot $src) -PathType Leaf)) {
        Add-Error "Asset '$id' does not exist: $src"
    }
    if ([string]::IsNullOrWhiteSpace([string]$asset.rights) -and [string]::IsNullOrWhiteSpace([string]$asset.provenance)) {
        Add-Warning "Asset '$id' has no rights or provenance field."
    }
}

$fontIds = @{}
foreach ($font in @($manifest.fonts)) {
    $id = [string]$font.id
    if ([string]::IsNullOrWhiteSpace($id)) {
        Add-Error 'Every font requires an id.'
    } elseif ($fontIds.ContainsKey($id)) {
        Add-Error "Duplicate font id: $id"
    } else {
        $fontIds[$id] = $true
    }

    if ([string]::IsNullOrWhiteSpace([string]$font.family)) {
        Add-Error "Font '$id' requires a family."
    }
    if ([string]::IsNullOrWhiteSpace([string]$font.licenseType)) {
        Add-Error "Font '$id' requires a licenseType."
    } elseif ([string]$font.licenseType -eq 'unknown') {
        Add-Warning "Font '$id' has unknown licensing and must not be used for formal commercial delivery."
    }

    $fontFiles = @($font.files)
    if ($fontFiles.Count -eq 0) {
        Add-Error "Font '$id' requires at least one file."
    }
    foreach ($fontFile in $fontFiles) {
        $relativeFontPath = [string]$fontFile
        if (-not (Test-SafeRelativePath $relativeFontPath)) {
            Add-Error "Font '$id' file must be a safe relative path inside the project: $relativeFontPath"
        } elseif (-not (Test-Path -LiteralPath (Join-Path $projectRoot $relativeFontPath) -PathType Leaf)) {
            Add-Error "Font '$id' file does not exist: $relativeFontPath"
        }
    }

    $licenseProof = [string]$font.licenseProof
    if (-not [string]::IsNullOrWhiteSpace($licenseProof)) {
        if (-not (Test-SafeRelativePath $licenseProof)) {
            Add-Error "Font '$id' licenseProof must be a safe relative path inside the project."
        } elseif (-not (Test-Path -LiteralPath (Join-Path $projectRoot $licenseProof) -PathType Leaf)) {
            Add-Error "Font '$id' licenseProof does not exist: $licenseProof"
        }
    } else {
        Add-Warning "Font '$id' has no licenseProof."
    }

    if ($null -eq $font.redistribution) {
        Add-Warning "Font '$id' does not declare redistribution true/false."
    }
}

$glslFiles = @(Get-ChildItem -LiteralPath $projectRoot -Recurse -File -Include *.glsl,*.frag -ErrorAction SilentlyContinue)
if ($glslFiles.Count -gt 0) {
    $glslTools = Join-Path $PSScriptRoot 'glsl_tools.mjs'
    if (Test-Path -LiteralPath $glslTools -PathType Leaf) {
        $glslArgs = @($glslTools, 'check', '--compact') + ($glslFiles | ForEach-Object { $_.FullName })
        $glslOut = & node @glslArgs 2>&1
        if ($LASTEXITCODE -ne 0) {
            Add-Error ("GLSL check failed on project shader(s): " + ($glslOut -join ' | '))
        }
    }
}

foreach ($warning in $warnings) { Write-Warning $warning }
if ($errors.Count -gt 0) {
    foreach ($problem in $errors) { Write-Host "ERROR: $problem" -ForegroundColor Red }
    Write-Error "Project validation failed with $($errors.Count) error(s)."
}

Write-Host "PASS: $manifestPath" -ForegroundColor Green
Write-Host "Scenes: $($scenes.Count) | Assets: $(@($manifest.assets).Count) | Fonts: $(@($manifest.fonts).Count) | Warnings: $($warnings.Count)"
