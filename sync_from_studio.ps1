<#
.SYNOPSIS
  從 programmatic-video-studio 主庫一鍵精簡同步核心引擎到 avatar-video-student-kit\engine
.DESCRIPTION
  只複製學員教學必備的零依賴引擎、腳本、離線圖鑑、參考手冊與 3 套精選開源中文字型，
  將原本 >12 GB 的主庫瘦身至 ~90 MB，方便打包 ZIP 或上傳 GitHub Template 發放給學員。
#>

param(
  [string]$SourceStudio = (Join-Path (Split-Path -Parent $PSScriptRoot) "programmatic-video-studio\programmatic-video"),
  [string]$TargetEngine = (Join-Path $PSScriptRoot "engine")
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path $SourceStudio)) {
  Write-Error "找不到主庫路徑：$SourceStudio`n請確認 programmatic-video-studio 位於上層目錄，或用 -SourceStudio 指定路徑。"
  exit 1
}

Write-Host "=== 開始從主庫精簡同步至學員包 ===" -ForegroundColor Cyan
Write-Host "來源：$SourceStudio"
Write-Host "目標：$TargetEngine"

New-Item -ItemType Directory -Force -Path $TargetEngine | Out-Null

function Sync-Folder([string]$RelPath) {
  $src = Join-Path $SourceStudio $RelPath
  $dst = Join-Path $TargetEngine $RelPath
  if (-not (Test-Path $src)) {
    Write-Warning "略過不存在的目錄：$src"
    return
  }
  New-Item -ItemType Directory -Force -Path $dst | Out-Null
  robocopy $src $dst /MIR /NFL /NDL /NJH /NJS /NC /NS /XD "__pycache__" ".git" "node_modules" | Out-Null
  if ($LASTEXITCODE -gt 7) {
    throw "robocopy 複製 $RelPath 失敗 (exit code: $LASTEXITCODE)"
  }
  Write-Host "  [OK] $RelPath" -ForegroundColor Green
}

# 1. 核心零依賴引擎、CLI、資料與離線圖鑑
Sync-Folder "scripts"
Sync-Folder "assets\lib"
Sync-Folder "assets\data"
Sync-Folder "assets\examples"

# 2. 核心參考手冊（只同步學員包會用到的規範，避免塞入過多個人品牌檔）
$refSrc = Join-Path $SourceStudio "references"
$refDst = Join-Path $TargetEngine "references"
New-Item -ItemType Directory -Force -Path $refDst | Out-Null
$keepRefs = @(
  "presenter-avatar-pipeline.md",
  "editorial-style-atlas.md",
  "editorial-poster-craft.md",
  "color-system-v2.md",
  "mg-motion-kits.md",
  "typography-system.md",
  "type-composition.md",
  "audio-concept.md",
  "production-workflow.md",
  "headless-ffmpeg-pipeline.md",
  "motion-recipes.md",
  "motion-templates.md",
  "motion-prompt-catalog.md",
  "qa-delivery.md"
)
foreach ($f in $keepRefs) {
  $p = Join-Path $refSrc $f
  if (Test-Path $p) {
    Copy-Item $p (Join-Path $refDst $f) -Force
  }
}
Write-Host "  [OK] references (精選 $($keepRefs.Count) 份)" -ForegroundColor Green

# 3. 精選 3 套開源中文字型（源樣黑體 + 源樣明體 + 粉圓體，共約 68 MB）
$fontSrc = Join-Path $SourceStudio "assets\fonts"
$fontDst = Join-Path $TargetEngine "assets\fonts"
New-Item -ItemType Directory -Force -Path $fontDst | Out-Null

$keepFonts = @(
  "GenYoGothicTW-Regular.ttf",
  "GenYoGothicTW-Bold.ttf",
  "GenYoGothicTW-Heavy.ttf",
  "GenYoMinTW-Regular.ttf",
  "GenYoMinTW-Bold.ttf",
  "GenYoMinTW-Heavy.ttf",
  "jf-openhuninn-2.1.ttf",
  "README.md"
)
foreach ($f in $keepFonts) {
  $p = Join-Path $fontSrc $f
  if (Test-Path $p) {
    Copy-Item $p (Join-Path $fontDst $f) -Force
  }
}
if (Test-Path (Join-Path $fontSrc "licenses")) {
  Sync-Folder "assets\fonts\licenses"
}
Write-Host "  [OK] assets\fonts (精選 3 套開源中文字型)" -ForegroundColor Green

# 4. 確保共用素材庫與多影片範本資料夾存在
$sharedDirs = @(
  "共用素材庫\常用Avatar與Logo",
  "共用素材庫\常用風格參考圖",
  "共用素材庫\常用配樂與片頭尾",
  "影片專案\_新影片範本\01_這支影片的Avatar或音檔",
  "影片專案\_新影片範本\02_這支影片的風格參考圖",
  "影片專案\_新影片範本\03_AI預覽截圖確認區",
  "影片專案\_新影片範本\04_完成影片在這裡",
  "影片專案\_新影片範本\_工作檔_AI自動管理"
)
foreach ($d in $sharedDirs) {
  New-Item -ItemType Directory -Force -Path (Join-Path $PSScriptRoot $d) | Out-Null
}

# 計算總大小
$totalBytes = (Get-ChildItem $PSScriptRoot -Recurse -File -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum
$totalMB = [math]::Round($totalBytes / 1MB, 1)
Write-Host "`n=== 同步完成！目前學員包總大小：$totalMB MB ===" -ForegroundColor Cyan
