// ==UserScript==
// @name         amqVoiced
// @namespace    http://tampermonkey.net/
// @version      1.1.0
// @description  Shows which wrong guesses are "voiced": the guessed anime has a song by the artist or composer of the current song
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

// Singer map of the artist or composer of the current song, empty when unknown. info is the credit sent by the server.
function getCurrentCredit(index, cached, info) {
    // A new song can be missing in the cached library while its artist is known
    const entry = cached
        ?? libraryCacheHandler.artistEntries[info?.artistId]
        ?? libraryCacheHandler.groupEntries[info?.groupId];
    return entry ? getSingers(index, entry) : new Map();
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

// Compares artist with artist and composer with composer. Returns null when nothing matches, otherwise
// { singers: [name], composers: [name], songs: [{ type, name, artist, voiced, composed }] }
function findMatch(index, current, answer) {
    const animeSet = index.animeByName.get(answer);
    if (!animeSet) return null;
    const singers = new Set();
    const composers = new Set();
    const songs = new Map(); // by type, name and artist, because anime with the same name can share songs
    const collect = (currentCredit, entry, matches) => {
        if (!entry || !currentCredit.size) return false;
        const credit = getSingers(index, entry);
        if (![...credit.keys()].some(identity => currentCredit.has(identity))) return false;
        matches.add(credit);
        return true;
    };
    for (const anime of animeSet) {
        for (const { type, number, songEntry } of anime.allSongEtnries) { // sic, typo of the game
            const voiced = collect(current.singers, songEntry?.artist, singers);
            const composed = collect(current.composers, songEntry?.composer, composers);
            if (!voiced && !composed) continue;
            const song = {
                type: (SONG_TYPES[type] ?? '') + (number || ''),
                name: songEntry.name,
                artist: songEntry.artist?.name ?? ''
            };
            const key = JSON.stringify(song);
            const known = songs.get(key);
            songs.set(key, { ...song, voiced: voiced || !!known?.voiced, composed: composed || !!known?.composed });
        }
    }
    if (!songs.size) return null;
    return {
        singers: getSharedNames(index, current.singers, [...singers]),
        composers: getSharedNames(index, current.composers, [...composers]),
        // Composers can have many songs in one anime, which must not push the voiced ones out of the popover
        songs: [...songs.values()].sort((a, b) => b.voiced - a.voiced)
    };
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

const createIcon = role => $(`<i class="fa ${role === 'voiced' ? 'fa-microphone' : 'fa-music'} ${role}" aria-hidden="true"></i>`);

function createPopoverContent({ singers, composers, songs }) {
    const $content = $('<div class="voicedPopover"></div>');
    const addHeading = (role, names) => {
        if (!names.length) return;
        $('<div class="voicedHeading"></div>')
            .append(createIcon(role), $('<span></span>').text(names.join(', ')))
            .appendTo($content);
    };
    addHeading('voiced', singers);
    addHeading('composed', composers);

    const $songs = $('<div class="voicedSongs"></div>').appendTo($content);
    for (const { type, name, artist, voiced, composed } of songs.slice(0, MAX_POPOVER_SONGS)) {
        const $song = $('<div></div>').append($('<div></div>').text(name));
        // The heading already says it when it is the only name
        if (artist && !(voiced && singers.length === 1 && singers[0] === artist)) {
            $('<small></small>').text(artist).appendTo($song);
        }
        const $roles = $('<span class="voicedRoles"></span>');
        // With a single heading every song has the same role
        if (singers.length && composers.length) {
            if (voiced) $roles.append(createIcon('voiced'));
            if (composed) $roles.append(createIcon('composed'));
        }
        $songs.append($('<span class="voicedType"></span>').text(type), $song, $roles);
    }
    if (songs.length > MAX_POPOVER_SONGS) {
        $('<div class="voicedMore"></div>').text(`+${songs.length - MAX_POPOVER_SONGS} more`).appendTo($content);
    }
    return $content;
}

function showTag(player, match) {
    const { singers, composers } = match;
    // The artist matters more, so the composer is only an icon when both match
    const role = singers.length ? 'voiced' : 'composed';
    const [first, ...others] = singers.length ? singers : composers;
    const $tag = $('<div class="voicedTag"></div>').addClass(role).append(createIcon(role), $('<span></span>').text(first));
    if (others.length) $('<b></b>').text(`+${others.length}`).appendTo($tag);
    if (singers.length && composers.length) $tag.append(createIcon('composed'));
    $tag.popover({
        trigger: 'hover',
        placement: 'bottom',
        html: true,
        animation: false,
        content: () => createPopoverContent(match),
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
.voicedTag.voiced,
.voicedTag .voiced,
.voicedPopover .voiced {
    color: #ffd76e;
}
.voicedTag.composed,
.voicedTag .composed,
.voicedPopover .composed {
    color: #8fd0ff;
}
.voicedPopover {
    min-width: 180px;
    text-align: left;
    font-size: 13px;
    line-height: 1.35;
}
#quizPage > .popover > .popover-content > .voicedPopover {
    padding: 8px 12px;
}
.voicedHeading {
    display: flex;
    align-items: baseline;
    gap: 6px;
    font-weight: bold;
}
.voicedHeading > i {
    width: 14px;
    text-align: center;
}
.voicedSongs {
    display: grid;
    grid-template-columns: auto 1fr auto;
    gap: 5px 8px;
    margin-top: 6px;
    padding-top: 6px;
    border-top: 1px solid rgba(255, 255, 255, 0.2);
}
.voicedSongs > * {
    min-width: 0;
    overflow-wrap: anywhere;
}
.voicedType {
    font-weight: bold;
    opacity: 0.65;
}
.voicedSongs small {
    display: block;
    font-size: 11px;
    opacity: 0.65;
}
.voicedRoles {
    display: flex;
    gap: 5px;
    padding-top: 2px;
    font-size: 11px;
}
.voicedMore {
    margin-top: 5px;
    font-size: 11px;
    text-align: center;
    opacity: 0.65;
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
    if (!index) return;

    const { annSongId, artistInfo, composerInfo } = data.songInfo;
    const cachedSong = libraryCacheHandler.getCachedAnnSongEntry(annSongId)?.songEntry;
    const current = {
        singers: getCurrentCredit(index, cachedSong?.artist, artistInfo),
        composers: getCurrentCredit(index, cachedSong?.composer, composerInfo)
    };
    const results = new Map(); // many players give the same answer
    for (const { gamePlayerId, correct } of data.players) {
        const answer = answers.get(gamePlayerId)?.trim().toLowerCase();
        const player = quiz.players?.[gamePlayerId];
        if (correct || !answer || !player) continue;
        if (!results.has(answer)) results.set(answer, findMatch(index, current, answer));
        const match = results.get(answer);
        if (match) showTag(player, match);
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
        <p>During the answer phase, marks wrong guesses of anime that have a song by the artist or composer of the current song</p>
        <p>The tag below the answer shows the shared artist or group (microphone) or composer (note). Hover over it to see the songs</p>
    `
});
})();
