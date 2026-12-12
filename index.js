
require('dotenv').config();

const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const fs = require('fs-extra');
const path = require('path');
const axios = require('axios');
const TelegramBot = require('node-telegram-bot-api');

const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestBaileysVersion,
    makeCacheableSignalKeyStore,
    jidNormalizedUser,
    Browsers,
    delay
} = require('@whiskeysockets/baileys');

const P = require('pino');
const { OpenAI } = require('openai');

// ===============================
// HACKER 47 COMMANDS
// ===============================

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
    autostatus: require('./commands/status'),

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

// ===============================
// SERVER AND DATA
// ===============================

const app = express();
const server = http.createServer(app);

const AUTH_DIR = './sessions';
const DATA_FILE = './data/bot_data.json';

fs.ensureDirSync(AUTH_DIR);
fs.ensureDirSync('./data');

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
        console.error('Bot data loading error:', error.message);
    }
}

// Ensure all required objects exist
for (const key of [
    'antilinkGroups',
    'statusSettings',
    'antiDelete',
    'userNames',
    'antiCall'
]) {
    if (!botData[key] || typeof botData[key] !== 'object') {
        botData[key] = {};
    }
}

if (!Array.isArray(botData.telegramUsers)) {
    botData.telegramUsers = [];
}

if (!Array.isArray(botData.registeredBots)) {
    botData.registeredBots = [];
}

function saveBotData() {
    try {
        fs.writeJsonSync(DATA_FILE, botData, { spaces: 2 });
    } catch (error) {
        console.error('Failed to save bot data:', error.message);
    }
}

const sessions = {};
const pairingCooldowns = new Map();
const userSockets = {};
const messageLogs = {};

// ===============================
// TELEGRAM BOT
// ===============================

const tgToken = process.env.TELEGRAM_BOT_TOKEN || '';

const tgBot = tgToken
    ? new TelegramBot(tgToken, { polling: true })
    : null;

const getStats = () => {
    const totalUsers = botData.telegramUsers.length;

    const totalActive = Object.values(sessions)
        .filter(session => session.isConnected).length;

    return `👋 𝗪𝗘𝗟𝗖𝗢𝗠𝗘 𝗧𝗢 𝗛𝗔𝗖𝗞𝗘𝗥 𝟰𝟳 𝗠𝗗

╭━━━〔 𝗕𝗢𝗧 𝗦𝗧𝗔𝗧𝗨𝗦 〕━━━┈⊷
┃ ⋄ 𝗧𝗢𝗧𝗔𝗟 𝗨𝗦𝗘𝗥𝗦: ${totalUsers}
┃ ⋄ 𝗔𝗖𝗧𝗜𝗩𝗘 𝗕𝗢𝗧𝗦: ${totalActive}
╰━━━━━━━━━━━━━━━━━━┈⊷`;
};

if (tgBot) {
    tgBot.on('polling_error', error => {
        console.error('Telegram polling error:', error.message);
    });

    tgBot.on('message', async msg => {
        const chatId = msg.chat.id;
        const text = msg.text || '';

        // Track Telegram users
        if (!botData.telegramUsers.includes(chatId)) {
            botData.telegramUsers.push(chatId);
            saveBotData();
        }

        if (text === '/start') {
            const welcomeMsg =
                '👋 *WELCOME TO HACKER 47 MD-BOT*\n\n' +
                '🚀 *FAST & SECURE WHATSAPP AUTOMATION*\n\n' +
                '📱 *ENTER YOUR WHATSAPP NUMBER*\n' +
                '_(Example: 923000000000)_';

            await tgBot.sendMessage(chatId, welcomeMsg, {
                parse_mode: 'Markdown',
                reply_markup: {
                    keyboard: [[{ text: '📊 BOT STATS' }]],
                    resize_keyboard: true
                }
            });

            return;
        }

        if (text === '📊 BOT STATS') {
            await tgBot.sendMessage(chatId, getStats());
            return;
        }

        if (/^\d{8,15}$/.test(text)) {
            const userId = chatId.toString();

            if (!sessions[userId]) {
                sessions[userId] = new BotSession(userId);
            }

            if (!botData.statusSettings[userId]) {
                botData.statusSettings[userId] = {
                    autoStatus: false,
                    autoSeen: false,
                    autoLike: false,
                    autoDownload: false,
                    autoReact: false,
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
            let i = 0;

            const animInterval = setInterval(async () => {
                try {
                    await tgBot.editMessageText(
                        `${frames[i % frames.length]} *Generating pairing code for ${text}...*`,
                        {
                            chat_id: chatId,
                            message_id: loadingMsg.message_id,
                            parse_mode: 'Markdown'
                        }
                    );

                    i++;
                } catch (error) {
                    clearInterval(animInterval);
                }
            }, 1500);

            sessions[userId].tgChatId = chatId;
            sessions[userId].tgLoadingMsgId = loadingMsg.message_id;
            sessions[userId].tgAnimInterval = animInterval;

            await sessions[userId].initialize(text);
        }
    });
}

// ===============================
// SOCKET.IO
// ===============================

const io = socketIo(server, {
    cors: { origin: '*' },
    transports: ['websocket', 'polling']
});

// ===============================
// AI CONFIGURATION
// ===============================

let openai = null;

if (process.env.OPENAI_API_KEY) {
    try {
        openai = new OpenAI({
            apiKey: process.env.OPENAI_API_KEY,
            baseURL: process.env.AI_BASE_URL || 'https://api.openai.com/v1'
        });
    } catch (error) {
        console.error('AI initialization error:', error.message);
    }
}

// ===============================
// EXPRESS ROUTES
// ===============================

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Only publish artwork. Never expose sessions or environment files.
app.use('/assets', express.static(path.join(__dirname, 'assets')));

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/health', (req, res) => {
    res.json({
        status: true,
        service: 'HACKER 47 MD-BOT',
        activeBots: Object.values(sessions)
            .filter(session => session.isConnected).length
    });
});

// ===============================
// TEXT STYLING
// ===============================

const toBold = text => {
    const boldChars = {
        a: '𝗮', b: '𝗯', c: '𝗰', d: '𝗱',
        e: '𝗲', f: '𝗳', g: '𝗴', h: '𝗵',
        i: '𝗶', j: '𝗷', k: '𝗸', l: '𝗹',
        m: '𝗺', n: '𝗻', o: '𝗼', p: '𝗽',
        q: '𝗾', r: '𝗿', s: '𝘀', t: '𝘁',
        u: '𝘂', v: '𝘃', w: '𝘄', x: '𝘅',
        y: '𝘆', z: '𝘇',

        A: '𝗔', B: '𝗕', C: '𝗖', D: '𝗗',
        E: '𝗘', F: '𝗙', G: '𝗚', H: '𝗛',
        I: '𝗜', J: '𝗝', K: '𝗞', L: '𝗟',
        M: '𝗠', N: '𝗡', O: '𝗢', P: '𝗣',
        Q: '𝗤', R: '𝗥', S: '𝗦', T: '𝗧',
        U: '𝗨', V: '𝗩', W: '𝗪', X: '𝗫',
        Y: '𝗬', Z: '𝗭',

        0: '𝟬', 1: '𝟭', 2: '𝟮', 3: '𝟯',
        4: '𝟰', 5: '𝟱', 6: '𝟲', 7: '𝟳',
        8: '𝟴', 9: '𝟵'
    };

    return String(text)
        .split('')
        .map(char => boldChars[char] || char)
        .join('');
};

// ===============================
// BOT SESSION CLASS
// ===============================

class BotSession {
    constructor(userId) {
        this.userId = userId;
        this.sock = null;
        this.isConnected = false;
        this.aiEnabled = false;

        this.autoReact =
            botData.statusSettings[userId]?.autoReact || false;

        this.isPublic =
            botData.statusSettings[userId]?.isPublic || false;

        this.authPath = path.join(AUTH_DIR, userId);
        this.processedMessages = new Set();
        this.activeInterval = null;
        this.isInitializing = false;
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

        io.emit('total-users', botData.telegramUsers.length);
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
                        content: 'Helpful assistant.'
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
            if (this.isConnected && this.sock?.user) {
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
                        '24/7 Keep-alive message sent to own DM. ✅',
                        'success'
                    );
                } catch (error) {
                    this.sendLog(
                        'Keep-alive failed: ' + error.message,
                        'error'
                    );
                }
            }
        }, 60 * 60 * 1000);
    }

    async initialize(pairingNumber = null) {
        if (this.isInitializing) {
            this.sendLog(
                'Initialization already in progress...',
                'info'
            );
            return;
        }

        this.isInitializing = true;

        try {
            await fs.ensureDir(this.authPath);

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
                        conversation: 'HACKER 47 is active'
                    };
                },

                patchMessageBeforeSending: message => {
                    const requiresPatch = !!(
                        message.buttonsMessage ||
                        message.templateMessage ||
                        message.listMessage
                    );

                    if (requiresPatch) {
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
                    }

                    return message;
                },

                generateHighQualityLinkPreview: true
            });

            // Pairing code
            if (pairingNumber && !state.creds.registered) {
                await delay(3000);

                try {
                    let code = await this.sock.requestPairingCode(
                        pairingNumber
                    );

                    code = code?.match(/.{1,4}/g)?.join('-') || code;

                    this.sendLog(
                        `🔑 Pairing Code: ${code}`,
                        'success'
                    );

                    if (this.tgChatId && tgBot) {
                        if (this.tgAnimInterval) {
                            clearInterval(this.tgAnimInterval);
                            this.tgAnimInterval = null;
                        }

                        const pairingMsg =
                            '✅ *PAIRING CODE GENERATED*\n\n' +
                            `🔑 *YOUR CODE:* \`${code}\`\n\n` +
                            '💡 *Tip:* Open WhatsApp > Linked Devices > ' +
                            'Link with Phone Number.';

                        if (this.tgLoadingMsgId) {
                            await tgBot.editMessageText(pairingMsg, {
                                chat_id: this.tgChatId,
                                message_id: this.tgLoadingMsgId,
                                parse_mode: 'Markdown'
                            });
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
                        `❌ Pairing error: ${error.message}`,
                        'error'
                    );

                    if (this.tgChatId && tgBot) {
                        if (this.tgAnimInterval) {
                            clearInterval(this.tgAnimInterval);
                            this.tgAnimInterval = null;
                        }

                        const errorMsg =
                            '❌ *PAIRING ERROR*\n\n' +
                            `⚠️ *Reason:* ${error.message}\n\n` +
                            '💡 Try again by entering your number again.';

                        if (this.tgLoadingMsgId) {
                            await tgBot.editMessageText(errorMsg, {
                                chat_id: this.tgChatId,
                                message_id: this.tgLoadingMsgId,
                                parse_mode: 'Markdown'
                            });
                        } else {
                            await tgBot.sendMessage(
                                this.tgChatId,
                                errorMsg,
                                { parse_mode: 'Markdown' }
                            );
                        }
                    }
                }
            }

            this.sock.ev.on('creds.update', saveCreds);

            // Anti-call
            this.sock.ev.on('call', async calls => {
                if (!botData.antiCall[this.userId]) return;

                for (const call of calls) {
                    if (call.status === 'offer') {
                        try {
                            await this.sock.rejectCall(
                                call.id,
                                call.from
                            );

                            await this.sock.sendMessage(call.from, {
                                text:
                                    '⚠️ *ANTI-CALL:* I do not accept calls. ' +
                                    'Please send a message instead.'
                            });
                        } catch (error) {
                            this.sendLog(
                                'Anti-call error: ' + error.message,
                                'error'
                            );
                        }
                    }
                }
            });

            // ===============================
            // INCOMING MESSAGES
            // ===============================

            this.sock.ev.on('messages.upsert', async m => {
                if (m.type !== 'notify') return;

                for (const msg of m.messages) {
                    (async () => {
                        try {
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

                            if (!msg.message) return;

                            const botNumber = jidNormalizedUser(
                                this.sock.user.id
                            );

                            const isOwner = isMe;
                            const isAdmin = isOwner;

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
                                                : '';

                            const messageBody = body || '';

                            // Store message for Baileys retry
                            messageLogs[msg.key.id] = {
                                text: messageBody,
                                from
                            };

                            // Keep memory bounded
                            const logKeys = Object.keys(messageLogs);

                            if (logKeys.length > 1000) {
                                delete messageLogs[logKeys[0]];
                            }

                            // Auto status
                            if (from === 'status@broadcast') {
                                await handleStatusUpdate(
                                    this.sock,
                                    { messages: [msg] },
                                    botData,
                                    this.userId
                                );
                            }

                            // Auto read
                            await handleAutoread(
                                this.sock,
                                msg,
                                this.userId,
                                botData
                            );

                            // Anti-delete
                            if (
                                type === 'protocolMessage' &&
                                msg.message.protocolMessage.type === 0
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

                            // AI response
                            if (
                                this.aiEnabled &&
                                !isMe &&
                                !from.endsWith('@g.us') &&
                                messageBody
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

                            // Auto react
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

                            // Anti-link
                            if (
                                from.endsWith('@g.us') &&
                                botData.antilinkGroups[from] &&
                                !isMe &&
                                messageBody
                            ) {
                                const linkRegex =
                                    /(https?:\/\/[^\s]+)|(www\.[^\s]+)|(chat\.whatsapp\.com\/[^\s]+)/gi;

                                linkRegex.lastIndex = 0;

                                if (linkRegex.test(messageBody)) {
                                    const {
                                        isAdmin: checkAdmin
                                    } = require('./lib/isAdmin');

                                    const sender =
                                        msg.key.participant ||
                                        msg.participant ||
                                        msg.key.remoteJid;

                                    const senderIsAdmin = await checkAdmin(
                                        this.sock,
                                        from,
                                        sender
                                    );

                                    if (!senderIsAdmin) {
                                        this.sendLog(
                                            `Link detected from ${sender}. Deleting...`,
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
                                                    'Failed to kick user: ' +
                                                    error.message,
                                                    'error'
                                                );
                                            }
                                        }
                                    }
                                }
                            }

                            // ===============================
                            // COMMAND HANDLER
                            // ===============================

                            const prefix = '.';

                            if (!messageBody.startsWith(prefix)) return;

                            const args = messageBody
                                .slice(prefix.length)
                                .trim()
                                .split(/ +/);

                            const commandName = (args.shift() || '')
                                .toLowerCase();

                            const q = args.join(' ');

                            if (!commandName) return;

                            try {
                                switch (commandName) {
                                    case 'menu': {
                                        const menuEmojis = [
                                            '📥',
                                            '⏳',
                                            '📜'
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
                                            `┃ ⋄ ${toBold('BOT:')} ${toBold('HACKER 47 MD')}\n` +
                                            `┃ ⋄ ${toBold('PREFIX:')} [ . ]\n` +
                                            `╰━━━━━━━━━━━━━━━━━━┈⊷\n\n` +

                                            `╭━━━〔 ${toBold('MAIN')} 〕━━━┈⊷\n` +
                                            `┃ ⋄ ${toBold('.menu')}\n` +
                                            `┃ ⋄ ${toBold('.ping')}\n` +
                                            `┃ ⋄ ${toBold('.owner')}\n` +
                                            `┃ ⋄ ${toBold('.autoreacts [on/off]')}\n` +
                                            `┃ ⋄ ${toBold('.antilink [on/off]')}\n` +
                                            `┃ ⋄ ${toBold('.antidelete [on/off]')}\n` +
                                            `╰━━━━━━━━━━━━━━━━━━┈⊷\n\n` +

                                            `╭━━━〔 ${toBold('DOWNLOAD')} 〕━━━┈⊷\n` +
                                            `┃ ⋄ ${toBold('.apk (name)')}\n` +
                                            `┃ ⋄ ${toBold('.tiktok (url)')}\n` +
                                            `┃ ⋄ ${toBold('.insta (url)')}\n` +
                                            `┃ ⋄ ${toBold('.song (name)')}\n` +
                                            `┃ ⋄ ${toBold('.video (name)')}\n` +
                                            `┃ ⋄ ${toBold('.joke')}\n` +
                                            `┃ ⋄ ${toBold('.meme')}\n` +
                                            `┃ ⋄ ${toBold('.emojimix (e1+e2)')}\n` +
                                            `┃ ⋄ ${toBold('.character (mention)')}\n` +
                                            `┃ ⋄ ${toBold('.gdrive (url)')}\n` +
                                            `┃ ⋄ ${toBold('.mf (url)')}\n` +
                                            `╰━━━━━━━━━━━━━━━━━━┈⊷\n\n` +

                                            `╭━━━〔 ${toBold('ADMIN')} 〕━━━┈⊷\n` +
                                            `┃ ⋄ ${toBold('.private')}\n` +
                                            `┃ ⋄ ${toBold('.public')}\n` +
                                            `┃ ⋄ ${toBold('.autoread [on/off]')}\n` +
                                            `┃ ⋄ ${toBold('.status [on/off]')}\n` +
                                            `┃ ⋄ ${toBold('.hack')}\n` +
                                            `┃ ⋄ ${toBold('.hidetag')}\n` +
                                            `┃ ⋄ ${toBold('.tagall')}\n` +
                                            `┃ ⋄ ${toBold('.setname (name)')}\n` +
                                            `┃ ⋄ ${toBold('.setpp (reply img)')}\n` +
                                            `┃ ⋄ ${toBold('.fullpp (reply img)')}\n` +
                                            `┃ ⋄ ${toBold('.anticall [on/off]')}\n` +
                                            `┃ ⋄ ${toBold('.groupinfo')}\n` +
                                            `┃ ⋄ ${toBold('.accept')}\n` +
                                            `┃ ⋄ ${toBold('.chid (link)')}\n` +
                                            `┃ ⋄ ${toBold('.follow (link)')}\n` +
                                            `┃ ⋄ ${toBold('.report (number)')}\n` +
                                            `┃ ⋄ ${toBold('.reportch (link)')}\n` +
                                            `╰━━━━━━━━━━━━━━━━━━┈⊷\n\n` +

                                            `🤖 ${toBold('ACTIVE FEATURES')}\n` +
                                            `• ${toBold('Auto-React:')} ${this.autoReact ? '✅' : '❌'}\n` +
                                            `• ${toBold('Anti-Delete:')} ${botData.antiDelete[this.userId] ? '✅' : '❌'}\n` +
                                            `• ${toBold('Auto-Status:')} ${botData.statusSettings[this.userId]?.autoStatus ? '✅' : '❌'}\n\n` +

                                            `⚡ ${toBold('POWERED BY: HACKER 47')}`;

                                        try {
                                            await this.sock.sendMessage(from, {
                                                image: {
                                                    url: 'https://files.manuscdn.com/user_upload_by_module/session_file/310519663698541092/uprxgTnNpCYepGCv.png'
                                                },
                                                caption: menuText
                                            });
                                        } catch (error) {
                                            await this.sock.sendMessage(from, {
                                                text: menuText
                                            });
                                        }

                                        break;
                                    }

                                    case 'ping':
                                        await commands.ping(this.sock, from, msg);
                                        break;

                                    case 'owner':
                                        await commands.owner(this.sock, from, msg);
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
                                        await commands.autostatus(
                                            this.sock, from, msg,
                                            isAdmin, botData, saveBotData,
                                            this.userId, args
                                        );
                                        break;

                                    case 'autoreacts':
                                        await commands.autoreacts(
                                            this.sock, from, msg, isAdmin,
                                            this, args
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
                                            this.sock, from, msg, isAdmin,
                                            botData, saveBotData, this.userId, q
                                        );
                                        break;

                                    case 'insta':
                                    case 'ig':
                                    case 'instagram':
                                        await commands.insta(this.sock, from, msg);
                                        break;

                                    case 'tiktok':
                                        await commands.tiktok(this.sock, from, msg);
                                        break;

                                    case 'song':
                                        await commands.song(this.sock, from, msg);
                                        break;

                                    case 'video':
                                        await commands.video(this.sock, from, msg);
                                        break;

                                    case 'joke':
                                        await commands.joke(this.sock, from, msg);
                                        break;

                                    case 'meme':
                                        await commands.meme(this.sock, from, msg);
                                        break;

                                    case 'vv':
                                        await commands.vv(this.sock, from, msg);
                                        break;

                                    case 'dp':
                                        await commands.dp(this.sock, from, msg);
                                        break;

                                    case 'groupinfo':
                                        await commands.groupinfo(this.sock, from, msg);
                                        break;

                                    case 'gdrive':
                                        await commands.gdrive(this.sock, from, msg, q);
                                        break;

                                    case 'mf':
                                        await commands.mf(this.sock, from, msg, q);
                                        break;

                                    case 'translate':
                                    case 'trt':
                                        await commands.translate(this.sock, from, msg);
                                        break;

                                    case 'apk':
                                        await commands.apk(this.sock, from, msg);
                                        break;

                                    case 'autoread':
                                        await commands.autoread(this.sock, from, msg);
                                        break;

                                    case 'character':
                                        await commands.character(this.sock, from, msg);
                                        break;

                                    case 'emojimix':
                                        await commands.emojimix(this.sock, from, msg);
                                        break;

                                    case 'facebook':
                                    case 'fb':
                                        await commands.facebook(this.sock, from, msg);
                                        break;

                                    case 'hack':
                                        await commands.hack(this.sock, from, msg);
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
                                            this.sock, from, msg, isAdmin, args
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
                                }
                            } catch (error) {
                                this.sendLog(
                                    `Command error (${commandName}): ${error.message}`,
                                    'error'
                                );
                            }
                        }
                    } catch (error) {
                        console.error('Message Processing Error:', error);
                    }
                    })();
                }
            });

            // ===============================
            // CONNECTION UPDATE
            // ===============================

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
                        `Connection closed. Reconnecting: ${shouldReconnect}`,
                        'warning'
                    );

                    this.sendConnectionStatus();

                    if (statusCode === DisconnectReason.loggedOut) {
                        this.sendLog(
                            'Session logged out. Clearing auth data...',
                            'error'
                        );

                        try {
                            if (fs.existsSync(this.authPath)) {
                                fs.removeSync(this.authPath);
                            }
                        } catch (error) {}

                        delete sessions[this.userId];
                        this.sendConnectionStatus();

                    } else if (statusCode === 401) {
                        this.sendLog(
                            'Unauthorized (401). Retrying in 10 seconds...',
                            'warning'
                        );

                        setTimeout(() => {
                            this.initialize();
                        }, 10000);

                    } else if (
                        statusCode === DisconnectReason.restartRequired ||
                        statusCode === DisconnectReason.connectionLost ||
                        statusCode === 428
                    ) {
                        this.sendLog(
                            `Connection issue (${statusCode}). Restarting...`,
                            'warning'
                        );

                        setTimeout(() => {
                            this.initialize();
                        }, 3000);

                    } else if (statusCode === 515) {
                        this.sendLog(
                            'Stream error. Reconnecting...',
                            'warning'
                        );

                        setTimeout(() => {
                            this.initialize();
                        }, 1000);

                    } else {
                        this.sendLog(
                            `Connection closed (${statusCode}). Retrying...`,
                            'info'
                        );

                        setTimeout(() => {
                            this.initialize();
                        }, 5000);
                    }

                } else if (connection === 'open') {
                    this.isConnected = true;
                    this.isInitializing = false;

                    this.sendLog(
                        'Connected successfully! ✅',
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

                    if (this.tgChatId && tgBot) {
                        try {
                            if (this.tgAnimInterval) {
                                clearInterval(this.tgAnimInterval);
                                this.tgAnimInterval = null;
                            }

                            await tgBot.sendMessage(
                                this.tgChatId,
                                '✅ 𝗪𝗛𝗔𝗧𝗦𝗔𝗣𝗣 𝗖𝗢𝗡𝗡𝗘𝗖𝗧𝗘𝗗 𝗦𝗨𝗖𝗖𝗘𝗦𝗦𝗙𝗨𝗟𝗟𝗬!\n\nYour bot is now active.'
                            );
                        } catch (error) {
                            this.sendLog(
                                'Telegram notification failed: ' + error.message,
                                'warning'
                            );
                        }
                    }

                    this.sendLog(
                        `HACKER 47 bot ${botName} is online.`,
                        'success'
                    );

                    // Update WhatsApp bio
                    setTimeout(async () => {
                        if (!this.isConnected || !this.sock) return;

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
                                'Bio updated successfully! ✅',
                                'success'
                            );
                        } catch (error) {
                            if (this.isConnected) {
                                this.sendLog(
                                    'Bio update failed: ' + error.message,
                                    'error'
                                );
                            }
                        }
                    }, 5000);

                    // Connection message to own WhatsApp DM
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
                                'Connection message failed: ' + error.message,
                                'warning'
                            );
                        }
                    }

                    // No automatic channel following.
                }
            });

        } catch (error) {
            this.isInitializing = false;

            this.sendLog(
                `Initialization failed: ${error.message}. Retrying in 10s...`,
                'error'
            );

            setTimeout(() => {
                this.initialize();
            }, 10000);
        }
    }
}

// ===============================
// LOAD EXISTING SESSIONS
// ===============================

async function loadExistingSessions() {
    try {
        const authDirs = await fs.readdir(AUTH_DIR);

        for (const userId of authDirs) {
            const authPath = path.join(AUTH_DIR, userId);
            const stats = await fs.stat(authPath);

            if (!stats.isDirectory()) continue;

            const credsFile = path.join(authPath, 'creds.json');

            if (fs.existsSync(credsFile)) {
                console.log(
                    `[HACKER 47] Existing session found: ${userId}`
                );

                if (!sessions[userId]) {
                    sessions[userId] = new BotSession(userId);

                    sessions[userId]
                        .initialize()
                        .catch(error => {
                            console.error(
                                `Session ${userId} initialization failed:`,
                                error.message
                            );
                        });
                }
            }
        }
    } catch (error) {
        console.error(
            '[HACKER 47] Session loading error:',
            error.message
        );
    }
}

// ===============================
// SOCKET EVENTS
// ===============================

io.on('connection', socket => {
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

        sessions[userId].sendConnectionStatus();
    });

    socket.on('pair-request', async (payload = {}) => {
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

        const lastRequest = pairingCooldowns.get(userId) || 0;

        const remaining =
            30000 - (Date.now() - lastRequest);

        if (remaining > 0) {
            socket.emit(
                'pair-error',
                `Please wait ${Math.ceil(remaining / 1000)} seconds before requesting another code.`
            );
            return;
        }

        pairingCooldowns.set(userId, Date.now());

        try {
            if (!sessions[userId]) {
                sessions[userId] = new BotSession(userId);
            }

            if (!botData.statusSettings[userId]) {
                botData.statusSettings[userId] = {
                    autoStatus: false,
                    autoSeen: false,
                    autoLike: false,
                    autoDownload: false,
                    autoReact: false,
                    isPublic: false
                };

                saveBotData();
            }

            await sessions[userId].initialize(number);

        } catch (error) {
            socket.emit(
                'pair-error',
                error.message || 'Unable to start pairing.'
            );
        }
    });

    socket.on('logout', async rawUserId => {
        const userId = String(rawUserId || '').trim();

        if (
            !/^[A-Za-z0-9_-]{3,32}$/.test(userId) ||
            userSockets[userId] !== socket.id
        ) {
            return;
        }

        if (sessions[userId]) {
            const session = sessions[userId];

            if (session.activeInterval) {
                clearInterval(session.activeInterval);
            }

            if (session.tgAnimInterval) {
                clearInterval(session.tgAnimInterval);
            }

            if (session.sock) {
                try {
                    await session.sock.logout();
                } catch (error) {}
            }

            const authPath = path.join(AUTH_DIR, userId);

            if (fs.existsSync(authPath)) {
                fs.removeSync(authPath);
            }

            delete sessions[userId];

            io.emit(
                'total-active',
                Object.values(sessions)
                    .filter(s => s.isConnected).length
            );

            const socketId = userSockets[userId];

            if (socketId) {
                io.to(socketId).emit('connection-status', {
                    connected: false,
                    user: userId
                });
            }
        }
    });

    socket.on('disconnect', () => {
        for (const userId in userSockets) {
            if (userSockets[userId] === socket.id) {
                delete userSockets[userId];
                break;
            }
        }
    });
});

// ===============================
// PROCESS ERROR HANDLING
// ===============================

process.on('uncaughtException', error => {
    console.error('Uncaught Exception:', error);
});

process.on('unhandledRejection', (reason, promise) => {
    console.error(
        'Unhandled Rejection:',
        promise,
        'Reason:',
        reason
    );
});

// ===============================
// START SERVER
// ===============================

const PORT = process.env.PORT || 3000;

server.listen(PORT, () => {
    console.log('====================================');
    console.log('       HACKER 47 MD-BOT');
    console.log('====================================');
    console.log(`Server running on port ${PORT}`);

    loadExistingSessions();

    // Anti-sleep mechanism
    const APP_URL =
        process.env.APP_URL || `http://localhost:${PORT}`;

    if (APP_URL) {
        setInterval(async () => {
            try {
                await axios.get(APP_URL, {
                    timeout: 15000
                });

                console.log(
                    'HACKER 47 Anti-Sleep: Server is active. ⚡'
                );
            } catch (error) {
                console.log(
                    'Anti-Sleep Ping: ' + error.message
                );
            }
        }, 5 * 60 * 1000);
    }
});
