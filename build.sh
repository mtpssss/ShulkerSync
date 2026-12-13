#!/bin/bash
# Build script for Minecraft Server Launcher (Linux/macOS)

set -e

GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
CYAN='\033[0;36m'
NC='\033[0m' # No Color

echo -e "${GREEN}===========================================${NC}"
echo -e "${GREEN}  Minecraft Server Launcher - Build Script${NC}"
echo -e "${GREEN}===========================================${NC}"
echo ""

# Check prerequisites
check_prerequisites() {
    echo -e "${CYAN}Checking prerequisites...${NC}"
    
    local errors=0
    
    if ! command -v node &> /dev/null; then
        echo -e "${RED}  ✗ Node.js not found. Install from https://nodejs.org/${NC}"
        errors=$((errors + 1))
    else
        echo -e "${GREEN}  ✓ Node.js: $(node --version)${NC}"
    fi
    
    if ! command -v npm &> /dev/null; then
        echo -e "${RED}  ✗ npm not found${NC}"
        errors=$((errors + 1))
    else
        echo -e "${GREEN}  ✓ npm: $(npm --version)${NC}"
    fi
    
    if ! command -v cargo &> /dev/null; then
        echo -e "${RED}  ✗ Rust not found. Install from https://rustup.rs/${NC}"
        errors=$((errors + 1))
    else
        echo -e "${GREEN}  ✓ Rust: $(cargo --version)${NC}"
    fi
    
    if ! command -v git &> /dev/null; then
        echo -e "${RED}  ✗ Git not found. Install from https://git-scm.com/${NC}"
        errors=$((errors + 1))
    else
        echo -e "${GREEN}  ✓ Git: $(git --version)${NC}"
    fi
    
    if [ $errors -gt 0 ]; then
        echo -e "${RED}Missing prerequisites. Please install them first.${NC}"
        exit 1
    fi
    
    echo -e "${GREEN}All prerequisites satisfied!${NC}"
    echo ""
}

# Install npm dependencies
install_npm_deps() {
    echo -e "${CYAN}Installing npm dependencies...${NC}"
    npm install
    echo -e "${GREEN}  ✓ npm dependencies installed${NC}"
    echo ""
}

# Generate icons
generate_icons() {
    echo -e "${CYAN}Generating icons...${NC}"
    
    # Install sharp if needed
    if ! npm list sharp &> /dev/null; then
        echo -e "${YELLOW}  Installing sharp...${NC}"
        npm install --save-dev sharp
    fi
    
    node generate-icons.js
    echo -e "${GREEN}  ✓ Icons generated${NC}"
    echo ""
}

# Build Tauri app
build_tauri() {
    local dev_mode=$1
    
    echo -e "${CYAN}Building Tauri application...${NC}"
    
    if [ "$dev_mode" = true ]; then
        echo -e "${YELLOW}Starting development server...${NC}"
        npm run tauri dev
    else
        npm run tauri build
        echo -e "${GREEN}  ✓ Build completed!${NC}"
        
        # Find output
        output_dir="src-tauri/target/release/bundle"
        if [ -d "$output_dir" ]; then
            echo ""
            echo -e "${GREEN}Installers created:${NC}"
            find "$output_dir" -type f \( -name "*.deb" -o -name "*.AppImage" -o -name "*.dmg" -o -name "*.tar.gz" \) 2>/dev/null | while read -r file; do
                echo -e "${CYAN}  $file${NC}"
            done
        fi
    fi
}

# Parse arguments
SKIP_DEPS=false
SKIP_ICONS=false
DEV_MODE=false

while [[ $# -gt 0 ]]; do
    case $1 in
        --skip-deps) SKIP_DEPS=true; shift ;;
        --skip-icons) SKIP_ICONS=true; shift ;;
        --dev) DEV_MODE=true; shift ;;
        *) echo "Unknown option: $1"; exit 1 ;;
    esac
done

# Run
check_prerequisites

if [ "$SKIP_DEPS" = false ]; then
    install_npm_deps
fi

if [ "$SKIP_ICONS" = false ]; then
    generate_icons
fi

build_tauri "$DEV_MODE"

echo ""
echo -e "${GREEN}===========================================${NC}"
echo -e "${GREEN}  Done!${NC}"
echo -e "${GREEN}===========================================${NC}"