// Small helpers for building the page. Text is always set as text, never
// as HTML, so names typed by the user cannot become markup.
export function h(tag, props = {}, ...children) {
    const el = document.createElement(tag);
    for (const [name, value] of Object.entries(props)) {
        if (typeof value === "function")
            el.addEventListener("click", value);
        else if (value === true)
            el.setAttribute(name, "");
        else if (value !== false && value !== undefined)
            el.setAttribute(name === "label" ? "aria-label" : name, value);
    }
    el.append(...children.filter((c) => c !== null && c !== false && c !== undefined));
    return el;
}
const Shapes = {
    play: "M7 4.5v15l13-7.5z",
    pause: "M6 4.5h4.2v15H6zM13.8 4.5H18v15h-4.2z",
    attention: "M12 3 1.8 20.5h20.4zM11 9.5h2v5.5h-2zm0 7h2v2h-2z",
    previous: "M15.500 4 17.300 5.800 11.100 12l6.200 6.200-1.800 1.800-8-8z",
    next: "M8.500 4 6.700 5.800 12.900 12l-6.200 6.200 1.800 1.800 8-8z",
    home: "M12 3 2.500 11.200h2.700V20h5v-5.800h3.600V20h5v-8.800h2.700z",
    today: "M12 2.5a9.5 9.5 0 1 0 0 19 9.5 9.5 0 0 0 0-19zm0 2.2a7.3 7.3 0 1 1 0 14.6 7.3 7.3 0 0 1 0-14.6zM11 7v5.6l4 2.4 1.1-1.8-3-1.8V7z",
    reports: "M3 19h18v2H3zM4.500 11h3.500v6.500H4.500zM10.200 4h3.500v13.500h-3.500zM16 8h3.500v9.500H16z",
    projects: "M3 5h4v4H3zm6.5 1h11.5v2H9.5zM3 10h4v4H3zm6.5 1h11.5v2H9.5zM3 15h4v4H3zm6.5 1h11.5v2H9.5z",
    daysoff: "M6.500 2.500h2.200V5h6.600V2.500h2.200V5H21v16H3V5h3.500zM5.200 9.700v9.100h13.600V9.700zM7.500 12h3.500v3.500H7.500z",
    backup: "M12 2.5 6.5 8l1.5 1.5 2.9-2.9V15h2.2V6.6L16 9.5 17.500 8zM4 12v9h16v-9h-2.200v6.800H6.200V12z",
};
// An SVG element. Its looks come from the style sheet.
export function s(tag, attributes, ...children) {
    const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [name, value] of Object.entries(attributes))
        el.setAttribute(name, String(value));
    el.append(...children);
    return el;
}
export const icon = (name) => s("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, s("path", { d: Shapes[name], "fill-rule": "evenodd" }));
export function swatch(color) {
    const el = h("span", { class: "swatch" });
    el.style.setProperty("--swatch", color);
    return el;
}
export function field(label, input) {
    return h("label", { class: "field" }, h("span", {}, label), input);
}
// A dialog. The first action is also what Enter does.
export function sheet(title, body, actions) {
    const error = h("p", { class: "error", role: "alert" });
    let busy = false;
    const act = async (a) => {
        if (busy)
            return;
        busy = true;
        try {
            await a.run?.();
            dialog.close();
        }
        catch (e) {
            error.textContent = message(e);
        }
        finally {
            busy = false;
        }
    };
    const buttons = [...actions, { text: "Cancel" }].map((a, i) => h("button", { class: a.kind ?? "", type: i === 0 ? "submit" : "button",
        onclick: i === 0 ? undefined : () => void act(a) }, a.text));
    // showModal() focuses the first control, and on an iPhone that opens the
    // time picker, even if the focus is taken away at once. So the title gets
    // the focus, unless a field asks for it.
    const wantsFocus = body.some(c => c instanceof Element && c.querySelector("[autofocus]"));
    const heading = h("h2", wantsFocus ? {} : { tabindex: "-1", autofocus: true }, title);
    // The checks and their messages are the app's own, not the browser's.
    const form = h("form", { novalidate: true }, heading, ...body, error, h("div", { class: "actions" }, ...buttons));
    form.addEventListener("submit", e => {
        e.preventDefault();
        void act(actions[0]);
    });
    const dialog = h("dialog", { "aria-label": title }, form);
    dialog.addEventListener("close", () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
}
export const message = (e) => (e instanceof Error ? e.message : String(e));
