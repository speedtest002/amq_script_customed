// ==UserScript==
// @name         AMQ Keep Dropdown Open
// @namespace    http://tampermonkey.net/
// @version      1.3
// @description  Keep autocomplete dropdown open when selecting suggestions in AMQ
// @author       peashooter
// @match        https://animemusicquiz.com/*
// @match        https://*.animemusicquiz.com/*
// @downloadURL  https://github.com/speedtest002/amq_script_customed/raw/refs/heads/main/amqKeepDropDOpen.user.js
// @updateURL    https://github.com/speedtest002/amq_script_customed/raw/refs/heads/main/amqKeepDropDOpen.user.js
// @grant        none
// ==/UserScript==

(() => {
    "use strict";

    const PATCH_FLAG = "__amqKeepDropDOpenPatched";
    const QUIZ_INPUT_ID = "qpAnswerInput";
    const QUIZ_CONTAINER_ID = "qpAnswerInputContainer";

    const getAmqAwesomeplete = () => {
        try {
            if (typeof AmqAwesomeplete === "function") {
                return AmqAwesomeplete;
            }
        } catch (e) {
            // Not defined in this scope yet.
        }

        try {
            if (window.AmqAwesomeplete) {
                return window.AmqAwesomeplete;
            }
        } catch (e) {
            // Ignore inaccessible window.
        }

        try {
            if (typeof unsafeWindow !== "undefined" && unsafeWindow.AmqAwesomeplete) {
                return unsafeWindow.AmqAwesomeplete;
            }
        } catch (e) {
            // Ignore sandbox restrictions.
        }

        return null;
    };

    const isQuizDropdown = (instance) => {
        const input = instance && instance.input;
        if (!input) {
            return false;
        }
        if (input.id === QUIZ_INPUT_ID) {
            return true;
        }
        return (
            typeof input.closest === "function" &&
            input.closest(`#${QUIZ_CONTAINER_ID}`) !== null
        );
    };

    // Other widgets also use AmqAwesomeplete (settings filters, report
    // feedback, AMQdle...), so automatic reopen only applies to the quiz input.
    const reopenAfterSelection = (instance) => {
        if (!isQuizDropdown(instance)) {
            return;
        }

        setTimeout(() => {
            const input = instance.input;
            const ul = instance.ul;
            if (!input || input.disabled || !ul) {
                return;
            }
            if (!document.documentElement.contains(ul)) {
                // The shared autoCompleteController destroyed and recreated
                // the instance in the meantime.
                return;
            }
            if (instance.isOpened) {
                return;
            }

            if (ul.querySelector("li")) {
                instance.open();
            } else {
                instance.evaluate();
            }
        }, 0);
    };

    const patch = (AmqAwesomeplete) => {
        const prototype = AmqAwesomeplete && AmqAwesomeplete.prototype;
        if (
            !prototype ||
            typeof prototype.close !== "function" ||
            typeof prototype.select !== "function"
        ) {
            return false;
        }
        if (prototype[PATCH_FLAG]) {
            return true;
        }

        Object.defineProperty(prototype, PATCH_FLAG, {
            value: true,
            configurable: true,
        });

        const originalClose = prototype.close;
        const originalSelect = prototype.select;

        prototype.close = function (reason) {
            // Awesomplete closes itself right after a suggestion is picked.
            // Swallow only that close, and only for the quiz dropdown; every
            // other AmqAwesomeplete (settings, report, AMQdle...) must close.
            if (reason && reason.reason === "select" && isQuizDropdown(this)) {
                return;
            }

            const result = originalClose.apply(this, arguments);

            // Invalidate any suggestion search that is still running and
            // clear the loading spinner, same as the original script.
            if (typeof this.searchId === "number") {
                this.searchId++;
                try {
                    $("#qpAnswerInputLoadingContainer").addClass("hide");
                } catch (e) {
                    // jQuery / element not available; ignore.
                }
            }

            return result;
        };

        prototype.select = function () {
            const wasOpened = this.isOpened;
            const result = originalSelect.apply(this, arguments);

            // Safety net: if another handler closes the dropdown right after
            // selection, reopen it on the next tick.
            if (wasOpened) {
                reopenAfterSelection(this);
            }

            return result;
        };

        console.info("[KeepDropDOpen] AmqAwesomeplete patched");
        return true;
    };

    // Don't wait for a specific loading screen step; retry until the client
    // has built AmqAwesomeplete and its prototype.
    const patchInterval = setInterval(() => {
        const AmqAwesomeplete = getAmqAwesomeplete();
        if (AmqAwesomeplete && patch(AmqAwesomeplete)) {
            clearInterval(patchInterval);
        }
    }, 250);

    // Try immediately so a fast load does not wait for the first tick.
    const AmqAwesomeplete = getAmqAwesomeplete();
    if (AmqAwesomeplete && patch(AmqAwesomeplete)) {
        clearInterval(patchInterval);
    }
})();
