#!/bin/bash

set -e

IMAGE_NAME="chatgpt-wrapper"
CONTAINER_NAME="chatgpt-wrapper-app"
PORT=3000

if [ ! -f ".env" ]; then
    echo "❌ Error: .env file not found!"
    echo "Please copy .env.example to .env and configure it."
    exit 1
fi

required_vars=("DESCOPE_PROJECT_ID")
for var in "${required_vars[@]}"; do
    if ! grep -q "^${var}=" .env; then
        echo "⚠️  Warning: ${var} not configured in .env"
        echo "The application may not work correctly without this."
    fi
done

echo "🔍 Checking for existing container..."
if docker ps -a --format '{{.Names}}' | grep -q "^${CONTAINER_NAME}$"; then
    echo "⏹️  Stopping existing container..."
    docker stop ${CONTAINER_NAME} 2>/dev/null || true
    docker rm ${CONTAINER_NAME} 2>/dev/null || true
fi

echo "🚀 Starting application..."
docker run -d \
    --name ${CONTAINER_NAME} \
    -p ${PORT}:3000 \
    -v "$(pwd)/data:/app/data" \
    -v "$(pwd)/.env:/app/.env:ro" \
    --restart unless-stopped \
    ${IMAGE_NAME}

echo "✅ Application started!"
echo ""
echo "📌 Container name: ${CONTAINER_NAME}"
echo "🌐 Access at: http://localhost:${PORT}"
echo ""
echo "Useful commands:"
echo "  docker logs -f ${CONTAINER_NAME}    # View logs"
echo "  docker stop ${CONTAINER_NAME}        # Stop the app"
echo "  docker restart ${CONTAINER_NAME}     # Restart the app"