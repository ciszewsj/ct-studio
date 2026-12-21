// The package's "types" entry points to a file that is not shipped; minimal declaration of what we use.
declare module 'jpeg-lossless-decoder-js' {
  export class Decoder {
    constructor(buffer?: ArrayBuffer, numBytes?: number);
    /** Decodes a JPEG Lossless (process 14) bit stream; returns Uint8Array (numBytes 1) or Uint16Array (numBytes 2). */
    decode(buffer: ArrayBuffer, offset: number, length: number, numBytes?: number): Uint8Array | Uint16Array | Int16Array;
  }
}
