import type { Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { checkToolPermissionOnServer } from '../Backend/adminSettingsStore.ts';
import { mapGeminiError } from '../Backend/aiPrompts.ts';
import { createLiveTranscribeSession, isGeminiConfigured } from '../Backend/gemini.ts';

export function attachLiveTranscribeWebSocket(httpServer: Server): WebSocketServer {
  const liveWss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (req, socket, head) => {
    try {
      const reqUrl = new URL(req.url ?? '/', 'http://localhost');
      if (reqUrl.pathname === '/api/ai/live-transcribe') {
        liveWss.handleUpgrade(req, socket, head, (ws) => {
          liveWss.emit('connection', ws, req);
        });
      }
    } catch {
      socket.destroy();
    }
  });

  liveWss.on('connection', async (clientWs, req) => {
    const reqUrl = new URL(req.url ?? '/', 'http://localhost');
    const wsSlug = (reqUrl.searchParams.get('tool') ?? 'ai-voice-report').trim() || 'ai-voice-report';
    const wsPerm = await checkToolPermissionOnServer(wsSlug, req.headers);
    if (!wsPerm.allowed) {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(
          JSON.stringify({
            type: 'error',
            code: wsPerm.code,
            message: wsPerm.error,
          })
        );
      }
      clientWs.close(1008, 'Tool disabled');
      return;
    }

    if (!isGeminiConfigured()) {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(
          JSON.stringify({
            type: 'error',
            code: 'GEMINI_API_KEY_MISSING',
            message: 'GEMINI_API_KEY is not configured for live transcription.',
          })
        );
      }
      clientWs.close(1008, 'Gemini key missing');
      return;
    }

    const langParam = (reqUrl.searchParams.get('lang') ?? 'bilingual').trim();
    const languageCodes =
      langParam === 'km-KH' || langParam === 'km'
        ? ['km-KH']
        : langParam === 'en-US' || langParam === 'en'
          ? ['en-US']
          : ['km-KH', 'en-US'];

    let closed = false;
    let readySent = false;
    let liveSession: Awaited<ReturnType<typeof createLiveTranscribeSession>> | null = null;
    const pendingAudioFrames: string[] = [];

    const safeSend = (payload: Record<string, unknown>) => {
      if (closed || clientWs.readyState !== WebSocket.OPEN) return;
      try {
        clientWs.send(JSON.stringify(payload));
      } catch {
        // Ignore send errors on closing socket
      }
    };

    const cleanup = () => {
      if (closed) return;
      closed = true;
      pendingAudioFrames.length = 0;
      try {
        liveSession?.close();
      } catch {
        // Ignore session close errors
      }
      liveSession = null;
    };

    clientWs.on('message', (raw) => {
      if (closed) return;
      try {
        const msg = JSON.parse(raw.toString()) as { type?: string; audio?: unknown };
        if (msg?.type === 'ping') {
          safeSend({ type: 'pong' });
          return;
        }
        if (msg?.type === 'stop') {
          cleanup();
          if (clientWs.readyState === WebSocket.OPEN) {
            clientWs.close(1000, 'Stopped by client');
          }
          return;
        }
        if (typeof msg?.audio === 'string' && msg.audio.length > 0 && msg.audio.length < 260_000) {
          if (liveSession) {
            liveSession.sendRealtimeInput({
              audio: {
                data: msg.audio,
                mimeType: 'audio/pcm;rate=16000',
              },
            });
          } else {
            if (pendingAudioFrames.length >= 24) {
              pendingAudioFrames.shift();
            }
            pendingAudioFrames.push(msg.audio);
          }
        }
      } catch {
        // Ignore malformed frame JSON
      }
    });

    clientWs.on('close', cleanup);
    clientWs.on('error', cleanup);

    try {
      const session = await createLiveTranscribeSession({
        languageCodes,
        onMessage: (message) => {
          if (closed) return;
          if (!readySent && message.setupComplete) {
            readySent = true;
            safeSend({ type: 'ready', model: 'gemini-3.5-transcribe-live' });
          }
          const content = message.serverContent;
          if (content?.interimInputTranscription?.text) {
            safeSend({
              type: 'interim',
              text: content.interimInputTranscription.text,
            });
          }
          if (content?.inputTranscription?.text) {
            safeSend({
              type: 'final',
              text: content.inputTranscription.text,
              finished: Boolean(content.inputTranscription.finished),
            });
          }
        },
        onError: (err) => {
          const msg = err instanceof Error ? err.message : 'Live transcription connection error';
          safeSend({ type: 'error', message: msg });
        },
        onClose: () => {
          if (!closed && clientWs.readyState === WebSocket.OPEN) {
            cleanup();
            clientWs.close(1000, 'Live session ended');
          }
        },
      });

      if (closed) {
        try {
          session.close();
        } catch {
          // Ignore
        }
        return;
      }

      liveSession = session;
      if (!readySent) {
        readySent = true;
        safeSend({ type: 'ready', model: 'gemini-3.5-transcribe-live' });
      }
      while (pendingAudioFrames.length > 0 && !closed) {
        const audio = pendingAudioFrames.shift();
        if (!audio) continue;
        liveSession.sendRealtimeInput({
          audio: {
            data: audio,
            mimeType: 'audio/pcm;rate=16000',
          },
        });
      }
    } catch (err) {
      const mapped = mapGeminiError(err);
      safeSend({ type: 'error', code: mapped.code, message: mapped.message });
      cleanup();
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.close(1011, 'Failed to connect Gemini Live');
      }
    }
  });

  return liveWss;
}
