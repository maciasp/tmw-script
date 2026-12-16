const net = require('net');
const { execFile } = require('node:child_process');
const path = require('node:path');
const readline = require('node:readline');
const fs = require('fs');
const util = require('util');
const https = require('https');

// ============================================================================
// 1. CONFIGURACIÓN GENERAL Y DE PROTOCOLO (TmwAthena)
// ============================================================================
const ACCOUNT_HOST = 'server.themanaworld.org';
const ACCOUNT_PORT = 6901;
const USERNAME = 'ur_login';
const PASSWORD = 'ur_password';
const TARGET_CHAR_SLOT = 1;  // Personaje elegido. Ojo, asegurarse que tienes ese personaje 
const ATTACK_RANGE = 1; // 1 tile for melee; increase if using ranged/longer reach (i.e. bows, sling, Scythe)

const CHAR_BLOCK_SIZE = 106; // Tamaño de bloque por personaje en TmwAthena::CharServerRecv::readPlayerData
const KEEP_ALIVE_INTERVAL_MS = 5000; // 12s en origen

const LOG_LEVEL = {
    CHAT_ONLY: 0, // solo chat parseado, mensajes del sistema/servidor y errores críticos.
    NORMAL: 1, // añade los hitos clave de conexión/login (Login Server, selección de personaje, entrada al Map Server y desconexiones/errores), sin volcados HEX ni keep-alive.
    DEBUG: 2, // Keep-alive (sendMapPing y 0x007f) y desalineaciones:
    TRACE: 3, // RAW. Imprime todo
};

// Cambiar la flag a "a" para añadir al final en lugar de reescribir
const sessionLogStream = fs.createWriteStream('tmw_session.log', { flags: 'w' });

const VERBOSE = LOG_LEVEL.NORMAL;
const MUTE = false;
const USE_COLORS = true;
const COLORS = {
    reset: '\x1b[0m',
    dim: '\x1b[2m',
    bold: '\x1b[1m',
    red: '\x1b[31m',
    green: '\x1b[32m',
    yellow: '\x1b[33m',
    blue: '\x1b[34m',
    magenta: '\x1b[35m',
    cyan: '\x1b[36m',
};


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
    CMSG_NAME_REQUEST_ID: 0x0094,        // packetsout.inc (solicitar nombre de entidad)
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
    0x0232: 10,  // DON'T KNOW WHAT THIS IS, it's not in packetsin.inc. Includes account id, char id, entity id?
    0x7531: 10,  // SMSG_SERVER_VERSION_RESPONSE
};

const nearbyBeings = new Map(); // beingId -> { id, name, packetType, lastSeen }

let accountClient = null;
let accountId_global = null;
let charClient = null;
let mapClient = null;
let currentLocation = {
    mapName: null,
    x: null,
    y: null,
    updatedAt: null,
};
let pendingAttack = null;   // Attack status variables
let activeWalk = null;
let activeMoveGoal = null;  // No es lo mismo que activeWalk? echar un ojo,
// Puede que el problema con attack esté en eso

// ============================================================================
// PASO 1: LOGIN SERVER (0x0064 -> 0x0063 / 0x0069)
// ============================================================================
function startLoginFlow() {
    accountClient = new net.Socket();
    let accountBuffer = Buffer.alloc(0);

    output_log(1, `[1/3 Login] Conectando a ${ACCOUNT_HOST}:${ACCOUNT_PORT}...`);

    accountClient.connect(ACCOUNT_PORT, ACCOUNT_HOST, () => {
        output_log(1, '[1/3 Login] Conectado. Enviando 0x0064...');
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
                output_log(1, '[1/3 Login] Paquete update_host (0x0063) descartado.');
                accountBuffer = accountBuffer.subarray(packetLength);
                continue;
            }

            if (packetId === 0x0069) {
                const loginData = parseProcessLoginData(currentPacket);
                output_log(1, '[1/3 Login] 0x0069 parseado:', {
                    accountId: loginData.accountId,
                    sessionId1: loginData.sessionId1,
                    sessionId2: loginData.sessionId2,
                    portFromPacket: loginData.portFromPacket,
                    serverName: loginData.serverName,
                });

                accountId_global = loginData.accountId;
                accountBuffer = accountBuffer.subarray(packetLength);
                accountClient.end();

                connectToCharServer(ACCOUNT_HOST, loginData.portFromPacket, loginData);
                return;
            }

            output_log(1, `[1/3 Login] Paquete no manejado 0x${packetId.toString(16).padStart(4, '0')}: ${currentPacket.toString('hex')}`);
            accountBuffer = accountBuffer.subarray(packetLength);
        }
    });

    accountClient.on('close', (hadError) => output_log(1, `[1/3 Login] Closed socket (hadError=${hadError}).`));
    accountClient.on('error', (err) => output_log(0, '[1/3 Login Error]:', err.message));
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
    output_log(1, `\n[2/3 Char] Conectando a ${host}:${port}...`);

    charClient.connect(port, host, () => {
        output_log(1, `[2/3 Char] Conectado a ${host}:${port}.`);

        const connectPkt = buildCharServerConnect({
            packetId: PROTOCOL_CONFIG.CMSG_CHAR_SERVER_CONNECT_ID,
            accountId: loginData.accountId,
            sessionId1: loginData.sessionId1,
            sessionId2: loginData.sessionId2,
            clientVersion: PROTOCOL_CONFIG.CLIENT_PROTOCOL_VERSION,
            gender: loginData.gender,
        });
        charClient.write(connectPkt);
        output_log(1, `[2/3 Char] Enviado CMSG_CHAR_SERVER_CONNECT (0x0065, ${connectPkt.length}B): ${connectPkt.toString('hex')}`);
    });

    charClient.on('data', (chunk) => {
        output_log(4, `\n[2/3 Char RAW] ${chunk.length}B: ${chunk.toString('hex')}`);
        charBuffer = Buffer.concat([charBuffer, chunk]);

        if (remainingSkipBytes > 0 && charBuffer.length > 0) {
            const toSkip = Math.min(remainingSkipBytes, charBuffer.length);
            output_log(4, `[2/3 Char] Saltando ${toSkip} byte(s) iniciales: ${charBuffer.subarray(0, toSkip).toString('hex')}`);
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
                output_log(4, `[2/3 Char Fixed] ID: 0x${msgId.toString(16).padStart(4, '0')} | Len: ${fixedLen} | Hex: ${pkt.toString('hex')}`);

                if (msgId === PROTOCOL_CONFIG.SMSG_CHAR_MAP_INFO_ID) {
                    const mapInfo = parseTmwCharMapInfo(pkt);
                    currentLocation.mapName = mapInfo.mapName || null;
                    currentLocation.updatedAt = Date.now();
                    output_log(1, '[2/3 Char] processCharMapInfo (0x0071) parseado:', mapInfo);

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
                output_log(2, `[2/3 Char] Cabecera dinámica no válida (ID: 0x${msgId.toString(16).padStart(4, '0')}, Len: ${dynLen}): ${charBuffer.toString('hex')}`);
                charBuffer = charBuffer.subarray(2);
                continue;
            }

            if (charBuffer.length < dynLen) break;

            const pkt = charBuffer.subarray(0, dynLen);
            output_log(3, `[2/3 Char Dyn] ID: 0x${msgId.toString(16).padStart(4, '0')} | Len: ${dynLen} | Hex: ${pkt.toString('hex')}`);

            // TmwAthena::CharServerRecv::processCharLogin (0x006b)
            if (msgId === PROTOCOL_CONFIG.SMSG_CHAR_LOGIN_ID && !charSelected) {
                const characters = parseTmwCharLogin(pkt);
                output_log(1, `[2/3 Char] Personajes recibidos (${characters.length}):`, characters.map((c) => ({
                    name: c.name,
                    slot: c.slot,
                    charId: c.charId,
                })));

                const chosen = characters.find((c) => c.slot === TARGET_CHAR_SLOT) || characters[0] || { slot: TARGET_CHAR_SLOT, charId: 0 };
                charSelected = true;

                const selectPkt = buildCharSelectPacket(PROTOCOL_CONFIG.CMSG_CHAR_SELECT_ID, chosen.slot);
                charClient.write(selectPkt);
                output_log(1, `[2/3 Char] Enviado CMSG_CHAR_SELECT (0x0066, slot ${chosen.slot}): ${selectPkt.toString('hex')}`);
            }

            charBuffer = charBuffer.subarray(dynLen);
        }
    });

    charClient.on('timeout', () => output_log(1, '[2/3 Char] Sin actividad en 30000ms.'));
    charClient.on('close', (hadError) => output_log(1, `[2/3 Char] Socket cerrado (hadError=${hadError}).`));
    charClient.on('error', (err) => output_log(1, '[2/3 Char Error]:', err.message));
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

    // SOGTULAKK
    function extractBeingMeta(pkt, msgId) {
        if (!pkt || pkt.length < 53) return null;

        if (msgId === 0x1d8 || msgId === 0x1d9 || msgId === 0x01da) {
            const gender = pkt.readUInt8(45);
            const level = pkt.readUInt8(52);
            return {
                gender,
                level: level > 0 ? level : null,
            };
        }

        if (msgId === 0x0078 || msgId === 0x007b || msgId === 0x007c) {
            const gender = pkt.readUInt8(45);
            return { gender };
        }

        return null;
    }

    function trackBeing(beingId, packetType, coords = null, jobId = null, meta = null) {
        const myId = getSelfEntityId(null);
        if (!beingId || (typeof myId === 'number' && beingId === myId)) return;

        const isNew = !nearbyBeings.has(beingId);
        const current = nearbyBeings.get(beingId) || {
            id: beingId,
            name: null,
            jobId: null,
            job: null,
            isMonster: false,
            packetType,
            x: null,
            y: null,
            lastSeen: Date.now(),
        };

        current.packetType = packetType;
        current.lastSeen = Date.now();

        if (typeof jobId === 'number' && jobId > 0) {
            current.jobId = jobId;
            if (isMonsterJob(jobId)) {
                current.job = 'monster';
                current.isMonster = true;
            }
        }

        if (
            !current.isMonster &&
            current.job !== 'monster' &&
            !current.isWarp &&
            typeof current.id === 'number' &&
            current.id >= 110000000
        ) {
            current.job = 'npc';
        }

        if (coords && Number.isInteger(coords.x) && Number.isInteger(coords.y)) {
            current.x = coords.x;
            current.y = coords.y;
        }

        if (meta && typeof meta === 'object') {
            if (typeof meta.gender === 'number') {
                current.gender = meta.gender;
            }
            if (typeof meta.level === 'number') {
                current.level = meta.level;
            }
        }

        nearbyBeings.set(beingId, current);

        if (isNew) {
            output_log(2, `[3/3 Map] New Entity Visible id=${beingId} (pkt 0x${packetType.toString(16).padStart(4, '0')})`);
            requestBeingName(beingId);
        }
    }


    function sendMapPing(tickValue, reason = 'ping') {
        if (!mapClient || mapClient.destroyed || PROTOCOL_CONFIG.CMSG_MAP_PING_ID === null) return;
        const pingBuf = Buffer.alloc(6);
        pingBuf.writeUInt16LE(PROTOCOL_CONFIG.CMSG_MAP_PING_ID, 0);
        pingBuf.writeUInt32LE(tickValue >>> 0, 2);
        mapClient.write(pingBuf);
        output_log(2, `[Keep-Alive] Enviado CMSG_MAP_PING (0x007e) [${reason}] | Tick: ${tickValue >>> 0}`);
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
    output_log(1, `\n[3/3 Map] Conectando a ${host}:${port} (charId=${sessionData.charId})...`);

    mapClient.connect(port, host, () => {
        output_log(1, `[3/3 Map] Conectado a ${host}:${port}.`);

        const mapConnectPkt = buildMapServerConnect({
            packetId: PROTOCOL_CONFIG.CMSG_MAP_SERVER_CONNECT_ID,
            accountId: sessionData.accountId,
            charId: sessionData.charId,
            sessionId1: sessionData.sessionId1,
            sessionId2: sessionData.sessionId2,
            gender: sessionData.gender,
        });
        mapClient.write(mapConnectPkt);
        output_log(2, `[3/3 Map] Enviado CMSG_MAP_SERVER_CONNECT (0x0072, ${mapConnectPkt.length}B): ${mapConnectPkt.toString('hex')}`);

        startKeepAlive();
    });

    mapClient.on('data', (chunk) => {
        output_log(3, `\n[3/3 Map RAW] ${chunk.length}B: ${chunk.toString('hex')}`);
        mapBuffer = Buffer.concat([mapBuffer, chunk]);

        if (remainingSkipBytes > 0 && mapBuffer.length > 0) {
            const toSkip = Math.min(remainingSkipBytes, mapBuffer.length);
            output_log(2, `[3/3 Map] Saltando ${toSkip} byte(s) iniciales: ${mapBuffer.subarray(0, toSkip).toString('hex')}`);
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
                output_log(2, `[3/3 Map Fixed] ID: 0x${msgId.toString(16).padStart(4, '0')} | Len: ${fixedLen} | Hex: ${pkt.toString('hex')}`);

                if (msgId === 0x0073 && !mapLoadedSent && PROTOCOL_CONFIG.CMSG_MAP_LOADED_ID !== null && mapClient && !mapClient.destroyed) {
                    if (pkt.length >= 9) {
                        const { x, y } = unpackCoords3(pkt[6], pkt[7], pkt[8]);
                        currentLocation.x = x;
                        currentLocation.y = y;
                        currentLocation.updatedAt = Date.now();
                        output_log(2, `Extracting position in map ${currentLocation.x},${currentLocation.y}`);
                    }
                    mapLoadedSent = true;
                    const loadedBuf = Buffer.alloc(2);
                    loadedBuf.writeUInt16LE(PROTOCOL_CONFIG.CMSG_MAP_LOADED_ID, 0);
                    mapClient.write(loadedBuf);
                    output_log(2, `[3/3 Map] Enviado CMSG_MAP_LOADED (0x${PROTOCOL_CONFIG.CMSG_MAP_LOADED_ID.toString(16).padStart(4, '0')}): ${loadedBuf.toString('hex')}`);
                }

                // Inside your Map Server data/packet loop, after extracting `pkt` of length `fixedLen`:
                if (msgId === 0x0087) {
                    handlePlayerMove(pkt);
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

                if (msgId === 0x0078 || msgId === 0x007b || msgId === 0x007c || msgId === 0x01d8 || msgId === 0x01d9 || msgId === 0x01da) {
                    const beingId = pkt.readUInt32LE(2);
                    const coords = extractBeingCoords(pkt, msgId);
                    const jobId = extractBeingJob(pkt, msgId);
                    const meta = extractBeingMeta(pkt, msgId);
                    trackBeing(beingId, msgId, coords, jobId, meta);
                }


                else if (msgId === 0x0080) {
                    const beingId = pkt.readUInt32LE(2);
                    const deadEntity = nearbyBeings.get(beingId);
                    const wasTarget = pendingAttack && pendingAttack.targetId === beingId;

                    if (wasTarget) {
                        nearbyBeings.delete(beingId);
                        const label = deadEntity?.name ? `${deadEntity.name} (${beingId})` : `ID ${beingId}`;
                        cancelAttackAction(`${label} died! Action ended.`);
                    } else if (nearbyBeings.delete(beingId)) {
                        output_log(2, `[3/3 Map] Entidad fuera de rango id=${beingId}`);
                    }
                }


                if (msgId === 0x008a) {
                    const srcId = pkt.readUInt32LE(2);
                    const targetId = pkt.readUInt32LE(6);
                    const sdelay = pkt.readUInt32LE(14);
                    const damage = pkt.readUInt16LE(22);
                    const actionType = pkt.readUInt8(26);
                    const myId = typeof getSelfEntityId === 'function'
                        ? getSelfEntityId(sessionData?.charId)
                        : null;

                    const srcEntity = typeof nearbyBeings !== 'undefined' && nearbyBeings instanceof Map
                        ? nearbyBeings.get(srcId)
                        : null;
                    const targetEntity = typeof nearbyBeings !== 'undefined' && nearbyBeings instanceof Map
                        ? nearbyBeings.get(targetId)
                        : null;

                    const srcLabel = srcEntity?.name ? `${srcEntity.name} (${srcId})` : `ID ${srcId}`;
                    const targetLabel = targetEntity?.name ? `${targetEntity.name} (${targetId})` : `ID ${targetId}`;

                    // 1) Ataque recibido por el jugador
                    if (typeof myId === 'number' && targetId === myId && srcId !== myId) {
                        if (actionType === 0x0b || damage === 0) {
                            output_log(1, `[DAMAGE IN] Missed attack from ${srcLabel}.`);
                        } else {
                            output_log(0, `[DAMAGE IN] Took ${damage} damage from ${srcLabel}.`);
                        }
                    }

                    // 2) Ataque realizado por el jugador o contra el objetivo actual
                    if (
                        (typeof myId === 'number' && srcId === myId) ||
                        (pendingAttack && targetId === pendingAttack.targetId)
                    ) {
                        if (actionType === 0x0b || damage === 0) {
                            output_log(0, `[ATTACK] Missed ${targetLabel}.`);
                        } else {
                            output_log(0, `[ATTACK] Dealt ${damage} damage to ${targetLabel}.`);
                        }
                    }

                    // 3) Continuar el ciclo sin matar pendingAttack si faltan datos momentáneos
                    if (pendingAttack && targetId === pendingAttack.targetId) {
                        if (targetEntity && Number.isInteger(targetEntity.x) && Number.isInteger(targetEntity.y)) {
                            const nextDelay = Number.isFinite(sdelay) && sdelay > 0 ? sdelay : undefined;
                            if (!tryAttackIfInRange(pendingAttack.socket, targetEntity, nextDelay)) {
                                moveTowardEntity(pendingAttack.socket, targetEntity);
                            }
                        }
                    }
                }


                else if (msgId === 0x0095) {
                    const entityId = pkt.readUInt32LE(2);
                    const rawName = pkt.subarray(6, 30).toString('latin1');
                    const parsed = parseEntityName(rawName);

                    // Suponiendo que tu Map existente se llama `tuMap` (o el nombre que uses):
                    const entry = nearbyBeings.get(entityId) || { id: entityId };
                    nearbyBeings.set(entityId, {
                        ...entry,
                        name: parsed.displayName,
                        isWarp: parsed.isWarp,
                        warpRefId: parsed.warpRefId
                    });

                    if (parsed.isWarp) {
                        output_log(2, `[3/3 Map] Warp detectado: ${parsed.displayName} (id=${entityId})`);
                    } else {
                        output_log(2, `[3/3 Map] Nombre resuelto: ${parsed.displayName} (id=${entityId})`);
                    }
                }


                if (msgId === 0x0091) {

                    const newMap = pkt.subarray(2, 18).toString('latin1').replace(/\0+$/, '');
                    const newX = pkt.readUInt16LE(18);
                    const newY = pkt.readUInt16LE(20);

                    // Actualiza mapa/posición y limpia entidades del mapa anterior si corresponde
                    if (typeof currentMap !== 'undefined') currentMap = newMap;
                    if (typeof currentLocation !== 'undefined') {
                        currentLocation.x = newX;
                        currentLocation.y = newY;
                        currentLocation.mapName = newMap;
                    }
                    if (typeof nearbyBeings !== 'undefined' && nearbyBeings instanceof Map) {
                        nearbyBeings.clear();
                    }

                    if (mapClient && !mapClient.destroyed && mapClient.writable) {
                        mapClient.write(Buffer.from([0x7d, 0x00]));
                    }

                    output_log(0, `[3/3 Map] Changed to (0x0091) -> ${newMap} (${newX}, ${newY}), enviado 0x007d`);
                }

                // Receive emotes
                if (msgId === 0x00c0) {
                    onBeingEmotion(pkt);
                }

                mapBuffer = mapBuffer.subarray(fixedLen);
                continue;
            }

            // 2. Paquetes con cabecera dinámica [ID: 2 bytes][Len: 2 bytes]
            if (mapBuffer.length < 4) break;

            const dynLen = mapBuffer.readUInt16LE(2);


            if (dynLen < 4 || dynLen > 65556) {
                output_log(2, `[3/3 Map] Cabecera dinámica no válida (ID: 0x${msgId.toString(16).padStart(4, '0')}, Len: ${dynLen}): ${mapBuffer.toString('hex')}`);
                mapBuffer = mapBuffer.subarray(2);
                continue;
            }

            if (mapBuffer.length < dynLen) break;

            const pkt = mapBuffer.subarray(0, dynLen);

            if (msgId === 0x008e) {
                const rawText = pkt.subarray(4);
                const text = typeof decodeChatBuffer === 'function'
                    ? decodeChatBuffer(rawText).trim()
                    : rawText.toString('latin1').replace(/\0+$/, '').trim();

                output_log(0, `[SERVER] ${text}`);
            }


            if (msgId === 0x009a) {
                const rawText = pkt.subarray(4);
                const text = typeof decodeChatBuffer === 'function'
                    ? decodeChatBuffer(rawText).trim()
                    : rawText.toString('latin1').replace(/\0+$/, '').trim();

                output_log(0, `[GLOBAL] ${text}`);
                output_log(2, `[0x009a] len=${pkt.length} raw=${pkt.toString('hex')}`);
            }


            if (msgId === PROTOCOL_CONFIG.SMSG_CHAT_ID) {
                const chat = parseTmwChatPacket(pkt);
                handleParsedChat(chat);
            } else if (msgId === 0x0097) {
                handleWhisper(pkt);
            } else {
                output_log(3, `[3/3 Map Dyn] ID: 0x${msgId.toString(16).padStart(4, '0')} | Len: ${dynLen} | Hex: ${pkt.toString('hex')}`);
            }

            mapBuffer = mapBuffer.subarray(dynLen);
        }
    });

    mapClient.on('timeout', () => {
        output_log(2, '[3/3 Map] Sin actividad en 30000ms; enviando ping...');
        sendMapPing(lastServerTick || (Date.now() >>> 0), 'timeout');
    });
    mapClient.on('close', (hadError) => {
        stopKeepAlive();
        output_log(1, `[3/3 Map] Socket cerrado (hadError=${hadError}).`);
    });
    mapClient.on('error', (err) => {
        stopKeepAlive();
        output_log(1, '[3/3 Map Error]:', err.message);
    });
}

// ============================================================================
// PARSERS, CHAT & Buillders (TmwAthena)
// ============================================================================

function onBeingEmotion(pkt) {

    const knownEmojis = {
        1: "🤢",
        2: "😐",
        3: "😀",
        4: "😢",
        5: "😈",
        6: "😉",
        7: "😇",
        8: "😳",
        9: "😝",
        11: "😡",
        12: "😠",
        0x6d: "😱",
        0x7a: "😝",
    }

    if (!Buffer.isBuffer(pkt) || pkt.length < 7) return;

    const beingId = pkt.readUInt32LE(2);
    const val = pkt.readUInt8(6);

    if (val >= 192) return; // These are states, just ignore them

    const entity =
        typeof nearbyBeings !== 'undefined' && nearbyBeings instanceof Map
            ? nearbyBeings.get(beingId)
            : null;
    const label = entity?.name ? `${entity.name} (${beingId})` : `ID ${beingId}`;

    const binStr = val.toString(2).padStart(8, '0');

    const emojiCode = knownEmojis[val] ? knownEmojis[val] : "";
    output_log(0, `[EMOTE IN] ${label} -> ${emojiCode} (0x${val.toString(16)}, 0b${binStr})`);
}



function parseTmwChatPacket(pkt) {
    const senderId = pkt.length >= 8 ? pkt.readUInt32LE(4) : 0;
    const rawPayload = pkt.length > 8 ? pkt.subarray(8) : Buffer.alloc(0);

    const nullIdx = rawPayload.indexOf(0x00);
    const strBuf = nullIdx >= 0 ? rawPayload.subarray(0, nullIdx) : rawPayload;

    const cleanText = decodeChatBuffer(strBuf)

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
    // Ignore chat.senderId. (id=${chat.senderId})
    if (chat.sender && chat.sender !== 'Server') {
        output_log(0, `[CHAT] ${formatTimeNow()} <${chat.sender}> : ${chat.message}`);
    } else if (chat.sender === 'Server') {
        output_log(0, `[SERVER MSG] ${formatTimeNow()} ${chat.message}`);
    } else {
        output_log(0, `[CHAT/SYS ${formatTimeNow()} id=${chat.senderId}] ${chat.raw}`);
    }
}

function handleWhisper(pkt) {
    if (!pkt || pkt.length < 29) return;
    notifyChatSound();
    const sender = stripColorCodes(
        pkt.subarray(4, 28).toString('latin1').replace(/\0+$/, '')
    );
    const message = stripColorCodes(
        pkt.subarray(28).toString('latin1').replace(/\0+$/, '')
    );
    output_log(0, `[WHISPER] ${sender}: ${message}`);
    output_log(2, `[0x0097] len=${pkt.length} raw=${pkt.toString('hex')}`);
}

function sendWhisper(socket, targetName, message) {
    if (!socket || socket.destroyed || !socket.writable) return false;
    if (!targetName || !message) return false;

    // 24 bytes para el nombre (máximo 23 caracteres + '\0' de cierre)
    const nameBuf = Buffer.alloc(24, 0);
    nameBuf.write(targetName.slice(0, 23), 0, 'latin1');

    // Mensaje terminado en '\0'
    const msgBuf = Buffer.from(message + '\0', 'latin1');

    const totalLen = 28 + msgBuf.length;
    const pkt = Buffer.alloc(totalLen);

    pkt.writeUInt16LE(0x0096, 0);
    pkt.writeUInt16LE(totalLen, 2);
    nameBuf.copy(pkt, 4);
    msgBuf.copy(pkt, 28);

    socket.write(pkt);
    output_log(0, `[WHISPER SENT] <${targetName}> : ${message}`);
    output_log(2, `[WHISPER SENT] To: ${targetName} | Msg: ${message} [${pkt.toString('hex')}]`);
    return true;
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
// ------------------------------------------------------------------
// Other Chat FNS and launcher
// ------------------------------------------------------------------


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
        output_log(0, '[WARN] Not connected yet to Map Server.');
        return;
    }

    const msgBuf = Buffer.from(message, 'utf8');
    const totalLen = 4 + msgBuf.length + 1;
    const pkt = Buffer.alloc(totalLen);

    pkt.writeUInt16LE(0x008c, 0);
    pkt.writeUInt16LE(totalLen, 2);
    msgBuf.copy(pkt, 4);
    pkt[totalLen - 1] = 0x00;


    appendSessionLog('CHAT_OUT', [`len=${totalLen} text="${message}"`]);
    mapClient.write(pkt);
}

function startChatInput() {
    if (chatRl) return;

    chatRl = readline.createInterface({
        input: process.stdin,
        output: process.stdout,
    });

    chatRl.on('line', (line) => {
        appendSessionLog('INPUT', [line]);
        const text = line.trim();
        if (!text) return;

        // Check before sending any command or chat
        if (!mapClient || mapClient.destroyed) {
            output_log(0, '[CMD] No active connection to Map Server.');
            return;
        }

        if (text === '/quit' || text === '/exit') {
            chatRl.close();
            if (mapClient && !mapClient.destroyed) mapClient.end();
            if (charClient && !charClient.destroyed) charClient.end();
            if (accountClient && !accountClient.destroyed) accountClient.end();
            process.exit(0);
        }

        if (text === '/who' || text === '/nearby') {
            printNearbyBeings();
            return;
        }

        if (text === '/where') {
            printWhere();
            return;
        }

        if (text === '/sit') {
            sendSit(mapClient, accountId_global);
            return;
        }

        if (text === '/map') {
            drawScaledMap();
            return;
        }

        if (text === '/stand') {
            sendStand(mapClient, accountId_global);
            return;
        }

        if (text === '/attack') {
            beginAttackAction(mapClient, accountId_global);
            return
        }

        if (text === '/moveto' || text.startsWith('/moveto ')) {
            const parts = text.slice('/moveto'.length).trim().split(/\s+/);
            const x = Number.parseInt(parts[0], 10);
            const y = Number.parseInt(parts[1], 10);

            if (parts.length < 2 || !Number.isInteger(x) || !Number.isInteger(y)) {
                output_log(0, '[MOVETO] Usage: /moveto <x> <y>');
                return;
            }

            sendMoveTo(mapClient, x, y);
            output_log(0, `[MOVETO] Moving to (${x}, ${y})`);
            return;
        }

        if (line === '/face' || line.startsWith('/face ')) {
            const dirArg = line.slice('/face'.length);
            handleFaceCommand(dirArg, mapClient);
            return;
        }

        if (line === '/emote' || line.startsWith('/emote ')) {
            cmdEmote(line.slice('/emote'.length), mapClient);
            return;
        }

        if (text === '/online') {
            fetchOnlinePlayers();
            return;
        }

        if (text === '/help') {
            console.log(`
* /w [playername] [message] - Send a private message to a specific player.
* /emote [emotename| 1 byte number] - Display an emote. 
* /who - List the entities near you.
* /online - List all connected players.
* /where - Show your current position.
* /sit - Sit down.
* /stand - Stand up.
* /face [left|up|right|down] - face direction.
* /moveto [x] [y] - Move to the given coordinates on the map.
* /map - Draw a simple map showing the entities near you.
* /help - Show this list of commands.
* /quit or /exit - Exit the game.
To "speak", just enter some text.
`);
            return;
        }

        if (text.startsWith('/w ')) {
            const rest = text.slice(3).trim();
            let target = '';
            let message = '';

            if (rest.startsWith('"')) {
                const endQuote = rest.indexOf('"', 1);
                if (endQuote > 1) {
                    target = rest.slice(1, endQuote).trim();
                    message = rest.slice(endQuote + 1).trim();
                }
            } else {
                const spaceIdx = rest.indexOf(' ');
                if (spaceIdx > 0) {
                    target = rest.slice(0, spaceIdx).trim();
                    message = rest.slice(spaceIdx + 1).trim();
                }
            }

            if (target && message) {
                sendWhisper(mapClient, target, message);
            } else {
                output_log(0, '[WHISPER] Usage: /w <nombre> <mensaje> o /w "<nombre con espacios>" <mensaje>');
            }

            return;

        }


        sendMapChat(text);
    });
}

process.on('exit', () => {
    if (sessionLogStream && !sessionLogStream.closed) {
        sessionLogStream.end();
    }
});


//----------------------------------------------------------------------------
// "VISION" (OTHER PEOPLE MON)
// ---------------------------------------------------------------------------

function isMonsterEntity(entity) {
    if (!entity || entity.isWarp) return false;
    if (typeof entity.isMonster === 'boolean') return entity.isMonster;
    if (entity.type === 'monster' || entity.kind === 'monster') return true;
    // En TmwAthena los monstruos suelen tener IDs de entidad altos (ej. >= 110000000) o jobId >= 1000
    if (typeof entity.jobId === 'number' && entity.jobId >= 1000) return true;
    if (typeof entity.id === 'number' && entity.id >= 110000000) return true;
    return false;
}

function drawScaledMap(width = 70, height = 22) {
    const cx = Number(currentLocation?.x ?? 0);
    const cy = Number(currentLocation?.y ?? 0);
    const mapLabel = currentLocation?.mapName || currentLocation?.map || 'mapa';

    const warps = [];
    const nonMonsters = [];

    if (typeof nearbyBeings !== 'undefined' && nearbyBeings instanceof Map) {
        for (const [, entity] of nearbyBeings) {
            if (typeof entity?.x !== 'number' || typeof entity?.y !== 'number') continue;

            if (entity.isWarp) {
                warps.push(entity);
            } else if (!isMonsterEntity(entity)) {
                nonMonsters.push(entity);
            }
        }
    }

    // Rango escalado según todas las entidades visibles (no monstruos + warps) y tu posición
    const allX = [cx, ...warps.map(w => w.x), ...nonMonsters.map(e => e.x)];
    const allY = [cy, ...warps.map(w => w.y), ...nonMonsters.map(e => e.y)];

    const minX = Math.min(...allX) - 2;
    const maxX = Math.max(...allX) + 2;
    const minY = Math.min(...allY) - 2;
    const maxY = Math.max(...allY) + 2;

    const spanX = Math.max(1, maxX - minX);
    const spanY = Math.max(1, maxY - minY);

    const grid = Array.from({ length: height }, () => Array(width).fill(' '));

    const toCol = (x) => Math.min(width - 1, Math.max(0, Math.round(((x - minX) / spanX) * (width - 1))));
    const toRow = (y) => Math.min(height - 1, Math.max(0, Math.round(((y - minY) / spanY) * (height - 1))));

    const putText = (col, row, text) => {
        const start = Math.min(width - text.length, Math.max(0, col));
        for (let i = 0; i < text.length; i++) {
            if (start + i >= 0 && start + i < width) {
                grid[row][start + i] = text[i];
            }
        }
    };

    // 1. Entidades que no son monstruos con su nombre
    for (const e of nonMonsters) {
        const label = e.name || `ID:${e.id}`;
        putText(toCol(e.x), toRow(e.y), label);
    }

    // 2. Warps visibles como (WARP x y)
    for (const w of warps) {
        putText(toCol(w.x), toRow(w.y), `(WARP ${w.x} ${w.y})`);
    }

    // 3. Tu posición
    putText(toCol(cx), toRow(cy), `@ (${cx}, ${cy})`);

    const lines = [
        `=== ${mapLabel} | Tú: (${cx}, ${cy}) | Rango X:[${minX}..${maxX}] Y:[${minY}..${maxY}] ===`,
        ...grid.map(row => row.join(''))
    ];

    output_log(0, lines.join('\n'));
}



function requestBeingName(beingId) {
    if (!mapClient || mapClient.destroyed || !mapClient.writable) return;
    const buf = Buffer.alloc(6);
    buf.writeUInt16LE(PROTOCOL_CONFIG.CMSG_NAME_REQUEST_ID, 0);
    buf.writeUInt32LE(beingId >>> 0, 2);
    mapClient.write(buf);
}

function getEntityType(entity) {
    if (!entity) return 'unknown';
    if (entity.isWarp) return 'warp';

    if (
        entity.job === 'monster' ||
        entity.isMonster === true ||
        (typeof entity.jobId === 'number' && entity.jobId >= 1000 && entity.jobId < 2000)
    ) {
        return 'monster';
    }

    if (
        entity.job === 'player' ||
        (typeof entity.id === 'number' && entity.id > 0 && entity.id < 10000000)
    ) {
        return 'player';
    }

    if (entity.job === 'npc' || entity.isNpc === true) {
        return 'npc';
    }

    return 'unknown';
}

function formatGender(gender) {
    if (gender === 1) return 'M';
    if (gender === 0) return 'F';
    return '?';
}

function printNearbyBeings() {
    if (nearbyBeings.size === 0) {
        output_log(0, '[NEARBY] No entities found near.');
        return;
    }

    output_log(0, `[NEARBY] Found entities (${nearbyBeings.size}):`);
    const sortedBeings = [...nearbyBeings.values()].sort((a,b)=>a.jobId > b.jobId? -1 : 1);
    sortedBeings.forEach(b=>{
        const label = b.name ? b.name : '(nombre pendiente)';
        const type = getEntityType(b);
        const levelLabel = Number.isInteger(b.level) ? `Lv.${b.level}` : 'Lv.?';
        const genderLabel = `Gen:${formatGender(b.gender)}`;
        const posLabel = formatCoords(b.x, b.y);
        if (type === 'player') {
            output_log(0, `  - ${label} [${type}] [${levelLabel}] [${genderLabel}] [id=${b.id}] @ ${posLabel}`);
        } else {
            output_log(0, `  - ${label} [${type}] [id=${b.id}] @ ${posLabel}`);
        }
    })
    
}

function printWhere() {
    const pos = getEffectivePlayerPos();
    const mapLabel = currentLocation.mapName || '(desconocido)';
    const posLabel = formatCoords(pos.x, pos.y);
    output_log(0, `[WHERE] Map: ${mapLabel} | Position: ${posLabel}`);
}

function fetchOnlinePlayers(url = 'https://server.themanaworld.org/online.txt') {
    https.get(url, (res) => {
        if (res.statusCode !== 200) {
            output_log(0, `[ONLINE] HTTP Error ${res.statusCode} al consultar ${url}`);
            res.resume();
            return;
        }

        let data = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => { data += chunk; });
        res.on('end', () => {
            const lines = data.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
            const sepIdx = lines.findIndex((l) => l.startsWith('---'));
            const players = sepIdx >= 0
                ? lines.slice(sepIdx + 1).filter((l) => !/players? (is|are) online/i.test(l))
                : lines;

            output_log(0, `[ONLINE] Connected (${players.length}): ${players.join(', ') || 'ninguno'}`);
        });
    }).on('error', (err) => {
        output_log(0, `[ONLINE] Network error: ${err.message}`);
    });
}

function parseEntityName(rawName) {
    const clean = rawName.replace(/\0+$/, '');
    const warpMatch = clean.match(/^w\x06(\d+)$/);
    if (warpMatch) {
        return {
            isWarp: true,
            warpRefId: Number(warpMatch[1]),
            displayName: `Warp# ${warpMatch[1]}`
        };
    }
    return {
        isWarp: false,
        warpRefId: null,
        displayName: clean
    };
}

// --------------------------------------------------------------------------------
// Movement commands and attacks
// --------------------------------------------------------------------------------


function cmdEmote(rawParam, mapSocket) {
    // Incomplete list
    const EMOTE_PARAMS = {
        sick: 1,
        surprised: 2,
        smile: 3,
        sad: 4,
        evil: 5,
        wink: 6,
        angel: 7,
        saint: 7,
        innocent: 7,
        blush: 8,
        playful: 9,
        cheeky: 9,
        //worried:10, 
        angry: 11,
        pissed: 11,
        upset: 12,
        // 100+ are more emotes 
        meow: 101,
        rage: 102,
        blushlove: 104,
        worried: 108,
        scared: 109,
        dead: 110,
        deceased: 110,
        // 7 and 6 bits plus are states?
        // 192+
        blankstate: 192,
        dollar: 193,
        zeta: 194,
        zetadollar: 195,
        i: 196,
        idollar: 197,
        zetai: 198,
        zetaidollar: 199,
    };

    if (!mapSocket || mapSocket.destroyed || !mapSocket.writable) {
        output_log(1, '[EMOTE] Map socket not available.');
        return false;
    }

    const key = String(rawParam || '').trim().toLowerCase();
    const rawVal = Object.prototype.hasOwnProperty.call(EMOTE_PARAMS, key)
        ? EMOTE_PARAMS[key] || key
        : key;

    const id = /^0x[0-9a-f]+$/i.test(String(rawVal))
        ? parseInt(String(rawVal), 16)
        : Number(rawVal);

    if (!Number.isInteger(id) || id < 0 || id > 255) {
        output_log(0, '[EMOTE] Usage: /emote <param>');
        return false;
    }

    const pkt = Buffer.alloc(3);
    pkt.writeUInt16LE(0x00bf, 0);
    pkt.writeUInt8(id, 2);

    mapSocket.write(pkt);
    output_log(2, `[EMOTE] Sent 0x00bf id=${id} [${pkt.toString('hex')}]`);
    return true;
}


function sendChangeDirection(socket, dirCode) {
    if (!socket || socket.destroyed || !socket.writable) {
        output_log(1, '[FACE] Map socket not available.');
        return false;
    }
    const pkt = Buffer.alloc(5);
    pkt.writeUInt16LE(0x009b, 0);
    pkt.writeUInt16LE(0, 2);
    pkt.writeUInt8(dirCode, 4);
    socket.write(pkt);
    output_log(2, `[FACE] Sent 0x009b dir=${dirCode} [${pkt.toString('hex')}]`);
    return true;
}

function handleFaceCommand(rawArg, mapSocket) {
    const FACE_DIRECTIONS = {
        down: 1,
        left: 2,
        up: 4,
        right: 8
    };
    const arg = String(rawArg || '').trim().toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(FACE_DIRECTIONS, arg)) {
        output_log(0, '[FACE] Usage: /face <left|right|up|down>');
        return false;
    }
    const dirCode = FACE_DIRECTIONS[arg];
    const ok = sendChangeDirection(mapSocket, dirCode);
    if (ok) {
        output_log(0, `[FACE] Facing ${arg} (${dirCode}).`);
    }
    return ok;
}

function sendSit(socket, targetId = 0) {
    const buf = Buffer.alloc(7);
    buf.writeUInt16LE(0x0089, 0);
    buf.writeUInt32LE(targetId >>> 0, 2);
    buf.writeUInt8(2, 6); // prueba 2 = sit (o 3 según servidor)
    socket.write(buf);
    output_log(0, `[SIT] command sent 0x0089 type=2: ${buf.toString('hex')}`);
}

function sendStand(socket, targetId = 0) {
    const buf = Buffer.alloc(7);
    buf.writeUInt16LE(0x0089, 0);
    buf.writeUInt32LE(targetId >>> 0, 2);
    buf.writeUInt8(3, 6); // prueba 3 = stand (o 0/2 según servidor)
    socket.write(buf);
    output_log(0, `[STAND] comman sent 0x0089 type=3: ${buf.toString('hex')}`);
}

function sendMoveTo(socket, x, y, dir = 0) {
    if (!socket || socket.destroyed || !socket.writable) return;
    const [b0, b1, b2] = packCoords3(x, y, dir);
    const buf = Buffer.alloc(5);
    buf.writeUInt16LE(0x0085, 0);
    buf[2] = b0;
    buf[3] = b1;
    buf[4] = b2;
    socket.write(buf);
    output_log(2, `[MOVETO] Sent 0x0085 to (${x}, ${y}) [${buf.toString('hex')}]`);
}

// ATK

function cancelAttackAction(message = 'Target disappeared. Action ended.') {
    pendingAttack = null;
    activeMoveGoal = null;
    output_log(0, `[ATTACK] ${message}`);
}

function sendAttackPacket(socket, targetId, actionType = 0) {
    if (!socket || socket.destroyed || !socket.writable) return false;
    const pkt = Buffer.alloc(7);
    pkt.writeUInt16LE(0x0089, 0);
    pkt.writeUInt32LE(Number(targetId), 2);
    pkt.writeUInt8(actionType, 6);
    socket.write(pkt);
    return true;
}

function getSelfEntityId(selfId) {
    if (typeof selfId === 'number') return selfId;
    if (typeof sessionData !== 'undefined' && typeof sessionData?.charId === 'number') {
        return sessionData.charId;
    }
    if (typeof accountId_global === 'number') return accountId_global;
    return null;
}

function isMonsterJob(jobId) {
    return typeof jobId === 'number' && jobId >= 1000 && jobId < 2000;
}

function isEnemyCandidate(entity, selfId = null) {
    if (!entity || entity.isWarp) return false;
    if (typeof entity.id !== 'number') return false;
    const myId = getSelfEntityId(selfId);
    if (typeof myId === 'number' && entity.id === myId) return false;
    if (!Number.isInteger(entity.x) || !Number.isInteger(entity.y)) return false;
    if (entity.job === 'monster' || entity.isMonster === true) {
        return true;
    }
    if (isMonsterJob(entity.jobId)) {
        return true;
    }
    return false;
}

function findNearestEnemy(selfId = null) {
    if (typeof nearbyBeings === 'undefined' || !(nearbyBeings instanceof Map)) {
        output_log(0, '[ATTACK-DBG] nearbyBeings is not a Map.');
        return null;
    }
    const cx = Number(currentLocation?.x ?? 0);
    const cy = Number(currentLocation?.y ?? 0);
    let best = null;
    let bestDist = Infinity;
    for (const [, entity] of nearbyBeings) {
        if (!isEnemyCandidate(entity, selfId)) {
            output_log(
                2,
                `[ATTACK-DBG] Skip id=${entity.id} name="${entity.name || ''}" pos=(${entity.x},${entity.y}) jobId=${entity.jobId} job=${entity.job} isMonster=${entity.isMonster}`
            );
            continue;
        }

        const dx = Math.abs(entity.x - cx);
        const dy = Math.abs(entity.y - cy);
        const dist = Math.max(dx, dy);

        if (dist < bestDist) {
            bestDist = dist;
            best = { entity, dist };
        }
    }
    return best;
}


function moveTowardEntity(socket, entity, range = ATTACK_RANGE) {
    if (!socket || !entity || !Number.isInteger(entity.x) || !Number.isInteger(entity.y)) {
        return;
    }
    const pos = getEffectivePlayerPos();
    const dx = entity.x - pos.x;
    const dy = entity.y - pos.y;
    const dist = Math.max(Math.abs(dx), Math.abs(dy));
    if (dist <= range) {
        return;
    }
    // Casilla adyacente más cercana dentro del alcance
    const stepX = dx === 0 ? 0 : Math.sign(dx);
    const stepY = dy === 0 ? 0 : Math.sign(dy);
    const goalX = entity.x - stepX * Math.min(range, Math.abs(dx));
    const goalY = entity.y - stepY * Math.min(range, Math.abs(dy));
    // Si ya hay un movimiento en curso hacia ese mismo destino y aún no ha terminado, no reenviar 0x0085
    if (
        activeMoveGoal &&
        activeMoveGoal.x === goalX &&
        activeMoveGoal.y === goalY &&
        activeWalk &&
        !activeWalk.settled
    ) {
        return;
    }
    activeMoveGoal = { x: goalX, y: goalY };
    sendMoveTo(socket, goalX, goalY);
}

function tryAttackIfInRange(socket, entity) {
    const cx = Number(currentLocation?.x ?? 0);
    const cy = Number(currentLocation?.y ?? 0);
    const dist = Math.max(Math.abs(entity.x - cx), Math.abs(entity.y - cy));
    const label = entity.name ? `${entity.name} (${entity.id})` : `ID ${entity.id}`;
    if (dist <= ATTACK_RANGE) {
        if (sendAttackPacket(socket, entity.id, 0)) {
            output_log(0, `[ATTACK] Attacking ${label} at (${entity.x}, ${entity.y}) [dist=${dist}].`);
            return true;
        }
        output_log(0, '[ATTACK] Map socket is not writable.');
    }
    return false;
}

function onPlayerPositionUpdated() {
    if (!pendingAttack) return;
    const entity =
        typeof nearbyBeings !== 'undefined' && nearbyBeings instanceof Map
            ? nearbyBeings.get(pendingAttack.targetId)
            : null;

    if (!entity || !Number.isInteger(entity.x) || !Number.isInteger(entity.y)) {
        return;
    }
    if (!tryAttackIfInRange(pendingAttack.socket, entity)) {
        moveTowardEntity(pendingAttack.socket, entity, ATTACK_RANGE);
    }
}


function onEntityOutOfRange(entityId, { silent = false } = {}) {
    if (typeof nearbyBeings !== 'undefined' && nearbyBeings instanceof Map) {
        nearbyBeings.delete(entityId);
    }

    if (pendingAttack && pendingAttack.targetId === entityId) {
        if (silent) {
            pendingAttack = null;
            activeMoveGoal = null;
        } else {
            cancelAttackAction(`Target ${entityId} disappeared. Action ended.`);
        }
    }
}

function handlePlayerMove(pkt) {
    if (!pkt || pkt.length < 12) return;
    const { from, to } = unpackMoveCoords6(pkt, 6);
    const now = Date.now();
    const tick = pkt.length >= 6 ? pkt.readUInt32LE(2) : null;

    const steps = Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y));
    const stepMs = 150;
    const durationMs = steps * stepMs;

    // Parte del origen real reportado por el servidor en este 0x0087
    currentLocation.x = from.x;
    currentLocation.y = from.y;
    currentLocation.updatedAt = now;

    activeWalk = {
        from: { x: from.x, y: from.y },
        to: { x: to.x, y: to.y },
        startTick: tick,
        startedAt: now,
        stepMs,
        durationMs,
        settled: false
    };

    output_log(0, `[WALK OK] 0x0087 (${from.x}, ${from.y}) -> (${to.x}, ${to.y})`);

    if (typeof notifyMoveAck === 'function') {
        notifyMoveAck(from.x, from.y, to.x, to.y);
    }

    output_log(2, `[0x0087] Moving from (${from.x}, ${from.y}) to (${to.x}, ${to.y})`);

    if (pendingAttack) {
        const entity =
            typeof nearbyBeings !== 'undefined' && nearbyBeings instanceof Map
                ? nearbyBeings.get(pendingAttack.targetId)
                : null;

        if (!entity || !Number.isInteger(entity.x) || !Number.isInteger(entity.y)) {
            return;
        }

        const dist = Math.max(Math.abs(entity.x - to.x), Math.abs(entity.y - to.y));
        if (dist <= ATTACK_RANGE) {
            onPlayerPositionUpdated();
        }
    }
}

function getEffectivePlayerPos(now = Date.now()) {
    if (!activeWalk) {
        return { x: currentLocation.x, y: currentLocation.y };
    }

    if (activeWalk.settled || activeWalk.durationMs <= 0) {
        currentLocation.x = activeWalk.to.x;
        currentLocation.y = activeWalk.to.y;
        activeWalk.settled = true;
        return { x: currentLocation.x, y: currentLocation.y };
    }

    const progress = Math.min(1, Math.max(0, (now - activeWalk.startedAt) / activeWalk.durationMs));
    const x = Math.round(activeWalk.from.x + (activeWalk.to.x - activeWalk.from.x) * progress);
    const y = Math.round(activeWalk.from.y + (activeWalk.to.y - activeWalk.from.y) * progress);

    if (progress >= 1) {
        currentLocation.x = activeWalk.to.x;
        currentLocation.y = activeWalk.to.y;
        activeWalk.settled = true;
    }

    return { x, y };
}


function beginAttackAction(socket, selfId) {
    const target = findNearestEnemy(selfId);
    if (!target) {
        output_log(0, '[ATTACK] No nearby enemy found.');
        return;
    }
    const { entity, dist } = target;
    const label = entity.name ? `${entity.name} (${entity.id})` : `ID ${entity.id}`;

    if (dist <= ATTACK_RANGE) {
        tryAttackIfInRange(socket, entity);
        return;
    }
    pendingAttack = { targetId: entity.id, socket, selfId };
    const step = moveTowardEntity(socket, entity, ATTACK_RANGE);
    if (step && !step.alreadyInRange) {
        output_log(0, `[ATTACK] Moving closer to ${label} (${entity.x}, ${entity.y}) -> (${step.x}, ${step.y}) [dist=${dist}].`);
    }
}





//-------------------------------------------------------------------------
// HELPERS

function stripColorCodes(text) {
    if (typeof text !== 'string') return '';
    return text
        .replace(/##[0-9A-Za-z]/g, '')     // Elimina códigos tipo ##1, ##B, etc.
        .replace(/\^[0-9A-Fa-f]{6}/g, '')  // Elimina colores hex tipo ^FF0000
        .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '') // Limpia caracteres de control
        .trim();
}

function formatTimeStamp(date = new Date()) {
    const d = date instanceof Date ? date : new Date(date);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    const ms = String(d.getMilliseconds()).padStart(3, '0');
    return `${hh}:${mm}:${ss}.${ms}`;
}

function formatLogLine(parts) {
    return parts
        .map((p) => (typeof p === 'string' ? p : util.inspect(p, { depth: 3, breakLength: Infinity })))
        .join(' ');
}

function appendSessionLog(tag, parts) {
    if (!sessionLogStream || sessionLogStream.closed) return;
    sessionLogStream.write(`[${formatTimeStamp()}] [${tag}] ${formatLogLine(parts)}\n`);
}

function extractBeingCoords(pkt, msgId) {
    if (!pkt) return null;

    if (msgId === 0x01da && pkt.length >= 55) {
        return unpackMoveCoords6(pkt, 50).to;
    }

    if (msgId === 0x007b && pkt.length >= 55) {
        return unpackMoveCoords6(pkt, 50).to;
    }

    if (
        (msgId === 0x0078 || msgId === 0x007c || msgId === 0x01d8 || msgId === 0x01d9) &&
        pkt.length >= 49
    ) {
        return unpackCoords3(pkt[46], pkt[47], pkt[48]);
    }

    return null;
}

function extractBeingJob(pkt, msgId) {
    if (!pkt || pkt.length < 16) return null;
    if (
        msgId === 0x0078 ||
        msgId === 0x007b ||
        msgId === 0x007c ||
        msgId === 0x01d8 ||
        msgId === 0x01d9 ||
        msgId === 0x01da
    ) {
        const jobId = pkt.readUInt16LE(14);
        return jobId > 0 ? jobId : null;
    }

    return null;
}

function unpackMoveCoords6(pkt, offset = 6) {
    const b0 = pkt[offset];
    const b1 = pkt[offset + 1];
    const b2 = pkt[offset + 2];
    const b3 = pkt[offset + 3];
    const b4 = pkt[offset + 4];

    const fromX = (b0 << 2) | (b1 >> 6);
    const fromY = ((b1 & 0x3f) << 4) | (b2 >> 4);
    const toX = ((b2 & 0x0f) << 6) | (b3 >> 2);
    const toY = ((b3 & 0x03) << 8) | b4;

    return {
        from: { x: fromX, y: fromY },
        to: { x: toX, y: toY },
    };
}

// NOt sure if this is it, x & y in 10 bits each?
function unpackCoords3(b0, b1, b2) {
    const x = ((b0 << 8) | b1) >> 6;
    const y = ((b1 & 0x3f) << 4) | (b2 >> 4);
    const dir = b2 & 0x0f;
    return { x, y, dir };
}

function packCoords3(x, y, dir = 0) {
    const cx = Math.max(0, Math.min(1023, x | 0));
    const cy = Math.max(0, Math.min(1023, y | 0));
    const cdir = dir & 0x0f;

    const top16 = (cx << 6) | ((cy >> 4) & 0x3f);
    const b0 = (top16 >> 8) & 0xff;
    const b1 = top16 & 0xff;
    const b2 = ((cy & 0x0f) << 4) | cdir;

    return [b0, b1, b2];
}

function formatTimeNow() {
    const d = new Date();
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
}

function formatCoords(x, y) {
    if (Number.isInteger(x) && Number.isInteger(y)) {
        return `(${x}, ${y})`;
    }
    return '(desconocidas)';
}

function highlightBrackets(line) {
    return line.replace(/\[[^\]]+\]/g, match => `${COLORS.yellow}${match}${COLORS.reset}`);
}

function output_log(level, ...args) {
    const line = formatLogLine(args);
    appendSessionLog(`L${level}`, [line]);
    if (VERBOSE >= level) {
        if (USE_COLORS) {
            console.log(`${COLORS.bold}${highlightBrackets(line)}${COLORS.reset}`);
        } else {
            console.log(...args);
        }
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

function playSound(filePath) {
    const absPath = path.resolve(filePath);

    if (process.platform === 'linux') {
        // Prueba paplay (PulseAudio/PipeWire) y si falla, aplay (ALSA)
        execFile('paplay', [absPath], (err) => {
            if (err) execFile('aplay', [absPath], () => { });
        });
    } else if (process.platform === 'darwin') {
        execFile('afplay', [absPath], () => { });
    } else if (process.platform === 'win32') {
        execFile(
            'powershell',
            ['-NoProfile', '-Command', `(New-Object Media.SoundPlayer '${absPath.replace(/'/g, "''")}').PlaySync()`],
            () => { }
        );
    }
}


// START

startLoginFlow();
startChatInput();
