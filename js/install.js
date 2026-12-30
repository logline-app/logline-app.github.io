// Shown in a browser tab instead of the logger: the home screen app has its
// own storage, so hours logged in a tab would not be found there.
import { h } from "./dom.js";
import { Version } from "./version.js";
export function installPage() {
    const step = (...text) => h("li", {}, ...text);
    const b = (text) => h("b", {}, text);
    return h("section", { class: "install" }, h("img", { src: "icons/180.png", alt: "", width: "90", height: "90" }), h("h1", {}, "Logline"), h("p", {}, "Logs your work time with one button. Add it to the home screen of your iPhone to use it."), h("ol", {}, step("Open this page in ", b("Safari"), "."), step("Tap ", b("Share"), " (the square with an arrow). If you do not see it, tap ", b("…"), " first."), step("Choose ", b("Add to Home Screen"), ". If there is an ", b("Open as Web App"), " switch, leave it on. Then tap ", b("Add"), "."), step("Open ", b("Logline"), " from the home screen once while online. After that it works offline.")), h("h2", {}, "Where your hours are"), h("p", {}, "Only on your phone. There is no account and nothing is sent anywhere. "
        + "If you delete the app from the home screen or lose the phone, your hours are gone unless you have saved a backup file. "
        + "The app can save one to Files or iCloud Drive and reminds you once a week."), h("p", {}, h("a", { href: "manual.html" }, "Read the manual")), h("p", { class: "hint" }, `Version ${Version}`));
}
