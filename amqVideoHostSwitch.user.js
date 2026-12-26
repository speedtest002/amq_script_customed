// ==UserScript==
// @name         AMQ Video Host Switch
// @version      0.2
// @description  fast change host
// @author       peashooter +
// @match        https://animemusicquiz.com/*
// @match        https://*.animemusicquiz.com/*
// @grant        none
// @downloadURL  https://github.com/speedtest002/amq_script_customed/raw/refs/heads/main/amqVideoHostSwitch.user.js
// @updateURL    https://github.com/speedtest002/amq_script_customed/raw/refs/heads/main/amqVideoHostSwitch.user.js
// ==/UserScript==

"use strict";

let hostChosenByHand = readChosenHost();
let gamesOwnHostChoice = null;

$(() => boot(0));

function boot(timesChecked) {
	// Pages without the game never get this object, so stop there after 30 seconds.
	// In the game keep waiting: the host rows only appear after login, which can be queued.
	if (!window.videoConnectionStatus && timesChecked >= 60) {
		return;
	}

	const hostRows = window.videoConnectionStatus && videoConnectionStatus.hostStatusRows;
	if (!hostRows || Object.keys(hostRows).length === 0) {
		setTimeout(() => boot(timesChecked + 1), 500);
		return;
	}

	$("<style>", {
		id: "vhsStyle",
		text: `
.loadBalanceStatusHostRow.vhsPinned {
	border-radius: 2px;
	box-shadow: inset 0 0 0 1px #4fc3f7;
}
.loadBalanceStatusHostRow.vhsPinned .loadBalanceStatusHostName {
	color: #4fc3f7;
	font-weight: bold;
}
`,
	}).appendTo("head");

	gamesOwnHostChoice = videoResolver.updateActiveHost.bind(videoResolver);
	videoResolver.updateActiveHost = keepChosenHostWhenItStillWorks;

	Object.keys(hostRows).forEach(rewireRow);

	if (hostChosenByHand && !videoResolver.connectionTesterMap[hostChosenByHand]) {
		hostChosenByHand = null;
		writeChosenHost();
	}

	refreshRows();

	if (hostChosenByHand) {
		switchToHost(hostChosenByHand);
	}
}

function keepChosenHostWhenItStillWorks() {
	refreshRows();

	const chosenHostTest = hostChosenByHand && videoResolver.connectionTesterMap[hostChosenByHand];

	if (!chosenHostTest || !chosenHostTest.serverOnline || !chosenHostTest.requestTimePassed || !chosenHostTest.bufferTime) {
		return gamesOwnHostChoice();
	}

	if (videoResolver.checkResolvingIssue(hostChosenByHand)) {
		return gamesOwnHostChoice();
	}

	if (videoResolver.targetHost !== hostChosenByHand) {
		switchToHost(hostChosenByHand);
	}
	return true;
}

function rewireRow(host) {
	const row = videoConnectionStatus.hostStatusRows[host];
	if (!row || row.$body.data("vhsRewired")) {
		return;
	}
	row.$body.data("vhsRewired", true);

	row.$body.off("click").on("click", () => {
		if (hostChosenByHand === host) {
			hostChosenByHand = null;
			writeChosenHost();
			refreshRows();
			gamesOwnHostChoice();
		} else {
			hostChosenByHand = host;
			writeChosenHost();
			refreshRows();
			switchToHost(host);
		}
	});

	row.$body.popover("destroy");
	row.$body.popover({
		content: () => {
			return hostChosenByHand === host ? "Click to stop using a fixed host" : "Click to switch to this host";
		},
		delay: 50,
		placement: "top",
		trigger: "hover",
		container: "#footerMenuBar",
	});
}

function refreshRows() {
	Object.keys(videoConnectionStatus.hostStatusRows).forEach((host) => {
		rewireRow(host);
		videoConnectionStatus.hostStatusRows[host].$body.toggleClass("vhsPinned", host === hostChosenByHand);
	});
}

function switchToHost(host) {
	if (videoResolver.targetHost === host) {
		return;
	}

	socket.sendCommand({
		command: "video host change",
		type: "settings",
		data: {
			host: host,
		},
	});
	videoResolver.targetHost = host;
	refreshRows();
}

function readChosenHost() {
	try {
		const saved = JSON.parse(localStorage.getItem("amqVideoHostSwitch"));
		if (saved && typeof saved === "object" && typeof saved.hostChosenByHand === "string") {
			return saved.hostChosenByHand;
		}
	} catch {}
	return null;
}

function writeChosenHost() {
	localStorage.setItem("amqVideoHostSwitch", JSON.stringify({ hostChosenByHand: hostChosenByHand }));
}
