import type { Duplex } from 'node:stream';
import { INITIAL_WINDOW, MAX_DATA_FRAME } from './constants.js';
import { ProtocolError } from './frames.js';

/**
 * Sender side of credit-based flow control for one stream direction.
 *
 * A sender may only put `window` more DATA bytes on the wire. Each WINDOW frame from the peer adds credit.
 * `write()` resolves once the whole chunk has been handed to `send`, so awaiting it gives backpressure.
 */
export class SendWindow {
  private window = INITIAL_WINDOW;
  private waiters: (() => void)[] = [];
  private closed: Error | null = null;

  constructor(private readonly send: (chunk: Uint8Array) => void) {}

  addCredit(credit: number): void {
    this.window += credit;
    if (this.window > 0x7fffffff) throw new ProtocolError('flow-control window overflow');
    const waiters = this.waiters;
    this.waiters = [];
    for (const wake of waiters) wake();
  }

  /** Fails pending and future writes (stream reset or connection lost). */
  close(reason: Error): void {
    this.closed = reason;
    const waiters = this.waiters;
    this.waiters = [];
    for (const wake of waiters) wake();
  }

  async write(data: Uint8Array): Promise<void> {
    let offset = 0;
    while (offset < data.length) {
      if (this.closed) throw this.closed;
      if (this.window <= 0) {
        await new Promise<void>((resolve) => this.waiters.push(resolve));
        continue;
      }
      const size = Math.min(data.length - offset, this.window, MAX_DATA_FRAME);
      this.window -= size;
      this.send(data.subarray(offset, offset + size));
      offset += size;
    }
    if (this.closed) throw this.closed;
  }
}

/**
 * Receiver side: tracks what the peer is still allowed to send and decides when to grant more.
 * Call `received()` for every DATA frame and `consumed()` once those bytes left this process.
 */
export class ReceiveWindow {
  private available = INITIAL_WINDOW;
  private pendingCredit = 0;

  constructor(private readonly grant: (credit: number) => void) {}

  received(bytes: number): void {
    this.available -= bytes;
    if (this.available < 0) throw new ProtocolError('peer exceeded its flow-control window');
  }

  consumed(bytes: number): void {
    this.pendingCredit += bytes;
    // Batch grants so small chunks do not cost one WINDOW frame each.
    if (this.pendingCredit >= INITIAL_WINDOW / 4) {
      const credit = this.pendingCredit;
      this.pendingCredit = 0;
      this.available += credit;
      this.grant(credit);
    }
  }
}

/**
 * Sends everything read from an upgraded socket through `window`, reading no further while the peer has
 * no credit. `onEnd` runs once the socket's readable side has ended and all of it has been sent.
 */
export function pumpSocket(socket: Duplex, window: SendWindow, onChunk: (bytes: number) => void, onEnd: () => void): void {
  socket.on('data', (chunk: Buffer) => {
    socket.pause();
    onChunk(chunk.length);
    window.write(chunk).then(
      () => socket.resume(),
      () => {}, // The stream was reset; whoever closed the window also destroys the socket.
    );
  });
  socket.on('end', onEnd);
  socket.resume();
}
