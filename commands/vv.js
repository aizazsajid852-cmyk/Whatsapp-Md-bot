const { downloadContentFromMessage, getContentType } = require('@whiskeysockets/baileys');

const MAX_BYTES = 16 * 1024 * 1024;

// Ephemeral / view-once wrappers ke andar ka asli message nikalo
function unwrap(message) {
    let m = message;
    for (let i = 0; i < 4 && m; i++) {
        if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
        else if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
        else if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
        else break;
    }
    return m;
}

// Media ko buffer mein download karo. Limit se bada ho to error.
async function downloadToBuffer(media, kind) {
    const stream = await downloadContentFromMessage(media, kind);
    const chunks = [];
    let total = 0;
    for await (const chunk of stream) {
        total += chunk.length;
        if (total > MAX_BYTES) throw new Error('File too large (over 16MB)');
        chunks.push(chunk);
    }
    const buffer = Buffer.concat(chunks);
    if (!buffer.length) throw new Error('Empty download');
    return buffer;
}

async function vvCommand(sock, from, msg) {
    const loadEmojis = ['⏳', '🔓', '👁️'];
    for (const emoji of loadEmojis) {
        await sock.sendMessage(from, { react: { text: emoji, key: msg.key } });
    }

    const ctxInfo = msg.message?.extendedTextMessage?.contextInfo;
    const quotedRaw = ctxInfo?.quotedMessage;
    if (!quotedRaw) {
        return sock.sendMessage(from, { text: "❌ Please reply to a View-Once message." }, { quoted: msg });
    }

    const inner = unwrap(quotedRaw);
    const mtype = getContentType(inner);
    const kind = { imageMessage: 'image', videoMessage: 'video', audioMessage: 'audio' }[mtype];

    if (!kind) {
        console.log('[vv] not media. mtype:', mtype, 'keys:', Object.keys(inner || {}));
        return sock.sendMessage(from, { text: "❌ Not a View-Once media message." }, { quoted: msg });
    }

    const media = inner[mtype];
    console.log('[vv] kind:', kind, 'mimetype:', media?.mimetype, 'fileLength:', media?.fileLength,
        'hasUrl:', !!media?.url, 'hasDirectPath:', !!media?.directPath, 'hasMediaKey:', !!media?.mediaKey);

    let buffer = null;
    let lastError = null;

    // Attempt 1: quoted message ke media object se seedha download
    try {
        buffer = await downloadToBuffer(media, kind);
        console.log('[vv] attempt 1 ok, bytes:', buffer.length);
    } catch (e) {
        lastError = e;
        console.error('[vv] attempt 1 failed:', e.message);
    }

    // Attempt 2: media URL refresh karke dobara try karo (Baileys ka updateMediaMessage)
    if (!buffer && typeof sock.updateMediaMessage === 'function' && ctxInfo?.stanzaId) {
        try {
            const originalMsg = {
                key: {
                    remoteJid: from,
                    id: ctxInfo.stanzaId,
                    fromMe: false,
                    participant: ctxInfo.participant || undefined
                },
                message: inner
            };
            const refreshed = await sock.updateMediaMessage(originalMsg);
            const refreshedMedia = refreshed?.message ? refreshed.message[mtype] : null;
            if (refreshedMedia) {
                buffer = await downloadToBuffer(refreshedMedia, kind);
                console.log('[vv] attempt 2 ok, bytes:', buffer.length);
            }
        } catch (e) {
            lastError = e;
            console.error('[vv] attempt 2 failed:', e.message);
        }
    }

    if (!buffer) {
        console.error('[vv] final failure:', lastError?.message, lastError?.stack);
        return sock.sendMessage(from, {
            text: "❌ Failed to download View-Once media. Agar ye pehle khul chuka tha to WhatsApp ise delete kar deta hai."
        }, { quoted: msg });
    }

    // Send. Video/image fail ho to document ke taur par bhejo.
    try {
        if (kind === 'image') {
            await sock.sendMessage(from, { image: buffer, caption: "✅ View-Once Image Downloaded" }, { quoted: msg });
        } else if (kind === 'video') {
            await sock.sendMessage(from, { video: buffer, caption: "✅ View-Once Video Downloaded" }, { quoted: msg });
        } else {
            await sock.sendMessage(from, {
                audio: buffer,
                mimetype: media.mimetype || 'audio/ogg; codecs=opus',
                ptt: !!media.ptt
            }, { quoted: msg });
        }
    } catch (e) {
        console.error('[vv] send failed, trying document:', e.message);
        await sock.sendMessage(from, {
            document: buffer,
            mimetype: media.mimetype || 'application/octet-stream',
            fileName: `viewonce.${kind === 'image' ? 'jpg' : kind === 'video' ? 'mp4' : 'ogg'}`,
            caption: "✅ View-Once media (sent as file)"
        }, { quoted: msg });
    }
}

module.exports = vvCommand;
