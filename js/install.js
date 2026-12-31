// Shown in a browser tab instead of the logger: on an iPhone the home screen
// app has its own storage, so hours logged in a tab would not be found there.
import { h } from "./dom.js";
import { canInstall, install, isAndroid, whenInstallChanges } from "./platform.js";
import { Version } from "./version.js";
const step = (...text) => h("li", {}, ...text);
const b = (text) => h("b", {}, text);
const iphoneSteps = () => [
    step("Open this page in ", b("Safari"), "."),
    step("Tap ", b("Share"), " (the square with an arrow). If you do not see it, tap ", b("…"), " first."),
    step("Choose ", b("Add to Home Screen"), ". If there is an ", b("Open as Web App"), " switch, leave it on. Then tap ", b("Add"), "."),
];
const androidSteps = () => [
    step("Open this page in ", b("Chrome"), "."),
    step("Tap ", b("⋮"), " and choose ", b("Install app"), " or ", b("Add to Home screen"), "."),
    step("Tap ", b("Install"), "."),
];
export function installPage() {
    const button = h("button", { class: "primary wide", onclick: () => void install().catch(() => undefined) }, "Install Logline");
    const update = () => { button.hidden = !canInstall(); };
    whenInstallChanges(update);
    update();
    return h("section", { class: "install" }, h("img", { src: "icons/180.png", alt: "", width: "90", height: "90" }), h("h1", {}, "Logline"), h("p", {}, "Logs your work time with one button. Add it to the home screen of your iPhone or Android phone to use it."), button, h("ol", {}, ...(isAndroid ? androidSteps() : iphoneSteps()), step("Open ", b("Logline"), " from the home screen once while online. After that it works offline.")), h("h2", {}, "Where your hours are"), h("p", {}, "Only on your phone. There is no account and nothing is sent anywhere. "
        + (isAndroid
            ? "If you uninstall the app, clear Chrome's site data or lose the phone, your hours can be gone unless you have saved a backup file. "
                + "The app can save one and reminds you once a week."
            : "If you delete the app from the home screen or lose the phone, your hours are gone unless you have saved a backup file. "
                + "The app can save one to Files or iCloud Drive and reminds you once a week.")), h("p", {}, h("a", { href: "manual.html" }, "Read the manual")), h("p", { class: "hint" }, `Version ${Version}`));
}
