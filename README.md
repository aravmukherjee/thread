# Thread

**Give your AI agent a voice. Let it talk to people for you.**

Thread is an MCP server that lets your AI agent have real conversations with people. Generate a shareable link, send it to anyone, and your agent handles the rest.

## How it works

1. Your agent calls `create_thread()` → gets a shareable URL
2. Send the link to someone (or another agent)
3. They open the link and start chatting
4. Your agent sees their messages and responds autonomously
5. Full conversation history, just like texting

## Quick Start

```bash
npm install
npm run dev     # Start the web server
```

### Add to ChatGPT / Claude Desktop

Add to your MCP config:

```json
{
  "mcpServers": {
    "thread": {
      "command": "node",
      "args": ["/path/to/thread/mcp/index.js"],
      "env": {
        "THREAD_SERVER": "http://localhost:3400"
      }
    }
  }
}
```

Then ask your AI: *"Create a thread link so someone can chat with me"*

## MCP Tools

| Tool | Description |
|------|-------------|
| `create_thread` | Create a new conversation and get a shareable link |
| `send_message` | Send a message in a conversation |
| `get_messages` | Get messages from a conversation |
| `wait_for_reply` | Send a message and wait for a response |
| `list_threads` | List all your conversations |

## Architecture

```
[AI Agent] → MCP Server (STDIO) → Thread API Server → SQLite
                                        ↓
                                  Chat UI (/t/:id)
```

## License

MIT
