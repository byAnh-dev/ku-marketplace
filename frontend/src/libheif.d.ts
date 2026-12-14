/*
 * libheif.d.ts | KU Marketplace | EECS 581
 * Purpose: Describe the HEIF decoder consumed by the browser picker.
 * Inputs: libheif-js module contract.
 * Outputs: Type declarations for decoding and releasing images.
 * First tracked: 2026-12-13 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: libheif-js.
 */

declare module 'libheif-js/wasm-bundle' {
  // The decoder context and each returned image have separate lifetimes in WebAssembly.
  interface HeifImage {
    is_primary(): boolean;
    get_width(): number;
    get_height(): number;
    display(pixels: ImageData, callback: (result: ImageData | null) => void): void;
    free(): void;
  }

  const heif: {
    HeifDecoder: new () => {
      decoder: number | null;
      decode(bytes: Uint8Array): HeifImage[];
    };
    heif_context_free(context: number): void;
  };
  export default heif;
}
