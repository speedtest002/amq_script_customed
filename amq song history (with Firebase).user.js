// ==UserScript==
// @name         amq song history (with Firebase)
// @namespace    http://tampermonkey.net/
// @version      2.9
// @description  Display Song history in the song info box, including the guess rate and time since last time the song played. Synced with Firebase.
// @author       Minigamer42 (modified by peashooter)
// @match        https://animemusicquiz.com/*
// @downloadURL  https://github.com/speedtest002/amq_script_customed/raw/refs/heads/main/amq%20song%20history%20(with%20Firebase).user.js
// @updateURL    https://github.com/speedtest002/amq_script_customed/raw/refs/heads/main/amq%20song%20history%20(with%20Firebase).user.js
// @grant        none
// @require      https://github.com/joske2865/AMQ-Scripts/raw/master/common/amqScriptInfo.js
// @require      https://github.com/Minigamer42/scripts/raw/master/lib/commands.js
// @require      https://www.gstatic.com/firebasejs/9.22.0/firebase-app-compat.js
// @require      https://www.gstatic.com/firebasejs/9.22.0/firebase-database-compat.js
// ==/UserScript==

/* ============ SETUP ============

On AMQ, open the gear menu -> "Song History Database" and follow the steps from top to bottom.
The window creates the secret key, moves an existing history and gives you the database rules.

- Existing users: everything keeps working without a key, but then anyone who knows the database
  URL can read and change the history.
- Several devices: enter the same URL and key on each of them.
- Lost key: it is part of the rules, see Firebase Console -> Realtime Database -> Rules.

Data, below private/<secret key>/ or at the top level without a key:
    songs/<annSongId>             totals and the last five plays of a song
    plays/<time>_<annSongId>      every play: s = annSongId, c = correct, a = answer, v = speed, m = mode
    songHistory/<video code>      totals of versions before 2.7, waiting to be upgraded
    songHistoryOld/<video code>   copy of the upgraded ones, never read again

================================ */

const version = GM_info.script.version;
const infoDiv = document.createElement('div');
infoDiv.className = "rowPlayCount";
infoDiv.style.marginBottom = "10px";

// Popover styles (only custom colors for answers)
const popoverStyles = document.createElement('style');
popoverStyles.textContent = `
    .lastfive-correct {
        color: #4CAF50;
    }
    .lastfive-incorrect {
        color: #f44336;
    }
    .lastfive-box {
        display: inline-block;
        width: 16px;
        height: 16px;
        margin-right: 3px;
        border-radius: 2px;
        cursor: pointer;
    }
    .lastfive-container {
        display: inline-block;
    }
    .lastfive-popover {
        max-width: none !important;
        white-space: nowrap !important;
    }
    .lastans-text {
        display: inline-block;
        max-width: 150px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        vertical-align: bottom;
    }
    #shDbModal .shDbStep {
        padding: 8px 0;
        border-top: 1px solid #555;
    }
    #shDbModal .shDbRow {
        display: flex;
        align-items: center;
        gap: 8px;
        margin: 6px 0;
    }
    #shDbModal .shDbLabel {
        width: 110px;
        margin: 0;
    }
    #shDbModal .shDbHint {
        font-size: 12px;
        opacity: 0.75;
    }
    #shDbUrl, #shDbKey, #shDbManualCopy, #sh_lastAnsStyle {
        color: #000;
        background: #fff;
        padding: 4px 6px;
    }
    #shDbUrl, #shDbKey {
        flex: 1;
        min-width: 0;
    }
    #shDbManualCopy {
        width: 100%;
        font-family: monospace;
    }
    #shDbModal .nav-tabs > li > a {
        padding: 6px 12px;
        color: #ddd;
    }
    #shDbModal .nav-tabs > li.active > a {
        color: #333;
    }
    #shDbModal summary {
        display: list-item;
        cursor: pointer;
        color: #4497ea;
    }
    #shDbLog {
        position: sticky;
        bottom: 0;
        height: 110px;
        overflow-y: auto;
        margin-top: 8px;
        padding: 8px;
        font-size: 12px;
        background: #222;
    }
    #shHistoryTable {
        table-layout: fixed;
        margin: 8px 0;
    }
    #shHistoryTable th, #shHistoryTable td {
        padding: 4px 6px;
        border-top: 1px solid #555;
        text-align: left;
        overflow-wrap: anywhere;
    }
    .shHistoryBtn {
        display: flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        width: 20px;
        height: 20px;
        margin-right: 5px;
        font-size: 12px;
        border: 1px solid white;
        border-radius: 50%;
        opacity: 0.6;
        cursor: pointer;
    }
    .shRow .shHistoryBtn {
        width: 16px;
        min-width: 16px;
        height: 16px;
        margin: 0 0 0 5px;
        padding: 0;
        font-size: 10px;
        opacity: 0.75;
    }
    .shHistoryBtn:hover, .shRow .shHistoryBtn:hover {
        opacity: 1;
    }
    .shDbLog-success {
        color: #7ddc82;
    }
    .shDbLog-warn, #shDbMenuWarning {
        color: #ffc04d;
    }
    .shDbLog-error {
        color: #ff8a80;
    }
`;
document.head.appendChild(popoverStyles);

// ============ DISPLAY SETTINGS ============
const SH_SETTINGS_KEY = 'amqSongHistory_displaySettings';
const SH_DEFAULT_SETTINGS = {
    showPlayedCount: true,
    showAnswerRate: true,
    showLastPlayed: true,
    showLastAns: true,
    lastAnsStyle: 'beginning',
    showLastFive: true
};

function shLoadSettings() {
    try {
        const saved = JSON.parse(localStorage.getItem(SH_SETTINGS_KEY));
        return { ...SH_DEFAULT_SETTINGS, ...saved };
    } catch {
        return { ...SH_DEFAULT_SETTINGS };
    }
}

function shSaveSettings(settings) {
    localStorage.setItem(SH_SETTINGS_KEY, JSON.stringify(settings));
}

function shToggleSetting(key) {
    const settings = shLoadSettings();
    settings[key] = !settings[key];
    shSaveSettings(settings);
}

function shSetLastAnsStyle(style) {
    const settings = shLoadSettings();
    settings.lastAnsStyle = style;
    shSaveSettings(settings);
}

function shSmartTruncate(text, headLen, tailLen) {
    if (!text) return 'N/A';
    headLen = headLen || 20;
    tailLen = tailLen || 15;
    const maxLen = headLen + tailLen + 3;
    if (text.length <= maxLen) return text;
    return text.slice(0, headLen) + '...' + text.slice(-tailLen);
}

// ============ DATABASE LOCATION ============
// The rules only open private/<secret key>, so nobody can find the history without the key.
// Users who have not set a key yet keep using the old public path.
const SH_URL_KEY = 'amqFirebaseUrl';
const SH_SECRET_KEY = 'amqFirebaseKey';              // key in use
const SH_PENDING_SECRET_KEY = 'amqFirebasePendingKey'; // key entered, but step 3 is not done yet
const SH_SECURED_KEY = 'amqFirebaseSecured';         // set when the security check passed
const SH_NOTICE_KEY = 'amqSongHistory_setupNoticeShown';
const SH_UPGRADED_KEY = 'amqSongHistory_upgraded';   // set after an upgrade, the songs that are left need no action
const SH_SECRET_PATTERN = /^[A-Za-z0-9_-]{20,}$/;
const SH_COPY_CHUNK = 500;
const SH_UPGRADE_CHUNK = 200;
const SH_PAGE_SIZE = 50;
const SH_FILE_PATTERN = /^[a-z0-9]{6}$/;
const SH_NODES = ['songs', 'plays', 'songHistory', 'songHistoryOld'];
// Translates video codes into annSongIds, only used by the "Upgrade old history" button
const SH_LOOKUP_API = 'https://api-amq-song-history.peashooter.qzz.io';

function shBasePath(key = localStorage.getItem(SH_SECRET_KEY)) {
    return key ? `private/${key}` : '';
}

function shPath(node, key) {
    const base = shBasePath(key);
    return base ? `${base}/${node}` : node;
}

// Returns the database origin, or null if this is not a Realtime Database URL
function shNormalizeUrl(input) {
    try {
        const url = new URL(String(input ?? '').trim());
        const validHost = /\.(firebaseio\.com|firebasedatabase\.app)$/.test(url.hostname);
        return url.protocol === 'https:' && validHost ? url.origin : null;
    } catch {
        return null;
    }
}

function shSavedUrl() {
    return shNormalizeUrl(localStorage.getItem(SH_URL_KEY));
}

// Firebase puts the path, and with it the key, into some of its error messages
function shErrorText(error) {
    return String(error?.message ?? error).replace(/private\/[^/\s:]+/g, 'private/<key>');
}

function shGenerateKey() {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
    let key = '';
    while (key.length < 32) {
        const byte = crypto.getRandomValues(new Uint8Array(1))[0];
        if (byte < alphabet.length * 4) key += alphabet[byte % alphabet.length];
    }
    return key;
}

// readablePaths: extra paths that stay readable, only for copying a history that is already locked
function shBuildRules(key, readablePaths = []) {
    const rules = {
        private: {
            [key]: {
                '.read': true,
                '.write': true,
                songs: { '.indexOn': ['count'] },
                plays: { '.indexOn': ['s'] }
            }
        }
    };
    for (const path of readablePaths) {
        let node = rules;
        for (const part of path.split('/')) node = node[part] ??= {};
        node['.read'] = true;
    }
    return JSON.stringify({ rules }, null, 2);
}

// The setup window uses the REST API, so it also works before the page was reloaded with a new URL
async function shRest(path, { method = 'GET', body, query = '' } = {}) {
    let response;
    try {
        response = await fetch(`${shSavedUrl()}/${path}.json${query}`, {
            method,
            body: body === undefined ? undefined : JSON.stringify(body),
            signal: AbortSignal.timeout(60000)
        });
    } catch {
        throw new Error('No answer from the database. Check the URL and your connection.');
    }
    const data = await response.json().catch(() => null);
    if (!response.ok) {
        const error = new Error(data?.error || `HTTP ${response.status}`);
        if (/index not defined/i.test(error.message)) {
            error.message = 'The database rules are missing an index. Open the Database tab, use "Copy rules" (step 4) and publish them.';
        }
        error.denied = response.status === 401 || response.status === 403;
        throw error;
    }
    return data;
}

// True if the request is allowed, false if the rules refuse it, throws on other errors
async function shIsAllowed(request) {
    try {
        await request();
        return true;
    } catch (error) {
        if (error.denied) return false;
        throw error;
    }
}

function shCanRead(path) {
    return shIsAllowed(() => shRest(path, { query: '?shallow=true' }));
}

// Writes a small test value and removes it again
function shCanWrite(path) {
    return shIsAllowed(async () => {
        await shRest(`${path}/_check`, { method: 'PUT', body: true });
        await shRest(`${path}/_check`, { method: 'DELETE' });
    });
}

// Songs that are missing in target, or were played more often in source. Counts are never added
// together, so copying twice changes nothing.
function shSongsToCopy(source, target) {
    const songs = {};
    for (const [rawKey, song] of Object.entries(source || {})) {
        if (!song || typeof song !== 'object' || !shNumber(song.count)) continue;
        // Firebase does not allow these characters in a key, so reduce file names to the song id
        const key = /[.#$[\]/]/.test(rawKey) ? rawKey.split('/').pop().slice(0, 6) : rawKey;
        if (!key || /[.#$[\]/]/.test(key)) continue;
        const best = Math.max(shNumber(target?.[key]?.count), shNumber(songs[key]?.count));
        if (shNumber(song.count) > best) songs[key] = song;
    }
    return songs;
}

// Copies until nothing is left to copy, which also proves that everything has arrived
async function shCopySongs(readSource, targetPath, onProgress, readArchived) {
    let copied = 0;
    for (let round = 0; round < 4; round++) {
        // Songs in the archive were already added to their annSongId, copying them again would count them twice
        const archived = await readArchived?.() || {};
        const songs = Object.entries(shSongsToCopy(await readSource(), await shRest(targetPath)))
            .filter(([key]) => !archived[key]);
        if (!songs.length) return copied;
        await shPatchInChunks(targetPath, songs, onProgress);
        if (round === 0) copied = songs.length;
    }
    throw new Error('The copied songs do not match the original yet, press the button again.');
}

async function shPatchInChunks(path, entries, onProgress = () => {}) {
    for (let i = 0; i < entries.length; i += SH_COPY_CHUNK) {
        const chunk = entries.slice(i, i + SH_COPY_CHUNK);
        await shRest(path, { method: 'PATCH', body: Object.fromEntries(chunk), query: '?print=silent' });
        onProgress(Math.min(i + SH_COPY_CHUNK, entries.length), entries.length);
    }
}

const shReadKeys = async path => await shRest(path, { query: '?shallow=true' }) || {};

// For records that never change: only adds the ones that are missing
async function shCopyMissing(sourcePath, targetPath, onProgress) {
    const known = await shReadKeys(targetPath);
    if (Object.keys(await shReadKeys(sourcePath)).every(key => known[key])) return;
    const missing = Object.entries(await shRest(sourcePath) || {}).filter(([key, value]) => value && !known[key]);
    await shPatchInChunks(targetPath, missing, onProgress);
}

// Copies the whole history below another key. Returns the number of songs.
async function shCopyHistory(sourceKey, targetKey) {
    const from = node => shPath(node, sourceKey);
    const to = node => shPath(node, targetKey);
    const progress = what => (done, total) => shLog(`Copied ${done}/${total} ${what}`);

    await shCopyMissing(from('songHistoryOld'), to('songHistoryOld'));
    // Upgraded in the source after an earlier copy: these plays arrive with "songs" below
    const archived = await shReadKeys(to('songHistoryOld'));
    const outdated = Object.keys(await shReadKeys(to('songHistory'))).filter(key => archived[key]);
    await shPatchInChunks(to('songHistory'), outdated.map(key => [key, null]));

    const readArchived = () => shReadKeys(to('songHistoryOld'));
    const songs = await shCopySongs(() => shRest(from('songs')), to('songs'), progress('songs'));
    const oldSongs = await shCopySongs(() => shRest(from('songHistory')), to('songHistory'), progress('old songs'), readArchived);
    await shCopyMissing(from('plays'), to('plays'), progress('plays'));
    return songs + oldSongs;
}

// ============ SONG RECORDS ============
// Adds records of older versions to the record of a song. Every play is in exactly one of them.
function shMergeRecords(stored, oldRecords) {
    const all = [stored, ...oldRecords].filter(Boolean);
    const sum = field => all.reduce((total, record) => total + shNumber(record[field]), 0);
    return {
        count: sum('count'),
        correctCount: sum('correctCount'),
        spectatorCount: sum('spectatorCount'),
        lastPlayed: Math.max(0, ...all.map(record => shNumber(record.lastPlayed))),
        lastFive: all.flatMap(record => normalizeLastFive(record.lastFive))
            .sort((a, b) => shNumber(a.time) - shNumber(b.time))
            .slice(-5)
    };
}

function shPlayEntries(annSongId, plays) {
    return plays.filter(play => shNumber(play.time) > 0).map(({ correct, answer, speed, time, mode }) => {
        const entry = { s: annSongId, c: correct ? 1 : 0 };
        if (answer) entry.a = answer;
        if (speed) entry.v = speed;
        if (mode) entry.m = mode;
        return [`plays/${time}_${annSongId}`, entry];
    });
}

// One database update that adds plays to a song and moves its old records to the archive. The
// database applies all of it or nothing, so a play can neither get lost nor count twice.
//   added: totals to add, updated: the record afterwards, oldSongs: { video code: old record }
function shBuildUpdate({ annSongId, added, updated, file, oldSongs = {}, plays = [], increment }) {
    const update = Object.fromEntries(shPlayEntries(annSongId, plays));
    for (const field of ['count', 'correctCount', 'spectatorCount']) {
        update[`songs/${annSongId}/${field}`] = increment(added[field]);
    }
    update[`songs/${annSongId}/lastPlayed`] = updated.lastPlayed;
    update[`songs/${annSongId}/lastFive`] = updated.lastFive;
    if (file) update[`songs/${annSongId}/file`] = file;
    for (const [oldFile, record] of Object.entries(oldSongs)) {
        update[`songHistory/${oldFile}`] = null;
        update[`songHistoryOld/${oldFile}/${shNumber(record.lastPlayed)}`] = record;
        Object.assign(update, Object.fromEntries(shPlayEntries(annSongId, normalizeLastFive(record.lastFive))));
    }
    return update;
}

// ============ UPGRADE OLD HISTORY (video code -> annSongId) ============
let shUpgrading = false;
let shHasOldSongs = false;

async function shLookupRequest(path, body) {
    let response;
    try {
        response = await fetch(`${SH_LOOKUP_API}/api/${path}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(60000)
        });
    } catch {
        throw new Error('The lookup service does not answer, nothing was changed. Try again later. Old songs are also upgraded one by one when they are played again.');
    }
    const data = await response.json().catch(() => null);
    if (response.ok || response.status === 425) return data;
    throw new Error(`Lookup service: ${data?.error || `HTTP ${response.status}`}`);
}

const shWait = ms => new Promise(resolve => setTimeout(resolve, ms));

// Returns { ticket, songs: { video code: annSongId } }
async function shLookupSongs(files) {
    const { ticket, waitSeconds } = await shLookupRequest('lookup', { files });
    let readyAt = Date.now() + waitSeconds * 1000;
    for (;;) {
        while (Date.now() < readyAt) {
            const left = Math.ceil((readyAt - Date.now()) / 1000);
            $('#shDbUpgradeStatus').text(`Result in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}. You can close this window and keep playing, but do not reload the page.`);
            await shWait(1000);
        }
        const result = await shLookupRequest('lookup', { files, ticket });
        if (result?.songs) return { ticket, songs: result.songs };
        readyAt = Date.now() + (result?.waitSeconds || 5) * 1000;
    }
}

// A song that ends during the upgrade must not add the same old record a second time, so saving
// a result waits for a running upgrade and the upgrade waits for results that are being saved.
let shConverting = Promise.resolve();
const shPendingSaves = new Set();

async function shSaveSafely(save) {
    await shConverting;
    const pending = save();
    shPendingSaves.add(pending);
    try {
        return await pending;
    } finally {
        shPendingSaves.delete(pending);
    }
}

function shConvertSafely(annSongIds) {
    const conversion = shWait(0).then(() => Promise.allSettled([...shPendingSaves])).then(() => shConvertOldSongs(annSongIds));
    shConverting = conversion.catch(() => {});
    return conversion;
}

async function shConvertOldSongs(annSongIds) {
    const oldSongs = await shRest(shPath('songHistory')) || {};
    const songs = await shRest(shPath('songs')) || {};
    const known = Object.entries(oldSongs).filter(([file, record]) => record && typeof record === 'object' && annSongIds[file]);
    for (let i = 0; i < known.length; i += SH_UPGRADE_CHUNK) {
        const byId = {};
        for (const [file, record] of known.slice(i, i + SH_UPGRADE_CHUNK)) {
            (byId[annSongIds[file]] ??= {})[file] = record;
        }
        const update = {};
        for (const [id, records] of Object.entries(byId)) {
            const updated = shMergeRecords(songs[id], Object.values(records));
            Object.assign(update, shBuildUpdate({
                annSongId: Number(id),
                added: shMergeRecords(null, Object.values(records)),
                updated,
                file: songs[id]?.file || Object.keys(records)[0],
                oldSongs: records,
                increment: value => ({ '.sv': { increment: value } })
            }));
            songs[id] = { ...songs[id], ...updated };
        }
        await shRest(shBasePath(), { method: 'PATCH', body: update, query: '?print=silent' });
        shLog(`Upgraded ${Math.min(i + SH_UPGRADE_CHUNK, known.length)}/${known.length} songs`);
    }
    return { total: Object.keys(oldSongs).length, converted: known.length };
}

async function shOnUpgrade() {
    shRequireUrl();
    if (shUpgrading) return;
    const files = Object.keys(await shReadKeys(shPath('songHistory'))).filter(file => SH_FILE_PATTERN.test(file));
    if (!files.length) {
        shLog('There is nothing to upgrade.', 'success');
        return;
    }
    shUpgrading = true;
    shLog(`Looking up ${files.length} songs, this takes about 3 minutes.`);
    // Not awaited: the other buttons stay usable during the wait
    shFinishUpgrade(files).catch(error => {
        console.error('[SongHistory]', shErrorText(error));
        shLog(shErrorText(error), 'error');
    }).finally(() => {
        shUpgrading = false;
        $('#shDbUpgradeStatus').text('');
        shRefreshSetup();
    });
}

async function shFinishUpgrade(files) {
    const { ticket, songs } = await shLookupSongs(files);
    $('#shDbUpgradeStatus').text('Upgrading...');
    while (shBusy) await shWait(200);
    let result;
    let failure;
    await shRun(async () => {
        try {
            result = await shConvertSafely(songs);
        } catch (error) {
            failure = error;
        }
        await shCheckOldSongs();
    });
    if (failure) throw new Error(`${shErrorText(failure)} Songs that were already upgraded are safe, press the button again for the rest.`);
    localStorage.setItem(SH_UPGRADED_KEY, '1');
    const left = result.total - result.converted;
    shLog(`${result.converted} songs upgraded.${left ? ` ${left} could not be identified, they are upgraded when they are played again.` : ''}`, 'success');
    // Only statistics for the author, the upgrade itself is already finished
    await shLookupRequest('migrated', { username: selfName, ticket, ...result, version }).catch(error => console.warn('[SongHistory]', shErrorText(error)));
}

async function shCheckOldSongs() {
    shHasOldSongs = false;
    if (!shSavedUrl()) return;
    try {
        shHasOldSongs = !!await shRest(shPath('songHistory'), { query: '?orderBy="$key"&limitToFirst=1' });
    } catch (error) {
        console.warn('[SongHistory]', shErrorText(error));
    }
}

// ============ HISTORY TAB ============
let shHistorySong = null;   // annSongId, or null for all songs
let shHistoryRows = [];     // [key, play], newest first
let shHistoryTotals = null; // record of the shown song

// The song names come from the library of the game itself. Loads it once per page.
let shLibraryPromise = null;
function shLoadLibrary() {
    if (Object.keys(libraryCacheHandler.animeCache).length) return Promise.resolve();
    return shLibraryPromise ??= new Promise(resolve => {
        libraryCacheHandler.getCache(() => resolve());
        setTimeout(() => {
            shLibraryPromise = null;
            resolve();
        }, 30000);
    });
}

function shSongInfo(annSongId) {
    try {
        const entry = libraryCacheHandler.getCachedAnnSongEntry(annSongId);
        if (!entry) return null;
        const type = ['', 'OP', 'ED', 'IN'][entry.type] || '';
        return {
            name: entry.songEntry.name,
            artist: entry.songEntry.artist?.name || '',
            anime: `${libraryCacheHandler.getCachedAnime(entry.annId).mainName} ${type}${entry.number || ''}`.trim()
        };
    } catch {
        return null; // the library of the game changed, show the id instead
    }
}

async function shLoadHistory(more = false) {
    shRequireUrl();
    if (!more) shHistoryRows = [];
    let query;
    if (shHistorySong === null) {
        const oldest = shHistoryRows.at(-1)?.[0];
        query = `?orderBy="$key"&limitToLast=${SH_PAGE_SIZE + 1 + (oldest ? 1 : 0)}${oldest ? `&endAt="${oldest}"` : ''}`;
    } else {
        query = `?orderBy="s"&equalTo=${shHistorySong}&limitToLast=${shHistoryRows.length + SH_PAGE_SIZE + 1}`;
    }
    $('#shHistoryStatus').text('Loading...');
    try {
        const [plays, record] = await Promise.all([
            shRest(shPath('plays'), { query }),
            shHistorySong === null ? null : shRest(shPath(`songs/${shHistorySong}`)),
            shLoadLibrary()
        ]);
        shHistoryTotals = shMergeRecords(record, []);
        const shown = new Set(shHistoryRows.map(([key]) => key));
        const rows = Object.entries(plays || {}).filter(([key, play]) => play && !shown.has(key)).sort((a, b) => (a[0] < b[0] ? 1 : -1));
        shHistoryRows.push(...rows.slice(0, SH_PAGE_SIZE));
        shRenderHistory(rows.length > SH_PAGE_SIZE);
    } catch (error) {
        $('#shHistoryStatus').text(shErrorText(error));
        throw error;
    }
}

// Can be more than the listed plays, versions before 2.7 only kept the last five
function shTotalsText({ count, correctCount, spectatorCount, lastPlayed }) {
    const playedCount = count - spectatorCount;
    const parts = [`Played ${count} time${count === 1 ? '' : 's'} (${spectatorCount} in spec)`];
    if (playedCount > 0) parts.push(`Answer rate ${correctCount}/${playedCount} (${(correctCount / playedCount * 100).toFixed(2)}%)`);
    parts.push(`Last played ${formatDate(lastPlayed)}`);
    return parts.join(' | ');
}

function shEmptyHistoryText() {
    if (shHistorySong === null) return 'No plays saved yet. Every song you play from now on is listed here.';
    const text = shHistoryTotals.count ? 'None of your answers to this song are saved.' : 'No plays of this song yet.';
    return shHasOldSongs ? `${text} Your old history is not upgraded yet, see step 6 in the Database tab.` : text;
}

function shRenderHistory(hasMore) {
    const song = shHistorySong !== null && shSongInfo(shHistorySong);
    $('#shHistoryTitle').text(shHistorySong === null ? 'All songs' : song ? `${song.name} - ${song.artist} (${song.anime})` : `Song #${shHistorySong}`);
    $('#shHistoryAllBtn').toggle(shHistorySong !== null);
    $('#shHistoryMoreBtn').toggle(hasMore);
    const showTotals = shHistorySong !== null && shHistoryTotals.count > 0;
    $('#shHistoryTotals').text(showTotals ? shTotalsText(shHistoryTotals) : '');
    $('#shHistoryStatus').text(shHistoryRows.length ? '' : shEmptyHistoryText());
    $('#shHistoryTable').toggle(shHistoryRows.length > 0);
    $('#shHistoryTable tbody').empty().append(shHistoryRows.map(([key, play]) => {
        const $song = $('<td>');
        if (shHistorySong === null) {
            const info = shSongInfo(play.s);
            $('<a href="#">').text(info?.name || `#${play.s}`).attr('title', 'Show all plays of this song')
                .on('click', event => {
                    event.preventDefault();
                    shShowHistory(play.s);
                }).appendTo($song);
            if (info) $('<div class="shDbHint">').text(`${info.artist} - ${info.anime}`).appendTo($song);
        }
        return $('<tr>').append(
            $('<td>').text(formatDate(parseInt(key))),
            $song.toggle(shHistorySong === null),
            $('<td>').addClass(play.c ? 'lastfive-correct' : 'lastfive-incorrect').text(play.a || 'N/A'),
            $('<td>').text(play.v || '-'),
            $('<td>').text(play.m || '')
        );
    }));
    $('#shHistorySongHead').toggle(shHistorySong === null);
}

function shSelectTab(pane) {
    $('#shDbModal .shDbTab, #shDbModal .tab-pane').removeClass('active');
    $(`#shDbModal .shDbTab[data-pane="${pane}"], #${pane}`).addClass('active');
}

// annSongId, or null for all songs
async function shShowHistory(annSongId) {
    shHistorySong = annSongId;
    shSelectTab('shDbPaneHistory');
    $('#shDbModal').modal('show');
    while (shBusy) await shWait(100);
    return shRun(() => shLoadHistory());
}

// Puts a history button in front of the "+" of a song row
function shAddHistoryButton($row, plusSelector, annSongId) {
    try {
        // The game can set up the same row again, or a copy of its HTML without the click handler
        $row.find('.shHistoryBtn').remove();
        if (!shSavedUrl() || !Number.isInteger(annSongId)) return;
        $('<div class="shHistoryBtn" title="Show my history of this song"><i class="fa fa-history" aria-hidden="true"></i></div>')
            .on('click dblclick', event => {
                event.stopPropagation(); // the row itself reacts to clicks
                if (event.type === 'click') shShowHistory(annSongId);
            })
            .insertBefore($row.find(plusSelector));
    } catch (error) {
        console.warn('[SongHistory] Could not add a history button:', shErrorText(error));
    }
}

function shAddHistoryButtons() {
    // Library. New Songs, Recent Wrong and the quiz creator extend this class and get the button as well.
    if (typeof LibrarySongEntry === 'function') {
        const originalSetup = LibrarySongEntry.prototype.setup;
        LibrarySongEntry.prototype.setup = function (...args) {
            const result = originalSetup.apply(this, args);
            shAddHistoryButton(this.$body, '.elSongEntryAddCustomListButton', this.annSongEntry?.annSongId);
            return result;
        };
    }
    // Song History window of the game: current game, last game and past games all add their rows here
    if (typeof SongHistoryTable === 'function') {
        const originalAddRow = SongHistoryTable.prototype.addRow;
        SongHistoryTable.prototype.addRow = function (row, ...args) {
            const result = originalAddRow.call(this, row, ...args);
            shAddHistoryButton(row.$body, '.shAddCustomListButton', row.songInfo?.annSongId);
            return result;
        };
    }
}

// ============ SETUP WINDOW (gear menu -> Song History Database) ============
let shBusy = false;

function shLog(message, type = '') {
    const line = document.createElement('div');
    line.className = type && `shDbLog-${type}`;
    line.textContent = `[${new Date().toLocaleTimeString()}] ${message}`;
    $('#shDbLog').append(line).scrollTop(1e6);
}

// Runs one button action at a time and shows its error in the log
async function shRun(action) {
    if (shBusy) return;
    shBusy = true;
    $('#shDbModal .btn').prop('disabled', true);
    try {
        await action();
    } catch (error) {
        console.error('[SongHistory]', shErrorText(error));
        shLog(shErrorText(error), 'error');
    } finally {
        shBusy = false;
        $('#shDbModal .btn').prop('disabled', false);
        shRefreshSetup();
    }
}

// The steps of the setup window that the user still has to do, in order
function shOpenSteps() {
    const hasKey = !!localStorage.getItem(SH_SECRET_KEY);
    const secured = hasKey && !!localStorage.getItem(SH_SECURED_KEY);
    return [
        [1, !shSavedUrl(), 'Paste the URL of your database and press "Save".'],
        [2, !hasKey && !localStorage.getItem(SH_PENDING_SECRET_KEY), 'Press "Generate", then "Copy", and keep the key somewhere safe. On another device, paste the key you already have.'],
        [3, !hasKey, 'Press "Copy history & use key" and wait until it is done.'],
        [4, !secured, 'Press "Copy rules" and "Open Firebase Console". In your project open Realtime Database, then the Rules tab, replace everything with the copied rules and press Publish.'],
        [5, !secured, 'Come back and press "Check security". It has to say that the database is private.'],
        [6, shHasOldSongs && !localStorage.getItem(SH_UPGRADED_KEY), 'Press "Upgrade old history" and wait about 3 minutes. You can keep playing, but do not reload the page.']
    ].filter(([, open]) => open).map(([number, , text]) => ({ number, text }));
}

function shRefreshSetup() {
    const url = shSavedUrl();
    const secured = localStorage.getItem(SH_SECRET_KEY) && localStorage.getItem(SH_SECURED_KEY);
    const [step] = shOpenSteps();
    $('#shDbStatus').text(step ? `Next: step ${step.number}. ${step.text}` : 'All set: only your key can read the history, and every play is saved.')
        .toggleClass('shDbLog-success', !step).toggleClass('shDbLog-warn', !!step);
    $('#shDbMenuWarning').toggle(!!localStorage.getItem(SH_URL_KEY) && !secured);
    $('#shDbImportRow').toggle(!!url && !!localStorage.getItem('songHistory'));
    $('#shDbUpgradeRow').toggle(!!url && (shHasOldSongs || shUpgrading));
    $('#shDbUpgradeBtn').prop('disabled', shUpgrading);
    const needsReload = !!url && url !== shConnectedUrl;
    $('#shDbReloadRow').toggle(needsReload);
}

function shRequireUrl() {
    const url = shSavedUrl();
    if (!url) throw new Error('Save the database URL first (step 1).');
    if (shNormalizeUrl($('#shDbUrl').val()) !== url) throw new Error('The URL was changed but not saved, press Save (step 1).');
}

function shRequireKey() {
    const key = $('#shDbKey').val().trim();
    if (!SH_SECRET_PATTERN.test(key)) {
        throw new Error('Generate a key or paste the key of your other device first (step 2). It needs at least 20 letters or numbers.');
    }
    return key;
}

// Where the songs are now: the key that is being replaced, or null for the old public place
function shSourceKey(key) {
    const activeKey = localStorage.getItem(SH_SECRET_KEY);
    return activeKey === key ? null : activeKey;
}

async function shCopyText(text, description) {
    try {
        await navigator.clipboard.writeText(text);
        $('#shDbManualCopy').hide();
        shLog(`${description} copied.`, 'success');
    } catch {
        $('#shDbManualCopy').val(text).show().trigger('select');
        shLog(`The browser blocked copying, copy the ${description.toLowerCase()} from the box above.`, 'warn');
    }
}

async function shOnSaveUrl() {
    const url = shNormalizeUrl($('#shDbUrl').val());
    if (!url) {
        throw new Error('This is not a Realtime Database URL. It looks like https://xxxx-default-rtdb.firebaseio.com or https://xxxx.region.firebasedatabase.app');
    }
    const previousUrl = localStorage.getItem(SH_URL_KEY);
    localStorage.setItem(SH_URL_KEY, url);
    try {
        await shCanRead(''); // allowed or refused, both prove that the database exists
    } catch (error) {
        if (previousUrl === null) localStorage.removeItem(SH_URL_KEY);
        else localStorage.setItem(SH_URL_KEY, previousUrl);
        throw new Error(`URL not saved. ${shErrorText(error)}`);
    }
    $('#shDbUrl').val(url);
    if (shNormalizeUrl(previousUrl) !== url) {
        // The key is not proven to work for another database, step 3 has to accept it again
        const activeKey = localStorage.getItem(SH_SECRET_KEY);
        if (activeKey) localStorage.setItem(SH_PENDING_SECRET_KEY, activeKey);
        localStorage.removeItem(SH_SECRET_KEY);
        localStorage.removeItem(SH_SECURED_KEY);
        localStorage.removeItem(SH_UPGRADED_KEY);
        await shCheckOldSongs();
    }
    shLog('Database URL saved.', 'success');
}

function shOnGenerateKey() {
    if ($('#shDbKey').val().trim()) {
        throw new Error('There is already a key. Clear the field first if you really want a new one.');
    }
    const key = shGenerateKey();
    $('#shDbKey').val(key);
    localStorage.setItem(SH_PENDING_SECRET_KEY, key);
    shLog('Key generated. Copy it and keep it somewhere safe, then continue with step 3.', 'success');
}

async function shActivateKey(key) {
    if (!await shCanWrite(`private/${key}`)) {
        throw new Error('This key can read but not write. Publish the rules from step 4, then press step 3 again.');
    }
    localStorage.setItem(SH_SECRET_KEY, key);
    localStorage.removeItem(SH_PENDING_SECRET_KEY);
    localStorage.removeItem(SH_SECURED_KEY);
    if (shSavedUrl() === shConnectedUrl) shConnectedKey = key;
    $('#shDbLockedRow').hide();
    shLog('The key is now in use on this device.', 'success');
    await shCheckSecurity(key);
}

async function shOnUseKey(withoutCopy = false) {
    shRequireUrl();
    const key = shRequireKey();
    const sourceKey = shSourceKey(key);
    if (!await shCanRead(shBasePath(key))) {
        $('#shDbLockedRow').show();
        $('#shDbStartEmptyBtn').hide();
        throw new Error('The database refuses this key. New database: publish the rules from step 4, then press step 3 again. If it already holds your history: publish the temporary rules instead.');
    }
    const stored = await shReadKeys(shBasePath(key));
    if (!withoutCopy) {
        const readable = await Promise.all(SH_NODES.map(node => shCanRead(shPath(node, sourceKey))));
        if (readable.every(Boolean)) {
            shLog('Copying the history...');
            const copied = await shCopyHistory(sourceKey, key);
            shLog(copied ? `${copied} songs copied and checked. The old copy was not deleted.` : 'Nothing to copy, everything is already there.', 'success');
        } else if (SH_NODES.some(node => node in stored)) {
            shLog('Found your history under this key.', 'success');
        } else {
            $('#shDbLockedRow, #shDbStartEmptyBtn').show();
            throw new Error('Nothing is saved under this key and the old history is locked. If you have an old history: publish the temporary rules, press step 3 again, then publish the rules from step 4. New database: press "Start with an empty history".');
        }
    }
    await shActivateKey(key);
    await shCheckOldSongs();
}

async function shCheckSecurity(key) {
    const keyWorks = await shCanRead(`private/${key}`) && await shCanWrite(`private/${key}`);
    const open = (await Promise.all([...SH_NODES, 'private'].map(async path => [
        await shCanRead(path) && 'read',
        await shCanWrite(path) && 'change'
    ]))).flat().filter(Boolean).sort().reverse();
    localStorage.removeItem(SH_SECURED_KEY);
    if (!keyWorks) {
        shLog('The database refuses this key. Publish the rules from step 4 with this key.', 'error');
    } else if (open.length) {
        shLog(`Not private yet: strangers can ${[...new Set(open)].join(' and ')} data. Publish the rules from step 4, then press step 5.`, 'warn');
    } else if (localStorage.getItem(SH_SECRET_KEY) !== key) {
        shLog('The database is private and the key works. Press step 3 to use the key on this device.', 'warn');
    } else {
        localStorage.setItem(SH_SECURED_KEY, '1');
        shLog('The database is private: only your key can read and change the history.', 'success');
    }
}

async function shOnImportLocal() {
    shRequireUrl();
    let songs;
    try {
        songs = JSON.parse(localStorage.getItem('songHistory'));
    } catch {
        throw new Error('The old songHistory in localStorage cannot be read.');
    }
    const copied = await shCopySongs(async () => songs, shPath('songHistory'),
        (done, total) => shLog(`Imported ${done}/${total} songs`), () => shReadKeys(shPath('songHistoryOld')));
    if (copied) localStorage.removeItem(SH_UPGRADED_KEY);
    await shCheckOldSongs();
    shLog(copied ? `${copied} songs imported from the old version. Press "Upgrade old history" (step 6) next.` : 'Nothing to import, everything is already in the database.', 'success');
}

function shBuildMenuEntry() {
    const $list = $('#optionsContainer > ul');
    if (!$list.length || $('#shDbOption').length) return;
    $list.prepend('<li id="shDbOption" class="clickAble">Song History Database <span id="shDbMenuWarning" title="The database is not private yet">&#9888;</span></li>');
    $('#shDbOption').on('click', () => $('#shDbModal').modal('show'));
}

function shBuildModal() {
    if ($('#shDbModal').length) return;
    const displayOption = (key, label) => `
        <div class="shDbRow">
            <label class="shDbLabel" for="sh_${key}">${label}</label>
            <div class="customCheckbox"><input type="checkbox" id="sh_${key}"><label for="sh_${key}"><i class="fa fa-check"></i></label></div>
        </div>`;
    $('#gameContainer').append(`
        <div class="modal fade tab-modal" id="shDbModal" tabindex="-1" role="dialog">
            <div class="modal-dialog" role="document" style="width: 760px; max-width: 96vw">
                <div class="modal-content">
                    <div class="modal-header" style="padding: 3px 0 0 0">
                        <button type="button" class="close" data-dismiss="modal" aria-label="Close"><span aria-hidden="true">&times;</span></button>
                        <ul class="nav nav-tabs" style="margin-bottom: 0">
                            <li class="active shDbTab clickAble" data-pane="shDbPaneDatabase"><a href="#">Database</a></li>
                            <li class="shDbTab clickAble" data-pane="shDbPaneHistory"><a href="#">History</a></li>
                            <li class="shDbTab clickAble" data-pane="shDbPaneDisplay"><a href="#">Display</a></li>
                        </ul>
                    </div>
                    <div class="modal-body" style="overflow-y: auto; max-height: calc(100vh - 150px)">
                        <div class="tab-content">
                            <div class="tab-pane active" id="shDbPaneDatabase">
                                <p id="shDbStatus"></p>
                                <div class="shDbStep">
                                    <b>1. Database URL</b>
                                    <div class="shDbRow">
                                        <input type="text" id="shDbUrl" placeholder="https://xxxx-default-rtdb.firebaseio.com" autocomplete="off" spellcheck="false">
                                        <button id="shDbSaveUrlBtn" class="btn btn-primary">Save</button>
                                    </div>
                                    <details>
                                        <summary>I do not have a database yet</summary>
                                        <ol>
                                            <li>Open the <a href="https://console.firebase.google.com/" target="_blank" rel="noopener">Firebase Console</a> and create a project. Gemini and Google Analytics are not needed.</li>
                                            <li>In the menu on the left, open Realtime Database and press Create Database.</li>
                                            <li>Choose a location, then "Start in test mode".</li>
                                            <li>Copy the URL above the data and paste it here.</li>
                                        </ol>
                                    </details>
                                </div>
                                <div class="shDbStep">
                                    <b>2. Secret key</b>
                                    <div class="shDbRow">
                                        <input type="password" id="shDbKey" placeholder="Generate a key, or paste the one from your other device" autocomplete="new-password" spellcheck="false">
                                        <button id="shDbGenerateBtn" class="btn btn-primary">Generate</button>
                                        <button id="shDbShowKeyBtn" class="btn btn-default">Show</button>
                                        <button id="shDbCopyKeyBtn" class="btn btn-default">Copy</button>
                                    </div>
                                    <div class="shDbHint">Works like a password, do not share it. Every device needs the same URL and the same key.</div>
                                </div>
                                <div class="shDbStep">
                                    <b>3. Move the history to the key</b>
                                    <div class="shDbRow"><button id="shDbUseKeyBtn" class="btn btn-success">Copy history &amp; use key</button></div>
                                    <div class="shDbHint">Nothing is deleted, and pressing it again is safe.</div>
                                    <div class="shDbRow" id="shDbLockedRow" style="display: none">
                                        <button id="shDbTempRulesBtn" class="btn btn-warning">Copy temporary rules</button>
                                        <button id="shDbStartEmptyBtn" class="btn btn-default">Start with an empty history</button>
                                    </div>
                                </div>
                                <div class="shDbStep">
                                    <b>4. Lock the database</b>
                                    <div class="shDbRow">
                                        <button id="shDbCopyRulesBtn" class="btn btn-primary">Copy rules</button>
                                        <a href="https://console.firebase.google.com/" target="_blank" rel="noopener">Open Firebase Console</a>
                                    </div>
                                    <div class="shDbHint">In your project, open Realtime Database, then the Rules tab. Replace everything with the copied rules and press Publish. Devices without the key stop working after this.</div>
                                    <textarea id="shDbManualCopy" readonly rows="8" style="display: none"></textarea>
                                </div>
                                <div class="shDbStep">
                                    <b>5. Check</b>
                                    <div class="shDbRow"><button id="shDbCheckBtn" class="btn btn-info">Check security</button></div>
                                </div>
                                <div class="shDbStep" id="shDbUpgradeRow">
                                    <b>6. Upgrade old history</b>
                                    <div class="shDbRow">
                                        <button id="shDbUpgradeBtn" class="btn btn-success">Upgrade old history</button>
                                        <span id="shDbUpgradeStatus" class="shDbHint"></span>
                                    </div>
                                    <div class="shDbHint">
                                        Older versions saved songs by video file, which breaks when the video is replaced. This changes them to song ids.
                                        The video codes of your songs are sent to ${new URL(SH_LOOKUP_API).host} to look up the ids, and your username with the number of songs when it is done.
                                        Your database URL, key and answers are not sent. Without this button, a song is upgraded when it is played again.
                                    </div>
                                </div>
                                <div class="shDbStep" id="shDbImportRow">
                                    <b>Old version without Firebase</b>
                                    <div class="shDbRow"><button id="shDbImportBtn" class="btn btn-default">Import from old localStorage version</button></div>
                                    <div class="shDbHint">If a song exists in both, the one with more plays is kept.</div>
                                </div>
                                <div class="shDbStep" id="shDbReloadRow">
                                    <button id="shDbReloadBtn" class="btn btn-warning">Reload page to connect</button>
                                    <span class="shDbHint">The new URL is used after a reload.</span>
                                </div>
                                <div id="shDbLog"></div>
                            </div>
                            <div class="tab-pane" id="shDbPaneHistory">
                                <div class="shDbRow">
                                    <b id="shHistoryTitle" style="flex: 1">All songs</b>
                                    <button id="shHistoryAllBtn" class="btn btn-default">All songs</button>
                                    <button id="shHistoryRefreshBtn" class="btn btn-default">Refresh</button>
                                </div>
                                <div id="shHistoryTotals"></div>
                                <div id="shHistoryStatus"></div>
                                <table id="shHistoryTable" class="table">
                                    <thead><tr><th style="width: 20%">Time</th><th id="shHistorySongHead">Song</th><th>Answer</th><th style="width: 10%">Speed</th><th style="width: 17%">Mode</th></tr></thead>
                                    <tbody></tbody>
                                </table>
                                <button id="shHistoryMoreBtn" class="btn btn-default">Show more</button>
                            </div>
                            <div class="tab-pane" id="shDbPaneDisplay">
                                <p>Lines shown in the song info box. Changes apply from the next song.</p>
                                ${displayOption('showPlayedCount', 'Played')}
                                ${displayOption('showAnswerRate', 'Answer rate')}
                                ${displayOption('showLastPlayed', 'Last played')}
                                ${displayOption('showLastAns', 'Last answer')}
                                <div class="shDbRow">
                                    <label class="shDbLabel" for="sh_lastAnsStyle">Long answers</label>
                                    <select id="sh_lastAnsStyle">
                                        <option value="beginning">Beginning (Something very ...)</option>
                                        <option value="smart">Beginning + End (Something ... long)</option>
                                    </select>
                                </div>
                                ${displayOption('showLastFive', 'Last five')}
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    `);

    $('#shDbUrl').val(localStorage.getItem(SH_URL_KEY) || '');
    $('#shDbKey').val(localStorage.getItem(SH_PENDING_SECRET_KEY) || localStorage.getItem(SH_SECRET_KEY) || '');

    const onClick = (id, action) => $(id).on('click', () => shRun(action));
    onClick('#shDbSaveUrlBtn', shOnSaveUrl);
    onClick('#shDbGenerateBtn', shOnGenerateKey);
    onClick('#shDbCopyKeyBtn', () => shCopyText(shRequireKey(), 'Key'));
    onClick('#shDbUseKeyBtn', () => shOnUseKey());
    onClick('#shDbStartEmptyBtn', () => shOnUseKey(true));
    onClick('#shDbCopyRulesBtn', () => shCopyText(shBuildRules(shRequireKey()), 'Rules'));
    onClick('#shDbTempRulesBtn', () => {
        const key = shRequireKey();
        return shCopyText(shBuildRules(key, SH_NODES.map(node => shPath(node, shSourceKey(key)))), 'Temporary rules');
    });
    onClick('#shDbCheckBtn', () => {
        shRequireUrl();
        return shCheckSecurity(shRequireKey());
    });
    onClick('#shDbImportBtn', shOnImportLocal);
    onClick('#shDbUpgradeBtn', shOnUpgrade);
    onClick('#shHistoryRefreshBtn', () => shLoadHistory());
    onClick('#shHistoryMoreBtn', () => shLoadHistory(true));
    $('#shHistoryAllBtn').on('click', () => shShowHistory(null));
    $('#shDbReloadBtn').on('click', () => location.reload());
    $('#shDbShowKeyBtn').on('click', function () {
        const hidden = $('#shDbKey').attr('type') === 'password';
        $('#shDbKey').attr('type', hidden ? 'text' : 'password');
        $(this).text(hidden ? 'Hide' : 'Show');
    });
    // Keep a pasted key when the page is reloaded before step 3
    $('#shDbKey').on('change', function () {
        const key = this.value.trim();
        if (key && key !== localStorage.getItem(SH_SECRET_KEY)) localStorage.setItem(SH_PENDING_SECRET_KEY, key);
        else localStorage.removeItem(SH_PENDING_SECRET_KEY);
    });
    $('#shDbModal .shDbTab').on('click', function (event) {
        event.preventDefault();
        if ($(this).data('pane') === 'shDbPaneHistory') shShowHistory(null);
        else shSelectTab($(this).data('pane'));
    });
    $('#shDbModal').on('show.bs.modal', () => {
        shCheckOldSongs().then(shRefreshSetup);
    });

    const settings = shLoadSettings();
    for (const key of ['showPlayedCount', 'showAnswerRate', 'showLastPlayed', 'showLastAns', 'showLastFive']) {
        $(`#sh_${key}`).prop('checked', settings[key]).on('change', () => shToggleSetting(key));
    }
    $('#sh_lastAnsStyle').val(settings.lastAnsStyle).on('change', function () { shSetLastAnsStyle(this.value); });
}

// Shows existing users once what they have to do, but never in the middle of a game
function shShowSetupNotice() {
    const steps = shOpenSteps();
    if (!shSavedUrl() || !steps.length || localStorage.getItem(SH_NOTICE_KEY)) return;
    if (quiz.inQuiz || window.lobby?.inLobby) return;
    localStorage.setItem(SH_NOTICE_KEY, '1');
    messageDisplayer.displayOptionHtml(
        'Song History update',
        `<div style="text-align: left">
            <p>Song History now saves <b>every play</b>, not only the last five, and can lock your database with a secret key. Until then, anyone who knows the database URL may be able to read or change your history.</p>
            <p><b>What to do (about 5 minutes):</b></p>
            <ul style="list-style: none; padding: 0">${steps.map(({ number, text }) => `<li style="margin-bottom: 6px"><b>Step ${number}.</b> ${shEscape(text)}</li>`).join('')}</ul>
            <p>Nothing is deleted. The window shows which step is next, you can open it again with the gear menu -> Song History Database.</p>
        </div>`,
        'Set up now',
        'Later',
        () => $('#shDbModal').modal('show')
    );
}

const FIREBASE_DATABASE_URL = localStorage.getItem(SH_URL_KEY);
const shConnectedUrl = shNormalizeUrl(FIREBASE_DATABASE_URL);
// The game keeps using the database it was loaded with, so its key only changes together with it
let shConnectedKey = localStorage.getItem(SH_SECRET_KEY);

if (window.quiz) {
    shAddHistoryButtons();
    const loadInterval = setInterval(() => {
        if (!$('#loadingScreen').hasClass('hidden')) return;
        clearInterval(loadInterval);
        shBuildMenuEntry();
        shBuildModal();
        shRefreshSetup();
        shCheckOldSongs().then(() => {
            shRefreshSetup();
            shShowSetupNotice();
        });
    }, 500);
}

if (!FIREBASE_DATABASE_URL) {
    console.warn('[SongHistory] No database yet. Open the gear menu -> Song History Database.');
} else {
    firebase.initializeApp({ databaseURL: FIREBASE_DATABASE_URL });
    const database = firebase.database();
    console.log('[SongHistory] Firebase connected:', FIREBASE_DATABASE_URL);

    if (window.quiz) {
        setup(database);
    }
}

// Everything read back from the database goes through this before it is put into HTML
function shEscape(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

// Answer time scripts append " (1234ms)" to the answer box, and old records still contain it
function shCleanAnswer(answer) {
    return typeof answer === 'string' ? answer.replace(/\s*\(\d+ms\)$/, '') : null;
}

function shNumber(value) {
    return Number(value) || 0;
}

// The codes under which older versions saved this song: the first 6 characters of a .webm file name
function shGetFiles(videoTargetMap) {
    const files = videoTargetMap?.catbox;
    return [...new Set([files?.[720], files?.[480]]
        .filter(file => typeof file === 'string' && file.endsWith('.webm'))
        .map(file => file.split('/').pop().slice(0, 6)))];
}

function formatDate(timestamp) {
    if (!timestamp) return 'N/A';
    const date = new Date(timestamp);
    const day = String(date.getDate()).padStart(2, '0');
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const year = date.getFullYear();
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    const seconds = String(date.getSeconds()).padStart(2, '0');
    return `${day}/${month}/${year} ${hours}:${minutes}:${seconds}`;
}

function normalizeLastFive(rawLastFive) {
    if (!Array.isArray(rawLastFive)) return [];
    return rawLastFive.map(entry => {
        if (entry && typeof entry === 'object' && 'correct' in entry) {
            return { ...entry, answer: shCleanAnswer(entry.answer) };
        }
        if (typeof entry === 'boolean' || typeof entry === 'number') {
            return {
                correct: entry ? 1 : 0,
                answer: 'N/A',
                speed: '-',
                time: 0,
                mode: 'N/A'
            };
        }
        return {
            correct: 0,
            answer: 'N/A',
            speed: '-',
            time: 0,
            mode: 'N/A'
        };
    });
}

function getCurrentAns(players) {
    const found = players.find(p => quiz.players[p.gamePlayerId]?._name === selfName);
    if (!found) return { answer: null, speed: null };
    const player = quiz.players[found.gamePlayerId];
    return {
        // The real answer, not the text on screen
        answer: shCleanAnswer(player.answer) || '...',
        speed: player.avatarSlot.$answerTime.text()
    };
}

function setup(database) {
    function timeAgo(time) {
        if (time === 0) {
            return 'never';
        }
        switch (typeof time) {
            case 'number':
                break;
            case 'string':
                time = +new Date(time);
                break;
            case 'object':
                if (time.constructor === Date) time = time.getTime();
                break;
            default:
                time = +new Date();
        }
        const time_formats = [
            [60, 'seconds', 1], // 60
            [120, '1 minute ago', '1 minute from now'], // 60*2
            [3600, 'minutes', 60], // 60*60, 60
            [7200, '1 hour ago', '1 hour from now'], // 60*60*2
            [86400, 'hours', 3600], // 60*60*24, 60*60
            [172800, 'Yesterday', 'Tomorrow'], // 60*60*24*2
            [604800, 'days', 86400], // 60*60*24*7, 60*60*24
            [1209600, 'Last week', 'Next week'], // 60*60*24*7*4*2
            [2419200, 'weeks', 604800], // 60*60*24*7*4, 60*60*24*7
            [4838400, 'Last month', 'Next month'], // 60*60*24*7*4*2
            [29030400, 'months', 2419200], // 60*60*24*7*4*12, 60*60*24*7*4
            [58060800, 'Last year', 'Next year'], // 60*60*24*7*4*12*2
            [2903040000, 'years', 29030400], // 60*60*24*7*4*12*100, 60*60*24*7*4*12
            [5806080000, 'Last century', 'Next century'], // 60*60*24*7*4*12*100*2
            [58060800000, 'centuries', 2903040000] // 60*60*24*7*4*12*100*20, 60*60*24*7*4*12*100
        ];
        let seconds = (+new Date() - time) / 1000,
            token = 'ago',
            list_choice = 1;

        if (seconds === 0) {
            return 'Just now';
        }
        if (seconds < 0) {
            seconds = Math.abs(seconds);
            token = 'from now';
            list_choice = 2;
        }
        let i = 0, format;
        while (format = time_formats[i++]) {
            if (seconds < format[0]) {
                if (typeof format[2] == 'string') {
                    return format[list_choice];
                } else {
                    return Math.floor(seconds / format[2]) + ' ' + format[1] + ' ' + token;
                }
            }
        }
        return time;
    }

    function renderLastFive(lastFive = []) {
        const normalized = normalizeLastFive(lastFive);

        // Build popover content with colored text
        let popoverContent = '';
        if (normalized.length > 0) {
            for (let i = 0; i < normalized.length; i++) {
                const entry = normalized[i];
                const colorClass = entry.correct ? 'lastfive-correct' : 'lastfive-incorrect';
                popoverContent += `<div><span class="${colorClass}">${shEscape(entry.answer || 'N/A')}</span> | ${shEscape(entry.speed || '-')} | ${shEscape(formatDate(entry.time))} | ${shEscape(entry.mode || 'N/A')}</div>`;
            }
        } else {
            popoverContent = '<div>No data</div>';
        }

        // Build boxes
        let boxesHtml = '';
        for (let i = 0; i < 5; i++) {
            const entry = normalized[i];
            if (entry) {
                const color = entry.correct ? '#4CAF50' : '#f44336';
                boxesHtml += `<span class="lastfive-box" style="background:${color};"></span>`;
            } else {
                boxesHtml += `<span class="lastfive-box" style="background:#9E9E9E;"></span>`;
            }
        }

        return { html: `Last five: <span class="lastfive-container">${boxesHtml}</span>`, popoverContent };
    }

    function initPopover() {
        $('.lastfive-container').popover('hide');
        $('.lastfive-container').popover('destroy');
        $('.lastfive-popover').remove(); // only ours, other popovers belong to the game

        $('.lastfive-container').popover({
            content: function() {
                return $(this).data('popover-content');
            },
            html: true,
            placement: 'top',
            trigger: 'hover',
            container: 'body',
            template: '<div class="popover lastfive-popover" role="tooltip"><div class="arrow"></div><div class="popover-content"></div></div>'
        });
    }

    function roomNameText() {
        if (!quiz.inQuiz) return "";
        if (quiz.gameMode === "Ranked") {
            const type = hostModal.$roomName.val();
            return type;
        }
        return quiz.gameMode;
    }

    let boxDiv = document.querySelector('div.qpSideContainer > div.row').parentElement;
    boxDiv.insertBefore(infoDiv, boxDiv.children[4]);

    // The record of a song after the current result
    function addResult(stored, { isCorrect, isSpectator, answer, speed, time, mode }) {
        const lastFive = [...stored.lastFive];
        if (!isSpectator) {
            lastFive.push({ correct: isCorrect ? 1 : 0, answer, speed, time, mode });
        }
        return {
            count: stored.count + 1,
            correctCount: stored.correctCount + (isCorrect ? 1 : 0),
            spectatorCount: stored.spectatorCount + (isSpectator ? 1 : 0),
            lastPlayed: time,
            lastFive: lastFive.slice(-5)
        };
    }

    async function readRecord(node) {
        return (await database.ref(shPath(node, shConnectedKey)).once('value')).val();
    }

    // Saves a result and returns the record of the song before and after it
    async function saveResult(annSongId, files, result) {
        const [stored, ...oldRecords] = await Promise.all([
            readRecord(`songs/${annSongId}`),
            ...files.map(file => readRecord(`songHistory/${file}`))
        ]);
        const oldSongs = Object.fromEntries(files.map((file, i) => [file, oldRecords[i]]).filter(([, record]) => record && typeof record === 'object'));
        const previous = shMergeRecords(stored, Object.values(oldSongs));
        const updated = addResult(previous, result);
        const added = addResult(shMergeRecords(null, Object.values(oldSongs)), result);
        await database.ref(shBasePath(shConnectedKey) || '/').update(shBuildUpdate({
            annSongId,
            added,
            updated,
            file: files[0],
            oldSongs,
            plays: result.isSpectator ? [] : updated.lastFive.slice(-1),
            increment: value => firebase.database.ServerValue.increment(value)
        }));
        return { previous, updated };
    }

    // previous: the record before this song was added, updated: the record after
    function renderInfo(annSongId, previous, updated) {
        const { count, correctCount, spectatorCount, lastFive } = updated;
        const playedCount = count - spectatorCount;
        const disp = shLoadSettings();
        const lines = [];

        if (disp.showPlayedCount) {
            lines.push(`Played <b>${count} time${count > 1 ? 's' : ''} (${spectatorCount} in spec)</b>`);
        }
        if (disp.showAnswerRate && playedCount > 0) {
            lines.push(`Answer rate: <b>${correctCount}/${playedCount}</b> (${(correctCount / playedCount * 100).toFixed(2)}%)`);
        }
        if (disp.showLastPlayed) {
            lines.push(`Last played: <b>${shEscape(timeAgo(previous?.lastPlayed || 0))}</b>`);
        }
        if (disp.showLastAns) {
            const lastAnswer = normalizeLastFive(previous?.lastFive).at(-1)?.answer || 'N/A';
            const text = disp.lastAnsStyle === 'smart' ? shSmartTruncate(lastAnswer) : lastAnswer;
            lines.push(`Last ans: <b class="lastans-text" title="${shEscape(lastAnswer)}">${shEscape(text)}</b>`);
        }
        shownSongId = annSongId;
        const lastFiveData = renderLastFive(lastFive);
        if (disp.showLastFive) {
            lines.push(lastFiveData.html);
        }

        infoDiv.innerHTML = lines.join('<br>');
        $('.lastfive-container').data('popover-content', lastFiveData.popoverContent);
        initPopover();
    }

    let shownSongId = null;
    $(infoDiv).on('click', '.lastfive-container', () => {
        $('.lastfive-container').popover('hide');
        shShowHistory(shownSongId);
    });

    let latestResult = 0;

    // Runs when the results are shown. The box keeps the previous song until the new data has
    // arrived, so it stays readable during the whole next guess phase.
    const l = new Listener("answer results");
    l.callback = async (data) => {
        const resultId = ++latestResult;
        const isLatest = () => resultId === latestResult;
        try {
            const annSongId = data.songInfo.annSongId;
            if (!Number.isInteger(annSongId) || annSongId <= 0) {
                infoDiv.textContent = 'No data for this song';
                return;
            }

            let isSpectator = false;
            let isCorrect;
            if (quiz.gameMode === "Nexus") {
                isCorrect = !!data.players[0]?.correct;
            } else {
                const playerData = data.players.find(player => player.gamePlayerId === quiz.ownGamePlayerId);
                isSpectator = !playerData;
                isCorrect = !!playerData?.correct;
            }
            // Collected before waiting for the database, the game may have moved on by then
            const result = { isCorrect, isSpectator, ...getCurrentAns(data.players), time: Date.now(), mode: roomNameText() };

            const files = shGetFiles(data.songInfo.videoTargetMap);
            const { previous, updated } = await shSaveSafely(() => saveResult(annSongId, files, result));
            // A slow reply must not replace the info of a newer song
            if (isLatest()) renderInfo(annSongId, previous, updated);
        } catch (error) {
            console.error('[SongHistory] Could not update the song history:', shErrorText(error));
            const denied = /permission.denied/i.test(error?.message);
            if (isLatest()) infoDiv.textContent = `Song history unavailable${denied ? ', see gear menu -> Song History Database' : ''}`;
        }
    };
    l.bindListener();

    /**
     * @param limit {string}
     * @param start {string}
     */
    function displaySongHistory(limit = '10', start = '1') {
        const limitNum = parseInt(limit) || 10;
        const startNum = Math.max(parseInt(start) || 1, 1);

        const fetchCount = limitNum + startNum - 1;
        // Songs that are not upgraded yet are still saved by their video code
        const mostPlayed = node => database.ref(shPath(node, shConnectedKey)).orderByChild('count').limitToLast(fetchCount).once('value');
        Promise.all([mostPlayed('songs'), mostPlayed('songHistory')]).then(([songs, oldSongs]) => {
            const songsPlayed = [];
            songs.forEach(child => {
                songsPlayed.push({ ...child.val(), annSongId: child.key });
            });
            oldSongs.forEach(child => {
                songsPlayed.push({ ...child.val(), file: child.key });
            });
            if (!songsPlayed.length) {
                gameChat.systemMessage('No song history found.');
                return;
            }

            songsPlayed.sort((a, b) => b.count - a.count);

            const sliced = songsPlayed.slice(startNum - 1, startNum - 1 + limitNum);

            if (sliced.length === 0) {
                gameChat.systemMessage('No songs in that range.');
                return;
            }

            gameChat.systemMessage(`List of songs played (${startNum} - ${startNum + sliced.length - 1}):`);
            for (const song of sliced) {
                const count = shNumber(song.count);
                const playedCount = count - shNumber(song.spectatorCount);
                const url = shEscape(`https://files.catbox.moe/${song.file}.webm`);
                const info = song.annSongId && shSongInfo(song.annSongId);
                const label = shEscape(info ? `${info.name} (${info.anime})` : song.file ? url : `Song #${song.annSongId}`);
                gameChat.systemMessage(`${song.file ? `<a href='${url}' target='_blank'>${label}</a>` : label}: ${count} (${shNumber(song.correctCount)}/${playedCount})`);
            }
        }).catch(error => {
            console.error('[SongHistory] Could not read the song history:', shErrorText(error));
            gameChat.systemMessage('Could not read the song history, see the F12 Console.');
        });
    }

    AMQ_addScriptData({
        name: "Song History (Firebase)",
        author: "Minigamer42 (modified by peashooter)",
        version: version,
        link: "https://github.com/speedtest002/amq_script_customed/raw/refs/heads/main/amq%20song%20history%20(with%20Firebase).user.js",
        description: `<p>-- Firebase Cloud Mode (v${version}) --<p>
    <p>Display the number of times a song played before and your guess rate on it in the song info window.</p>
    <p>In the library and in the Song History window of the game, the clock button next to the "+" of a song shows all your plays of it.</p>
    <p>Uses per-song queries for minimal bandwidth.</p>
    <p>Setup and display options: gear menu -> Song History Database.</p>
    <p><a href="https://github.com/speedtest002/amq_script_customed/raw/refs/heads/main/amq%20song%20history%20(with%20Firebase).user.js" target="_blank">Click this link</a> to update it.</p>`
    });

    AMQ_addCommand({
        command: 'songhistory',
        callback: displaySongHistory,
        description: 'Display song history ordered by count descending. Parameters default to 10 and 1'
    });
}
