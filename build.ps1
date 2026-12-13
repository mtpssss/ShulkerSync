<# 
.SYNOPSIS
    Build script for Minecraft Server Launcher (Windows PowerShell)

.DESCRIPTION
    Installs dependencies, generates icons, and builds the Tauri application.
#>

param(
    [switch]$SkipDeps,
    [switch]$SkipIcons,
    [switch]$Dev
)

Write-Host "===========================================" -ForegroundColor Green
Write-Host "  Minecraft Server Launcher - Build Script" -ForegroundColor Green
Write-Host "===========================================" -ForegroundColor Green
Write-Host ""

# Check prerequisites
function Check-Prerequisites {
    Write-Host "Checking prerequisites..." -ForegroundColor Cyan
    
    $errors = @()
    
    # Node.js
    if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
        $errors += "Node.js not found. Install from https://nodejs.org/"
    } else {
        $nodeVersion = node --version
        Write-Host "  ✓ Node.js: $nodeVersion" -ForegroundColor Green
    }
    
    # npm
    if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
        $errors += "npm not found"
    } else {
        $npmVersion = npm --version
        Write-Host "  ✓ npm: $npmVersion" -ForegroundColor Green
    }
    
    # Rust
    if (-not (Get-Command cargo -ErrorAction SilentlyContinue)) {
        $errors += "Rust not found. Install from https://rustup.rs/"
    } else {
        $rustVersion = cargo --version
        Write-Host "  ✓ Rust: $rustVersion" -ForegroundColor Green
    }
    
    # Git
    if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
        $errors += "Git not found. Install from https://git-scm.com/"
    } else {
        $gitVersion = git --version
        Write-Host "  ✓ Git: $gitVersion" -ForegroundColor Green
    }
    
    if ($errors.Count -gt 0) {
        Write-Host "" -ForegroundColor Red
        Write-Host "Missing prerequisites:" -ForegroundColor Red
        $errors | ForEach-Object { Write-Host "  ✗ $_" -ForegroundColor Red }
        exit 1
    }
    
    Write-Host "All prerequisites satisfied!" -ForegroundColor Green
    Write-Host ""
}

# Install npm dependencies
function Install-NpmDeps {
    Write-Host "Installing npm dependencies..." -ForegroundColor Cyan
    try {
        npm install
        Write-Host "  ✓ npm dependencies installed" -ForegroundColor Green
    } catch {
        Write-Host "  ✗ Failed to install npm dependencies" -ForegroundColor Red
        exit 1
    }
    Write-Host ""
}

# Generate icons
function Generate-Icons {
    Write-Host "Generating icons..." -ForegroundColor Cyan
    try {
        # Check if sharp is available
        if (-not (Get-Command npx -ErrorAction SilentlyContinue)) {
            Write-Host "  Installing sharp..." -ForegroundColor Yellow
            npm install --save-dev sharp
        }
        node generate-icons.js
        Write-Host "  ✓ Icons generated" -ForegroundColor Green
    } catch {
        Write-Host "  ✗ Failed to generate icons" -ForegroundColor Red
        Write-Host "  You can manually create icons in src-tauri/icons/" -ForegroundColor Yellow
    }
    Write-Host ""
}

# Build Tauri app
function Build-Tauri {
    Write-Host "Building Tauri application..." -ForegroundColor Cyan
    
    if ($Dev) {
        Write-Host "Starting development server..." -ForegroundColor Yellow
        npm run tauri dev
    } else {
        try {
            npm run tauri build
            Write-Host "  ✓ Build completed!" -ForegroundColor Green
            
            # Find output
            $outputDir = "src-tauri\target\release\bundle"
            if (Test-Path $outputDir) {
                $installers = Get-ChildItem -Path $outputDir -Recurse -Filter "*.msi", "*.exe", "*.zip" -ErrorAction SilentlyContinue
                if ($installers) {
                    Write-Host "" -ForegroundColor Green
                    Write-Host "Installers created:" -ForegroundColor Green
                    $installers | ForEach-Object { Write-Host "  $_" -ForegroundColor Cyan }
                }
            }
        } catch {
            Write-Host "  ✗ Build failed" -ForegroundColor Red
            exit 1
        }
    }
}

# Main
Check-Prerequisites

if (-not $SkipDeps) {
    Install-NpmDeps
}

if (-not $SkipIcons) {
    Generate-Icons
}

Build-Tauri

Write-Host ""
Write-Host "===========================================" -ForegroundColor Green
Write-Host "  Done!" -ForegroundColor Green
Write-Host "===========================================" -ForegroundColor Green