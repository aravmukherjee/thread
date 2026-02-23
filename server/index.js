import express from 'express';
import { WebSocketServer } from 'ws';
import { createServer } from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  createThread,
  getThread,
  listThreads,
  addMessage,
  getMessages,
  getLatestHumanMessage,
} from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const server = createServer(app);
const wss = new WebSocketServer({ server });

const PORT = process.env.PORT || 3400;
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;

// Middleware
app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

// --- WebSocket for real-time chat ---
const threadClients = new Map(); // threadId -> Set<ws>

wss.on('connection', (ws, req) => {
  const url = new URL(req.url, BASE_URL);
  const threadId = url.searchParams.get('thread');

  if (!threadId) {
    ws.close(1008, 'Missing thread parameter');
    return;
  }

  // Register client for this thread
  if (!threadClients.has(threadId)) {
    threadClients.set(threadId, new Set());
  }
  threadClients.get(threadId).add(ws);

  ws.on('close', () => {
    const clients = threadClients.get(threadId);
    if (clients) {
      clients.delete(ws);
      if (clients.size === 0) threadClients.delete(threadId);
    }
  });
});

function broadcastToThread(threadId, message) {
  const clients = threadClients.get(threadId);
  if (!clients) return;
  const data = JSON.stringify(message);
  for (const ws of clients) {
    if (ws.readyState === 1) ws.send(data);
  }
}

// --- API Routes ---

// Create a new thread
app.post('/api/threads', (req, res) => {
  const { title, creatorName } = req.body;
  const thread = createThread({ title, creatorName });
  const link = `${BASE_URL}/t/${thread.slug}`;
  res.json({ ...thread, link });
});

// Get thread info
app.get('/api/threads/:slug', (req, res) => {
  const thread = getThread(req.params.slug);
  if (!thread) return res.status(404).json({ error: 'Thread not found' });
  res.json(thread);
});

// List all threads
app.get('/api/threads', (req, res) => {
  res.json(listThreads());
});

// Send a message
app.post('/api/threads/:slug/messages', (req, res) => {
  const thread = getThread(req.params.slug);
  if (!thread) return res.status(404).json({ error: 'Thread not found' });

  const { senderName, senderType = 'human', content } = req.body;
  if (!content) return res.status(400).json({ error: 'Content is required' });
  if (!senderName) return res.status(400).json({ error: 'senderName is required' });

  const message = addMessage({
    threadId: thread.id,
    senderName,
    senderType,
    content,
  });

  // Broadcast to WebSocket clients
  broadcastToThread(thread.id, {
    type: 'message',
    message: { ...message, created_at: new Date().toISOString() },
  });

  res.json(message);
});

// Get messages
app.get('/api/threads/:slug/messages', (req, res) => {
  const thread = getThread(req.params.slug);
  if (!thread) return res.status(404).json({ error: 'Thread not found' });

  const { since, limit } = req.query;
  const messages = getMessages(thread.id, {
    since,
    limit: limit ? parseInt(limit) : 100,
  });
  res.json(messages);
});

// Long-poll for human reply (used by MCP wait_for_reply)
app.get('/api/threads/:slug/wait', async (req, res) => {
  const thread = getThread(req.params.slug);
  if (!thread) return res.status(404).json({ error: 'Thread not found' });

  const { after } = req.query; // message ID to wait after
  const timeout = Math.min(parseInt(req.query.timeout) || 60, 120); // max 120s

  // Check if there's already a reply
  const existing = getLatestHumanMessage(thread.id, after);
  if (existing) {
    return res.json({ message: existing });
  }

  // Poll every 1 second
  const startTime = Date.now();
  const interval = setInterval(() => {
    const reply = getLatestHumanMessage(thread.id, after);
    if (reply) {
      clearInterval(interval);
      return res.json({ message: reply });
    }
    if (Date.now() - startTime > timeout * 1000) {
      clearInterval(interval);
      return res.json({ message: null, timeout: true });
    }
  }, 1000);

  // Clean up on client disconnect
  req.on('close', () => clearInterval(interval));
});

// --- Chat UI route ---
app.get('/t/:slug', (req, res) => {
  const thread = getThread(req.params.slug);
  if (!thread) return res.status(404).send('Thread not found');
  res.sendFile(path.join(__dirname, '..', 'public', 'chat.html'));
});

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok', version: '0.1.0' });
});

server.listen(PORT, () => {
  console.log(`Thread server running at ${BASE_URL}`);
  console.log(`Chat links will be: ${BASE_URL}/t/<slug>`);
});
