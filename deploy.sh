#!/bin/bash
# Deploy chain-poem-snap to host.neynar.app
# Usage: bash deploy.sh

set -e

echo "📦 Packaging..."
cd "$(dirname "$0")"
tar czf /tmp/chain-poem-snap.tar.gz \
  --exclude='./node_modules' \
  --exclude='./dist' \
  --exclude='./src/server.ts' \
  .

echo "🚀 Deploying to host.neynar.app..."
RESPONSE=$(curl -s -X POST https://api.host.neynar.app/v1/deploy \
  -F "files=@/tmp/chain-poem-snap.tar.gz" \
  -F "projectName=chain-poem-snap" \
  -F "framework=hono" \
  -F 'env={"SNAP_PUBLIC_BASE_URL":"https://chain-poem-snap.host.neynar.app"}' \
  -F "description=Chain Poem snap — 9 poets, 9 lines, one poem")

echo "$RESPONSE" | python3 -m json.tool 2>/dev/null || echo "$RESPONSE"

# Extract key fields
API_KEY=$(echo "$RESPONSE" | grep -o '"apiKey":"[^"]*"' | cut -d'"' -f4)
PROJECT_ID=$(echo "$RESPONSE" | grep -o '"projectId":"[^"]*"' | cut -d'"' -f4)
DEPLOYMENT_ID=$(echo "$RESPONSE" | grep -o '"deploymentId":"[^"]*"' | cut -d'"' -f4)
STATUS=$(echo "$RESPONSE" | grep -o '"deployStatus":"[^"]*"' | cut -d'"' -f4)

if [ -n "$API_KEY" ]; then
  echo ""
  echo "✅ First deploy! Saving API key..."
  echo "$API_KEY" > .api-key
  echo "API key saved to .api-key — keep this safe for future deploys."
fi

if [ "$STATUS" = "ready" ]; then
  echo "✅ Live at: https://chain-poem-snap.host.neynar.app"
  exit 0
fi

if [ "$STATUS" = "building" ] && [ -n "$PROJECT_ID" ] && [ -n "$DEPLOYMENT_ID" ]; then
  echo "⏳ Building... polling status..."
  KEY="${API_KEY:-$(cat .api-key 2>/dev/null)}"
  for i in {1..30}; do
    sleep 5
    POLL=$(curl -s "https://api.host.neynar.app/v1/projects/$PROJECT_ID/deploy/$DEPLOYMENT_ID" \
      -H "Authorization: Bearer $KEY")
    POLL_STATUS=$(echo "$POLL" | grep -o '"deployStatus":"[^"]*"' | cut -d'"' -f4)
    echo "  Status: $POLL_STATUS"
    if [ "$POLL_STATUS" = "ready" ]; then
      echo "✅ Live at: https://chain-poem-snap.host.neynar.app"
      exit 0
    elif [ "$POLL_STATUS" = "error" ]; then
      echo "❌ Build failed:"
      echo "$POLL" | python3 -m json.tool 2>/dev/null || echo "$POLL"
      exit 1
    fi
  done
  echo "⚠️  Timed out waiting. Check manually."
fi
