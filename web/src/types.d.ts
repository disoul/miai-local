/// <reference types="vite/client" />

declare module '*/engine/dist/mikiri.mjs' {
  const factory: (options?: object) => Promise<unknown>;
  export default factory;
}
