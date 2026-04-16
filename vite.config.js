import { defineConfig } from 'vite';
import { execSync, spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// dev.env에서 Typecast 토큰 로드
const envPath = path.resolve(__dirname, 'dev.env');
const envConfig = fs.existsSync(envPath) ? dotenv.parse(fs.readFileSync(envPath)) : {};
const TYPECAST_API_TOKEN = envConfig.TYPECAST_API_TOKEN || process.env.TYPECAST_API_TOKEN || '';
const TYPECAST_ACTOR_ID = envConfig.TYPECAST_ACTOR_ID || process.env.TYPECAST_ACTOR_ID || '';

export default defineConfig({
  root: 'viewer',
  publicDir: 'public',
  server: {
    port: 3000,
    open: true,
  },
  plugins: [
    {
      name: 'feedback-api',
      configureServer(server) {
        // 현재 실행 중인 파이프라인 상태
        let pipelineState = null; // { status, stages[], runDir, error, bundle }

        // POST /api/analyze -- 파이프라인 백그라운드 실행
        server.middlewares.use('/api/analyze', async (req, res) => {
          if (req.method !== 'POST') {
            res.statusCode = 405;
            res.end('Method Not Allowed');
            return;
          }

          const chunks = [];
          req.on('data', (chunk) => chunks.push(chunk));
          req.on('end', () => {
            const body = JSON.parse(Buffer.concat(chunks).toString());
            const { imagePath } = body;

            if (!imagePath) {
              res.statusCode = 400;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ error: 'imagePath is required' }));
              return;
            }

            // 상태 초기화
            pipelineState = { status: 'running', stages: [], runDir: '', error: null, bundle: null };

            console.log(`[API] Running pipeline: ${imagePath}`);
            const startTime = Date.now();

            const stageNames = {
              '1': 'S1 Vision+Ingest',
              '2': 'S2 Feedback',
              '2.5': 'S2.5 Footage',
              '3': 'S3 Builder',
            };

            const proc = spawn('python3', ['-m', 'pipeline', imagePath], {
              cwd: process.cwd(),
              env: { ...process.env, PYTHONUNBUFFERED: '1' },
            });

            let buffer = '';
            proc.stderr.on('data', (data) => {
              buffer += data.toString();
              const lines = buffer.split('\n');
              buffer = lines.pop();
              for (const line of lines) {
                const trimmed = line.trim();
                if (!trimmed) continue;
                console.log(`[Pipeline] ${trimmed}`);

                const runDirMatch = trimmed.match(/run_dir=(.+)/);
                if (runDirMatch) pipelineState.runDir = runDirMatch[1].trim();

                const stageMatch = trimmed.match(/---\s*Stage\s*(\d+(?:\.\d+)?)/i);
                if (stageMatch) {
                  const name = stageNames[stageMatch[1]] || `Stage ${stageMatch[1]}`;
                  pipelineState.stages.push({ name, status: 'running', seconds: null });
                }

                const doneMatch = trimmed.match(/S(\d+(?:\.\d+)?)\s+done\s+\((\d+\.?\d*)s\)/i);
                if (doneMatch) {
                  const name = stageNames[doneMatch[1]] || `Stage ${doneMatch[1]}`;
                  const entry = pipelineState.stages.find(s => s.name === name);
                  if (entry) { entry.status = 'done'; entry.seconds = doneMatch[2]; }
                }
              }
            });

            proc.stdout.on('data', (data) => {
              console.log(`[Pipeline stdout] ${data.toString().trim()}`);
            });

            proc.on('close', (code) => {
              const totalElapsed = ((Date.now() - startTime) / 1000).toFixed(1);

              if (code !== 0 && code !== null) {
                pipelineState.status = 'error';
                pipelineState.error = `Pipeline failed (exit ${code})`;
                return;
              }

              try {
                const bundlePath = path.join(pipelineState.runDir, 'feedback-bundle.json');
                if (!fs.existsSync(bundlePath)) throw new Error('Bundle not found');
                pipelineState.bundle = JSON.parse(fs.readFileSync(bundlePath, 'utf-8'));
                pipelineState.status = 'complete';
                pipelineState.totalSeconds = totalElapsed;
              } catch (err) {
                pipelineState.status = 'error';
                pipelineState.error = err.message;
              }
            });

            // 즉시 응답 — 클라이언트는 /api/status로 폴링
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ started: true }));
          });
        });

        // GET /api/status -- 파이프라인 진행 상태 폴링
        server.middlewares.use('/api/status', (req, res) => {
          if (req.method !== 'GET') return;
          res.setHeader('Content-Type', 'application/json');
          if (!pipelineState) {
            res.end(JSON.stringify({ status: 'idle' }));
          } else {
            res.end(JSON.stringify(pipelineState));
          }
        });

        // GET /assets/* -- data 디렉토리 파일 서빙 (footage SVG/이미지, 원본 이미지)
        server.middlewares.use('/assets', (req, res, next) => {
          if (req.method !== 'GET') return next();
          const url = new URL(req.url, 'http://localhost');
          const filePath = path.join(process.cwd(), 'data', url.pathname);
          if (!fs.existsSync(filePath)) {
            res.statusCode = 404;
            res.end('Not Found');
            return;
          }
          const ext = path.extname(filePath).toLowerCase();
          const mimeTypes = {
            '.svg': 'image/svg+xml',
            '.png': 'image/png',
            '.jpg': 'image/jpeg',
            '.jpeg': 'image/jpeg',
            '.webp': 'image/webp',
            '.json': 'application/json',
          };
          res.setHeader('Content-Type', mimeTypes[ext] || 'application/octet-stream');
          res.setHeader('Access-Control-Allow-Origin', '*');
          fs.createReadStream(filePath).pipe(res);
        });

        // POST /api/upload -- 이미지 파일 업로드 -> data/input에 저장
        server.middlewares.use('/api/upload', async (req, res) => {
          if (req.method !== 'POST') {
            res.statusCode = 405;
            res.end('Method Not Allowed');
            return;
          }

          const chunks = [];
          req.on('data', (chunk) => chunks.push(chunk));
          req.on('end', () => {
            try {
              const body = JSON.parse(Buffer.concat(chunks).toString());
              const { fileName, imageData } = body;

              if (!fileName || !imageData) {
                res.statusCode = 400;
                res.setHeader('Content-Type', 'application/json');
                res.end(JSON.stringify({ error: 'fileName and imageData are required' }));
                return;
              }

              const inputDir = path.join(process.cwd(), 'data', 'input');
              fs.mkdirSync(inputDir, { recursive: true });
              const filePath = path.join(inputDir, fileName);
              const buffer = Buffer.from(imageData, 'base64');
              fs.writeFileSync(filePath, buffer);

              console.log(`[API] Image saved: ${filePath}`);

              res.statusCode = 200;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ filePath }));
            } catch (err) {
              console.error('[API] Upload error:', err.message);
              res.statusCode = 500;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ error: err.message }));
            }
          });
        });
      },
    },
    {
      name: 'tts-proxy',
      configureServer(server) {
        // POST /api/tts/synthesize -- Typecast text-to-speech 프록시
        server.middlewares.use((req, res, next) => {
          if (req.url !== '/api/tts/synthesize' || req.method !== 'POST') return next();

          const chunks = [];
          req.on('data', (chunk) => chunks.push(chunk));
          req.on('end', () => {
            handleTtsRequest(chunks, res).catch((err) => {
              console.error('[TTS proxy] Error:', err);
              if (!res.headersSent) {
                res.writeHead(500, { 'Content-Type': 'application/json' });
              }
              res.end(JSON.stringify({ error: 'TTS 프록시 오류' }));
            });
          });
        });
      },
    },
  ],
});

async function handleTtsRequest(bodyChunks, res) {
  const { script, actorId } = JSON.parse(Buffer.concat(bodyChunks).toString());

  if (!script) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'script 필드가 필요합니다' }));
    return;
  }

  const actor = actorId || TYPECAST_ACTOR_ID;
  const textChunks = splitText(script, 320);
  const audioBuffers = [];

  for (const chunk of textChunks) {
    const response = await fetch('https://typecast.ai/api/text-to-speech', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TYPECAST_API_TOKEN}`,
      },
      body: JSON.stringify({
        text: chunk,
        actor_id: actor,
        lang: 'auto',
        xapi_hd: true,
        xapi_audio_format: 'mp3',
      }),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      console.error(`[TTS proxy] Typecast error ${response.status}: ${errText}`);
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'TTS 합성 실패' }));
      return;
    }

    audioBuffers.push(Buffer.from(await response.arrayBuffer()));
  }

  const merged = Buffer.concat(audioBuffers);
  res.writeHead(200, {
    'Content-Type': 'audio/mpeg',
    'Content-Length': merged.length.toString(),
  });
  res.end(merged);
}

/** 텍스트를 maxLen 이하 청크로 분할 (문장 단위) */
function splitText(text, maxLen = 320) {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLen) return [normalized];

  const sentences = normalized.match(/[^.!?]+[.!?]?/g) ?? [normalized];
  const chunks = [];
  let current = '';

  for (const raw of sentences) {
    const s = raw.trim();
    if (!s) continue;
    if (!current) {
      if (s.length <= maxLen) { current = s; }
      else { for (let i = 0; i < s.length; i += maxLen) chunks.push(s.slice(i, i + maxLen)); }
      continue;
    }
    if (`${current} ${s}`.length <= maxLen) {
      current = `${current} ${s}`;
    } else {
      chunks.push(current);
      if (s.length <= maxLen) { current = s; }
      else { for (let i = 0; i < s.length; i += maxLen) chunks.push(s.slice(i, i + maxLen)); current = ''; }
    }
  }
  if (current) chunks.push(current);
  return chunks.filter(Boolean);
}
