/*
 * Light and dark mode. Follows the system until the user picks the other one.
 * A classic script loaded in <head>, so the page never flashes in the wrong theme.
 */
(() => {
    const STORAGE_KEY = "sound-analyzer.theme";
    const systemDark = matchMedia("(prefers-color-scheme: dark)");

    function load() {
        try {
            const saved = localStorage.getItem(STORAGE_KEY);
            return saved === "light" || saved === "dark" ? saved : null;
        } catch {
            return null;
        }
    }

    let choice = load();

    const systemTheme = () => (systemDark.matches ? "dark" : "light");
    const currentTheme = () => choice ?? systemTheme();

    function apply() {
        document.documentElement.dataset.theme = currentTheme();
        // The plots are drawn, not styled, so they need to know.
        window.dispatchEvent(new Event("themechange"));
    }

    function toggle() {
        const next = currentTheme() === "dark" ? "light" : "dark";
        // Back to the system's theme means following the system again.
        choice = next === systemTheme() ? null : next;
        try {
            if (choice) {
                localStorage.setItem(STORAGE_KEY, choice);
            } else {
                localStorage.removeItem(STORAGE_KEY);
            }
        } catch (error) {
            console.warn("Couldn't save the theme", error);
        }
        apply();
    }

    apply();
    systemDark.addEventListener("change", apply);
    document.addEventListener("DOMContentLoaded", () => {
        document.getElementById("theme").addEventListener("click", toggle);
    });
})();
