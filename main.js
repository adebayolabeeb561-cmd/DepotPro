import { navigationItems } from "./navigation.js";
import { renderPage } from "./pages.js";
import { applySettingsToApp } from "./branding.js";

// ---------- Grab the elements we need to control ----------
// WHY: we look each one up ONCE here, then reuse the variables below.
const sidebar = document.getElementById("sidebar");
const nav = document.getElementById("nav");
const overlay = document.getElementById("overlay");
const menuButton = document.getElementById("menu-button");
const pageContainer = document.getElementById("page");

// ---------- 1. Build the sidebar menu from navigation.js ----------
function buildSidebar() {
  navigationItems.forEach((item) => {
    const link = document.createElement("a"); // create a new <a> link
    // "#/sales" style addresses let us change pages without reloading.
    // The browser only changes the part after "#", and we listen for that.
    link.href = "#" + item.path;
    link.className = "nav-link";
    link.dataset.path = item.path; // stored so we can find the active link later
    link.innerHTML = `<i data-lucide="${item.icon}"></i><span>${item.label}</span>`;

    // On phones, choosing a page should also close the menu.
    link.addEventListener("click", closeMenu);

    nav.appendChild(link); // put the link inside <nav id="nav">
  });
}

// ---------- 2. Mobile menu open / close ----------
function openMenu() {
  sidebar.classList.add("open"); // CSS slides the sidebar in
  overlay.classList.add("show"); // CSS shows the dark layer
}

function closeMenu() {
  sidebar.classList.remove("open");
  overlay.classList.remove("show");
}

menuButton.addEventListener("click", openMenu);
overlay.addEventListener("click", closeMenu);

// ---------- 3. Simple router ----------
// Reads the address bar (e.g. "http://.../#/sales") and returns "/sales".
// If there is no "#" part, we treat it as the Dashboard ("/").
function getCurrentPath() {
  const hash = window.location.hash.slice(1); // remove the leading "#"
  return hash || "/";
}

// Runs every time the page should change.
function handleRoute() {
  const path = getCurrentPath();
  const item = navigationItems.find((entry) => entry.path === path);

  document.querySelectorAll(".nav-link").forEach((link) => {
    link.classList.toggle("active", link.dataset.path === path);
  });

  renderPage(pageContainer, path, item);

  // WHY here: every time a page is drawn, it may contain new
  // <i data-lucide="..."> tags. This turns them into real icons.
  // It also covers the sidebar icons on first load.
  //lucide.createIcons();
}

// The browser fires "hashchange" whenever the part after # changes.
window.addEventListener("hashchange", handleRoute);

// ---------- 4. Start the app ----------
buildSidebar();
handleRoute(); // draw the first page when the app loads
applySettingsToApp(); // date format and business name, before the first page is drawn

// Turn every <i data-lucide="..."> into a real icon.
// This must run AFTER the sidebar links exist.
//lucide.createIcons();