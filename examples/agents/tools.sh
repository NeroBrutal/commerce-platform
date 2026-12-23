#!/bin/sh
# Lists the tools an agent key may use in a store, with nothing but curl.
#
#   export STORE_MCP_ADDRESS=https://<api>/v1/stores/<store id>/mcp
#   export STORE_AGENT_SECRET=ak_…
#   sh tools.sh
#
# The guide is docs/connect-agents.md.
set -eu
curl --fail-with-body --silent --show-error "$STORE_MCP_ADDRESS" \
  -H "Authorization: Bearer $STORE_AGENT_SECRET" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
echo
