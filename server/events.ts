import type { Response } from 'express';

interface SseClient {
  id: string;
  res: Response;
  role: 'owner' | 'staff';
}

const clients = new Map<string, SseClient>();

export function registerSseClient(id: string, res: Response, role: 'owner' | 'staff'): void {
  clients.set(id, { id, res, role });
}

export function unregisterSseClient(id: string): void {
  clients.delete(id);
}

export function broadcastAdminEvent(eventName: string, data: unknown): void {
  const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const [id, client] of clients.entries()) {
    try {
      client.res.write(payload);
    } catch {
      clients.delete(id);
    }
  }
}

export function getActiveSseCount(): number {
  return clients.size;
}
