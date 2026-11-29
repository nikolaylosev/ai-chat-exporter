/**
 * Grok Bot's gateway (docs/platforms-grok.md, section 9): one WebSocket at
 * `/ws/bot/`, a hello frame each way, then JSON-RPC 2.0. The content script opens
 * it from grok.com, so the session cookie goes with it; nothing else is needed.
 */

/** What the adapter needs of a WebSocket; the browser's own fits. */
export interface BotSocket {
  send(data: string): void;
  close(): void;
  addEventListener(type: 'open' | 'close' | 'error', listener: () => void): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
}

export type OpenBotSocket = (url: string) => BotSocket;

/** The frame the web app sends first (seen 2026-11-19). */
const HELLO = {
  protocol_version: '1.0.0',
  kind: 'bot_client',
  capabilities: ['grok-bot-render-cards'],
};

const CONNECT_TIMEOUT_MS = 15_000;
const REQUEST_TIMEOUT_MS = 30_000;

/** The gateway refused a call, or the connection failed or closed. */
export class BotGatewayError extends Error {
  constructor(
    message: string,
    /** The gateway's own error message, e.g. `command_rejected`. */
    readonly reason?: string,
  ) {
    super(message);
    this.name = 'BotGatewayError';
  }
}

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/** One connection: open, ask, close. */
export class BotConnection {
  private readonly pending = new Map<string, Pending>();
  private nextId = 1;
  private closed: Error | null = null;

  private constructor(private readonly socket: BotSocket) {}

  /** Opens the gateway and waits for its hello. */
  static open(openSocket: OpenBotSocket, origin: string): Promise<BotConnection> {
    const url = `${origin.replace(/^http/, 'ws')}/ws/bot/`;
    return new Promise((resolve, reject) => {
      let socket: BotSocket;
      try {
        socket = openSocket(url);
      } catch (error) {
        reject(new BotGatewayError(`Grok Bot: no connection (${String(error)})`));
        return;
      }
      const connection = new BotConnection(socket);
      let ready = false;
      const fail = (why: string) => {
        if (ready) return;
        ready = true;
        clearTimeout(timer);
        socket.close();
        reject(new BotGatewayError(`Grok Bot: ${why}`));
      };
      const timer = setTimeout(() => fail('no answer'), CONNECT_TIMEOUT_MS);
      socket.addEventListener('open', () => socket.send(JSON.stringify(HELLO)));
      socket.addEventListener('error', () => fail('no connection'));
      socket.addEventListener('close', () => {
        fail('the connection closed');
        connection.fail(new BotGatewayError('Grok Bot: the connection closed'));
      });
      socket.addEventListener('message', ({ data }) => {
        const frame = parseFrame(data);
        if (!frame) return;
        if (!ready) {
          // The gateway's hello names the connection; anything with an id is an answer.
          if ('connection_id' in frame) {
            ready = true;
            clearTimeout(timer);
            resolve(connection);
          }
          return;
        }
        connection.answer(frame);
      });
    });
  }

  /** A JSON-RPC call; its `result`, or a BotGatewayError with the gateway's reason. */
  request(method: string, params: unknown): Promise<unknown> {
    if (this.closed) return Promise.reject(this.closed);
    const id = `x${this.nextId++}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new BotGatewayError(`Grok Bot: no answer to ${method}`));
      }, REQUEST_TIMEOUT_MS);
      this.pending.set(id, { resolve, reject, timer });
      this.socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
    });
  }

  /** `bot.command`: how the web app asks for everything about one bot. */
  command(name: string, args: Record<string, unknown>, agentId = ''): Promise<unknown> {
    return this.request('bot.command', { agentId, name, args });
  }

  close(): void {
    this.fail(new BotGatewayError('Grok Bot: the connection closed'));
    this.socket.close();
  }

  private answer(frame: Record<string, unknown>): void {
    const id = typeof frame.id === 'string' ? frame.id : null;
    const waiting = id ? this.pending.get(id) : undefined;
    if (!id || !waiting) return; // events of the bot (`bot.event`) are not needed
    this.pending.delete(id);
    clearTimeout(waiting.timer);
    if (frame.error !== undefined && frame.error !== null) {
      const error = frame.error as { message?: unknown };
      const reason = typeof error.message === 'string' ? error.message : JSON.stringify(error);
      waiting.reject(new BotGatewayError(`Grok Bot refused the call: ${reason}`, reason));
    } else {
      waiting.resolve(frame.result);
    }
  }

  private fail(error: Error): void {
    if (this.closed) return;
    this.closed = error;
    for (const waiting of this.pending.values()) {
      clearTimeout(waiting.timer);
      waiting.reject(error);
    }
    this.pending.clear();
  }
}

function parseFrame(data: unknown): Record<string, unknown> | null {
  if (typeof data !== 'string') return null;
  try {
    const value: unknown = JSON.parse(data);
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Opens a connection, runs `use` and closes it, whatever happens. */
export async function withBotConnection<T>(
  openSocket: OpenBotSocket,
  origin: string,
  use: (connection: BotConnection) => Promise<T>,
): Promise<T> {
  const connection = await BotConnection.open(openSocket, origin);
  try {
    return await use(connection);
  } finally {
    connection.close();
  }
}
