#!/bin/bash

set -e

IMAGE_NAME="chatgpt-wrapper"

echo "🚀 Starting build process..."

echo "🐳 Building Docker image..."
docker build -t ${IMAGE_NAME} .

echo "✅ Build complete!"
echo ""
echo "To run the application:"
echo "  1. Copy .env.example to .env and configure it"
echo "  2. Run ./run.sh"
echo ""
echo "Then open http://localhost:3000 in your browser"