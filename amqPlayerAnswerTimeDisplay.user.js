// ==UserScript==
// @name         AMQ Player Answer Time Display - Speed edition
// @namespace    http://tampermonkey.net/
// @version      2.2.2
// @description  Makes you able to see how quickly people answered
// @author       peashooter
// @match        https://animemusicquiz.com/*
// @grant        none
// @downloadURL  https://github.com/speedtest002/amq_script_customed/raw/refs/heads/main/amqPlayerAnswerTimeDisplay.user.js
// @updateURL    https://github.com/speedtest002/amq_script_customed/raw/refs/heads/main/amqPlayerAnswerTimeDisplay.user.js
// @require      https://github.com/joske2865/AMQ-Scripts/raw/master/common/amqScriptInfo.js
// @copyright    MIT license
// ==/UserScript==

// An alt of amqPlayerAnswerTimeDisplay thanks to https://github.com/amq-script-project/AMQ-Scripts/raw/master/gameplay/amqPlayerAnswerTimeDisplay.user.js
// Features: 
//  1. Show answer time
//  2. Show speed ranking

if (typeof Listener === "undefined") return

let playerAnswerTimes = {}
let ignoredPlayerIds = []
let songGuessTime = 20 // default is 20s

// Changes the text in the answer box only. The client reads avatarSlot.answer back for the
// song history, so the stored value must stay the player's real answer.
const showInAnswerBox = (player, text) => {
    const slot = player.avatarSlot
    const answer = slot.answer
    slot.answer = text
    slot._answer = answer
}

const showAnswerWithTime = (player, ms) => {
    const answer = player.answer
    showInAnswerBox(player, answer == null ? ms + "ms" : (answer || "...") + " (" + ms + "ms)")
}

const ignorePlayersRegular = (players) => {
    ignoredPlayerIds = []
    const self = players.find(player => player.name === selfName)
    if (self?.teamNumber) {
        const teamMates = players.filter(player => player.teamNumber === self.teamNumber)
        if (teamMates.length > 1) {
            ignoredPlayerIds = teamMates.map(player => player.gamePlayerId)
        }
    }
}

const ignorePlayersNexus = () => {
    ignoredPlayerIds = [1, 2, 3, 4, 5, 6, 7, 8]
}

new Listener("Game Starting", (data) => {
    ignorePlayersRegular(data.players)
}).bindListener()

new Listener("Join Game", (data) => {
    if (data.quizState) {
        ignorePlayersRegular(data.quizState.players)
        data.quizState.players.forEach(p => {
            if (p.answerTimeing != null)
                playerAnswerTimes[p.gamePlayerId] = Math.floor(p.answerTimeing * 1000)
        })
    }
}).bindListener()

new Listener("Spectate Game", (data) => {
    ignoredPlayerIds = []
    if (data.quizState) {
        ignorePlayersRegular(data.quizState.players)
        data.quizState.players.forEach(p => {
            if (p.answerTimeing != null)
                playerAnswerTimes[p.gamePlayerId] = Math.floor(p.answerTimeing * 1000)
        })
    }
}).bindListener()

new Listener("player late join", () => {
    setTimeout(() => {
        ignorePlayersRegular(Object.values(quiz.players))
    }, 0)
}).bindListener()

new Listener("nexus enemy encounter", () => {
    ignorePlayersNexus()
}).bindListener()

new Listener("nexus map rejoin", () => {
    ignorePlayersNexus()
}).bindListener()

new Listener("player answered", (data) => {
    for (const item of data) {
        for (const id of item.gamePlayerIds) {
            playerAnswerTimes[id] = Math.floor(item.answerTime * 1000)
            if (ignoredPlayerIds.includes(id)) continue
            const player = quiz.players?.[id]
            if (player) {
                showInAnswerBox(player, playerAnswerTimes[id] + "ms")
            }
        }
    }
}).bindListener()

new Listener("play next song", (data) => {
    songGuessTime = data.time
    playerAnswerTimes = {}
    if (quiz?.players) {
        Object.values(quiz.players).forEach(qp => {
            qp.unknownAnswerNumber = undefined
        })
    }
}).bindListener()

;(() => {
    const nativeRCB = quiz._resultListner.callback
    quiz._resultListner.callback = function(data) {
        nativeRCB(data)

        if (data.lateJoinPlayers) {
            setTimeout(() => {
                ignorePlayersRegular(Object.values(quiz.players))
            }, 0)
        }

        const timedPlayers = data.players
            .filter(p => p.answerTimeing != null && p.answerTimeing !== songGuessTime)
            .sort((a, b) => {
                if (a.correct !== b.correct) return a.correct ? -1 : 1
                return a.answerTimeing - b.answerTimeing
            })

        data.players
            .filter(p => p.answerTimeing != null && p.answerTimeing === songGuessTime)
            .forEach(player => {
                const qp = quiz.players[player.gamePlayerId]
                // Re-setting the real answer removes the time from the box
                if (qp && qp.answer != null) qp.avatarSlot.answer = qp.answer
            })

        let rank = 0
        let prevTime
        let prevCorrect
        timedPlayers.forEach((player, i) => {
            const time = player.answerTimeing
            if (i === 0 || time !== prevTime || player.correct !== prevCorrect) rank = i + 1
            prevTime = time
            prevCorrect = player.correct
            const qp = quiz.players[player.gamePlayerId]
            if (!qp) return

            qp.avatarSlot.setResultAnswerNumber(rank, player.correct)

            showAnswerWithTime(qp, Math.floor(time * 1000))
        })

        playerAnswerTimes = {}
    }
})()

;(() => {
    quiz._playerAnswerListner.callback = function(data) {
        const playerRanks = {}
        let rank = 0
        let prevTime
        Object.keys(playerAnswerTimes)
            .filter(id => playerAnswerTimes[id] != null)
            .sort((a, b) => playerAnswerTimes[a] - playerAnswerTimes[b])
            .forEach((id, i) => {
                const t = playerAnswerTimes[id]
                if (i === 0 || t !== prevTime) rank = i + 1
                prevTime = t
                playerRanks[id] = rank
            })

        data.answers.forEach((answer) => {
            const qp = quiz.players[answer.gamePlayerId]
            if (!qp) return
            const time = playerAnswerTimes[answer.gamePlayerId]
            // Same setter as the client, so boss mode and the team answer style get updated
            qp.answer = answer.answer
            if (time !== undefined) showAnswerWithTime(qp, time)
            qp.unknownAnswerNumber = playerRanks[answer.gamePlayerId]
            qp.toggleTeamAnswerSharing(false)
        })

        if (!quiz.isSpectator) {
            quiz.answerInput.showSubmitedAnswer()
            quiz.answerInput.resetAnswerState()
            if (quiz.hintGameMode) {
                quiz.hintController.hide()
            }
        }

        quiz.videoTimerBar.updateState(data.progressBarState)
        quizVideoController.checkForBufferingIssue()
    }
})()

AMQ_addScriptData({
    name: "Player Answer Time Display",
    author: "peashooter",
    version: GM_info.script.version,
    link: "https://github.com/speedtest002/amq_script_customed/raw/refs/heads/main/amqPlayerAnswerTimeDisplay.user.js",
    description: `
        <p>Makes you able to see how quickly people answered</p>
        <p>(# ms) will be appended to all players' answers in their answer boxes</p>
    `
})