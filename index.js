
require('dotenv').config();

const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const fs = require('fs-extra');
const path = require('path');
const axios = require('axios');
const TelegramBot = require('node-telegram-bot-api');

// ========================================
// BAILEYS V7 - ESM COMPATIBILITY FIX
// ========================================

let makeWASocket;
let useMultiFileAuthState;
let DisconnectReason;
let fetchLatestBaileysVersion;
let makeCacheableSignalKeyStore;
let jidNormalizedUser;
let Browsers;
let delay;

let baileysLoaded = false;

async function loadBaileys() {
    if (baileysLoaded) return;

    const mod = await import('@whiskeysockets/baileys');

    // CommonJS builds (v6): mod.default is the whole exports object.
    // ESM builds (v7): mod.default may be the makeWASocket function.
    // Resolve every export from whichever object actually holds it.
    const B =
        (mod.default && typeof mod.default === 'object' && mod.default.makeWASocket)
            ? mod.default
            : mod;

    makeWASocket =
        B.makeWASocket ||
        (typeof mod.default === 'function' ? mod.default : undefined);

    useMultiFileAuthState =
        B.useMultiFileAuthState;

    DisconnectReason =
        B.DisconnectReason;

    fetchLatestBaileysVersion =
        B.fetchLatestBaileysVersion;

    makeCacheableSignalKeyStore =
        B.makeCacheableSignalKeyStore;

    jidNormalizedUser =
        B.jidNormalizedUser;

    Browsers =
        B.Browsers;

    delay =
        B.delay;

    if (
        !makeWASocket ||
        !useMultiFileAuthState ||
        !fetchLatestBaileysVersion
    ) {
        throw new Error('Baileys module exports could not be loaded.');
    }

    baileysLoaded = true;

    console.log('[Baileys] ESM module loaded successfully.');
}

const P = require('pino');
const { OpenAI } = require('openai');

// ========================================
// HACKER 47 - COMMAND IMPORTS
// ========================================

const commands = {
    song: require('./commands/song'),
    video: require('./commands/video'),
    kick: require('./commands/kick'),
    private: require('./commands/private'),
    public: require('./commands/public'),
    owner: require('./commands/owner'),

    antilink: require('./commands/antilink'),
    anticall: require('./commands/anticall'),
    status: require('./commands/status'),
    antidelete: require('./commands/antidelete'),
    ping: require('./commands/ping'),
    autoreacts: require('./commands/autoreacts'),
    hidetag: require('./commands/hidetag'),
    tagall: require('./commands/tagall'),
    setname: require('./commands/setname'),
    insta: require('./commands/instagram'),
    tiktok: require('./commands/tiktok'),
    dp: require('./commands/dp'),
    vv: require('./commands/vv'),

    joke: require('./commands/joke'),
    meme: require('./commands/meme'),
    groupinfo: require('./commands/groupinfo'),
    gdrive: require('./commands/gdrive'),
    mf: require('./commands/mf'),
    translate: require('./commands/translate').handleTranslateCommand,

    apk: require('./commands/apk'),
    autoread: require('./commands/autoread').autoreadCommand,

    character: require('./commands/character'),
    emojimix: require('./commands/emojimix'),
    facebook: require('./commands/facebook'),
    hack: require('./commands/hack'),
    accept: require('./commands/accept'),

    chid: require('./commands/chid'),
    follow: require('./commands/follow'),
    report: require('./commands/report'),
    reportch: require('./commands/reportch'),
    setpp: require('./commands/setpp'),
    fullpp: require('./commands/fullpp')
};

const { handleAutoread } = require('./commands/autoread');
const { handleStatusUpdate } = require('./commands/autostatus');
const {
    storeMessage,
    handleMessageRevocation
} = require('./commands/antidelete');

// ========================================
// SERVER SETUP
// ========================================

const app = express();
const server = http.createServer(app);

const io = socketIo(server, {
    cors: {
        origin: '*',
        methods: ['GET', 'POST']
    },
    transports: ['websocket', 'polling']
});

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Only serve public artwork.
app.use('/assets', express.static(path.join(__dirname, 'assets')));

// Pairing website.
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/health', (req, res) => {
    res.json({
        status: true,
        service: 'HACKER 47 MD BOT',
        message: 'Server is running'
    });
});

// ========================================
// DIRECTORIES AND DATABASE
// ========================================

const AUTH_DIR = path.join(__dirname, 'sessions');
const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'bot_data.json');

fs.ensureDirSync(AUTH_DIR);
fs.ensureDirSync(DATA_DIR);

const defaultBotData = {
    antilinkGroups: {},
    totalBots: 0,
    registeredBots: [],
    statusSettings: {},
    antiDelete: {},
    userNames: {},
    antiCall: {},
    telegramUsers: []
};

let botData = { ...defaultBotData };

if (fs.existsSync(DATA_FILE)) {
    try {
        const savedData = fs.readJsonSync(DATA_FILE);
        botData = {
            ...defaultBotData,
            ...savedData
        };
    } catch (error) {
        console.error('Database loading error:', error.message);
    }
}

function saveBotData() {
    try {
        fs.writeJsonSync(DATA_FILE, botData, { spaces: 2 });
    } catch (error) {
        console.error('Database save error:', error.message);
    }
}

const sessions = {};
const pairingCooldowns = new Map();
const userSockets = {};
const messageLogs = {};

// ========================================
// TELEGRAM BOT
// ========================================

const tgToken = process.env.TELEGRAM_BOT_TOKEN || '';

const tgBot = tgToken
    ? new TelegramBot(tgToken, { polling: true })
    : null;

if (tgBot) {
    tgBot.on('polling_error', error => {
        console.error('[Telegram] Polling error:', error.message);
    });
}

function getStats() {
    const totalUsers = botData.telegramUsers?.length || 0;

    const totalActive = Object.values(sessions)
        .filter(session => session.isConnected).length;

    return (
        `👋 𝗪𝗘𝗟𝗖𝗢𝗠𝗘 𝗧𝗢 𝗛𝗔𝗖𝗞𝗘𝗥 𝟰𝟳 𝗠𝗗\n\n` +
        `╭━━━〔 𝗕𝗢𝗧 𝗦𝗧𝗔𝗧𝗨𝗦 〕━━━┈⊷\n` +
        `┃ ⋄ 𝗧𝗢𝗧𝗔𝗟 𝗨𝗦𝗘𝗥𝗦: ${totalUsers}\n` +
        `┃ ⋄ 𝗔𝗖𝗧𝗜𝗩𝗘 𝗕𝗢𝗧𝗦: ${totalActive}\n` +
        `╰━━━━━━━━━━━━━━━━━━┈⊷`
    );
}

if (tgBot) {
    tgBot.on('message', async msg => {
        try {
            const chatId = msg.chat.id;
            const text = msg.text || '';

            if (!botData.telegramUsers.includes(chatId)) {
                botData.telegramUsers.push(chatId);
                saveBotData();
            }

            if (text === '/start') {
                await tgBot.sendMessage(
                    chatId,
                    '👋 *WELCOME TO HACKER 47 MD-BOT*\n\n' +
                    '🚀 *WHATSAPP AUTOMATION SYSTEM*\n\n' +
                    '📱 *ENTER YOUR WHATSAPP NUMBER*\n' +
                    'Example: `923000000000`',
                    {
                        parse_mode: 'Markdown',
                        reply_markup: {
                            keyboard: [
                                [{ text: '📊 BOT STATS' }]
                            ],
                            resize_keyboard: true
                        }
                    }
                );

                return;
            }

            if (text === '📊 BOT STATS') {
                await tgBot.sendMessage(chatId, getStats());
                return;
            }

            if (!/^\d{8,15}$/.test(text)) {
                return;
            }

            const userId = String(chatId);

            if (!sessions[userId]) {
                sessions[userId] = new BotSession(userId);
            }

            if (!botData.statusSettings[userId]) {
                botData.statusSettings[userId] = {
                    autoStatus: false,
                    autoSeen: false,
                    autoLike: false,
                    autoDownload: false,
                    isPublic: false
                };

                saveBotData();
            }

            const loadingMsg = await tgBot.sendMessage(
                chatId,
                '🔄 *Connecting to WhatsApp servers...*',
                { parse_mode: 'Markdown' }
            );

            const frames = ['⏳', '⌛', '🔄', '⚙️'];
            let frameIndex = 0;

            const animInterval = setInterval(async () => {
                try {
                    await tgBot.editMessageText(
                        `${frames[frameIndex % frames.length]} *Generating pairing code for ${text}...*`,
                        {
                            chat_id: chatId,
                            message_id: loadingMsg.message_id,
                            parse_mode: 'Markdown'
                        }
                    );

                    frameIndex++;
                } catch (error) {
                    clearInterval(animInterval);
                }
            }, 1500);

            sessions[userId].tgChatId = chatId;
            sessions[userId].tgLoadingMsgId = loadingMsg.message_id;
            sessions[userId].tgAnimInterval = animInterval;

            await sessions[userId].initialize(text);

        } catch (error) {
            console.error('[Telegram] Message error:', error.message);
        }
    });
}

// ========================================
// OPENAI / GROQ CONFIGURATION
// ========================================

let openai = null;

if (process.env.OPENAI_API_KEY) {
    try {
        openai = new OpenAI({
            apiKey: process.env.OPENAI_API_KEY,
            baseURL: process.env.AI_BASE_URL ||
                'https://api.openai.com/v1'
        });
    } catch (error) {
        console.error('AI configuration error:', error.message);
    }
}

// ========================================
// UTILITY FUNCTIONS
// ========================================

const toBold = text => {
    const map = {
        a: '𝗮', b: '𝗯', c: '𝗰', d: '𝗱', e: '𝗲',
        f: '𝗳', g: '𝗴', h: '𝗵', i: '𝗶', j: '𝗷',
        k: '𝗸', l: '𝗹', m: '𝗺', n: '𝗻', o: '𝗼',
        p: '𝗽', q: '𝗾', r: '𝗿', s: '𝘀', t: '𝘁',
        u: '𝘂', v: '𝘃', w: '𝘄', x: '𝘅', y: '𝘆',
        z: '𝘇',
        A: '𝗔', B: '𝗕', C: '𝗖', D: '𝗗', E: '𝗘',
        F: '𝗙', G: '𝗚', H: '𝗛', I: '𝗜', J: '𝗝',
        K: '𝗞', L: '𝗟', M: '𝗠', N: '𝗡', O: '𝗢',
        P: '𝗣', Q: '𝗤', R: '𝗥', S: '𝗦', T: '𝗧',
        U: '𝗨', V: '𝗩', W: '𝗪', X: '𝗫', Y: '𝗬',
        Z: '𝗭',
        0: '𝟬', 1: '𝟭', 2: '𝟮', 3: '𝟯', 4: '𝟰',
        5: '𝟱', 6: '𝟲', 7: '𝟳', 8: '𝟴', 9: '𝟵'
    };

    return String(text)
        .split('')
        .map(char => map[char] || char)
        .join('');
};

// ========================================
// BOT SESSION CLASS
// ========================================

class BotSession {
    constructor(userId) {
        this.userId = userId;
        this.sock = null;
        this.isConnected = false;
        this.isInitializing = false;
        this.aiEnabled = false;

        this.autoReact =
            botData.statusSettings[userId]?.autoReact || false;

        this.isPublic =
            botData.statusSettings[userId]?.isPublic || false;

        this.authPath = path.join(AUTH_DIR, userId);

        this.processedMessages = new Set();
        this.activeInterval = null;
        this.reconnectTimer = null;

        this.userChats = {};
        this.lastConnectMessageTime = null;

        this.tgChatId = null;
        this.tgLoadingMsgId = null;
        this.tgAnimInterval = null;
    }

    sendLog(message, type = 'info') {
        const logEntry = {
            timestamp: new Date().toLocaleTimeString(),
            message,
            type
        };

        const socketId = userSockets[this.userId];

        if (socketId) {
            io.to(socketId).emit('console', logEntry);
        }

        console.log(`[${this.userId}] ${message}`);
    }

    sendConnectionStatus() {
        const socketId = userSockets[this.userId];

        if (socketId) {
            io.to(socketId).emit('connection-status', {
                connected: this.isConnected,
                user: this.userId
            });
        }

        io.emit(
            'total-active',
            Object.values(sessions)
                .filter(session => session.isConnected).length
        );

        io.emit(
            'total-users',
            botData.telegramUsers?.length || 0
        );
    }

    async getAIResponse(userJid, userMessage) {
        if (!openai) {
            return '❌ AI is not configured.';
        }

        try {
            const completion = await openai.chat.completions.create({
                model: process.env.AI_MODEL || 'gpt-3.5-turbo',
                messages: [
                    {
                        role: 'system',
                        content: 'You are a helpful assistant.'
                    },
                    {
                        role: 'user',
                        content: userMessage
                    }
                ],
                max_tokens: 150
            });

            return completion.choices[0].message.content.trim();

        } catch (error) {
            return '❌ AI Error: ' + error.message;
        }
    }

    startActiveCheck() {
        if (this.activeInterval) {
            clearInterval(this.activeInterval);
        }

        this.activeInterval = setInterval(async () => {
            if (!this.isConnected || !this.sock?.user) {
                return;
            }

            try {
                const botNumber = jidNormalizedUser(
                    this.sock.user.id
                );

                await this.sock.sendMessage(botNumber, {
                    text:
                        '𝗛𝗔𝗖𝗞𝗘𝗥 𝟰𝟳 𝗠𝗗-𝗕𝗢𝗧 𝗜𝗦 𝗢𝗡𝗟𝗜𝗡𝗘 🚀\n\n' +
                        '_24/7 Active System Working..._'
                });

                this.sendLog(
                    '24/7 Keep-alive message sent.',
                    'success'
                );

            } catch (error) {
                this.sendLog(
                    'Keep-alive failed: ' + error.message,
                    'error'
                );
            }

        }, 60 * 60 * 1000);
    }

    async initialize(pairingNumber = null) {
        if (this.isInitializing) {
            this.sendLog(
                'Initialization already in progress...',
                'warning'
            );
            return;
        }

        this.isInitializing = true;

        try {
            // Load the ESM-compatible Baileys exports before first use.
            await loadBaileys();

            fs.ensureDirSync(this.authPath);

            const { version } = await fetchLatestBaileysVersion();

            const { state, saveCreds } =
                await useMultiFileAuthState(this.authPath);

            this.sock = makeWASocket({
                version,

                auth: {
                    creds: state.creds,
                    keys: makeCacheableSignalKeyStore(
                        state.keys,
                        P({ level: 'fatal' })
                    )
                },

                printQRInTerminal: false,
                logger: P({ level: 'fatal' }),
                browser: Browsers.ubuntu('Chrome'),

                syncFullHistory: false,
                shouldSyncHistoryMessage: () => false,

                markOnlineOnConnect: true,
                keepAliveIntervalMs: 30000,
                connectTimeoutMs: 60000,
                defaultQueryTimeoutMs: 60000,

                emitOwnEvents: true,
                retryRequestDelayMs: 5000,
                maxMsgRetryCount: 5,

                linkPreviewImageThumbnailWidth: 192,

                transactionOpts: {
                    maxCommitRetries: 10,
                    delayBetweenTriesMs: 3000
                },

                getMessage: async key => {
                    if (messageLogs[key.id]) {
                        return {
                            conversation: messageLogs[key.id].text
                        };
                    }

                    return {
                        conversation: 'HACKER 47 MD BOT'
                    };
                },

                patchMessageBeforeSending: message => {
                    const requiresPatch = Boolean(
                        message.buttonsMessage ||
                        message.templateMessage ||
                        message.listMessage
                    );

                    if (!requiresPatch) {
                        return message;
                    }

                    return {
                        viewOnceMessage: {
                            message: {
                                messageContextInfo: {
                                    deviceListMetadata: {},
                                    deviceListMetadataVersion: 2
                                },
                                ...message
                            }
                        }
                    };
                },

                generateHighQualityLinkPreview: true
            });

            // ========================================
            // SAVE CREDENTIALS
            // ========================================

            this.sock.ev.on('creds.update', saveCreds);

            // ========================================
            // ANTI-CALL
            // ========================================

            this.sock.ev.on('call', async calls => {
                if (!botData.antiCall[this.userId]) {
                    return;
                }

                for (const call of calls) {
                    if (call.status !== 'offer') continue;

                    try {
                        await this.sock.rejectCall(
                            call.id,
                            call.from
                        );

                        await this.sock.sendMessage(call.from, {
                            text:
                                "⚠️ *ANTI-CALL:* I don't accept calls. " +
                                'Please send a message instead.'
                        });

                    } catch (error) {
                        this.sendLog(
                            'Anti-call error: ' + error.message,
                            'error'
                        );
                    }
                }
            });

            // ========================================
            // CONNECTION UPDATE
            // ========================================

            this.sock.ev.on('connection.update', async update => {
                const {
                    connection,
                    lastDisconnect,
                    qr
                } = update;

                if (qr) {
                    const socketId = userSockets[this.userId];

                    if (socketId) {
                        io.to(socketId).emit('qr', qr);
                    }
                }

                if (connection === 'connecting') {
                    this.sendLog(
                        'Connecting to WhatsApp...',
                        'info'
                    );
                }

                if (connection === 'close') {
                    const statusCode =
                        lastDisconnect?.error?.output?.statusCode;

                    const shouldReconnect =
                        statusCode !== DisconnectReason.loggedOut;

                    this.isConnected = false;
                    this.isInitializing = false;

                    if (this.activeInterval) {
                        clearInterval(this.activeInterval);
                        this.activeInterval = null;
                    }

                    this.sendLog(
                        `Connection closed (${statusCode}). Reconnecting: ${shouldReconnect}`,
                        'warning'
                    );

                    this.sendConnectionStatus();

                    if (!shouldReconnect) {
                        this.sendLog(
                            'Session logged out. Clearing auth data...',
                            'error'
                        );

                        try {
                            if (fs.existsSync(this.authPath)) {
                                fs.removeSync(this.authPath);
                            }
                        } catch (error) {
                            this.sendLog(
                                'Auth cleanup error: ' + error.message,
                                'error'
                            );
                        }

                        delete sessions[this.userId];
                        this.sendConnectionStatus();
                        return;
                    }

                    if (this.reconnectTimer) {
                        clearTimeout(this.reconnectTimer);
                    }

                    const reconnectDelay =
                        statusCode === 515 ? 3000 :
                        statusCode === 401 ? 10000 : 5000;

                    this.reconnectTimer = setTimeout(() => {
                        if (sessions[this.userId] !== this) {
                            return;
                        }

                        this.initialize().catch(error => {
                            this.sendLog(
                                'Reconnect failed: ' + error.message,
                                'error'
                            );
                        });

                    }, reconnectDelay);
                }

                if (connection === 'open') {
                    this.isConnected = true;
                    this.isInitializing = false;

                    if (this.reconnectTimer) {
                        clearTimeout(this.reconnectTimer);
                        this.reconnectTimer = null;
                    }

                    this.sendLog(
                        'WhatsApp connected successfully! ✅',
                        'success'
                    );

                    this.sendConnectionStatus();
                    this.startActiveCheck();

                    const botNumber = jidNormalizedUser(
                        this.sock.user.id
                    );

                    const botName =
                        botData.userNames[this.userId] ||
                        this.sock.user.name ||
                        this.userId;

                    if (this.tgAnimInterval) {
                        clearInterval(this.tgAnimInterval);
                        this.tgAnimInterval = null;
                    }

                    if (this.tgChatId && tgBot) {
                        try {
                            await tgBot.sendMessage(
                                this.tgChatId,
                                '✅ 𝗪𝗛𝗔𝗧𝗦𝗔𝗣𝗣 𝗖𝗢𝗡𝗡𝗘𝗖𝗧𝗘𝗗 𝗦𝗨𝗖𝗖𝗘𝗦𝗦𝗙𝗨𝗟𝗟𝗬!\n\n' +
                                'Your HACKER 47 bot is now active.'
                            );
                        } catch (error) {
                            this.sendLog(
                                'Telegram notification error: ' +
                                error.message,
                                'warning'
                            );
                        }
                    }

                    this.sendLog(
                        `Bot ${botName} is online.`,
                        'success'
                    );

                    // Update WhatsApp bio.
                    setTimeout(async () => {
                        if (!this.isConnected || !this.sock) {
                            return;
                        }

                        try {
                            await this.sock.query({
                                tag: 'iq',
                                attrs: {
                                    to: '@s.whatsapp.net',
                                    type: 'set',
                                    xmlns: 'status'
                                },
                                content: [
                                    {
                                        tag: 'status',
                                        attrs: {},
                                        content: Buffer.from(
                                            'IM USING HACKER 47 MD-BOT',
                                            'utf-8'
                                        )
                                    }
                                ]
                            });

                            this.sendLog(
                                'Bio updated successfully!',
                                'success'
                            );

                        } catch (error) {
                            this.sendLog(
                                'Bio update failed: ' + error.message,
                                'warning'
                            );
                        }

                    }, 5000);

                    // Send connection message to own WhatsApp DM.
                    if (
                        !this.lastConnectMessageTime ||
                        Date.now() - this.lastConnectMessageTime >
                        60 * 60 * 1000
                    ) {
                        try {
                            await this.sock.sendMessage(botNumber, {
                                text:
                                    '𝗛𝗔𝗖𝗞𝗘𝗥 𝟰𝟳 𝗕𝗢𝗧 𝗖𝗢𝗡𝗡𝗘𝗖𝗧𝗘𝗗 ✅\n\n' +
                                    'Type .menu to see commands.'
                            });

                            this.lastConnectMessageTime = Date.now();

                        } catch (error) {
                            this.sendLog(
                                'Connection message error: ' +
                                error.message,
                                'warning'
                            );
                        }
                    }
                }
            });

            // ========================================
            // PAIRING CODE
            // ========================================

            if (pairingNumber && !state.creds.registered) {
                await delay(3000);

                try {
                    let code = await this.sock.requestPairingCode(
                        pairingNumber
                    );

                    code = code?.match(/.{1,4}/g)?.join('-') || code;

                    this.sendLog(
                        `Pairing Code: ${code}`,
                        'success'
                    );

                    if (this.tgChatId && tgBot) {
                        if (this.tgAnimInterval) {
                            clearInterval(this.tgAnimInterval);
                            this.tgAnimInterval = null;
                        }

                        const pairingMsg =
                            `✅ *PAIRING CODE GENERATED*\n\n` +
                            `🔑 *YOUR CODE:* \`${code}\`\n\n` +
                            `💡 Open WhatsApp > Linked Devices > Link with Phone Number.`;

                        if (this.tgLoadingMsgId) {
                            await tgBot.editMessageText(
                                pairingMsg,
                                {
                                    chat_id: this.tgChatId,
                                    message_id: this.tgLoadingMsgId,
                                    parse_mode: 'Markdown'
                                }
                            );
                        } else {
                            await tgBot.sendMessage(
                                this.tgChatId,
                                pairingMsg,
                                { parse_mode: 'Markdown' }
                            );
                        }
                    }

                    const socketId = userSockets[this.userId];

                    if (socketId) {
                        io.to(socketId).emit('pairing-code', code);
                    }

                } catch (error) {
                    this.sendLog(
                        'Pairing error: ' + error.message,
                        'error'
                    );

                    if (this.tgAnimInterval) {
                        clearInterval(this.tgAnimInterval);
                        this.tgAnimInterval = null;
                    }

                    const socketId = userSockets[this.userId];

                    if (socketId) {
                        io.to(socketId).emit(
                            'pair-error',
                            error.message
                        );
                    }

                    if (this.tgChatId && tgBot) {
                        try {
                            const errorMsg =
                                `❌ *PAIRING ERROR*\n\n` +
                                `Reason: ${error.message}\n\n` +
                                `Please try again.`;

                            if (this.tgLoadingMsgId) {
                                await tgBot.editMessageText(
                                    errorMsg,
                                    {
                                        chat_id: this.tgChatId,
                                        message_id: this.tgLoadingMsgId,
                                        parse_mode: 'Markdown'
                                    }
                                );
                            } else {
                                await tgBot.sendMessage(
                                    this.tgChatId,
                                    errorMsg,
                                    { parse_mode: 'Markdown' }
                                );
                            }
                        } catch (telegramError) {
                            this.sendLog(
                                'Telegram error notification failed: ' +
                                telegramError.message,
                                'warning'
                            );
                        }
                    }
                }
            }

            // ========================================
            // INCOMING MESSAGE HANDLER
            // ========================================

            this.sock.ev.on('messages.upsert', async m => {
                if (m.type !== 'notify') return;

                for (const msg of m.messages) {
                    try {
                        if (!msg || !msg.key) continue;

                        if (
                            msg.messageStubType === 1 ||
                            msg.messageStubType === 2
                        ) {
                            this.sendLog(
                                'Received an undecryptable message.',
                                'warning'
                            );
                        }

                        const from = msg.key.remoteJid;
                        const isMe = msg.key.fromMe;

                        if (!from || !msg.message) continue;

                        const type = Object.keys(msg.message)[0];

                        const body =
                            type === 'conversation'
                                ? msg.message.conversation
                                : type === 'extendedTextMessage'
                                    ? msg.message.extendedTextMessage.text
                                    : type === 'imageMessage'
                                        ? msg.message.imageMessage.caption
                                        : type === 'videoMessage'
                                            ? msg.message.videoMessage.caption
                                            : type === 'documentMessage'
                                                ? msg.message.documentMessage.caption
                                                : '';

                        const messageBody = body || '';

                        // Save message for Baileys getMessage.
                        messageLogs[msg.key.id] = {
                            text: messageBody,
                            from
                        };

                        // Prevent unlimited in-memory message growth.
                        const logKeys = Object.keys(messageLogs);

                        if (logKeys.length > 2000) {
                            delete messageLogs[logKeys[0]];
                        }

                        // Auto status handling.
                        if (from === 'status@broadcast') {
                            await handleStatusUpdate(
                                this.sock,
                                { messages: [msg] },
                                botData,
                                this.userId
                            );
                        }

                        // Auto read.
                        await handleAutoread(
                            this.sock,
                            msg,
                            this.userId,
                            botData
                        );

                        // Anti-delete.
                        if (
                            type === 'protocolMessage' &&
                            msg.message.protocolMessage?.type === 0
                        ) {
                            await handleMessageRevocation(
                                this.sock,
                                msg,
                                botData,
                                this.userId
                            );
                        } else {
                            await storeMessage(msg, this.userId);
                        }

                        // AI response.
                        if (
                            this.aiEnabled &&
                            !isMe &&
                            !from.endsWith('@g.us') &&
                            messageBody.trim()
                        ) {
                            const response = await this.getAIResponse(
                                from,
                                messageBody
                            );

                            await this.sock.sendMessage(
                                from,
                                { text: response },
                                { quoted: msg }
                            );
                        }

                        // Auto reaction.
                        if (this.autoReact && !isMe) {
                            const emojis = [
                                '❤️', '🔥', '✨', '✅', '🙌',
                                '🌟', '⚡', '🤖', '👑', '💯'
                            ];

                            const emoji = emojis[
                                Math.floor(Math.random() * emojis.length)
                            ];

                            await this.sock.sendMessage(from, {
                                react: {
                                    text: emoji,
                                    key: msg.key
                                }
                            });
                        }

                        // Anti-link.
                        if (
                            from.endsWith('@g.us') &&
                            botData.antilinkGroups[from] &&
                            !isMe
                        ) {
                            const linkRegex =
                                /(https?:\/\/[^\s]+)|(www\.[^\s]+)|(chat\.whatsapp\.com\/[^\s]+)/gi;

                            const hasLink = linkRegex.test(messageBody);

                            if (hasLink) {
                                const { isAdmin: checkAdmin } =
                                    require('./lib/isAdmin');

                                const sender =
                                    msg.key.participant ||
                                    msg.participant ||
                                    from;

                                const senderIsAdmin = await checkAdmin(
                                    this.sock,
                                    from,
                                    sender
                                );

                                if (!senderIsAdmin) {
                                    this.sendLog(
                                        `Link detected from ${sender}.`,
                                        'warning'
                                    );

                                    await this.sock.sendMessage(from, {
                                        delete: msg.key
                                    });

                                    if (
                                        botData.antilinkGroups[from] === 'kick'
                                    ) {
                                        try {
                                            await this.sock.groupParticipantsUpdate(
                                                from,
                                                [sender],
                                                'remove'
                                            );
                                        } catch (error) {
                                            this.sendLog(
                                                'Kick failed: ' +
                                                error.message,
                                                'error'
                                            );
                                        }
                                    }
                                }
                            }
                        }

                        // ========================================
                        // COMMAND HANDLER
                        // ========================================

                        const prefix = '.';

                        if (!messageBody.startsWith(prefix)) {
                            continue;
                        }

                        const args = messageBody
                            .slice(prefix.length)
                            .trim()
                            .split(/ +/);

                        const commandName = (args.shift() || '')
                            .toLowerCase();

                        const q = args.join(' ');

                        if (!commandName) continue;

                        // The account that owns this WhatsApp session.
                        const sender =
                            msg.key.participant || from;

                        const botJid = jidNormalizedUser(
                            this.sock.user.id
                        );

                        const senderJid = jidNormalizedUser(sender);

                        const isOwner =
                            isMe || senderJid === botJid;

                        const isAdmin = isOwner;

                        try {
                            switch (commandName) {

                                // ========================================
                                // MENU
                                // ========================================

                                case 'menu': {
                                    const menuEmojis = [
                                        '📥', '⏳', '📜'
                                    ];

                                    for (const emoji of menuEmojis) {
                                        await this.sock.sendMessage(from, {
                                            react: {
                                                text: emoji,
                                                key: msg.key
                                            }
                                        });
                                    }

                                    const menuText =
                                        `╭━━━〔 ${toBold('HACKER 47 MD')} 〕━━━┈⊷\n` +
                                        `┃ ⋄ ${toBold('USER:')} ${msg.pushName || 'User'}\n` +
                                        `┃ ⋄ ${toBold('BOT:')} HACKER 47 MD\n` +
                                        `┃ ⋄ ${toBold('PREFIX:')} [ . ]\n` +
                                        `╰━━━━━━━━━━━━━━━━━━┈⊷\n\n` +

                                        `╭━━━〔 ${toBold('MAIN')} 〕━━━┈⊷\n` +
                                        `┃ ⋄ .menu\n` +
                                        `┃ ⋄ .ping\n` +
                                        `┃ ⋄ .owner\n` +
                                        `┃ ⋄ .autoreacts [on/off]\n` +
                                        `┃ ⋄ .antilink [on/off]\n` +
                                        `┃ ⋄ .antidelete [on/off]\n` +
                                        `╰━━━━━━━━━━━━━━━━━━┈⊷\n\n` +

                                        `╭━━━〔 ${toBold('DOWNLOAD')} 〕━━━┈⊷\n` +
                                        `┃ ⋄ .apk [name]\n` +
                                        `┃ ⋄ .tiktok [url]\n` +
                                        `┃ ⋄ .insta [url]\n` +
                                        `┃ ⋄ .song [name]\n` +
                                        `┃ ⋄ .video [name]\n` +
                                        `┃ ⋄ .joke\n` +
                                        `┃ ⋄ .meme\n` +
                                        `┃ ⋄ .emojimix [e1+e2]\n` +
                                        `┃ ⋄ .character [mention]\n` +
                                        `┃ ⋄ .gdrive [url]\n` +
                                        `┃ ⋄ .mf [url]\n` +
                                        `╰━━━━━━━━━━━━━━━━━━┈⊷\n\n` +

                                        `╭━━━〔 ${toBold('ADMIN')} 〕━━━┈⊷\n` +
                                        `┃ ⋄ .private\n` +
                                        `┃ ⋄ .public\n` +
                                        `┃ ⋄ .autoread [on/off]\n` +
                                        `┃ ⋄ .status [on/off]\n` +
                                        `┃ ⋄ .hack\n` +
                                        `┃ ⋄ .hidetag\n` +
                                        `┃ ⋄ .tagall\n` +
                                        `┃ ⋄ .setname [name]\n` +
                                        `┃ ⋄ .setpp [reply image]\n` +
                                        `┃ ⋄ .fullpp [reply image]\n` +
                                        `┃ ⋄ .anticall [on/off]\n` +
                                        `┃ ⋄ .groupinfo\n` +
                                        `┃ ⋄ .accept\n` +
                                        `┃ ⋄ .chid [link]\n` +
                                        `┃ ⋄ .follow [link]\n` +
                                        `┃ ⋄ .report [number]\n` +
                                        `┃ ⋄ .reportch [link]\n` +
                                        `╰━━━━━━━━━━━━━━━━━━┈⊷\n\n` +

                                        `🤖 ${toBold('ACTIVE FEATURES')}\n` +
                                        `• Auto-React: ${this.autoReact ? '✅' : '❌'}\n` +
                                        `• Anti-Delete: ${botData.antiDelete[this.userId] ? '✅' : '❌'}\n` +
                                        `• Auto-Status: ${botData.statusSettings[this.userId]?.autoStatus ? '✅' : '❌'}\n\n` +
                                        `⚡ ${toBold('POWERED BY HACKER 47')}`;

                                    try {
                                        await this.sock.sendMessage(from, {
                                            image: {
                                                url: 'https://files.manuscdn.com/user_upload_by_module/session_file/310519663698541092/uprxgTnNpCYepGCv.png'
                                            },
                                            caption: menuText
                                        }, { quoted: msg });

                                    } catch (error) {
                                        await this.sock.sendMessage(from, {
                                            text: menuText
                                        }, { quoted: msg });
                                    }

                                    break;
                                }

                                // ========================================
                                // BASIC COMMANDS
                                // ========================================

                                case 'ping':
                                    await commands.ping(
                                        this.sock, from, msg
                                    );
                                    break;

                                case 'owner':
                                    await commands.owner(
                                        this.sock, from, msg
                                    );
                                    break;

                                case 'antilink':
                                    await commands.antilink(
                                        this.sock, from, msg,
                                        isAdmin, botData, saveBotData, args
                                    );
                                    break;

                                case 'anticall':
                                    await commands.anticall(
                                        this.sock, from, msg,
                                        isAdmin, botData, saveBotData,
                                        this.userId, args
                                    );
                                    break;

                                case 'antidelete':
                                    await commands.antidelete(
                                        this.sock, from, msg,
                                        isAdmin, botData, saveBotData,
                                        this.userId, args
                                    );
                                    break;

                                case 'status':
                                case 'autostatus':
                                    await commands.status(
                                        this.sock, from, msg,
                                        isAdmin, botData, saveBotData,
                                        this.userId, args
                                    );
                                    break;

                                case 'autoreacts':
                                    await commands.autoreacts(
                                        this.sock, from, msg,
                                        isAdmin, this, args
                                    );
                                    break;

                                case 'kick':
                                    await commands.kick(
                                        this.sock, from, msg, isAdmin
                                    );
                                    break;

                                case 'private':
                                    await commands.private(
                                        this.sock, from, msg, isAdmin, this
                                    );

                                    if (!botData.statusSettings[this.userId]) {
                                        botData.statusSettings[this.userId] = {};
                                    }

                                    botData.statusSettings[this.userId].isPublic = false;
                                    this.isPublic = false;
                                    saveBotData();
                                    break;

                                case 'public':
                                    await commands.public(
                                        this.sock, from, msg, isAdmin, this
                                    );

                                    if (!botData.statusSettings[this.userId]) {
                                        botData.statusSettings[this.userId] = {};
                                    }

                                    botData.statusSettings[this.userId].isPublic = true;
                                    this.isPublic = true;
                                    saveBotData();
                                    break;

                                case 'hidetag':
                                    await commands.hidetag(
                                        this.sock, from, msg, isAdmin, q
                                    );
                                    break;

                                case 'tagall':
                                    await commands.tagall(
                                        this.sock, from, msg, isAdmin, q
                                    );
                                    break;

                                case 'setname':
                                    await commands.setname(
                                        this.sock, from, msg,
                                        isAdmin, botData, saveBotData,
                                        this.userId, q
                                    );
                                    break;

                                // ========================================
                                // DOWNLOAD COMMANDS
                                // ========================================

                                case 'insta':
                                case 'ig':
                                case 'instagram':
                                    await commands.insta(
                                        this.sock, from, msg
                                    );
                                    break;

                                case 'tiktok':
                                    await commands.tiktok(
                                        this.sock, from, msg
                                    );
                                    break;

                                case 'song':
                                    await commands.song(
                                        this.sock, from, msg
                                    );
                                    break;

                                case 'video':
                                    await commands.video(
                                        this.sock, from, msg
                                    );
                                    break;

                                case 'joke':
                                    await commands.joke(
                                        this.sock, from, msg
                                    );
                                    break;

                                case 'meme':
                                    await commands.meme(
                                        this.sock, from, msg
                                    );
                                    break;

                                case 'vv':
                                    await commands.vv(
                                        this.sock, from, msg
                                    );
                                    break;

                                case 'dp':
                                    await commands.dp(
                                        this.sock, from, msg
                                    );
                                    break;

                                case 'groupinfo':
                                    await commands.groupinfo(
                                        this.sock, from, msg
                                    );
                                    break;

                                case 'gdrive':
                                    await commands.gdrive(
                                        this.sock, from, msg, q
                                    );
                                    break;

                                case 'mf':
                                    await commands.mf(
                                        this.sock, from, msg, q
                                    );
                                    break;

                                case 'translate':
                                case 'trt':
                                    await commands.translate(
                                        this.sock, from, msg
                                    );
                                    break;

                                // ========================================
                                // OTHER COMMANDS
                                // ========================================

                                case 'apk':
                                    await commands.apk(
                                        this.sock, from, msg
                                    );
                                    break;

                                case 'autoread':
                                    await commands.autoread(
                                        this.sock, from, msg
                                    );
                                    break;

                                case 'character':
                                    await commands.character(
                                        this.sock, from, msg
                                    );
                                    break;

                                case 'emojimix':
                                    await commands.emojimix(
                                        this.sock, from, msg
                                    );
                                    break;

                                case 'facebook':
                                case 'fb':
                                    await commands.facebook(
                                        this.sock, from, msg
                                    );
                                    break;

                                case 'hack':
                                    await commands.hack(
                                        this.sock, from, msg
                                    );
                                    break;

                                case 'accept':
                                    await commands.accept(
                                        this.sock, from, msg, isAdmin
                                    );
                                    break;

                                case 'chid':
                                    await commands.chid(
                                        this.sock, from, msg, args
                                    );
                                    break;

                                case 'follow':
                                    await commands.follow(
                                        this.sock, from, msg,
                                        isAdmin, sessions, args
                                    );
                                    break;

                                case 'report':
                                    await commands.report(
                                        this.sock, from, msg,
                                        isAdmin, args
                                    );
                                    break;

                                case 'reportch':
                                    await commands.reportch(
                                        this.sock, from, msg,
                                        isAdmin, sessions, args
                                    );
                                    break;

                                case 'setpp':
                                    await commands.setpp(
                                        this.sock, from, msg, isAdmin
                                    );
                                    break;

                                case 'fullpp':
                                case 'fulldp':
                                    await commands.fullpp(
                                        this.sock, from, msg, isAdmin
                                    );
                                    break;

                                default:
                                    break;
                            }

                        } catch (error) {
                            this.sendLog(
                                `Command error (${commandName}): ${error.message}`,
                                'error'
                            );
                        }

                    } catch (error) {
                        console.error(
                            'Message Processing Error:',
                            error
                        );

                        this.sendLog(
                            'Message processing error: ' + error.message,
                            'error'
                        );
                    }
                }
            });

        } catch (error) {
            this.isInitializing = false;

            this.sendLog(
                `Initialization failed: ${error.message}`,
                'error'
            );

            if (this.reconnectTimer) {
                clearTimeout(this.reconnectTimer);
            }

            this.reconnectTimer = setTimeout(() => {
                if (sessions[this.userId] !== this) {
                    return;
                }

                this.initialize().catch(err => {
                    this.sendLog(
                        'Retry failed: ' + err.message,
                        'error'
                    );
                });

            }, 10000);
        }
    }
}

// ========================================
// LOAD EXISTING WHATSAPP SESSIONS
// ========================================

async function loadExistingSessions() {
    try {
        const authDirs = await fs.readdir(AUTH_DIR);

        for (const userId of authDirs) {
            const authPath = path.join(AUTH_DIR, userId);

            try {
                const stats = await fs.stat(authPath);

                if (!stats.isDirectory()) continue;

                const credsFile = path.join(
                    authPath,
                    'creds.json'
                );

                if (!fs.existsSync(credsFile)) continue;

                console.log(
                    `[System] Found existing session: ${userId}`
                );

                if (!sessions[userId]) {
                    sessions[userId] = new BotSession(userId);

                    sessions[userId].initialize().catch(error => {
                        console.error(
                            `[System] Session ${userId} failed:`,
                            error.message
                        );
                    });
                }

            } catch (error) {
                console.error(
                    `[System] Session check error ${userId}:`,
                    error.message
                );
            }
        }

    } catch (error) {
        console.error(
            '[System] Error loading sessions:',
            error.message
        );
    }
}

// ========================================
// SOCKET.IO PAIRING WEBSITE
// ========================================

io.on('connection', socket => {
    console.log('[Website] Client connected:', socket.id);

    socket.on('set-user', rawUserId => {
        const userId = String(rawUserId || '').trim();

        if (!/^[A-Za-z0-9_-]{3,32}$/.test(userId)) {
            socket.emit(
                'pair-error',
                'Bot name must be 3–32 letters, numbers, underscore or hyphen.'
            );
            return;
        }

        userSockets[userId] = socket.id;

        if (!sessions[userId]) {
            sessions[userId] = new BotSession(userId);
        }

        socket.emit('profile-ready', {
            userId,
            ready: true
        });

        sessions[userId].sendConnectionStatus();
    });

    socket.on('pair-request', async (payload = {}) => {
        try {
            const userId = String(payload.userId || '').trim();

            const number = String(payload.number || '')
                .replace(/\D/g, '');

            if (
                !/^[A-Za-z0-9_-]{3,32}$/.test(userId) ||
                userSockets[userId] !== socket.id
            ) {
                socket.emit(
                    'pair-error',
                    'Select a valid bot profile first.'
                );
                return;
            }

            if (!/^\d{8,15}$/.test(number)) {
                socket.emit(
                    'pair-error',
                    'Enter a valid international phone number (8–15 digits).'
                );
                return;
            }

            const lastRequest =
                pairingCooldowns.get(userId) || 0;

            const remaining =
                30000 - (Date.now() - lastRequest);

            if (remaining > 0) {
                socket.emit(
                    'pair-error',
                    `Please wait ${Math.ceil(remaining / 1000)} seconds before requesting another code.`
                );
                return;
            }

            if (!sessions[userId]) {
                sessions[userId] = new BotSession(userId);
            }

            if (!botData.statusSettings[userId]) {
                botData.statusSettings[userId] = {
                    autoStatus: false,
                    autoSeen: false,
                    autoLike: false,
                    autoDownload: false,
                    isPublic: false
                };

                saveBotData();
            }

            pairingCooldowns.set(userId, Date.now());

            await sessions[userId].initialize(number);

        } catch (error) {
            socket.emit(
                'pair-error',
                error.message || 'Unable to start pairing.'
            );
        }
    });

    // Logout the user's own session.
    socket.on('logout', async rawUserId => {
        const userId = String(rawUserId || '').trim();

        if (
            !/^[A-Za-z0-9_-]{3,32}$/.test(userId) ||
            userSockets[userId] !== socket.id
        ) {
            return;
        }

        const session = sessions[userId];

        if (!session) return;

        if (session.reconnectTimer) {
            clearTimeout(session.reconnectTimer);
        }

        if (session.activeInterval) {
            clearInterval(session.activeInterval);
        }

        if (session.sock) {
            try {
                await session.sock.logout();
            } catch (error) {
                console.error('Logout error:', error.message);
            }
        }

        try {
            if (fs.existsSync(session.authPath)) {
                await fs.remove(session.authPath);
            }
        } catch (error) {
            console.error('Auth removal error:', error.message);
        }

        delete sessions[userId];

        io.emit(
            'total-active',
            Object.values(sessions)
                .filter(item => item.isConnected).length
        );

        socket.emit('connection-status', {
            connected: false,
            user: userId
        });
    });

    socket.on('disconnect', () => {
        console.log('[Website] Client disconnected:', socket.id);

        for (const userId in userSockets) {
            if (userSockets[userId] === socket.id) {
                delete userSockets[userId];
                break;
            }
        }
    });
});

// ========================================
// PROCESS ERROR HANDLING
// ========================================

process.on('uncaughtException', error => {
    console.error('[System] Uncaught Exception:', error);
});

process.on('unhandledRejection', (reason, promise) => {
    console.error(
        '[System] Unhandled Rejection:',
        reason
    );
});

// ========================================
// RAILWAY SERVER START
// ========================================

const PORT = Number(process.env.PORT) || 3000;

server.listen(PORT, '0.0.0.0', () => {
    console.log('====================================');
    console.log('       HACKER 47 MD BOT');
    console.log('====================================');
    console.log(`Server listening on port ${PORT}`);
    console.log('Pairing website is ready.');
    console.log('Telegram:', tgBot ? 'Enabled' : 'Disabled');
    console.log('====================================');

    loadExistingSessions().catch(error => {
        console.error(
            'Session loading error:',
            error.message
        );
    });
});

// ========================================
// OPTIONAL ANTI-SLEEP PING
// ========================================

// Set APP_URL in Railway Variables if you want
// an external health-check ping. Do not use
// localhost as an external keep-alive service.

const APP_URL = process.env.APP_URL;

if (APP_URL) {
    setInterval(async () => {
        try {
            await axios.get(APP_URL, {
                timeout: 15000
            });

            console.log('[System] Anti-sleep ping successful.');

        } catch (error) {
            console.log(
                '[System] Anti-sleep ping failed:',
                error.message
            );
        }
    }, 5 * 60 * 1000);
}
