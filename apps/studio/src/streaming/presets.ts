// Streaming platform presets. Ingest URLs are editable because platforms change them.

import type { StreamTransport } from './state';

export interface PlatformPreset {
  id: string;
  name: string;
  /** Suggested ingest URL. Empty when the platform gives a unique URL per broadcast. */
  ingest: string;
  keyLabel: string;
  /** Default transport in this browser build. RTMP push needs a relay or the native desktop engine. */
  transport: StreamTransport;
  note: string;
}

export const PLATFORM_PRESETS: PlatformPreset[] = [
  {
    id: 'youtube',
    name: 'YouTube Live',
    ingest: 'rtmp://a.rtmp.youtube.com/live2',
    keyLabel: 'Stream key',
    transport: 'rtmp',
    note: 'Copy the stream URL and key from YouTube Studio > Go live > Stream settings.',
  },
  {
    id: 'facebook',
    name: 'Facebook Live',
    ingest: 'rtmps://live-api-s.facebook.com:443/rtmp/',
    keyLabel: 'Stream key',
    transport: 'rtmp',
    note: 'Use the stream key from Facebook Live Producer (RTMPS).',
  },
  {
    id: 'tiktok',
    name: 'TikTok LIVE',
    ingest: 'rtmps://push.tiktok.com/live/',
    keyLabel: 'Stream key',
    transport: 'rtmp',
    note: 'TikTok LIVE ingest URLs are supplied in the LIVE studio. Confirm the exact URL there.',
  },
  {
    id: 'instagram',
    name: 'Instagram Live',
    ingest: 'rtmps://live-upload.instagram.com:443/rtmp/',
    keyLabel: 'Stream key',
    transport: 'rtmp',
    note: 'RTMP streaming for Instagram is only offered to authorised professional accounts.',
  },
  {
    id: 'twitch',
    name: 'Twitch',
    ingest: 'rtmps://live.twitch.tv/app/',
    keyLabel: 'Stream key',
    transport: 'rtmp',
    note: 'Use the primary stream key from the Twitch dashboard.',
  },
  {
    id: 'linkedin',
    name: 'LinkedIn Live',
    ingest: '',
    keyLabel: 'Stream key',
    transport: 'rtmp',
    note: 'LinkedIn Live gives a unique RTMPS URL and key for each event. Enter them here.',
  },
  {
    id: 'x',
    name: 'X (Twitter)',
    ingest: '',
    keyLabel: 'Stream key',
    transport: 'rtmp',
    note: 'X Media Studio gives a unique RTMPS URL and key per broadcast. Enter them here.',
  },
  {
    id: 'custom-rtmp',
    name: 'Custom RTMP / RTMPS',
    ingest: '',
    keyLabel: 'Stream key or password',
    transport: 'rtmp',
    note: 'Any RTMP or RTMPS ingest, for example a church CDN or a relay server.',
  },
  {
    id: 'custom-whip',
    name: 'WHIP endpoint (WebRTC)',
    ingest: '',
    keyLabel: 'Bearer token (optional)',
    transport: 'whip',
    note: 'Works directly from the browser when a WHIP ingestion relay is available.',
  },
];

export function findPreset(id: string): PlatformPreset | undefined {
  return PLATFORM_PRESETS.find((p) => p.id === id);
}
