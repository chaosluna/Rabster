# Telescopefish Server

Lightweight Node.js + TypeScript backend for querying platform quotas.

## Prerequisites

- Node.js >= 20
- npm >= 10

## Setup & Local Development

1. Install dependencies:
   ```sh
   cd server
   npm install
   ```

2. Configure environment variables:
   ```sh
   cp .env.example .env
   # Edit .env and set SERVER_ACCESS_TOKEN
   ```

3. Run in development mode (with hot reload):
   ```sh
   npm run dev
   ```

4. Build and run in production mode:
   ```sh
   npm run build
   npm start
   ```

5. Run tests:
   ```sh
   npm test
   ```

## API Endpoints

- `GET /api/health` — Health check (`200 OK`)
- `GET /api/quotas` — Query all configured platform quotas (requires `Authorization: Bearer <SERVER_ACCESS_TOKEN>`). Supports `?refresh=true` to bypass the 60s in-memory cache.

## Docker Deployment

```sh
cd server
docker build -t telescopefish-server .
docker run -d \
  --name telescopefish-server \
  -p 3000:3000 \
  -e SERVER_ACCESS_TOKEN=your-secret-token \
  telescopefish-server
```
