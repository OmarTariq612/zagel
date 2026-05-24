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

client.on('ready', async () => {
    console.log('WhatsApp client is ready!');

    const chats = await client.getChats();

    const groups = chats.filter(chat => chat.isGroup);

    console.log(`You have ${groups.length} groups.`);

    // 3. Print group names and IDs
    groups.forEach((group, index) => {
        console.log(`${index + 1}: ${group.name} - ID: ${group.id._serialized}`);
    });

});


client.initialize();
