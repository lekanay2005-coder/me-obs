// Per-destination stream manager. Each destination has its own transport, status, retry loop
// and control. A failure in one destination never stops another destination.

import {
  nextAttemptDelayMs,
  validateDestination,
  type DestinationState,
  type StreamStatus,
} from './state';
import { SimulatedTransport, WhipTransport, type StreamTransportImpl } from './transport';

export interface StreamManagerDeps {
  /** Fresh program output for one destination (video + audio tracks), or null when unavailable. */
  getStream: () => MediaStream | null;
  onUpdate: (id: string, patch: Partial<DestinationState>) => void;
  maxReconnects?: number;
}

interface Session {
  id: string;
  transport: StreamTransportImpl | null;
  stream: MediaStream | null;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  stopped: boolean;
  attempts: number;
}

export class StreamManager {
  private sessions = new Map<string, Session>();

  constructor(private deps: StreamManagerDeps) {}

  isActive(id: string): boolean {
    return this.sessions.has(id);
  }

  async start(dest: DestinationState): Promise<void> {
    await this.stop(dest.id, false);
    const check = validateDestination(dest);
    if (!check.ok) {
      this.deps.onUpdate(dest.id, { status: 'error', error: check.error, bitrateKbps: 0, attempts: 0, liveSinceMs: null });
      return;
    }
    const session: Session = { id: dest.id, transport: null, stream: null, reconnectTimer: null, stopped: false, attempts: 0 };
    this.sessions.set(dest.id, session);
    await this.attempt(dest, session);
  }

  private update(id: string, patch: Partial<DestinationState>): void {
    this.deps.onUpdate(id, patch);
  }

  private async attempt(dest: DestinationState, session: Session): Promise<void> {
    if (session.stopped) return;
    const simulated = dest.transport === 'test';
    this.update(dest.id, {
      status: session.attempts === 0 ? 'connecting' : 'reconnecting',
      error: null,
      simulated,
      attempts: session.attempts,
      bitrateKbps: 0,
    });
    const events = {
      onStatus: (status: StreamStatus, error?: string | null) => {
        if (session.stopped) return;
        if (status === 'live') {
          this.update(dest.id, { status: 'live', error: null, liveSinceMs: Date.now() });
        } else if (status === 'reconnecting') {
          session.transport?.stop().catch(() => undefined);
          session.transport = null;
          this.scheduleReconnect(dest, session, error ?? 'The connection was lost.');
        } else if (status === 'stopped') {
          this.update(dest.id, { status: 'stopped', bitrateKbps: 0, liveSinceMs: null });
        }
      },
      onBitrate: (kbps: number) => {
        if (session.stopped) return;
        this.update(dest.id, { bitrateKbps: kbps });
      },
    };

    try {
      let transport: StreamTransportImpl;
      let stream: MediaStream | null = null;
      if (dest.transport === 'test') {
        transport = new SimulatedTransport(dest.targetBitrateKbps, events);
      } else {
        stream = this.deps.getStream();
        if (!stream) throw new Error('There is no program output to send. Start the program first.');
        transport = new WhipTransport(dest.ingestUrl, dest.streamKey, events);
      }
      session.transport = transport;
      session.stream = stream;
      await transport.start(stream);
    } catch (err) {
      if (session.stopped) return;
      this.releaseMedia(session);
      this.scheduleReconnect(dest, session, err instanceof Error ? err.message : String(err));
    }
  }

  private releaseMedia(session: Session): void {
    if (session.stream) {
      for (const t of session.stream.getTracks()) t.stop();
      session.stream = null;
    }
  }

  private scheduleReconnect(dest: DestinationState, session: Session, message: string): void {
    if (session.stopped) return;
    session.attempts += 1;
    const max = this.deps.maxReconnects ?? 3;
    if (session.attempts > max) {
      this.update(dest.id, { status: 'error', error: message, bitrateKbps: 0, liveSinceMs: null, attempts: session.attempts });
      this.releaseMedia(session);
      session.transport = null;
      return;
    }
    const delay = nextAttemptDelayMs(session.attempts);
    this.update(dest.id, {
      status: 'reconnecting',
      error: `${message} Reconnecting in ${Math.round(delay / 1000)} s (attempt ${session.attempts} of ${max}).`,
      bitrateKbps: 0,
      liveSinceMs: null,
      attempts: session.attempts,
    });
    session.reconnectTimer = setTimeout(() => {
      session.reconnectTimer = null;
      void this.attempt(dest, session);
    }, delay);
  }

  /** Restart: stop the transport and run a fresh start with the latest settings. */
  async restart(dest: DestinationState): Promise<void> {
    await this.stop(dest.id, false);
    await this.start(dest);
  }

  async stop(id: string, announce = true): Promise<void> {
    const session = this.sessions.get(id);
    if (!session) {
      if (announce) this.update(id, { status: 'stopped', bitrateKbps: 0, liveSinceMs: null });
      return;
    }
    session.stopped = true;
    this.sessions.delete(id);
    if (session.reconnectTimer) clearTimeout(session.reconnectTimer);
    const transport = session.transport;
    session.transport = null;
    if (transport) {
      try {
        await transport.stop();
      } catch {
        /* ignore */
      }
    }
    this.releaseMedia(session);
    if (announce) this.update(id, { status: 'stopped', bitrateKbps: 0, liveSinceMs: null, error: null, attempts: 0 });
    else this.update(id, { status: 'idle', bitrateKbps: 0, liveSinceMs: null, error: null, attempts: 0 });
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.sessions.keys()].map((id) => this.stop(id)));
  }
}
