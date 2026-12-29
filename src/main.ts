import "@fontsource-variable/space-grotesk/index.css";
import "@fontsource-variable/jetbrains-mono/index.css";
import "@fontsource/cormorant-garamond/latin-500-italic.css";
import "./styles/base.css";
import "./styles/world.css";
import "./styles/chrome.css";
import "./styles/home.css";
import { attachCanvas, setPage } from "./world/engine";
import { readStill, setStillPreference, subscribeStill } from "./world/motion";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

setPage($("main"));
attachCanvas(document.querySelector<HTMLCanvasElement>(".room-canvas")!);

$("year").textContent = String(new Date().getFullYear());

/* ----------------------------------------------------------- pause motion */

const pause = $("pause");
const showPause = () => {
  const still = readStill();
  pause.textContent = still ? "Play" : "Pause";
  pause.setAttribute("aria-pressed", String(still));
};
pause.addEventListener("click", () => setStillPreference(!readStill()));
subscribeStill(showPause);
showPause();

/* ---------------------------------------------------------------- anchors */

/** Moves keyboard focus with a same-page jump, so the next Tab continues there. */
document.addEventListener("click", (e) => {
  const a = (e.target as Element).closest<HTMLAnchorElement>('a[href^="#"]');
  const target = a && document.getElementById(a.hash.slice(1));
  if (!a || !target) return;
  if (menu.open) menu.close();
  if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
  target.focus({ preventScroll: true });
});

const navLinks = [...document.querySelectorAll<HTMLAnchorElement>(".bar-nav a")];
const inView = new IntersectionObserver(
  (records) => {
    for (const r of records) {
      const link = navLinks.find((a) => a.hash === `#${r.target.id}`);
      if (r.isIntersecting) link?.setAttribute("aria-current", "true");
      else link?.removeAttribute("aria-current");
    }
  },
  { rootMargin: "-50% 0px -50% 0px" }
);
navLinks.forEach((a) => inView.observe($(a.hash.slice(1))));

/* ------------------------------------------------------------------- menu */

const menu = $<HTMLDialogElement>("menu");
const filter = $<HTMLInputElement>("menu-filter");
const entries = [...menu.querySelectorAll<HTMLAnchorElement>("a")];

const applyFilter = () => {
  const q = filter.value.trim().toLowerCase();
  for (const a of entries) a.hidden = !a.textContent!.toLowerCase().includes(q);
  $("menu-empty").hidden = entries.some((a) => !a.hidden);
};
const openMenu = () => {
  filter.value = "";
  applyFilter();
  menu.showModal();
};
$("menu-open").addEventListener("click", openMenu);
filter.addEventListener("input", applyFilter);
// A click on the backdrop lands on the dialog element itself.
menu.addEventListener("click", (e) => e.target === menu && menu.close());
menu.addEventListener("keydown", (e) => {
  const shown = entries.filter((a) => !a.hidden);
  if (e.key === "Enter" && e.target === filter) {
    e.preventDefault();
    shown[0]?.click();
  } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    const at = shown.indexOf(document.activeElement as HTMLAnchorElement) + (e.key === "ArrowDown" ? 1 : -1);
    if (at < 0) filter.focus();
    else shown[at]?.focus();
  }
});
document.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "k") return;
  e.preventDefault();
  if (menu.open) menu.close();
  else openMenu();
});

/* ----------------------------------------------------------------- clocks */

const clock = (timeZone?: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", second: "2-digit" });
const home = clock("Asia/Dhaka");
const you = clock();
const tick = () => {
  const now = new Date();
  $("clock-home").textContent = home.format(now);
  $("clock-you").textContent = you.format(now);
};
tick();
setInterval(tick, 1000);

// Bangladesh is UTC+6 all year.
const gap = 6 + new Date().getTimezoneOffset() / 60;
$("clock-gap").textContent =
  gap === 0 ? "The same time as Barishal" : `${Math.abs(gap)} h ${gap > 0 ? "behind" : "ahead of"} Barishal`;

/* ------------------------------------------------------------- copy email */

const copy = $("copy");
copy.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText("taimiyatahsin1@gmail.com");
    copy.textContent = "Copied";
  } catch {
    copy.textContent = "Copy failed";
  }
  setTimeout(() => (copy.textContent = "Copy email"), 3000);
});

/* -------------------------------------------------------- visitor greeting
   ?name=Rupom (or ?to=, ?visitor=) greets by name for that visit only and is
   never saved. A name typed here is saved in this browser; clearing it brings
   the stranger greeting back. */

const NAME_KEY = "taimiya-visitor-name-v2";
const cleanName = (raw: string | null) =>
  (raw ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40)
    // Letters (Bangla included), spaces, full stop, hyphen and apostrophe only.
    .replace(/[^\p{L}\p{M} .'-]/gu, "")
    .trim();

const params = new URLSearchParams(location.search);
let visitor = cleanName(params.get("name") || params.get("to") || params.get("visitor"));
try {
  // The first version of this feature saved names from links: drop those.
  localStorage.removeItem("taimiya-visitor-name");
  visitor ||= cleanName(localStorage.getItem(NAME_KEY));
} catch {
  // Storage blocked: a name in the link still works.
}

const edit = $("greet-edit");
const form = $<HTMLFormElement>("greet-form");
const nameField = $<HTMLInputElement>("greet-name");
const greet = () => {
  const h = new Date().getHours();
  const hello = h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
  // textContent only: a name from a link can never inject markup.
  $("greet-text").textContent = visitor
    ? `${hello}, ${visitor} — welcome to my portfolio.`
    : "Hi there — make this page yours.";
  edit.textContent = visitor ? "Change" : "Add your name";
};
const editing = (on: boolean) => {
  form.hidden = !on;
  edit.hidden = on;
};
edit.addEventListener("click", () => {
  nameField.value = visitor;
  editing(true);
  nameField.focus();
});
form.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  editing(false);
  edit.focus();
});
form.addEventListener("submit", (e) => {
  e.preventDefault();
  visitor = cleanName(nameField.value);
  try {
    if (visitor) localStorage.setItem(NAME_KEY, visitor);
    else localStorage.removeItem(NAME_KEY);
  } catch {
    // Not saved; the greeting still changes for this visit.
  }
  greet();
  editing(false);
  edit.focus();
});
greet();
$("greet").hidden = false;
