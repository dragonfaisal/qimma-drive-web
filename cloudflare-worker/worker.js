/**
 * QimmaDrive Web — Cloudflare Workers + Durable Objects WebSocket Relay
 * Works seamlessly behind Yemeni mobile CGNAT networks with 4-digit room codes (e.g. 4829).
 * Deploy: `npx wrangler deploy`
 */

export class RoomDurableObject {
  constructor(state) {
    this.state = state;
    this.sessions = new Map();
  }

  async fetch(request) {
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('QimmaDrive WebSocket Room Relay OK', { status: 200 });
    }
    const url = new URL(request.url);
    const playerName = (url.searchParams.get('name') || 'صديق').slice(0, 28);
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();

    const peerId = crypto.randomUUID().slice(0, 8);
    this.sessions.set(peerId, { ws: server, name: playerName });

    server.send(JSON.stringify({ t: 'welcome', id: peerId, peers: this.sessions.size }));
    this.broadcast(peerId, JSON.stringify({ t: 'join', id: peerId, name: playerName }));

    server.addEventListener('message', (evt) => {
      try {
        const data = JSON.parse(evt.data);
        data.id = peerId;
        if (!data.name) data.name = playerName;
        this.broadcast(peerId, JSON.stringify(data));
      } catch {
        // Ignore malformed packets
      }
    });

    const cleanup = () => {
      this.sessions.delete(peerId);
      this.broadcast(peerId, JSON.stringify({ t: 'leave', id: peerId }));
    };
    server.addEventListener('close', cleanup);
    server.addEventListener('error', cleanup);

    return new Response(null, { status: 101, webSocket: client });
  }

  broadcast(senderId, payload) {
    for (const [id, sess] of this.sessions.entries()) {
      if (id === senderId) continue;
      try {
        sess.ws.send(payload);
      } catch {
        this.sessions.delete(id);
      }
    }
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const match = url.pathname.match(/^\/room\/([0-9]{4})\/?$/);
    if (!match) {
      return new Response(
        JSON.stringify({ app: 'QimmaDrive-Web', usage: 'wss://<host>/room/<4-digit-code>' }),
        { headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' } }
      );
    }
    const id = env.ROOMS.idFromName(match[1]);
    return env.ROOMS.get(id).fetch(request);
  },
};
