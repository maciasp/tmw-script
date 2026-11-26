const net = require('net');
const { execFile } = require('node:child_process');
const path = require('node:path');
const readline = require('node:readline');


// ============================================================================
// 1. CONFIGURACIÓN GENERAL Y DE PROTOCOLO (TmwAthena)
// ============================================================================
const ACCOUNT_HOST = 'server.themanaworld.org';
const ACCOUNT_PORT = 6901;
const USERNAME = 'ur_user_here';
const PASSWORD = 'ur_password_here';
const TARGET_CHAR_SLOT = 1;  // Personaje elegido. Ojo, asegurarse que tienes ese personaje 

const CHAR_BLOCK_SIZE = 106; // Tamaño de bloque por personaje en TmwAthena::CharServerRecv::readPlayerData
const KEEP_ALIVE_INTERVAL_MS = 12000;

const LOG_LEVEL = {
    CHAT_ONLY: 0, // solo chat parseado, mensajes del sistema/servidor y errores críticos.
    NORMAL: 1, // añade los hitos clave de conexión/login (Login Server, selección de personaje, entrada al Map Server y desconexiones/errores), sin volcados HEX ni keep-alive.
    DEBUG: 2, // Keep-alive (sendMapPing y 0x007f) y desalineaciones:
    TRACE: 3, // RAW. Imprime todo
};

const VERBOSE = LOG_LEVEL.NORMAL;
const MUTE = false;
const BELL_SOUND = 'bell_snd.wav'
const PROTOCOL_CONFIG = {
    CLIENT_PROTOCOL_VERSION: 0,

    // --- Char Server ---
    CMSG_CHAR_SERVER_CONNECT_ID: 0x0065, // packetsout.inc
    CMSG_CHAR_SELECT_ID: 0x0066,         // packetsout.inc
    SMSG_CHAR_LOGIN_ID: 0x006b,          // Lista de personajes (24B cabecera + N * 106B)
    SMSG_CHAR_MAP_INFO_ID: 0x0071,       // processCharMapInfo (28B fijos: charId, mapName, ip, port)
    SKIP_INITIAL_CHAR_BYTES: 4,        // skip(4) en TmwAthena::CharServerHandler::connect

    // --- Map / Game Server ---
    CMSG_MAP_SERVER_CONNECT_ID: 0x0072,  // packetsout.inc
    CMSG_MAP_LOADED_ID: 0x007d,          // packetsout.inc
    CMSG_MAP_PING_ID: 0x007e,            // packetsout.inc
    SMSG_CHAT_ID: 0x008d,                // Paquete dinámico de chat (ej. 36B / 52B con "##5")
    SKIP_INITIAL_MAP_BYTES: 4,         // 4 bytes iniciales tras conectar al Map Server
    DEFAULT_GENDER: 0,
};

// From manaplus source code
const FIXED_PACKET_LENGTHS = {
    0x0062: 3,   // SMSG_CHAR_PASSWORD_RESPONSE
    0x006a: 23,  // SMSG_LOGIN_ERROR
    0x006c: 3,   // SMSG_CHAR_LOGIN_ERROR
    0x006d: 108, // SMSG_CHAR_CREATE_SUCCEEDED
    0x006e: 3,   // SMSG_CHAR_CREATE_FAILED
    0x006f: 2,   // SMSG_CHAR_DELETE_SUCCEEDED
    0x0070: 3,   // SMSG_CHAR_DELETE_FAILED
    0x0071: 28,  // SMSG_CHAR_MAP_INFO
    0x0073: 11,  // SMSG_MAP_LOGIN_SUCCESS
    0x0078: 54,  // SMSG_BEING_VISIBLE
    0x007b: 60,  // SMSG_BEING_MOVE
    0x007c: 41,  // SMSG_BEING_SPAWN
    0x007f: 6,   // SMSG_SERVER_PING
    0x0080: 7,   // SMSG_BEING_REMOVE
    0x0081: 3,   // SMSG_CONNECTION_PROBLEM
    0x0086: 16,  // SMSG_BEING_MOVE2
    0x0087: 12,  // SMSG_WALK_RESPONSE
    0x0088: 10,  // SMSG_PLAYER_STOP
    0x008a: 29,  // SMSG_BEING_ACTION
    0x0091: 22,  // SMSG_PLAYER_WARP
    0x0092: 28,  // SMSG_CHANGE_MAP_SERVER
    0x0095: 30,  // SMSG_BEING_NAME_RESPONSE
    0x0098: 3,   // SMSG_WHISPER_RESPONSE
    0x009c: 9,   // SMSG_BEING_CHANGE_DIRECTION
    0x009d: 17,  // SMSG_ITEM_VISIBLE
    0x009e: 17,  // SMSG_ITEM_DROPPED
    0x00a0: 23,  // SMSG_PLAYER_INVENTORY_ADD
    0x00a1: 6,   // SMSG_ITEM_REMOVE
    0x00a8: 7,   // SMSG_ITEM_USE_RESPONSE
    0x00aa: 7,   // SMSG_PLAYER_EQUIP
    0x00ac: 7,   // SMSG_PLAYER_UNEQUIP
    0x00af: 6,   // SMSG_PLAYER_INVENTORY_REMOVE
    0x00b0: 8,   // SMSG_PLAYER_STAT_UPDATE_1
    0x00b1: 8,   // SMSG_PLAYER_STAT_UPDATE_2
    0x00b3: 3,   // SMSG_CHAR_SWITCH_RESPONSE
    0x00bc: 6,   // SMSG_PLAYER_STAT_UPDATE_4
    0x00bd: 44,  // SMSG_PLAYER_STAT_UPDATE_5
    0x00be: 5,   // SMSG_PLAYER_STAT_UPDATE_6
    0x00c0: 7,   // SMSG_BEING_EMOTION
    0x00c2: 6,   // SMSG_WHO_ANSWER
    0x00c3: 8,   // SMSG_BEING_CHANGE_LOOKS
    0x00c4: 6,   // SMSG_NPC_BUY_SELL_CHOICE
    0x00ca: 3,   // SMSG_NPC_BUY_RESPONSE
    0x00cb: 3,   // SMSG_NPC_SELL_RESPONSE
    0x00cd: 6,   // SMSG_ADMIN_KICK_ACK
    0x00d2: 4,   // SMSG_IGNORE_ALL_RESPONSE
    0x00e5: 26,  // SMSG_TRADE_REQUEST
    0x00e7: 3,   // SMSG_TRADE_RESPONSE
    0x00e9: 19,  // SMSG_TRADE_ITEM_ADD
    0x00ec: 3,   // SMSG_TRADE_OK
    0x00ee: 2,   // SMSG_TRADE_CANCEL
    0x00f0: 3,   // SMSG_TRADE_COMPLETE
    0x00f2: 6,   // SMSG_PLAYER_STORAGE_STATUS
    0x00f4: 21,  // SMSG_PLAYER_STORAGE_ADD
    0x00f6: 8,   // SMSG_PLAYER_STORAGE_REMOVE
    0x00f8: 2,   // SMSG_PLAYER_STORAGE_CLOSE
    0x00fa: 3,   // SMSG_PARTY_CREATE
    0x00fd: 27,  // SMSG_PARTY_INVITE_RESPONSE
    0x00fe: 30,  // SMSG_PARTY_INVITED
    0x0101: 6,   // SMSG_PARTY_SETTINGS
    0x0104: 79,  // SMSG_PARTY_MOVE
    0x0105: 31,  // SMSG_PARTY_LEAVE
    0x0106: 10,  // SMSG_PARTY_UPDATE_HP
    0x0107: 10,  // SMSG_PARTY_UPDATE_COORDS
    0x010c: 6,   // SMSG_MVP_EFFECT
    0x010e: 11,  // SMSG_PLAYER_SKILL_UP
    0x0110: 10,  // SMSG_SKILL_FAILED
    0x0119: 13,  // SMSG_PLAYER_STATUS_CHANGE
    0x011a: 15,  // SMSG_SKILL_NO_DAMAGE
    0x0139: 16,  // SMSG_PLAYER_MOVE_TO_ATTACK
    0x013a: 4,   // SMSG_PLAYER_ATTACK_RANGE
    0x013b: 4,   // SMSG_PLAYER_ARROW_MESSAGE
    0x013c: 4,   // SMSG_PLAYER_ARROW_EQUIP
    0x013e: 24,  // SMSG_SKILL_CASTING
    0x0141: 14,  // SMSG_PLAYER_STAT_UPDATE_3
    0x0142: 6,   // SMSG_NPC_INT_INPUT
    0x0148: 8,   // SMSG_BEING_RESURRECT
    0x018b: 4,   // SMSG_MAP_QUIT_RESPONSE
    0x0194: 30,  // SMSG_SOLVE_CHAR_NAME
    0x0195: 102, // SMSG_PLAYER_GUILD_PARTY_INFO
    0x0196: 9,   // SMSG_BEING_STATUS_CHANGE
    0x0199: 4,   // SMSG_PVP_MAP_MODE
    0x019a: 14,  // SMSG_PVP_SET
    0x019b: 10,  // SMSG_BEING_SELFEFFECT
    0x01b1: 7,   // SMSG_TRADE_ITEM_ADD_RESPONSE
    0x01b9: 6,   // SMSG_SKILL_CAST_CANCEL
    0x01c8: 13,  // SMSG_PLAYER_INVENTORY_USE
    0x01d4: 6,   // SMSG_NPC_STR_INPUT
    0x01d7: 11,  // SMSG_BEING_CHANGE_LOOKS2
    0x01d8: 54,  // SMSG_PLAYER_UPDATE_1
    0x01d9: 53,  // SMSG_PLAYER_UPDATE_2
    0x01da: 60,  // SMSG_PLAYER_MOVE
    0x01de: 33,  // SMSG_SKILL_DAMAGE
    0x020c: 10,  // SMSG_BEING_IP_RESPONSE
    0x0212: 16,  // SMSG_NPC_COMMAND
    0x0214: 8,   // SMSG_QUEST_SET_VAR
    0x0226: 10,  // SMSG_MAP_MASK
    0x0231: 34,  // SMSG_MAP_SET_TILES_TYPE
    0x7531: 10,  // SMSG_SERVER_VERSION_RESPONSE
};

let accountClient = null;
let charClient = null;
let mapClient = null;

// ============================================================================
// PASO 1: LOGIN SERVER (0x0064 -> 0x0063 / 0x0069)
// ============================================================================
function startLoginFlow() {
    accountClient = new net.Socket();
    let accountBuffer = Buffer.alloc(0);

    output_log(1,`[1/3 Login] Conectando a ${ACCOUNT_HOST}:${ACCOUNT_PORT}...`);

    accountClient.connect(ACCOUNT_PORT, ACCOUNT_HOST, () => {
        output_log(1,'[1/3 Login] Conectado. Enviando 0x0064...');
        accountClient.write(buildLoginPacket(USERNAME, PASSWORD));
    });

    accountClient.on('data', (chunk) => {
        accountBuffer = Buffer.concat([accountBuffer, chunk]);

        while (accountBuffer.length >= 4) {
            const packetId = accountBuffer.readUInt16LE(0);
            const packetLength = accountBuffer.readUInt16LE(2);

            if (packetLength < 4 || accountBuffer.length < packetLength) {
                break;
            }

            const currentPacket = accountBuffer.subarray(0, packetLength);

            if (packetId === 0x0063) {
                output_log(1,'[1/3 Login] Paquete update_host (0x0063) descartado.');
                accountBuffer = accountBuffer.subarray(packetLength);
                continue;
            }

            if (packetId === 0x0069) {
                const loginData = parseProcessLoginData(currentPacket);
                output_log(1,'[1/3 Login] 0x0069 parseado:', {
                    accountId: loginData.accountId,
                    sessionId1: loginData.sessionId1,
                    sessionId2: loginData.sessionId2,
                    portFromPacket: loginData.portFromPacket,
                    serverName: loginData.serverName,
                });

                accountBuffer = accountBuffer.subarray(packetLength);
                accountClient.end();

                connectToCharServer(ACCOUNT_HOST, loginData.portFromPacket, loginData);
                return;
            }

            output_log(1,`[1/3 Login] Paquete no manejado 0x${packetId.toString(16).padStart(4, '0')}: ${currentPacket.toString('hex')}`);
            accountBuffer = accountBuffer.subarray(packetLength);
        }
    });

    accountClient.on('close', (hadError) => output_log(1,`[1/3 Login] Socket cerrado (hadError=${hadError}).`));
    accountClient.on('error', (err) => output_log(0,'[1/3 Login Error]:', err.message));
}

// ============================================================================
// PASO 2: CHAR SERVER (0x0065 -> 0x006b -> 0x0066 -> 0x0071)
// ============================================================================
function connectToCharServer(host, port, loginData) {
    charClient = new net.Socket();
    let charBuffer = Buffer.alloc(0);
    let remainingSkipBytes = PROTOCOL_CONFIG.SKIP_INITIAL_CHAR_BYTES;
    let charSelected = false;

    charClient.setTimeout(30000);
    output_log(1,`\n[2/3 Char] Conectando a ${host}:${port}...`);

    charClient.connect(port, host, () => {
        output_log(1,`[2/3 Char] Conectado a ${host}:${port}.`);

        const connectPkt = buildCharServerConnect({
            packetId: PROTOCOL_CONFIG.CMSG_CHAR_SERVER_CONNECT_ID,
            accountId: loginData.accountId,
            sessionId1: loginData.sessionId1,
            sessionId2: loginData.sessionId2,
            clientVersion: PROTOCOL_CONFIG.CLIENT_PROTOCOL_VERSION,
            gender: loginData.gender,
        });
        charClient.write(connectPkt);
        output_log(1,`[2/3 Char] Enviado CMSG_CHAR_SERVER_CONNECT (0x0065, ${connectPkt.length}B): ${connectPkt.toString('hex')}`);
    });

    charClient.on('data', (chunk) => {
        output_log(4,`\n[2/3 Char RAW] ${chunk.length}B: ${chunk.toString('hex')}`);
        charBuffer = Buffer.concat([charBuffer, chunk]);

        if (remainingSkipBytes > 0 && charBuffer.length > 0) {
            const toSkip = Math.min(remainingSkipBytes, charBuffer.length);
            output_log(4,`[2/3 Char] Saltando ${toSkip} byte(s) iniciales: ${charBuffer.subarray(0, toSkip).toString('hex')}`);
            charBuffer = charBuffer.subarray(toSkip);
            remainingSkipBytes -= toSkip;
        }

        while (charBuffer.length >= 2) {
            const msgId = charBuffer.readUInt16LE(0);
            const fixedLen = FIXED_PACKET_LENGTHS[msgId];

            // 1. Paquetes de longitud fija conocida (ej. 0x0071 = 28B, 0x007f = 6B)
            if (fixedLen !== undefined) {
                if (charBuffer.length < fixedLen) break;
                const pkt = charBuffer.subarray(0, fixedLen);
                output_log(4,`[2/3 Char Fixed] ID: 0x${msgId.toString(16).padStart(4, '0')} | Len: ${fixedLen} | Hex: ${pkt.toString('hex')}`);

                if (msgId === PROTOCOL_CONFIG.SMSG_CHAR_MAP_INFO_ID) {
                    const mapInfo = parseTmwCharMapInfo(pkt);
                    output_log(1,'[2/3 Char] processCharMapInfo (0x0071) parseado:', mapInfo);

                    const nextSession = {
                        ...loginData,
                        charId: mapInfo.charId,
                    };

                    charBuffer = Buffer.alloc(0);
                    charClient.end();
                    connectToMapServer(mapInfo.mapIp || host, mapInfo.mapPort || port, nextSession);
                    return;
                }

                charBuffer = charBuffer.subarray(fixedLen);
                continue;
            }

            // 2. Paquetes con cabecera dinámica [ID: 2 bytes][Len: 2 bytes]
            if (charBuffer.length < 4) break;

            const dynLen = charBuffer.readUInt16LE(2);
            if (dynLen < 4 || dynLen > 65535) {
                output_log(2,`[2/3 Char] Cabecera dinámica no válida (ID: 0x${msgId.toString(16).padStart(4, '0')}, Len: ${dynLen}): ${charBuffer.toString('hex')}`);
                charBuffer = charBuffer.subarray(2);
                continue;
            }

            if (charBuffer.length < dynLen) break;

            const pkt = charBuffer.subarray(0, dynLen);
            output_log(3,`[2/3 Char Dyn] ID: 0x${msgId.toString(16).padStart(4, '0')} | Len: ${dynLen} | Hex: ${pkt.toString('hex')}`);

            // TmwAthena::CharServerRecv::processCharLogin (0x006b)
            if (msgId === PROTOCOL_CONFIG.SMSG_CHAR_LOGIN_ID && !charSelected) {
                const characters = parseTmwCharLogin(pkt);
                output_log(1,`[2/3 Char] Personajes recibidos (${characters.length}):`, characters.map((c) => ({
                    name: c.name,
                    slot: c.slot,
                    charId: c.charId,
                })));

                const chosen = characters.find((c) => c.slot === TARGET_CHAR_SLOT) || characters[0] || { slot: TARGET_CHAR_SLOT, charId: 0 };
                charSelected = true;

                const selectPkt = buildCharSelectPacket(PROTOCOL_CONFIG.CMSG_CHAR_SELECT_ID, chosen.slot);
                charClient.write(selectPkt);
                output_log(1,`[2/3 Char] Enviado CMSG_CHAR_SELECT (0x0066, slot ${chosen.slot}): ${selectPkt.toString('hex')}`);
            }

            charBuffer = charBuffer.subarray(dynLen);
        }
    });

    charClient.on('timeout', () => output_log(1,'[2/3 Char] Sin actividad en 30000ms.'));
    charClient.on('close', (hadError) => output_log(1,`[2/3 Char] Socket cerrado (hadError=${hadError}).`));
    charClient.on('error', (err) => output_log(1,'[2/3 Char Error]:', err.message));
}

// ============================================================================
// PASO 3: MAP / GAME SERVER (0x0072 -> 0x0073 -> 0x007d, Keep-Alive y Chat)
// ============================================================================
function connectToMapServer(host, port, sessionData) {
    mapClient = new net.Socket();
    let mapBuffer = Buffer.alloc(0);
    let remainingSkipBytes = PROTOCOL_CONFIG.SKIP_INITIAL_MAP_BYTES;
    let mapLoadedSent = false;
    let lastPingAt = null;
    let lastServerTick = 0;
    let keepAliveTimer = null;

    function sendMapPing(tickValue, reason = 'ping') {
        if (!mapClient || mapClient.destroyed || PROTOCOL_CONFIG.CMSG_MAP_PING_ID === null) return;
        const pingBuf = Buffer.alloc(6);
        pingBuf.writeUInt16LE(PROTOCOL_CONFIG.CMSG_MAP_PING_ID, 0);
        pingBuf.writeUInt32LE(tickValue >>> 0, 2);
        mapClient.write(pingBuf);
        output_log(2,`[Keep-Alive] Enviado CMSG_MAP_PING (0x007e) [${reason}] | Tick: ${tickValue >>> 0}`);
    }

    function startKeepAlive() {
        stopKeepAlive();
        keepAliveTimer = setInterval(() => {
            const estimatedTick = lastServerTick
                ? ((lastServerTick + (lastPingAt ? Date.now() - lastPingAt : KEEP_ALIVE_INTERVAL_MS)) >>> 0)
                : (Date.now() >>> 0);
            sendMapPing(estimatedTick, 'interval');
        }, KEEP_ALIVE_INTERVAL_MS);
    }

    function stopKeepAlive() {
        if (keepAliveTimer) {
            clearInterval(keepAliveTimer);
            keepAliveTimer = null;
        }
    }

    mapClient.setTimeout(30000);
    output_log(1,`\n[3/3 Map] Conectando a ${host}:${port} (charId=${sessionData.charId})...`);

    mapClient.connect(port, host, () => {
        output_log(1,`[3/3 Map] Conectado a ${host}:${port}.`);

        const mapConnectPkt = buildMapServerConnect({
            packetId: PROTOCOL_CONFIG.CMSG_MAP_SERVER_CONNECT_ID,
            accountId: sessionData.accountId,
            charId: sessionData.charId,
            sessionId1: sessionData.sessionId1,
            sessionId2: sessionData.sessionId2,
            gender: sessionData.gender,
        });
        mapClient.write(mapConnectPkt);
        output_log(2,`[3/3 Map] Enviado CMSG_MAP_SERVER_CONNECT (0x0072, ${mapConnectPkt.length}B): ${mapConnectPkt.toString('hex')}`);

        startKeepAlive();
    });

    mapClient.on('data', (chunk) => {
        output_log(3,`\n[3/3 Map RAW] ${chunk.length}B: ${chunk.toString('hex')}`);
        mapBuffer = Buffer.concat([mapBuffer, chunk]);

        if (remainingSkipBytes > 0 && mapBuffer.length > 0) {
            const toSkip = Math.min(remainingSkipBytes, mapBuffer.length);
            output_log(2,`[3/3 Map] Saltando ${toSkip} byte(s) iniciales: ${mapBuffer.subarray(0, toSkip).toString('hex')}`);
            mapBuffer = mapBuffer.subarray(toSkip);
            remainingSkipBytes -= toSkip;
        }

        while (mapBuffer.length >= 2) {
            const msgId = mapBuffer.readUInt16LE(0);
            const fixedLen = FIXED_PACKET_LENGTHS[msgId];

            // 1. Paquetes de longitud fija conocida
            if (fixedLen !== undefined) {
                if (mapBuffer.length < fixedLen) break;
                const pkt = mapBuffer.subarray(0, fixedLen);
                output_log(2,`[3/3 Map Fixed] ID: 0x${msgId.toString(16).padStart(4, '0')} | Len: ${fixedLen} | Hex: ${pkt.toString('hex')}`);

                if (msgId === 0x0073 && !mapLoadedSent && PROTOCOL_CONFIG.CMSG_MAP_LOADED_ID !== null && mapClient && !mapClient.destroyed) {
                    mapLoadedSent = true;
                    const loadedBuf = Buffer.alloc(2);
                    loadedBuf.writeUInt16LE(PROTOCOL_CONFIG.CMSG_MAP_LOADED_ID, 0);
                    mapClient.write(loadedBuf);
                    output_log(2,`[3/3 Map] Enviado CMSG_MAP_LOADED (0x${PROTOCOL_CONFIG.CMSG_MAP_LOADED_ID.toString(16).padStart(4, '0')}): ${loadedBuf.toString('hex')}`);
                }

                if (msgId === 0x007f) {
                    const now = Date.now();
                    const elapsedSec = lastPingAt ? ((now - lastPingAt) / 1000).toFixed(2) : null;
                    lastPingAt = now;
                    const serverTick = pkt.readUInt32LE(2);
                    lastServerTick = serverTick;

                    output_log(2,
                        `[GameRecv::processServerTick] SMSG_SERVER_PING (0x007f) | Tick: ${serverTick}` +
                        (elapsedSec ? ` | Intervalo: ${elapsedSec}s` : ' | Primer ping')
                    );

                    sendMapPing(serverTick, 'ack-0x007f');
                }

                mapBuffer = mapBuffer.subarray(fixedLen);
                continue;
            }
           
            // 2. Paquetes con cabecera dinámica [ID: 2 bytes][Len: 2 bytes]
            if (mapBuffer.length < 4) break;

            const dynLen = mapBuffer.readUInt16LE(2);
            
            
            if (dynLen < 4 || dynLen > 65556) {
                output_log(2,`[3/3 Map] Cabecera dinámica no válida (ID: 0x${msgId.toString(16).padStart(4, '0')}, Len: ${dynLen}): ${mapBuffer.toString('hex')}`);
                mapBuffer = mapBuffer.subarray(2);
                continue;
            }
            
            if (mapBuffer.length < dynLen)   break;

            const pkt = mapBuffer.subarray(0, dynLen);

            if (msgId === PROTOCOL_CONFIG.SMSG_CHAT_ID) {
                const chat = parseTmwChatPacket(pkt);
                handleParsedChat(chat);
            } else {
                output_log(3,`[3/3 Map Dyn] ID: 0x${msgId.toString(16).padStart(4, '0')} | Len: ${dynLen} | Hex: ${pkt.toString('hex')}`);
            }

            mapBuffer = mapBuffer.subarray(dynLen);
        }
    });

    mapClient.on('timeout', () => {
        output_log(2,'[3/3 Map] Sin actividad en 30000ms; enviando ping...');
        sendMapPing(lastServerTick || (Date.now() >>> 0), 'timeout');
    });
    mapClient.on('close', (hadError) => {
        stopKeepAlive();
        output_log(1,`[3/3 Map] Socket cerrado (hadError=${hadError}).`);
    });
    mapClient.on('error', (err) => {
        stopKeepAlive();
        output_log(1,'[3/3 Map Error]:', err.message);
    });
}

// ============================================================================
// PARSERS, CHAT Y CONSTRUCTORES (TmwAthena)
// ============================================================================
function parseTmwChatPacket(pkt) {
    const senderId = pkt.length >= 8 ? pkt.readUInt32LE(4) : 0;
    const rawPayload = pkt.length > 8 ? pkt.subarray(8) : Buffer.alloc(0);

    const nullIdx = rawPayload.indexOf(0x00);
    const strBuf = nullIdx >= 0 ? rawPayload.subarray(0, nullIdx) : rawPayload;

    /*
    const cleanText = strBuf
        .toString('latin1')
        .replace(/##[0-9A-Za-z]/g, '')
        .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
        .trim();
    */
   const cleanText = decodeChatBuffer (strBuf)

    let sender = null;
    let message = cleanText;

    const sepIndex = cleanText.indexOf(' : ');
    if (sepIndex > 0) {
        sender = cleanText.slice(0, sepIndex).trim();
        message = cleanText.slice(sepIndex + 3).replace(/##[0-9A-Za-z]/g, '').trim();
    } else if (senderId === 0) {
        sender = 'Server';
    }

    return {
        senderId,
        sender,
        message,
        raw: cleanText,
    };
}

function handleParsedChat(chat) {
    if (!chat.raw) return;
    notifyChatSound();
    if (chat.sender && chat.sender !== 'Server') {
        output_log(0,`[CHAT] <${chat.sender}> (id=${chat.senderId}): ${chat.message}`);
    } else if (chat.sender === 'Server') {
        output_log(0,`[SERVER MSG] ${chat.message}`);
    } else {
        output_log(0,`[CHAT/SYS id=${chat.senderId}] ${chat.raw}`);
    }
}

function parseProcessLoginData(packetBuf) {
    return {
        packetId: packetBuf.readUInt16LE(0),
        packetLength: packetBuf.readUInt16LE(2),
        sessionId1: packetBuf.readInt32LE(4),
        accountId: packetBuf.readUInt32LE(8),
        sessionId2: packetBuf.readInt32LE(12),
        statusByte: packetBuf.readUInt8(50),
        portFromPacket: packetBuf.readUInt16LE(51),
        serverName: packetBuf.subarray(53, 67).toString('ascii').replace(/\0+$/, ''),
        gender: PROTOCOL_CONFIG.DEFAULT_GENDER,
    };
}

function parseTmwCharLogin(pkt) {
    const chars = [];
    const headerSize = 24;
    const count = Math.floor((pkt.length - headerSize) / CHAR_BLOCK_SIZE);

    for (let i = 0; i < count; i++) {
        const base = headerSize + (i * CHAR_BLOCK_SIZE);
        const charId = pkt.readUInt32LE(base);
        const name = pkt.subarray(base + 74, base + 98).toString('ascii').replace(/\0+$/, '');
        const slot = pkt.readUInt8(base + 104);
        const gender = pkt.readUInt8(base + 105);
        chars.push({ charId, name, slot, gender });
    }

    return chars;
}

function parseTmwCharMapInfo(pkt) {
    const charId = pkt.readInt32LE(2);
    const mapName = pkt.subarray(6, 22).toString('ascii').replace(/\0+$/, '');
    const ipRaw = pkt.readUInt32LE(22);
    const mapIp = ipRaw
        ? `${ipRaw & 0xff}.${(ipRaw >> 8) & 0xff}.${(ipRaw >> 16) & 0xff}.${(ipRaw >> 24) & 0xff}`
        : null;
    const mapPort = pkt.readUInt16LE(26);

    return { charId, mapName, mapIp, mapPort };
}

function buildLoginPacket(username, password) {
    const buffer = Buffer.alloc(55);
    buffer.writeUInt16LE(0x0064, 0);
    buffer.writeUInt32LE(20, 2);
    buffer.fill(0, 6, 30);
    buffer.write(username, 6, Math.min(username.length, 24), 'ascii');
    buffer.fill(0, 30, 54);
    buffer.write(password, 30, Math.min(password.length, 24), 'ascii');
    buffer.writeUInt8(0x03, 54);
    return buffer;
}

function buildCharServerConnect({ packetId, accountId, sessionId1, sessionId2, clientVersion, gender }) {
    const buf = Buffer.alloc(17);
    buf.writeUInt16LE(packetId, 0);
    buf.writeUInt32LE(accountId >>> 0, 2);
    buf.writeInt32LE(sessionId1 | 0, 6);
    buf.writeInt32LE(sessionId2 | 0, 10);
    buf.writeInt16LE(clientVersion | 0, 14);
    buf.writeUInt8(gender & 0xff, 16);
    return buf;
}

function buildCharSelectPacket(packetId, slot) {
    const buf = Buffer.alloc(3);
    buf.writeUInt16LE(packetId, 0);
    buf.writeUInt8(slot & 0xff, 2);
    return buf;
}

function buildMapServerConnect({ packetId, accountId, charId, sessionId1, sessionId2, gender }) {
    const buf = Buffer.alloc(19);
    buf.writeUInt16LE(packetId, 0);
    buf.writeUInt32LE(accountId >>> 0, 2);
    buf.writeUInt32LE(charId >>> 0, 6);
    buf.writeInt32LE(sessionId1 | 0, 10);
    buf.writeInt32LE(sessionId2 | 0, 14);
    buf.writeUInt8(gender & 0xff, 18);
    return buf;
}
// ----------------------------------------------------------
// Chat FNS and launch

let lastSoundAt = 0;
const SOUND_COOLDOWN_MS = 1500;
let chatRl = null;

function notifyChatSound() {
    if (MUTE) return;
    const now = Date.now();
    if (now - lastSoundAt < SOUND_COOLDOWN_MS) return;
    lastSoundAt = now;
    playSound(BELL_SOUND);
}

function sendMapChat(message) {
    if (!mapClient || mapClient.destroyed || !mapClient.writable) {
        output_log(0, '[WARN] No conectado al Map Server todavía.');
        return;
    }

    const msgBuf = Buffer.from(message, 'utf8');
    const totalLen = 4 + msgBuf.length + 1;
    const pkt = Buffer.alloc(totalLen);

    pkt.writeUInt16LE(0x008c, 0);
    pkt.writeUInt16LE(totalLen, 2);
    msgBuf.copy(pkt, 4);
    pkt[totalLen - 1] = 0x00;

    mapClient.write(pkt);
}

function startChatInput() {
    if (chatRl) return;

    chatRl = readline.createInterface({
        input: process.stdin,
        output: process.stdout,
    });

    chatRl.on('line', (line) => {
        const text = line.trim();
        if (!text) return;

        if (text === '/quit' || text === '/exit') {
            chatRl.close();
            if (mapClient && !mapClient.destroyed) mapClient.end();
            if (charClient && !charClient.destroyed) charClient.end();
            if (accountClient && !accountClient.destroyed) accountClient.end();
            process.exit(0);
        }

        sendMapChat(text);
    });
}



//-------------------------------------------------------------------------
// HELPERS
function output_log (level, ...args){
    if (VERBOSE >= level){
        console.log (...args);
    }
}

function decodeChatBuffer(buf) {
    if (!buf || buf.length === 0) return '';

    const hasHighByte = [...buf].some((b) => b >= 0x80);
    if (!hasHighByte) {
        return buf.toString('utf8');
    }

    const utf8Str = buf.toString('utf8');
    // Si no hay secuencias UTF-8 rotas (U+FFFD), es UTF-8 legítimo
    if (!utf8Str.includes('\ufffd')) {
        return utf8Str;
    }

    // Respaldo para textos legacy en Latin-1 / Windows-1252
    return buf.toString('latin1');
}

// Replace with a decent bell effect in the future
function bell() {
    if (process.stdout.isTTY) {
        process.stdout.write('\x07');
    }
}

function playSound(filePath) {
    const absPath = path.resolve(filePath);

    if (process.platform === 'linux') {
        // Prueba paplay (PulseAudio/PipeWire) y si falla, aplay (ALSA)
        execFile('paplay', [absPath], (err) => {
            if (err) execFile('aplay', [absPath], () => {});
        });
    } else if (process.platform === 'darwin') {
        execFile('afplay', [absPath], () => {});
    } else if (process.platform === 'win32') {
        execFile(
            'powershell',
            ['-NoProfile', '-Command', `(New-Object Media.SoundPlayer '${absPath.replace(/'/g, "''")}').PlaySync()`],
            () => {}
        );
    }
}


// START

startLoginFlow();
startChatInput();
