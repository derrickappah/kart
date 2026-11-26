'use client';

import { createClient } from '@/utils/supabase/client';

const WS_URL = (typeof process !== 'undefined' && process.env.NEXT_PUBLIC_CHAT_WS_URL)
  ? process.env.NEXT_PUBLIC_CHAT_WS_URL.trim()
  : '';

export function isDedicatedRealtimeEnabled() {
  return typeof window !== 'undefined' && Boolean(WS_URL);
}

export class RealtimeClient {
  constructor(url = WS_URL) {
    this.url = url;
    this.ws = null;
    this.channels = new Set();
    this.listeners = new Map();
    this.authenticated = false;
    this.connecting = false;
    this.reconnectAttempts = 0;
    this.reconnectTimer = null;
    this.heartbeatTimer = null;
    this.supabase = null;
  }

  _getSupabase() {
    if (!this.supabase && typeof window !== 'undefined') {
      this.supabase = createClient();
    }
    return this.supabase;
  }

  async _getAccessToken() {
    try {
      const sb = this._getSupabase();
      if (!sb) return null;
      const { data: { session } } = await sb.auth.getSession();
      return session?.access_token || null;
    } catch {
      return null;
    }
  }

  connect() {
    if (!this.url || typeof window === 'undefined') return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    if (this.connecting) return;
    this.connecting = true;

    try {
      const ws = new WebSocket(this.url);
      this.ws = ws;

      ws.onopen = async () => {
        this.connecting = false;
        this.reconnectAttempts = 0;
        const token = await this._getAccessToken();
        if (!token || ws.readyState !== WebSocket.OPEN) {
          ws.close(4001, 'Missing auth token');
          return;
        }
        ws.send(JSON.stringify({ type: 'auth', token }));
        this._startHeartbeat();
      };

      ws.onmessage = (event) => {
        let msg;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }

        if (msg?.type === 'auth_ok') {
          this.authenticated = true;
          for (const ch of this.channels) {
            this._sendRaw({ type: 'subscribe', channel: ch });
          }
          this._emit('connected', msg);
          return;
        }

        if (msg?.type === 'pong') {
          this._emit('pong', msg);
          return;
        }

        if (msg?.type) {
          this._emit(msg.type, msg);
          this._emit('*', msg);
        }
      };

      ws.onclose = () => {
        this.connecting = false;
        this.authenticated = false;
        this._stopHeartbeat();
        if (this.channels.size > 0 || this._hasAnyListeners()) {
          this._scheduleReconnect();
        }
      };

      ws.onerror = () => {
        // onclose handles reconnect
      };
    } catch {
      this.connecting = false;
      this._scheduleReconnect();
    }
  }

  _hasAnyListeners() {
    for (const set of this.listeners.values()) {
      if (set.size > 0) return true;
    }
    return false;
  }

  _sendRaw(payload) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  _startHeartbeat() {
    this._stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN && this.authenticated) {
        this._sendRaw({ type: 'ping', ts: Date.now() });
      }
    }, 25000);
  }

  _stopHeartbeat() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  _scheduleReconnect() {
    if (this.reconnectTimer || !this.url) return;
    const baseDelay = Math.min(30000, 1000 * Math.pow(2, this.reconnectAttempts));
    const jitter = Math.floor(Math.random() * 500);
    this.reconnectAttempts += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, baseDelay + jitter);
  }

  _emit(eventType, payload) {
    const emitSingle = (key) => {
      const handlers = this.listeners.get(key);
      if (!handlers) return;
      for (const fn of handlers) {
        try {
          fn(payload);
        } catch (err) {
          console.warn('[RealtimeClient] Listener error:', err?.message || err);
        }
      }
    };

    emitSingle(eventType);
    if (typeof eventType === 'string' && eventType.includes('.')) {
      emitSingle(eventType.split('.')[0]);
    }
  }

  on(eventType, handler) {
    if (typeof handler !== 'function') return () => {};
    if (!this.listeners.has(eventType)) {
      this.listeners.set(eventType, new Set());
    }
    this.listeners.get(eventType).add(handler);
    if (isDedicatedRealtimeEnabled()) {
      this.connect();
    }
    return () => {
      const set = this.listeners.get(eventType);
      if (set) {
        set.delete(handler);
        if (set.size === 0) this.listeners.delete(eventType);
      }
    };
  }

  subscribe(channel) {
    if (!channel || !isDedicatedRealtimeEnabled()) return () => {};
    this.channels.add(channel);
    this.connect();
    if (this.authenticated) {
      this._sendRaw({ type: 'subscribe', channel });
    }
    return () => this.unsubscribe(channel);
  }

  unsubscribe(channel) {
    if (!channel) return;
    this.channels.delete(channel);
    if (this.authenticated) {
      this._sendRaw({ type: 'unsubscribe', channel });
    }
  }

  sendTyping(conversationId, isTyping = true) {
    if (!conversationId || !this.authenticated) return;
    this._sendRaw({ type: 'typing', conversationId, isTyping: Boolean(isTyping) });
  }

  disconnect() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this._stopHeartbeat();
    this.channels.clear();
    if (this.ws) {
      try {
        this.ws.close(1000, 'Client disconnect');
      } catch {}
      this.ws = null;
    }
    this.authenticated = false;
  }
}

let sharedClient = null;

export function getRealtimeClient() {
  if (!sharedClient) {
    sharedClient = new RealtimeClient();
  }
  return sharedClient;
}
