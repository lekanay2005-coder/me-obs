// Runtime media registry: keeps camera/screen streams, images and video files for scene sources.

export interface MediaEntry {
  stream?: MediaStream;
  video?: HTMLVideoElement;
  image?: HTMLImageElement;
  objectUrl?: string;
}

export class MediaRegistry {
  private entries = new Map<string, MediaEntry>();
  private listeners = new Set<() => void>();

  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private notify(): void {
    for (const cb of this.listeners) cb();
  }

  private makeVideo(): HTMLVideoElement {
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.autoplay = true;
    v.loop = true;
    return v;
  }

  attachStream(sourceId: string, stream: MediaStream): void {
    this.remove(sourceId);
    const video = this.makeVideo();
    video.srcObject = stream;
    video.play().catch(() => {
      /* autoplay may wait for a user gesture; the element stays muted */
    });
    this.entries.set(sourceId, { stream, video });
    this.notify();
  }

  attachImage(sourceId: string, file: Blob): void {
    this.remove(sourceId);
    const objectUrl = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => this.notify();
    image.src = objectUrl;
    this.entries.set(sourceId, { image, objectUrl });
    this.notify();
  }

  attachVideoFile(sourceId: string, file: Blob): void {
    this.remove(sourceId);
    const objectUrl = URL.createObjectURL(file);
    const video = this.makeVideo();
    video.src = objectUrl;
    video.play().catch(() => {
      /* muted autoplay is normally allowed; keeps source loaded otherwise */
    });
    this.entries.set(sourceId, { video, objectUrl });
    this.notify();
  }

  get(sourceId: string): MediaEntry | undefined {
    return this.entries.get(sourceId);
  }

  remove(sourceId: string): void {
    const entry = this.entries.get(sourceId);
    if (!entry) return;
    if (entry.stream) for (const t of entry.stream.getTracks()) t.stop();
    if (entry.video) {
      entry.video.pause();
      entry.video.srcObject = null;
      entry.video.removeAttribute('src');
    }
    if (entry.objectUrl) URL.revokeObjectURL(entry.objectUrl);
    this.entries.delete(sourceId);
    this.notify();
  }

  clear(): void {
    for (const id of [...this.entries.keys()]) this.remove(id);
  }
}
