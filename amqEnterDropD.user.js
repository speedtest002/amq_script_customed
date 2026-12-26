// ==UserScript==
// @name         AMQ Enter DropD
// @namespace    http://tampermonkey.net/
// @version      1.22
// @description  Press Enter or Tab in the quiz or AMQdle answer input to send the first matching suggestion, or the highlighted dropdown item. Tab never moves focus out of the input. The dot shows whether the last server-confirmed quiz answer is a known anime title; hover it to see the answers sent this song with their server answer times. Toggle with [ALT+Q]. Also makes the answer dropdown update instantly while typing and keeps it open after picking a suggestion.
// @author       Einlar https://github.com/Einlar/AMQScripts/raw/main/amqEnterDropD.user.js
// @match        https://animemusicquiz.com/*
// @match        https://*.animemusicquiz.com/*
// @downloadURL  https://github.com/speedtest002/amq_script_customed/raw/refs/heads/main/amqEnterDropD.user.js
// @updateURL    https://github.com/speedtest002/amq_script_customed/raw/refs/heads/main/amqEnterDropD.user.js
// @grant        none
// ==/UserScript==

/*
 * Fork of Einlar's AMQ Enter DropD with custom additions:
 * - Works with the client's shared autoCompleteController and both the quiz
 *   answer input and the AMQdle answer input.
 * - Tab submits like Enter and never moves focus out of the answer input.
 * - Toggle dot button with an answer history popover (quiz only).
 * - Apostrophe-aware suggestion matching that mirrors the native dropdown.
 * - Instant dropdown: replaces the client's timer-based search with one
 *   synchronous lookup in a presorted list, and removes the open/close animation.
 * - Keeps the quiz dropdown open after a suggestion is picked (this used to be
 *   the separate AMQ Keep Dropdown Open script).
 */

(() => {
  "use strict";

  const COLOR_INACTIVE = "rgb(204, 204, 204)";
  const COLOR_VALID = "rgb(1, 131, 116)";
  const COLOR_INVALID = "rgb(255, 193, 7)";

  // Shortcut table checked before valid titles and the suggestion lookup.
  // Keys are case-sensitive and whitespace-sensitive (exact raw input).
  // Add entries as ["typed key", "answer to submit"].
  const ANSWER_SHORTCUTS = new Map([
    // ["aot", "Shingeki no Kyojin"],
    // ["pk", "Paripi Koumei"],
    // ["pk ", "Paripi Koumei: Road to Summer Sonia"],
  ]);

  let active = true;
  let sentAnswersThisSong = [];
  let pendingAnswerTimes = [];

  const getAutoCompleteController = () => {
    if (
      typeof autoCompleteController !== "undefined" &&
      autoCompleteController !== null
    ) {
      return autoCompleteController;
    }

    // Older client: each quiz input owned its own controller.
    return typeof quiz !== "undefined"
      ? quiz?.answerInput?.typingInput?.autoCompleteController || null
      : null;
  };

  const getAwesomepleteFor = ($input) => {
    const controller = getAutoCompleteController();
    if (!controller || !$input?.length) return null;

    // The shared controller destroys and recreates every instance whenever
    // the anime list changes, so resolve the instance on every use.
    if (Array.isArray(controller.awesomepleteInstances)) {
      return (
        controller.awesomepleteInstances.find(
          (instance) => instance?.input === $input[0]
        ) || null
      );
    }

    // Older client: one instance owned by the quiz controller.
    return controller.awesomepleteInstance || null;
  };

  const getAnimeList = () => getAutoCompleteController()?.list || [];

  const normalizeAnswer = (answer) =>
    typeof answer === "string" ? answer.trim().toLowerCase() : "";

  const isSameAnswer = (a, b) => {
    const normalized = normalizeAnswer(a);
    return normalized !== "" && normalized === normalizeAnswer(b);
  };

  const getLastSubmittedAnswer = () =>
    quiz.answerInput.typingInput.quizAnswerState.currentAnswer;

  const isValidAnime = (animeName) => {
    const normalized = normalizeAnswer(animeName);
    if (!normalized) return false;

    return getAnimeList().some(
      (anime) => anime.toLowerCase() === normalized
    );
  };

  const getAnswerValidity = (answer) => {
    if (getAnimeList().length === 0) return null;
    return isValidAnime(answer);
  };

  // Titles in the order the native dropdown shows them (shortest first). The
  // client replaces the list array on every update, so stale entries expire.
  const titleIndexes = new WeakMap();

  const getTitleIndex = (list) => {
    let index = titleIndexes.get(list);
    if (!index) {
      const titles = [...list].sort(
        (a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0)
      );
      index = {
        titles,
        withoutApostrophes: titles.map((title) =>
          title.includes("'") ? title.replace(/'/g, "") : null
        ),
      };
      titleIndexes.set(list, index);
    }
    return index;
  };

  // Mirrors the native matching: keep the raw whitespace (a trailing space
  // asks for longer titles), trim only the generated pattern, and ignore only
  // straight apostrophes in titles.
  const searchTitles = (list, search, limit) => {
    const regex = new RegExp(createAnimeSearchRegexQuery(search).trim(), "i");
    const { titles, withoutApostrophes } = getTitleIndex(list);
    const matches = [];

    // Already sorted, so the first matches are the final results.
    for (let i = 0; i < titles.length && matches.length < limit; i++) {
      if (
        regex.test(titles[i]) ||
        (withoutApostrophes[i] !== null && regex.test(withoutApostrophes[i]))
      ) {
        matches.push(titles[i]);
      }
    }

    return matches;
  };

  const getSuggestions = (search) => {
    if (!search.trim()) return "";
    return searchTitles(getAnimeList(), search, 1)[0] || "";
  };

  // The tag/genre filters and the report box share the same class but have
  // their own data and sorting, so only the anime answer inputs are changed.
  const isAnswerDropdown = (instance) => {
    const controller = getAutoCompleteController();
    if (!controller) return false;
    if (Array.isArray(controller.awesomepleteInstances)) {
      return controller.awesomepleteInstances.includes(instance);
    }
    return controller.awesomepleteInstance === instance;
  };

  const evaluateInstantly = (instance) => {
    const { input, ul } = instance;
    const search = input.value;
    const matches =
      search.length >= Math.max(instance.minChars, 1)
        ? searchTitles(instance._list, search, instance.maxItems)
        : [];
    const suggestions = matches.map((title) => new Suggestion(title));

    // Build every row first, then swap them in one go to avoid flicker.
    const rows = document.createDocumentFragment();
    if (suggestions.length > 0) {
      const query = createAnimeSearchRegexQuery(search);
      suggestions.forEach((suggestion, i) => {
        rows.appendChild(instance.item(suggestion, query, i));
      });
    }

    // Cancel any native search and leave no state it could narrow down from.
    instance.searchId++;
    instance.currentQuery = "";
    instance.currentSubList = null;
    $("#qpAnswerInputLoadingContainer").addClass("hide");

    instance.index = -1;
    instance.suggestions = suggestions;
    // The scrollbar elements also live in the list and must stay last.
    for (const child of [...ul.children]) {
      if (child.nodeName === "LI") child.remove();
    }
    ul.insertBefore(rows, ul.firstChild);

    if (suggestions.length > 0) {
      instance.open();
      instance.status.textContent = `${suggestions.length} results found`;
    } else {
      instance.close({ reason: "nomatches" });
      instance.status.textContent = "No results found";
    }
  };

  // The client lets a space match symbols such as ★, ☆ and ♥ but misses ♡.
  // Its rule table is shared, so matching and highlighting both pick this up.
  const addMissingSearchSymbols = () => {
    if (typeof ANIME_REGEX_REPLACE_RULES === "undefined") return;
    const spaceRule = ANIME_REGEX_REPLACE_RULES.find(
      (rule) => rule.input === " "
    );
    if (spaceRule && !spaceRule.replace.includes("♡")) {
      spaceRule.replace = spaceRule.replace.replace("♥", "♥♡");
    }
  };

  const patchDropdownSpeed = () => {
    if (
      typeof AmqAwesomeplete !== "function" ||
      typeof AmqAwesomeplete.prototype?.evaluate !== "function" ||
      typeof Suggestion !== "function" ||
      typeof createAnimeSearchRegexQuery !== "function"
    ) {
      return false;
    }

    addMissingSearchSymbols();

    const prototype = AmqAwesomeplete.prototype;
    if (prototype.__enterDropDInstant) return true;
    Object.defineProperty(prototype, "__enterDropDInstant", { value: true });

    const nativeEvaluate = prototype.evaluate;
    prototype.evaluate = function () {
      if (isAnswerDropdown(this)) {
        try {
          evaluateInstantly(this);
          return;
        } catch (error) {
          console.error("[EnterDropD] Using the native search instead", error);
        }
      }
      return nativeEvaluate.apply(this, arguments);
    };

    // The first-character index takes long to build and only the native
    // search reads it, so build it when something actually asks for it.
    const nativeBuildLetterLists = AmqAwesomeplete.buildLetterLists;
    if (typeof nativeBuildLetterLists === "function") {
      AmqAwesomeplete.buildLetterLists = function (list, dataFunction) {
        if (dataFunction) {
          return nativeBuildLetterLists.apply(this, arguments);
        }

        setTimeout(() => getTitleIndex(list), 0);

        let letterLists = null;
        const load = () =>
          (letterLists ??= nativeBuildLetterLists.call(this, list));
        return new Proxy(
          {},
          {
            get: (_, key) => load()[key],
            has: (_, key) => key in load(),
          }
        );
      };
    }

    // Awesomplete binds evaluate when an instance is created, so dropdowns
    // that already exist need their input handler swapped.
    const controller = getAutoCompleteController();
    const existing =
      controller?.awesomepleteInstances || [controller?.awesomepleteInstance];
    for (const instance of existing) {
      const events = instance?._events?.input;
      if (!events?.input) continue;
      instance.input.removeEventListener("input", events.input);
      events.input = instance.evaluate.bind(instance);
      instance.input.addEventListener("input", events.input);
    }

    const style = document.createElement("style");
    style.id = "enterdropd-instant-style";
    style.textContent = `
      #qpAnswerInputContainer .awesomplete > ul,
      #apAnswerInput .awesomplete > ul {
        transition: none;
      }
    `;
    document.head.appendChild(style);

    return true;
  };

  // Shared Enter/Tab/click handling for the quiz and AMQdle answer inputs.
  const bindAnswerInput = ($input, options = {}) => {
    const {
      isBlocked = () => false,
      isDuplicate = () => false,
      submit = () => {},
      onSubmitted = () => {},
      onShiftEnter = () => {},
    } = options;

    $input.on("keydown", function (event) {
      const originalEvent = event.originalEvent;
      const isEnter = event.key === "Enter" || event.keyCode === 13;
      const isTab = event.key === "Tab" || event.keyCode === 9;

      // Leave browser/OS shortcuts such as Ctrl+Tab and Alt+Tab alone.
      if (isTab && (event.ctrlKey || event.altKey || event.metaKey)) {
        return;
      }

      // Capture this before preventing the default ourselves, otherwise the
      // Tab guard below would look like another handler's work.
      const alreadyHandled =
        event.defaultPrevented || originalEvent?.defaultPrevented;

      // Blocked inputs (AMQdle after a guess) release Tab so it can reach
      // the native controls again.
      const blocked = Boolean(isBlocked());

      // Tab must never move focus out of the answer input while answering,
      // even while the script is off, during IME composition, or with Shift.
      if (isTab && !blocked && !alreadyHandled) {
        event.preventDefault();
      }

      if (blocked) return;
      if (!active) return;

      if (
        event.isComposing ||
        originalEvent?.isComposing ||
        event.keyCode === 229
      ) {
        return;
      }

      if (!isEnter && !isTab) return;

      // Another handler (Awesomplete) already handled this key.
      if (alreadyHandled) return;

      if (isTab && event.shiftKey) return;

      if (isEnter && event.shiftKey) {
        const awesomeplete = getAwesomepleteFor($input);
        if (awesomeplete?.selected) return;

        const rawAnswer = $(this).val();
        if (typeof rawAnswer === "string" && rawAnswer.trim() !== "") {
          onShiftEnter(rawAnswer.trim());
        }
        return;
      }

      const awesomeplete = getAwesomepleteFor($input);

      if (awesomeplete?.selected) {
        if (isTab) {
          event.preventDefault();
          event.stopPropagation();
          awesomeplete.select();
        }
        return;
      }

      event.preventDefault();
      event.stopPropagation();

      const val = $(this).val();
      if (typeof val !== "string" || val.trim() === "") return;

      const input = val.trim();
      const shortcut = ANSWER_SHORTCUTS.get(val);
      let answer = "";

      if (shortcut) {
        answer = shortcut;
      } else if (val === input && isValidAnime(val)) {
        // Leading/trailing spaces must still drive the suggestion lookup.
        answer = val;
      } else {
        const suggestion = getSuggestions(val);

        if (suggestion) {
          answer = suggestion;
        } else if (isValidAnime(input)) {
          answer = input;
        } else if (isEnter) {
          answer = val;
        }
      }

      if (!answer) return;

      $(this).val(answer);
      if (isDuplicate(answer)) return;

      submit(answer);
      onSubmitted(answer);
    });

    $input.on("awesomplete-selectcomplete", () => {
      if (isBlocked()) return;
      if (!active) return;

      const val = $input.val();
      if (typeof val !== "string" || val.trim() === "") return;

      const answer = val.trim();
      if (isDuplicate(answer)) return;

      $input.val(answer);
      submit(answer);
      onSubmitted(answer);
    });
  };

  const setupDropD = () => {
    if (document.getElementById("enterdropd-toggle")) return;

    const $toggleButton = $(`
      <span id="enterdropd-toggle" style="position: absolute; right: 44px; top: 50%; transform: translateY(-50%); z-index: 100; display: inline-flex;">
        <button type="button" aria-label="Toggle EnterDropD" aria-pressed="true" tabindex="-1"
          title="EnterDropD: on (Alt+Q)"
          style="width: 24px; height: 24px; padding: 0; border: 0; background: transparent; display: flex; align-items: center; justify-content: center; cursor: pointer;">
          <span class="enterdropd-dot" style="width: 12px; height: 12px; border-radius: 50%; background: ${COLOR_INACTIVE}; transition: background 0.3s; display: block;"></span>
        </button>
      </span>
    `).appendTo("#qpAnswerInputContainer");

    const $toggleButtonElement = $toggleButton.find("button");
    const $dot = $toggleButton.find(".enterdropd-dot");

    if (!document.getElementById("enterdropd-style")) {
      const popoverStyle = document.createElement("style");
      popoverStyle.id = "enterdropd-style";
      popoverStyle.textContent = `
        .enterdropd-popover {
          width: max-content;
          min-width: 320px;
          max-width: min(520px, 80vw) !important;
        }
        .enterdropd-popover .popover-content {
          white-space: normal !important;
          overflow-wrap: anywhere;
          word-break: break-word;
        }
      `;
      document.head.appendChild(popoverStyle);
    }

    const escapeHtml = (str) =>
      str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

    const renderPopoverContent = () => {
      if (sentAnswersThisSong.length === 0) {
        return '<div style="opacity: 0.7;">No answers sent</div>';
      }

      return sentAnswersThisSong
        .map(({ answer, responseTime }) => {
          const time = Number.isFinite(responseTime)
            ? `<span style="white-space: nowrap; opacity: 0.75;">${responseTime}ms</span>`
            : "";
          return `<div style="display: flex; justify-content: space-between; align-items: baseline; gap: 12px; margin-bottom: 2px;"><span style="overflow-wrap: anywhere; word-break: break-word;">${escapeHtml(answer)}</span>${time}</div>`;
        })
        .join("");
    };

    $toggleButton.popover({
      content: renderPopoverContent,
      placement: "top",
      trigger: "hover",
      container: "#qpAnswerInputContainer",
      html: true,
      template:
        '<div class="popover enterdropd-popover" role="tooltip"><div class="arrow"></div><div class="popover-content"></div></div>',
    });

    const popover = $toggleButton.data("bs.popover");
    const refreshPopover = () => {
      if (!popover) return;

      const $tip = popover.tip();
      if ($tip && $tip.hasClass("in")) {
        $tip.find(".popover-content").html(renderPopoverContent());
      }
    };

    const updateButtonColor = (isValid = null) => {
      $toggleButtonElement.attr("aria-pressed", String(active));
      $toggleButtonElement.attr(
        "title",
        active ? "EnterDropD: on (Alt+Q)" : "EnterDropD: off (Alt+Q)"
      );

      if (!active) {
        $dot.css("background", COLOR_INACTIVE);
        return;
      }

      $dot.css("background", isValid === false ? COLOR_INVALID : COLOR_VALID);
    };

    // Each "quiz answer" ack means the server accepted one submission,
    // so the history is built from acks instead of from submit call sites.
    new Listener("quiz answer", (payload) => {
      if (payload?.success === false) return;

      const answer =
        typeof payload?.answer === "string" ? payload.answer.trim() : "";
      if (!answer) return;

      // The ack is the server's confirmation, so the dot also reflects
      // answers submitted outside this script's key handlers.
      updateButtonColor(getAnswerValidity(answer));

      sentAnswersThisSong.push({
        answer,
        responseTime:
          pendingAnswerTimes.length > 0 ? pendingAnswerTimes.shift() : null,
      });
      refreshPopover();
    }).bindListener();

    new Listener("player answered", (data) => {
      if (!Array.isArray(data)) return;

      for (const item of data) {
        const isSelf =
          Array.isArray(item.gamePlayerIds) &&
          item.gamePlayerIds.some((id) => quiz.players[id]?.isSelf);
        if (!isSelf) continue;

        if (!Number.isFinite(item.answerTime)) continue;
        const responseTime = Math.floor(item.answerTime * 1000);

        // Events arrive once per accepted submission, in submission order,
        // so the oldest unanswered entry gets this time. If the event beat
        // the "quiz answer" ack, keep the time for the next ack.
        const entry = sentAnswersThisSong.find(
          (sent) => !Number.isFinite(sent.responseTime)
        );

        if (entry) {
          entry.responseTime = responseTime;
        } else {
          pendingAnswerTimes.push(responseTime);
        }
      }

      refreshPopover();
    }).bindListener();

    new Listener("play next song", () => {
      sentAnswersThisSong = [];
      pendingAnswerTimes = [];
      updateButtonColor();
      refreshPopover();
    }).bindListener();

    const $input = quiz.answerInput.typingInput.$input;

    bindAnswerInput($input, {
      isDuplicate: (answer) => isSameAnswer(answer, getLastSubmittedAnswer()),
      submit: () => quiz.answerInput.submitAnswer(true),
      onSubmitted: (answer) => updateButtonColor(getAnswerValidity(answer)),
      onShiftEnter: (answer) => updateButtonColor(getAnswerValidity(answer)),
    });

    const bindAmqdleInput = () => {
      const $amqdleInput = $("#apAnswerInputField");
      if (!$amqdleInput.length) return false;

      bindAnswerInput($amqdleInput, {
        isBlocked: () => {
          const answerInput =
            typeof amqdleGame !== "undefined" ? amqdleGame?.answerInput : null;
          if (!answerInput) return true;

          return (
            answerInput.disabled ||
            answerInput.$container.hasClass("answered")
          );
        },
        submit: () => {
          if (typeof amqdleGame === "undefined" || !amqdleGame?.answerInput) {
            return;
          }
          amqdleGame.answerInput.submitAnswer();
        },
      });

      return true;
    };

    if (!bindAmqdleInput()) {
      // AMQdle markup may be added after the loading screen, so bind it as
      // soon as the input appears.
      const amqdleBindInterval = setInterval(() => {
        if (!bindAmqdleInput()) return;
        clearInterval(amqdleBindInterval);
      }, 500);
    }

    const toggleEnterDropD = () => {
      active = !active;
      updateButtonColor();
    };

    $toggleButton.on("mousedown", (event) => {
      event.preventDefault();
    });

    $toggleButton.on("click", toggleEnterDropD);

    document.addEventListener("keydown", (event) => {
      if (event.repeat) return;
      if (!event.altKey) return;

      const isQ =
        event.code === "KeyQ" ||
        (event.key && event.key.toLowerCase() === "q");
      if (!isQ) return;

      event.preventDefault();
      toggleEnterDropD();
    });

    updateButtonColor();
  };

  const isQuizDropdown = (instance) => instance?.input?.id === "qpAnswerInput";

  const patchKeepOpen = () => {
    const prototype =
      typeof AmqAwesomeplete === "function" ? AmqAwesomeplete.prototype : null;
    if (
      typeof prototype?.close !== "function" ||
      typeof prototype.select !== "function"
    ) {
      return false;
    }

    // Same flag as the old AMQ Keep Dropdown Open script, so whichever loads
    // first patches and the other one does nothing.
    const flag = "__amqKeepDropDOpenPatched";
    if (prototype[flag]) return true;
    Object.defineProperty(prototype, flag, { value: true, configurable: true });

    const nativeClose = prototype.close;
    const nativeSelect = prototype.select;

    prototype.close = function (reason) {
      // Awesomplete closes itself right after a suggestion is picked. Every
      // other dropdown (settings, report, AMQdle...) must still close.
      if (reason?.reason === "select" && isQuizDropdown(this)) return;

      const result = nativeClose.apply(this, arguments);

      // Cancel a native search that is still running, otherwise it reopens
      // the dropdown when it finishes.
      if (typeof this.searchId === "number") {
        this.searchId++;
        $("#qpAnswerInputLoadingContainer").addClass("hide");
      }

      return result;
    };

    prototype.select = function () {
      const wasOpened = this.isOpened;
      const result = nativeSelect.apply(this, arguments);

      // Safety net: reopen if another handler closed it during selection.
      if (wasOpened && isQuizDropdown(this)) {
        setTimeout(() => {
          const { input, ul } = this;
          // The controller may have replaced this instance in the meantime.
          if (this.isOpened || input.disabled || !ul.isConnected) return;

          if (ul.querySelector("li")) {
            this.open();
          } else {
            this.evaluate();
          }
        }, 0);
      }

      return result;
    };

    return true;
  };

  // Patch before the client builds its dropdowns, without waiting for the
  // loading screen.
  const patchDropdowns = () => {
    const keepOpenReady = patchKeepOpen();
    const speedReady = patchDropdownSpeed();
    return keepOpenReady && speedReady;
  };

  if (!patchDropdowns()) {
    const patchInterval = setInterval(() => {
      if (patchDropdowns()) clearInterval(patchInterval);
    }, 250);
  }

  const loadInterval = setInterval(() => {
    if (!$("#loadingScreen").hasClass("hidden")) return;
    if (!document.getElementById("qpAnswerInputContainer")) return;

    if (document.getElementById("enterdropd-toggle")) {
      clearInterval(loadInterval);
      return;
    }

    if (typeof quiz === "undefined" || !quiz.answerInput?.typingInput?.$input) {
      return;
    }

    clearInterval(loadInterval);
    setupDropD();
  }, 500);
})();
