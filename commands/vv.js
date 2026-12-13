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

async function vvCommand(sock, from, msg) {
    const loadEmojis = ['⏳', '🔓', '👁️'];
    for (const emoji of loadEmojis) {
        await sock.sendMessage(from, { react: { text: emoji, key: msg.key } });
    }

    const quotedRaw = msg.message?.extendedTextMessage?.contextInfo?.quotedMessage;
    if (!quotedRaw) {
        return sock.sendMessage(from, { text: "❌ Please reply to a View-Once message." }, { quoted: msg });
    }

    const inner = unwrap(quotedRaw);
    const mtype = getContentType(inner);
    const kind = { imageMessage: 'image', videoMessage: 'video', audioMessage: 'audio' }[mtype];
    if (!kind) {
        return sock.sendMessage(from, { text: "❌ Not a View-Once media message." }, { quoted: msg });
    }

    const media = inner[mtype];

    try {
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
        console.error('[vv] download failed:', e.message);
        await sock.sendMessage(from, { text: "❌ Failed to download View-Once media." }, { quoted: msg });
    }
}

module.exports = vvCommand;
