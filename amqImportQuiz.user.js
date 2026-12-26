// ==UserScript==
// @name         AMQ Import/Export custom quiz
// @namespace    http://tampermonkey.net/
// @version      1.4
// @description  Import/export custom quiz in a click (import loads the quiz into the builder)
// @author       peashooter
// @match        https://animemusicquiz.com/*
// @match        https://*.animemusicquiz.com/*
// @downloadURL  https://github.com/speedtest002/amq_script_customed/raw/refs/heads/main/amqImportQuiz.user.js
// @updateURL    https://github.com/speedtest002/amq_script_customed/raw/refs/heads/main/amqImportQuiz.user.js
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
    "use strict";

    const BUTTON_IDS = {
        export: "cqcQuizExportButton",
        import: "cqcQuizImportButton",
        bliss: "cqcQuizImportBliss",
    };

    function getCreator() {
        const creator = window.customQuizCreator;
        if (!creator || !creator.builder || !creator.tagContainer) {
            return null;
        }
        return creator;
    }

    function notify(title, text) {
        try {
            if (typeof window.messageDisplayer !== "undefined" && window.messageDisplayer.displayMessage) {
                window.messageDisplayer.displayMessage(title, text || "");
                return;
            }
        } catch (_) {
            // fall through to console
        }
        console.log("[AMQ Import/Export] " + title + (text ? ": " + text : ""));
    }

    function normalize(value) {
        return String(value || "")
            .replace(/[\u2018\u2019]/g, "'")
            .replace(/[\u201c\u201d]/g, '"')
            .replace(/\s+/g, " ")
            .trim()
            .toLowerCase();
    }

    function findSong(songName, artistName) {
        const lcSong = normalize(songName);
        const lcArtist = normalize(artistName);
        const cache = window.libraryCacheHandler && window.libraryCacheHandler.animeCache;
        if (!cache || !Object.keys(cache).length) return [];
        const results = [];
        for (const animeEntry of Object.values(cache)) {
            for (const entry of animeEntry.allSongEtnries || []) {
                const songEntry = entry.songEntry;
                if (!songEntry) continue;
                const sName = normalize(songEntry.name);
                const aName = normalize(songEntry.artist && songEntry.artist.name);
                if (sName === lcSong && aName === lcArtist) {
                    results.push({
                        annSongId: entry.annSongId,
                        annId: entry.annId,
                        songName: songEntry.name,
                        artistName: (songEntry.artist && songEntry.artist.name) || "",
                    });
                }
            }
        }
        return results;
    }

    function readJsonFile(file, callback) {
        const reader = new FileReader();
        reader.onload = (event) => {
            try {
                // Strip UTF-8 BOM, which JSON.parse does not accept.
                const text = String(event.target.result).replace(/^\uFEFF/, "");
                callback(null, JSON.parse(text));
            } catch (error) {
                callback(error);
            }
        };
        reader.onerror = () => callback(reader.error || new Error("Cannot read file"));
        reader.readAsText(file);
    }

    function pickJsonFile(callback) {
        // Clean up inputs left over from a cancelled file dialog.
        $("input.amqQuizImportFile").remove();

        const $input = $('<input class="amqQuizImportFile" type="file" accept=".json,application/json" style="display:none">');
        $("body").append($input);

        $input.on("change", function () {
            const file = this.files && this.files[0];
            $input.remove();
            if (!file) return;
            readJsonFile(file, (error, data) => callback(error, data, file));
        });

        $input.trigger("click");
    }

    function baseName(file) {
        return (file && file.name ? file.name : "quiz").replace(/\.json$/i, "");
    }

    /**
     * Load a quiz save into the client's quiz builder instead of saving it behind
     * the scenes. The builder is the source of truth the client uses when the
     * user clicks Save, so the imported quiz is visible and can be reviewed first.
     */
    function loadQuizIntoCreator(rawSave, fallbackName) {
        const creator = getCreator();
        if (!creator) {
            throw new Error("Quiz creator chưa sẵn sàng, hãy mở lại Quiz Builder và thử lại.");
        }
        if (!rawSave || typeof rawSave !== "object" || Array.isArray(rawSave)) {
            throw new Error("File JSON không phải là một quiz save (thiếu object gốc).");
        }
        if (!Array.isArray(rawSave.ruleBlocks)) {
            throw new Error("File JSON không có mảng ruleBlocks.");
        }

        const ruleBlocks = rawSave.ruleBlocks
            .filter((ruleBlock) => ruleBlock && typeof ruleBlock === "object")
            .map((ruleBlock) => {
                return Object.assign({}, ruleBlock, {
                    blocks: Array.isArray(ruleBlock.blocks) ? ruleBlock.blocks : [],
                });
            });

        if (!ruleBlocks.length) {
            throw new Error("Quiz không có rule block nào để import.");
        }

        const save = {
            name: typeof rawSave.name === "string" && rawSave.name.trim() ? rawSave.name.trim() : fallbackName,
            description: typeof rawSave.description === "string" ? rawSave.description : "",
            tags: Array.isArray(rawSave.tags) ? rawSave.tags : [],
            ruleBlocks: ruleBlocks,
            ruleBlockRandomOrder: rawSave.ruleBlockRandomOrder === true,
        };

        try {
            creator.builder.reset();
            creator.builder.loadQuiz(save.ruleBlocks);
            creator.builder.randomOrderEnabled = save.ruleBlockRandomOrder;
            creator.$nameInput.val(save.name);
            creator.$descriptionInput.val(save.description);
            creator.tagContainer.resetAll();
            save.tags.forEach((tagId) => creator.tagContainer.selectTag(tagId));
            // Force the client's Save button to actually persist the imported quiz.
            creator.currentSaveString = "";
        } catch (error) {
            creator.builder.reset();
            throw error;
        }

        return creator;
    }

    function exportQuiz() {
        const $saveButton = $("#cqcQuizCreatorSaveButton");
        const $container = $("#cqcQuizCreatorButtonContainer");
        if (!$saveButton.length || !$container.length || $("#" + BUTTON_IDS.export).length) return;

        const $exportBtn = $(`
            <div id="${BUTTON_IDS.export}" class="cqcQuizCreatorButton rightTiltButton clickAble">
                <i class="fa fa-floppy-o" aria-hidden="true"></i>
                <div>Export</div>
            </div>
        `);

        $saveButton.after($exportBtn);

        $exportBtn.on("click", () => {
            try {
                const creator = getCreator();
                if (!creator) {
                    throw new Error("Quiz creator chưa sẵn sàng.");
                }

                const json = creator.generateQuizSave();
                const fileName = ((json.name || "quiz").replace(/[\\/:*?"<>|]+/g, "_").trim() || "quiz") + ".json";

                const blob = new Blob([JSON.stringify(json, null, 2)], { type: "application/json" });
                const url = URL.createObjectURL(blob);

                const a = document.createElement("a");
                a.href = url;
                a.download = fileName;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);

                URL.revokeObjectURL(url);
            } catch (err) {
                console.error("Export failed:", err);
                notify("Export thất bại", err.message);
            }
        });
    }

    function importQuiz() {
        const $saveButton = $("#cqcQuizCreatorSaveButton");
        const $container = $("#cqcQuizCreatorButtonContainer");
        if (!$saveButton.length || !$container.length || $("#" + BUTTON_IDS.import).length) return;

        const $importBtn = $(`
            <div id="${BUTTON_IDS.import}" class="cqcQuizCreatorButton rightTiltButton clickAble">
                <i class="fa fa-upload" aria-hidden="true"></i>
                <div>Import</div>
            </div>
        `);
        $saveButton.after($importBtn);

        $importBtn.on("click", () => {
            pickJsonFile((error, data, file) => {
                try {
                    if (error) throw error;
                    loadQuizIntoCreator(data, baseName(file));
                    notify("Import thành công", "Đã nạp quiz vào builder. Kiểm tra rồi bấm Save để lưu.");
                } catch (err) {
                    console.error("Import failed:", err);
                    notify("Import thất bại", err.message);
                }
            });
        });
    }

    function importBlissfulyoshi() {
        const $saveButton = $("#cqcQuizCreatorSaveButton");
        const $container = $("#cqcQuizCreatorButtonContainer");
        if (!$saveButton.length || !$container.length || $("#" + BUTTON_IDS.bliss).length) return;

        const $blissBtn = $(`
            <div id="${BUTTON_IDS.bliss}" class="cqcQuizCreatorButton rightTiltButton clickAble">
                <i class="fa fa-upload" aria-hidden="true"></i>
                <div>Import Blissfulyoshi</div>
            </div>
        `);
        $saveButton.after($blissBtn);

        $blissBtn.on("click", () => {
            const cache = window.libraryCacheHandler && window.libraryCacheHandler.animeCache;
            if (!cache || !Object.keys(cache).length) {
                notify("Chưa tải xong library", "Hãy đóng rồi mở lại Quiz Builder để tải library, sau đó thử lại.");
                return;
            }

            pickJsonFile((error, data, file) => {
                try {
                    if (error) throw error;
                    if (!Array.isArray(data)) {
                        throw new Error("File Blissfulyoshi phải là một mảng JSON.");
                    }

                    const ids = [];
                    const missing = [];
                    for (const entry of data) {
                        if (!entry || !entry.songName || !entry.artist) continue;
                        const results = findSong(entry.songName, entry.artist);
                        if (results.length) {
                            ids.push(results[0].annSongId);
                        } else {
                            missing.push(entry.songName + " - " + entry.artist);
                        }
                    }

                    if (!ids.length) {
                        throw new Error("Không tìm thấy bài nào trong library khớp với file.");
                    }

                    const guessTime = ids.length === 85 ? 15 : 20;
                    const quizSave = {
                        name: "Ranked import",
                        description: "Imported from " + baseName(file) + ".json",
                        tags: [],
                        ruleBlocks: [
                            {
                                randomOrder: false,
                                songCount: Math.min(ids.length, 250),
                                guessTime: { guessTime: guessTime, extraGuessTime: 0 },
                                samplePoint: { samplePoint: [0, 100] },
                                playBackSpeed: { playBackSpeed: 1 },
                                blocks: ids.map((id) => ({ annSongId: id })),
                                duplicates: true,
                                guessModes: { song: true, blurVideo: false, tinyVideo: false },
                            },
                        ],
                        ruleBlockRandomOrder: false,
                    };

                    loadQuizIntoCreator(quizSave, "Ranked import");
                    const detail =
                        "Đã nạp " +
                        ids.length +
                        "/" +
                        data.length +
                        " bài vào builder. Kiểm tra rồi bấm Save để lưu." +
                        (missing.length ? " " + missing.length + " bài không khớp library." : "");
                    notify("Import Blissfulyoshi thành công", detail);
                } catch (err) {
                    console.error("Blissfulyoshi import failed:", err);
                    notify("Import Blissfulyoshi thất bại", err.message);
                }
            });
        });
    }

    let setupDone = false;
    let setupObserver = null;
    let setupInterval = null;

    function setup() {
        if (setupDone) return;
        if (!document.getElementById("cqcQuizCreatorSaveButton") || !document.getElementById("cqcQuizCreatorButtonContainer")) {
            return;
        }
        setupDone = true;
        if (setupObserver) {
            setupObserver.disconnect();
            setupObserver = null;
        }
        if (setupInterval) {
            clearInterval(setupInterval);
            setupInterval = null;
        }
        exportQuiz();
        importQuiz();
        importBlissfulyoshi();
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", setup, { once: true });
    } else {
        setup();
    }

    if (!setupDone) {
        setupObserver = new MutationObserver(setup);
        setupObserver.observe(document.documentElement, { childList: true, subtree: true });
        setupInterval = setInterval(setup, 1000);
    }
})();
