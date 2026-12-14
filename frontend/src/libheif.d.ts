declare module 'libheif-js/wasm-bundle' {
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
