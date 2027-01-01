import type express from 'express';

export interface RawBodyRequest extends express.Request {
  rawBody?: Buffer;
}

export interface ApiErrorPayload {
  ok: false;
  code: string;
  error: string;
}
