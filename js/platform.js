// What differs between iPhones and Android phones.
export const isAndroid = /Android/.test(navigator.userAgent);
// Android's Back button and gesture. The app keeps as many entries in the
// browser's history as there are pages to go back through, so Back leads up
// one page and leaves the app only from Today. Chrome skips entries that were
// added without a tap, so none is added in advance. iPhones have no Back
// button, and there the history is left alone.
let level = () => 0;
let moving = false;
const at = () => history.state?.level ?? 0;
export function handleBack(levelNow, goUp) {
    if (!isAndroid)
        return;
    level = levelNow;
    addEventListener("popstate", () => {
        if (moving)
            moving = false; // our own history.go()
        else {
            // Newer versions of Chrome close the sheet themselves.
            const open = [...document.querySelectorAll("dialog[open]")].at(-1);
            if (open)
                open.close();
            else
                goUp();
        }
        syncHistory();
    });
    syncHistory();
}
// To be called whenever the page may have changed.
export function syncHistory() {
    if (!isAndroid || moving)
        return;
    const wanted = level();
    while (at() < wanted)
        history.pushState({ level: at() + 1 }, "");
    if (at() > wanted) {
        moving = true;
        history.go(wanted - at());
    }
}
let installPrompt = null;
let onChange = () => undefined;
addEventListener("beforeinstallprompt", e => {
    if (!isAndroid)
        return;
    e.preventDefault();
    installPrompt = e;
    onChange();
});
export const canInstall = () => installPrompt !== null;
export function whenInstallChanges(run) {
    onChange = run;
}
export async function install() {
    const asked = installPrompt;
    installPrompt = null;
    await asked?.prompt();
    onChange();
}
