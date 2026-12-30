// Stream transports. WHIP sends the program over WebRTC directly from the browser.
// The simulated transport never sends data and is always labelled as a simulation.

import type { StreamStatus } from './state';

export interface TransportEvents {
  onStatus: (status: StreamStatus, error?: string | null) => void;
  onBitrate: (kbps: number) => void;
}

export interface StreamTransportImpl {
  readonly simulated: boolean;
  start: (stream: MediaStream | null) => Promise<void>;
  stop: () => Promise<void>;
}

function waitForIce(pc: RTCPeerConnection, timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    if (pc.iceGatheringState === 'complete') {
      resolve();
      return;
    }
    const timer = setTimeout(done, timeoutMs);
    function done() {
      clearTimeout(timer);
      pc.removeEventListener('icegatheringstatechange', check);
      resolve();
    }
    function check() {
      if (pc.iceGatheringState === 'complete') done();
    }
    pc.addEventListener('icegatheringstatechange', check);
  });
}

/** WHIP (WebRTC-HTTP Ingestion Protocol, RFC 9725): offer via HTTP POST, receive SDP answer. */
export class WhipTransport implements StreamTransportImpl {
  readonly simulated = false;
  private pc: RTCPeerConnection | null = null;
  private resourceUrl: string | null = null;
  private statsTimer: ReturnType<typeof setInterval> | null = null;
  private lastBytes = 0;
  private lastTs = 0;
  private stopping = false;

  constructor(
    private url: string,
    private token: string,
    private events: TransportEvents,
  ) {}

  async start(stream: MediaStream | null): Promise<void> {
    if (!stream || stream.getTracks().length === 0) throw new Error('There is no program output to send.');
    this.stopping = false;
    this.events.onStatus('connecting');
    const pc = new RTCPeerConnection({ iceServers: [] });
    this.pc = pc;
    for (const track of stream.getTracks()) pc.addTrack(track, stream);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await waitForIce(pc, 2500);
    const headers: Record<string, string> = { 'Content-Type': 'application/sdp' };
    if (this.token.trim()) headers.Authorization = `Bearer ${this.token.trim()}`;
    let res: Response;
    try {
      res = await fetch(this.url, { method: 'POST', headers, body: pc.localDescription?.sdp ?? '' });
    } catch (err) {
      pc.close();
      this.pc = null;
      throw new Error(`Could not reach the WHIP endpoint: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (!res.ok) {
      pc.close();
      this.pc = null;
      throw new Error(`The WHIP endpoint answered HTTP ${res.status}.`);
    }
    const answer = await res.text();
    const location = res.headers.get('Location');
    if (location) {
      try {
        this.resourceUrl = new URL(location, this.url).toString();
      } catch {
        this.resourceUrl = location;
      }
    }
    await pc.setRemoteDescription({ type: 'answer', sdp: answer });
    if (this.stopping) return;
    pc.onconnectionstatechange = () => {
      if (this.stopping) return;
      if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
        this.events.onStatus('reconnecting', 'The WebRTC connection was lost.');
      }
    };
    this.lastBytes = 0;
    this.lastTs = performance.now();
    this.statsTimer = setInterval(() => {
      void this.pollStats();
    }, 1500);
    this.events.onStatus('live');
  }

  private async pollStats(): Promise<void> {
    const pc = this.pc;
    if (!pc) return;
    try {
      const stats = await pc.getStats();
      let bytes = 0;
      stats.forEach((report) => {
        if (report.type === 'outbound-rtp' && !(report as unknown as { isRemote?: boolean }).isRemote) {
          bytes += Number((report as unknown as { bytesSent?: number }).bytesSent ?? 0);
        }
      });
      const now = performance.now();
      const dt = (now - this.lastTs) / 1000;
      if (dt > 0 && bytes >= this.lastBytes) {
        const kbps = ((bytes - this.lastBytes) * 8) / 1000 / dt;
        this.events.onBitrate(Math.round(kbps));
      }
      this.lastBytes = bytes;
      this.lastTs = now;
    } catch {
      /* stats may fail while the connection is closing */
    }
  }

  async stop(): Promise<void> {
    this.stopping = true;
    if (this.statsTimer) {
      clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
    const resource = this.resourceUrl;
    this.resourceUrl = null;
    const pc = this.pc;
    this.pc = null;
    if (pc) {
      pc.onconnectionstatechange = null;
      try {
        pc.close();
      } catch {
        /* ignore */
      }
    }
    if (resource) {
      try {
        await fetch(resource, { method: 'DELETE' });
      } catch {
        /* the endpoint may already have closed the session */
      }
    }
    this.events.onBitrate(0);
    this.events.onStatus('stopped');
  }
}

/** Test transport: clearly labelled simulation. Sends no media anywhere. */
export class SimulatedTransport implements StreamTransportImpl {
  readonly simulated = true;
  private liveTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;

  constructor(
    private targetKbps: number,
    private events: TransportEvents,
  ) {}

  start(_stream: MediaStream | null): Promise<void> {
    this.stopped = false;
    this.events.onStatus('connecting');
    return new Promise((resolve) => {
      this.liveTimer = setTimeout(() => {
        if (this.stopped) {
          resolve();
          return;
        }
        this.events.onStatus('live');
        this.events.onBitrate(this.targetKbps);
        resolve();
      }, 350);
    });
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.liveTimer) clearTimeout(this.liveTimer);
    this.liveTimer = null;
    this.events.onBitrate(0);
    this.events.onStatus('stopped');
  }
}
