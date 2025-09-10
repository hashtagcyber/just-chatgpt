FROM node:18-alpine

WORKDIR /app

# Install build dependencies for native modules
RUN apk add --no-cache python3 make g++ sqlite sqlite-dev

# Copy package files
COPY package.json ./

# Install dependencies (compiles sqlite3 for container)
RUN npm install --production

# Copy application code
COPY src ./src

# Create data directory
RUN mkdir -p /app/data

# Set environment variable for database path
ENV DB_PATH=/app/data/app.db

EXPOSE 3000

CMD ["node", "src/server.js"]