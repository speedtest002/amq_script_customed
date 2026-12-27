// ==UserScript==
// @name         amqVoiced
// @namespace    http://tampermonkey.net/
// @version      1.0.1
// @description  Shows which wrong guesses are "voiced": the guessed anime has a song by the artist of the current song
// @author       peashooter
// @match        https://animemusicquiz.com/*
// @grant        none
// @downloadURL  https://github.com/speedtest002/amq_script_customed/raw/refs/heads/main/amqVoiced.user.js
// @updateURL    https://github.com/speedtest002/amq_script_customed/raw/refs/heads/main/amqVoiced.user.js
// @require      https://github.com/joske2865/AMQ-Scripts/raw/master/common/amqScriptInfo.js
// @copyright    MIT license
// ==/UserScript==

(() => {
'use strict';

if (typeof Listener === 'undefined' || typeof libraryCacheHandler === 'undefined') return;

const MAX_POPOVER_SONGS = 5;
const SONG_TYPES = { 1: 'OP', 2: 'ED', 3: 'IN' };

// ============ LIBRARY ============
let index = null;

// Artist and group ids are separate number ranges, so the same number can be both
const entryKey = entry => entry.groupId != null ? `g${entry.groupId}` : `a${entry.songArtistId}`;

function loadLibrary() {
    // The handler keeps a single callback. When it is set, the game is already loading the library
    // (or has loaded it), and a second request would take the callback away from the library window.
    if (Object.keys(libraryCacheHandler.animeCache).length || libraryCacheHandler.currentRequestCallback) return;
    libraryCacheHandler.getCache(() => {});
}

// Lookup tables for the library, or null while it is not loaded. The game replaces animeCache on an update.
function getIndex() {
    const animeCache = libraryCacheHandler.animeCache;
    if (index?.animeCache === animeCache) return index;
    const animeList = Object.values(animeCache);
    if (!animeList.length) return null;

    const animeByName = new Map(); // lower case name -> Set of anime, because names are not unique
    for (const anime of animeList) {
        const names = [...anime.names.map(({ name }) => name), anime.mainNames?.EN, anime.mainNames?.JA];
        for (const name of names) {
            if (!name) continue;
            const key = name.trim().toLowerCase();
            if (!animeByName.has(key)) animeByName.set(key, new Set());
            animeByName.get(key).add(anime);
        }
    }

    // All names of one artist share an identity (union-find over the alternative name links)
    const parents = new Map();
    const identityOf = key => {
        while (parents.has(key)) key = parents.get(key);
        return key;
    };
    const entries = [
        ...Object.values(libraryCacheHandler.artistEntries),
        ...Object.values(libraryCacheHandler.groupEntries)
    ];
    for (const entry of entries) {
        for (const alt of entry.altNames) {
            const from = identityOf(entryKey(alt));
            const to = identityOf(entryKey(entry));
            if (from !== to) parents.set(from, to);
        }
    }

    index = { animeCache, animeByName, identityOf, singers: new Map() };
    return index;
}

// The artist and, for a group, all its members and subgroups: Map of identity -> entry
function getSingers(index, artist) {
    let singers = index.singers.get(artist);
    if (singers) return singers;
    singers = new Map();
    const add = entry => {
        if (!entry) return;
        const identity = index.identityOf(entryKey(entry));
        if (singers.has(identity)) return;
        singers.set(identity, entry);
        entry.groupMembers?.forEach(add);
        entry.artistMembers?.forEach(add);
    };
    add(artist);
    index.singers.set(artist, singers);
    return singers;
}

function getCurrentArtist(songInfo) {
    const cached = libraryCacheHandler.getCachedAnnSongEntry(songInfo.annSongId)?.songEntry?.artist;
    if (cached) return cached;
    // A new song can be missing in the cached library while its artist is known
    const { artistId, groupId } = songInfo.artistInfo ?? {};
    return libraryCacheHandler.artistEntries[artistId] ?? libraryCacheHandler.groupEntries[groupId] ?? null;
}

// ============ MATCHING ============
const isGroup = entry => entry.groupId != null;
const lowerName = entry => entry.name.trim().toLowerCase();
const getArtists = singers => [...singers.keys()].filter(identity => !isGroup(singers.get(identity)));

// The library has an own group for every line-up, often without a link between them (Roselia, JAM Project).
// Unrelated groups can have the same name too, so they need a common member.
function isSameGroup(index, group, otherGroup) {
    if (lowerName(group) !== lowerName(otherGroup)) return false;
    const otherSingers = getSingers(index, otherGroup);
    return getArtists(getSingers(index, group)).some(artist => otherSingers.has(artist));
}

// Names for the singers that the current song shares with the songs of the guess (a list of singer maps).
// Prefers groups to their members, and names nobody twice.
function getSharedNames(index, current, others) {
    const shared = new Map();
    const groups = new Map(); // all groups that could be named, those of the current song first
    for (const [identity, entry] of current) {
        if (isGroup(entry)) groups.set(identity, entry);
        if (others.some(other => other.has(identity))) shared.set(identity, entry);
    }
    for (const other of others) {
        for (const [identity, entry] of other) {
            if (!isGroup(entry)) continue;
            for (const [currentIdentity, group] of current) {
                if (isGroup(group) && !shared.has(currentIdentity) && isSameGroup(index, group, entry)) {
                    shared.set(currentIdentity, group);
                }
            }
            if (!groups.has(identity)) groups.set(identity, entry);
        }
    }

    // A group is named when the group itself is shared, or when all of its members are
    const candidates = [...groups]
        .map(([identity, group]) => {
            const singers = getSingers(index, group);
            return { identity, group, singers, artists: getArtists(singers), direct: shared.has(identity) };
        })
        .filter(({ artists, direct }) => direct || (artists.length > 1 && artists.every(artist => shared.has(artist))))
        .sort((a, b) => b.artists.length - a.artists.length || b.direct - a.direct);

    const named = [];
    const covered = new Set(); // everyone who belongs to a named group
    for (const { identity, group, singers, artists, direct } of candidates) {
        if (covered.has(identity) || (artists.length && artists.every(artist => covered.has(artist)))) continue;
        if (!direct && artists.some(artist => covered.has(artist))) continue;
        named.push(group);
        for (const singer of singers.keys()) covered.add(singer);
    }
    for (const [identity, entry] of shared) {
        if (!isGroup(entry) && !covered.has(identity)) named.push(entry);
    }

    const names = new Map(); // different entries can have the same name
    for (const entry of named) {
        if (!names.has(lowerName(entry))) names.set(lowerName(entry), entry.name);
    }
    return [...names.values()];
}

// Returns { singers: [name], songs: [{ type, name, artist }] }, or null when the guess is not voiced
function findVoiced(index, currentSingers, answer) {
    const animeSet = index.animeByName.get(answer);
    if (!animeSet) return null;
    const others = new Set();
    const songs = new Map(); // by type, name and artist, because anime with the same name can share songs
    for (const anime of animeSet) {
        for (const { type, number, songEntry } of anime.allSongEtnries) { // sic, typo of the game
            if (!songEntry?.artist) continue;
            const singers = getSingers(index, songEntry.artist);
            if (![...singers.keys()].some(identity => currentSingers.has(identity))) continue;
            others.add(singers);
            const song = {
                type: (SONG_TYPES[type] ?? '') + (number || ''),
                name: songEntry.name,
                artist: songEntry.artist.name
            };
            songs.set(JSON.stringify(song), song);
        }
    }
    if (!songs.size) return null;
    return { singers: getSharedNames(index, currentSingers, [...others]), songs: [...songs.values()] };
}

// ============ DISPLAY ============
let tags = [];

function clearTags() {
    for (const { $tag, popover } of tags) {
        popover.destroy();
        $tag.remove();
    }
    tags = [];
}

function createPopoverContent({ singers, songs }) {
    const $content = $('<div class="voicedPopover"></div>');
    $('<b></b>').text(singers.join(', ')).appendTo($content);
    for (const { type, name, artist } of songs.slice(0, MAX_POPOVER_SONGS)) {
        // The heading already says it when it is the only name
        const credit = singers.length === 1 && singers[0] === artist ? '' : ` (${artist})`;
        $('<div></div>').text(`${type} – ${name}${credit}`).appendTo($content);
    }
    if (songs.length > MAX_POPOVER_SONGS) {
        $('<div></div>').text(`+${songs.length - MAX_POPOVER_SONGS} more`).appendTo($content);
    }
    return $content;
}

function showTag(player, voiced) {
    const [first, ...others] = voiced.singers;
    const $tag = $('<div class="voicedTag"><i class="fa fa-microphone" aria-hidden="true"></i><span></span></div>');
    $tag.find('span').text(first);
    if (others.length) $('<b></b>').text(`+${others.length}`).appendTo($tag);
    $tag.popover({
        trigger: 'hover',
        placement: 'bottom',
        html: true,
        animation: false,
        content: () => createPopoverContent(voiced),
        container: '#quizPage'
    });
    // Next to the answer box instead of inside it, which would open the popover of the box as well
    player.avatarSlot.$innerContainer.append($tag);
    // Keeps the popover itself: when the game removes an avatar, jQuery drops the data of the tag
    // and an open popover could not be closed through it anymore
    tags.push({ $tag, popover: $tag.data('bs.popover') });
}

$('<style></style>').text(`
.voicedTag {
    position: absolute;
    top: 17px; /* bottom edge of the answer box */
    left: -10%;
    max-width: 120%; /* width of the answer box */
    height: 18px;
    padding: 0 6px;
    display: flex;
    align-items: center;
    gap: 4px;
    z-index: 6;
    font-size: 12px;
    line-height: 18px;
    color: #ffd76e;
    background-color: #1a1a1ae6;
    box-shadow: 0 2px 5px rgba(0, 0, 0, 0.8);
    cursor: default;
}
/* Leaves room for the "Loot" label of the game on the right */
.qpAvatarAnswerContainer:has(.qpAvatarLootedStatusOuterContainer:not(.hide)) ~ .voicedTag {
    max-width: calc(120% - 35px);
}
.voicedTag > span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
#quizPage > .popover > .popover-content > .voicedPopover {
    padding: 8px 12px;
}
`).appendTo('head');

// ============ GAME EVENTS ============
// Taken from the event, because other scripts add the answer time to the text of the answer box
let answers = new Map();

new Listener('player answers', data => {
    answers = new Map(data.answers.map(({ gamePlayerId, answer }) => [gamePlayerId, answer]));
}).bindListener();

new Listener('answer results', data => {
    clearTags();
    const index = getIndex();
    const artist = index && getCurrentArtist(data.songInfo);
    if (!artist) return;

    const currentSingers = getSingers(index, artist);
    const results = new Map(); // many players give the same answer
    for (const { gamePlayerId, correct } of data.players) {
        const answer = answers.get(gamePlayerId)?.trim().toLowerCase();
        const player = quiz.players?.[gamePlayerId];
        if (correct || !answer || !player) continue;
        if (!results.has(answer)) results.set(answer, findVoiced(index, currentSingers, answer));
        const voiced = results.get(answer);
        if (voiced) showTag(player, voiced);
    }
}).bindListener();

for (const event of ['play next song', 'quiz end result', 'quiz over']) {
    new Listener(event, () => {
        answers.clear();
        clearTags();
    }).bindListener();
}

for (const event of ['Game Starting', 'Join Game', 'Spectate Game']) {
    new Listener(event, loadLibrary).bindListener();
}

AMQ_addScriptData({
    name: 'amqVoiced',
    author: 'peashooter',
    version: GM_info.script.version,
    link: 'https://github.com/speedtest002/amq_script_customed/raw/refs/heads/main/amqVoiced.user.js',
    description: `
        <p>During the answer phase, marks wrong guesses of anime that have a song by the artist of the current song</p>
        <p>The tag below the answer shows the shared artist or group. Hover over it to see the songs</p>
    `
});
})();
