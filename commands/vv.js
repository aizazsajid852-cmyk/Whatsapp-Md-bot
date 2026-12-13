const { downloadContentFromMessage } = require('@whiskeysockets/baileys');

async function vvCommand(sock, from, msg) {
    // Loading reactions
    const loadEmojis = ['⏳', '🔓', '👁️'];
    for (const emoji of loadEmojis) {
        try {
            await sock.sendMessage(from, { react: { text: emoji, key: msg.key } });
        } catch (e) {} // Ignore reaction errors
    }

    const quoted = msg.message?.extendedTextMessage?.contextInfo?.quotedMessage;
    if (!quoted) return await sock.sendMessage(from, { text: "❌ Please reply to a View-Once message." }, { quoted: msg });

    // Extract the View Once wrapper
    const viewOnce = quoted.viewOnceMessageV2 || quoted.viewOnceMessage || quoted.viewOnceMessageV2Extension;
    const message = viewOnce ? viewOnce.message : quoted;

    // Find the actual media type
    const vType = Object.keys(message).find(key => 
        ['imageMessage', 'videoMessage', 'audioMessage'].includes(key)
    );

    if (vType) {
        const mediaMsg = message[vType];

        // 🔴 CRITICAL FIX: Check if the media key and URL exist
        if (!mediaMsg.mediaKey || !mediaMsg.url) {
            return await sock.sendMessage(from, { 
                text: "❌ *Failed to download View-Once media.*\n\nAgar ye pehle khul chuka tha to WhatsApp ise delete kar deta hai (Media Key missing)." 
            }, { quoted: msg });
        }

        try {
            // Download the media
            const stream = await downloadContentFromMessage(mediaMsg, vType.replace('Message', ''));
            let buffer = Buffer.from([]);
            for await (const chunk of stream) {
                buffer = Buffer.concat([buffer, chunk]);
            }
            
            // Send back based on type
            if (vType === 'imageMessage') {
                await sock.sendMessage(from, { image: buffer, caption: "✅ View-Once Image Downloaded" }, { quoted: msg });
            } else if (vType === 'videoMessage') {
                await sock.sendMessage(from, { video: buffer, caption: "✅ View-Once Video Downloaded" }, { quoted: msg });
            } else if (vType === 'audioMessage') {
                await sock.sendMessage(from, { audio: buffer, mimetype: 'audio/mp4' }, { quoted: msg });
            }
        } catch (e) {
            console.error("VV Download Error:", e);
            await sock.sendMessage(from, { text: "❌ Failed to download View-Once media. (Server error)" }, { quoted: msg });
        }
    } else {
        await sock.sendMessage(from, { text: "❌ Not a supported View-Once media message." }, { quoted: msg });
    }
}

module.exports = vvCommand;
