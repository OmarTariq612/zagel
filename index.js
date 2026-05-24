import http from 'http';
import { execFile } from 'child_process';
import { readFileSync, existsSync, mkdirSync } from 'fs';
import { writeFile, unlink } from 'fs/promises';
import { randomUUID } from 'crypto';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { dirname } from 'path';
import { SURAH_NAMES } from './surah-names.js'

import whatsappWebPkg from 'whatsapp-web.js';
const { Client, LocalAuth, MessageMedia } = whatsappWebPkg;

import qrcodeTerminalPkg from 'qrcode-terminal';
import { exit } from 'process';
const { generate } = qrcodeTerminalPkg;

const __dirname = dirname(fileURLToPath(import.meta.url));
const TMP_DIR = join(__dirname, 'tmp');
mkdirSync(TMP_DIR, { recursive: true });

const AYAH_COUNTS = {};

readFileSync(join(__dirname, 'ayah_count.csv'), 'utf8')
    .trim().split('\n').slice(1)
    .forEach(line => {
        const [s, c] = line.split(',');
        AYAH_COUNTS[parseInt(s)] = parseInt(c);
    });

const PORT = 3000;

const client = new Client({
    authStrategy: new LocalAuth({
        clientId: 'client-one',
        dataPath: 'chrome-data',
    }),
    puppeteer: {
        executablePath: '/usr/bin/google-chrome-stable',
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
        headless: true
    }
});

client.on('qr', (qr) => {
    generate(qr, { small: true });
});

client.on('ready', () => {
    console.log('WhatsApp client is ready!');
    startServer();
});

function jitteredDelay(minMs = 5000, maxMs = 15000) {
    const ms = Math.floor(Math.random() * (maxMs - minMs + 1)) + minMs;
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function mergeAyat({ surah, from, to }, id) {
    const surahPadded = String(surah).padStart(3, '0');
    const inputsPath = join(TMP_DIR, `inputs_${id}.txt`);
    const outputPath = join(TMP_DIR, `output_${id}.mp3`);

    const lines = [];
    for (let i = from; i <= to; i++) {
        const ayah = String(i).padStart(3, '0');
        const filePath = join(__dirname, 'husary', `${surahPadded}${ayah}.mp3`);
        if (!existsSync(filePath)) {
            throw new Error(`Audio file not found: husary/${surahPadded}${ayah}.mp3`);
        }
        lines.push(`file '${filePath}'`);
    }

    await writeFile(inputsPath, lines.join('\n') + '\n');

    await new Promise((resolve, reject) => {
        execFile(
            'ffmpeg',
            ['-y', '-f', 'concat', '-safe', '0', '-i', inputsPath, '-c', 'copy', outputPath],
            (err) => err ? reject(err) : resolve()
        );
    });

    await unlink(inputsPath);
    return outputPath;
}

function startServer() {
    const server = http.createServer(async (req, res) => {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

        if (req.method === 'OPTIONS') {
            res.writeHead(204);
            res.end();
            return;
        }

        if (req.method !== 'POST' || req.url !== '/send') {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Not found' }));
            return;
        }

        let body = '';
        req.on('data', chunk => { body += chunk; });
        req.on('end', async () => {
            const outputPaths = [];
            try {
                const { groupId, tasme3, moraga3a, a7kam } = JSON.parse(body);

                if (!groupId) {
                    res.writeHead(400, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({ error: 'groupId is required' }));
                    return;
                }

                if (!Array.isArray(tasme3)) {
                    res.writeHead(400, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({ error: 'tasme3 must be an array' }));
                    return;
                }

                for (const item of tasme3) {
                    if (!item.surah || !item.from || !item.to) {
                        res.writeHead(400, { 'Content-Type': 'application/json' });
                        res.end(JSON.stringify({ error: 'each tasme3 item must have surah, from, to' }));
                        return;
                    }
                    if (item.surah < 1 || item.surah > 114) {
                        res.writeHead(400, { 'Content-Type': 'application/json' });
                        res.end(JSON.stringify({ error: `surah must be between 1 and 114, got ${item.surah}` }));
                        return;
                    }
                    const maxAyah = AYAH_COUNTS[item.surah];
                    if (item.from < 1 || item.from > maxAyah) {
                        res.writeHead(400, { 'Content-Type': 'application/json' });
                        res.end(JSON.stringify({ error: `from=${item.from} is out of range for surah ${item.surah} (1–${maxAyah})` }));
                        return;
                    }
                    if (item.to < 1 || item.to > maxAyah) {
                        res.writeHead(400, { 'Content-Type': 'application/json' });
                        res.end(JSON.stringify({ error: `to=${item.to} is out of range for surah ${item.surah} (1–${maxAyah})` }));
                        return;
                    }
                    if (item.from > item.to) {
                        res.writeHead(400, { 'Content-Type': 'application/json' });
                        res.end(JSON.stringify({ error: `from must be <= to in surah ${item.surah}` }));
                        return;
                    }
                }

                const tasme3Lines = tasme3.map(({ surah, from, to }) =>
                    `${SURAH_NAMES[surah]} من ${from} إلى ${to}`
                ).join('\n') || '-';

                const chat = await client.getChatById(groupId);

                await chat.sendMessage(`التسميع: ${tasme3Lines}\nالمراجعة: ${moraga3a || '-'}\nالأحكام: ${a7kam || '-'}`);

                for (let i = 0; i < tasme3.length; i++) {
                    const outputPath = await mergeAyat(tasme3[i], randomUUID());
                    outputPaths.push(outputPath);
                    const media = MessageMedia.fromFilePath(outputPath);
                    await jitteredDelay();
                    await chat.sendMessage(media);
                    await unlink(outputPath);
                    outputPaths.pop();
                }

                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ ok: true }));
            } catch (err) {
                for (const p of outputPaths) {
                    if (existsSync(p)) await unlink(p);
                }
                console.error(err);
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: err.message }));
            }
        });
    });

    server.listen(PORT, () => {
        console.log(`HTTP server listening on port ${PORT}`);
    });
}

client.initialize();
