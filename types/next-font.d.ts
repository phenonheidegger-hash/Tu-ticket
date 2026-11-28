// Next's font loader only recognises the exact specifier 'next/font/google', but
// this project's NodeNext resolution cannot see it without a file extension.
// Point the bare specifier at the real typings.
declare module 'next/font/google' {
  export * from 'next/font/google/index.js';
}
