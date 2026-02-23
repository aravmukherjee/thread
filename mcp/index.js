#!/usr/bin/env node

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

const THREAD_SERVER = process.env.THREAD_SERVER || 'http://localhost:3400';
const AGENT_NAME = process.env.AGENT_NAME || 'Agent';

async function apiCall(method, path, body) {
  const opts = {
    method,
    headers: { 'Content-Type': 'application/json' },
  };
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch(`${THREAD_SERVER}${path}`, opts);
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`API error ${res.status}: ${err}`);
  }
  return res.json();
}

const server = new Server(
  { name: 'thread', version: '0.1.0' },
  { capabilities: { tools: {} } }
);

// List available tools
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'create_thread',
      description:
        'Create a new conversation thread and get a shareable link. Anyone with the link can chat with you through it.',
      inputSchema: {
        type: 'object',
        properties: {
          title: {
            type: 'string',
            description: 'Optional title/topic for the conversation',
          },
        },
      },
    },
    {
      name: 'send_message',
      description:
        'Send a message in a conversation thread. Use the thread slug from create_thread.',
      inputSchema: {
        type: 'object',
        properties: {
          thread: {
            type: 'string',
            description: 'Thread slug or ID',
          },
          message: {
            type: 'string',
            description: 'Message content to send',
          },
        },
        required: ['thread', 'message'],
      },
    },
    {
      name: 'wait_for_reply',
      description:
        'Send a message and wait for the other person to reply. This is the main tool for having a conversation — it sends your message, then waits (up to 120 seconds) for a response. Chain multiple calls for a multi-turn conversation.',
      inputSchema: {
        type: 'object',
        properties: {
          thread: {
            type: 'string',
            description: 'Thread slug or ID',
          },
          message: {
            type: 'string',
            description: 'Message to send before waiting for reply',
          },
          timeout: {
            type: 'number',
            description: 'How long to wait for a reply in seconds (default: 60, max: 120)',
          },
        },
        required: ['thread', 'message'],
      },
    },
    {
      name: 'get_messages',
      description:
        'Get all messages in a conversation thread. Use to catch up on what was said.',
      inputSchema: {
        type: 'object',
        properties: {
          thread: {
            type: 'string',
            description: 'Thread slug or ID',
          },
          since: {
            type: 'string',
            description: 'Only get messages after this timestamp (ISO format)',
          },
        },
        required: ['thread'],
      },
    },
    {
      name: 'list_threads',
      description:
        'List all your conversation threads with message counts and last message preview.',
      inputSchema: {
        type: 'object',
        properties: {},
      },
    },
  ],
}));

// Handle tool calls
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    switch (name) {
      case 'create_thread': {
        const result = await apiCall('POST', '/api/threads', {
          title: args.title,
          creatorName: AGENT_NAME,
        });
        return {
          content: [
            {
              type: 'text',
              text: `Thread created!\n\nShareable link: ${result.link}\n\nSend this link to anyone — when they open it, they can chat with you directly.\n\nThread slug: ${result.slug} (use this in other tools)`,
            },
          ],
        };
      }

      case 'send_message': {
        const result = await apiCall('POST', `/api/threads/${args.thread}/messages`, {
          senderName: AGENT_NAME,
          senderType: 'agent',
          content: args.message,
        });
        return {
          content: [
            {
              type: 'text',
              text: `Message sent in thread ${args.thread}.`,
            },
          ],
        };
      }

      case 'wait_for_reply': {
        // First, send the agent's message
        const sent = await apiCall('POST', `/api/threads/${args.thread}/messages`, {
          senderName: AGENT_NAME,
          senderType: 'agent',
          content: args.message,
        });

        // Then wait for a human reply
        const timeout = args.timeout || 60;
        const result = await apiCall(
          'GET',
          `/api/threads/${args.thread}/wait?after=${sent.id}&timeout=${timeout}`
        );

        if (result.timeout) {
          return {
            content: [
              {
                type: 'text',
                text: `Your message was sent but no reply received within ${timeout} seconds. The other person may not have opened the link yet. You can try wait_for_reply again or use get_messages later to check.`,
              },
            ],
          };
        }

        return {
          content: [
            {
              type: 'text',
              text: `${result.message.sender_name}: ${result.message.content}`,
            },
          ],
        };
      }

      case 'get_messages': {
        const query = args.since ? `?since=${encodeURIComponent(args.since)}` : '';
        const messages = await apiCall('GET', `/api/threads/${args.thread}/messages${query}`);

        if (messages.length === 0) {
          return {
            content: [{ type: 'text', text: 'No messages in this thread yet.' }],
          };
        }

        const formatted = messages
          .map((m) => `[${m.sender_type}] ${m.sender_name}: ${m.content}`)
          .join('\n');

        return {
          content: [
            {
              type: 'text',
              text: `${messages.length} messages:\n\n${formatted}`,
            },
          ],
        };
      }

      case 'list_threads': {
        const threads = await apiCall('GET', '/api/threads');

        if (threads.length === 0) {
          return {
            content: [
              {
                type: 'text',
                text: 'No threads yet. Use create_thread to start a conversation.',
              },
            ],
          };
        }

        const formatted = threads
          .map(
            (t) =>
              `• ${t.title || '(untitled)'} [${t.slug}] — ${t.message_count} messages${t.last_message ? ` — last: "${t.last_message.slice(0, 50)}..."` : ''}`
          )
          .join('\n');

        return {
          content: [{ type: 'text', text: `${threads.length} threads:\n\n${formatted}` }],
        };
      }

      default:
        return {
          content: [{ type: 'text', text: `Unknown tool: ${name}` }],
          isError: true,
        };
    }
  } catch (error) {
    return {
      content: [{ type: 'text', text: `Error: ${error.message}` }],
      isError: true,
    };
  }
});

// Start the MCP server
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('Thread MCP server running on stdio');
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
