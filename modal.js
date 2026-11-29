import { escapeHtml } from "../utils.js";

// A reusable pop-up window. Any page can call openModal() with a title and
// some HTML. It closes with the X, the Escape key, or a click outside it.
let active = null; // { overlay, previouslyFocused, onKeydown }

export function closeModal() {
  if (!active) return;
  document.removeEventListener("keydown", active.onKeydown);
  active.overlay.remove();
  document.body.style.overflow = ""; // allow page scrolling again
  active.previouslyFocused?.focus?.(); // give focus back to what opened the modal
  active = null;
}

export function openModal({ title, bodyHtml, wide = false }) {
  closeModal(); // never stack two modals

  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  overlay.innerHTML = `
    <div class="modal ${wide ? "modal--wide" : ""}" role="dialog" aria-modal="true"
         aria-labelledby="modal-title">
      <div class="modal-header">
        <h2 id="modal-title">${escapeHtml(title)}</h2>
        <button type="button" class="modal-close" aria-label="Close"><i data-lucide="x"></i></button>
      </div>
      <div class="modal-body">${bodyHtml}</div>
    </div>`;

  const onKeydown = (event) => {
    if (event.key === "Escape") closeModal();
  };

  active = { overlay, previouslyFocused: document.activeElement, onKeydown };
  document.addEventListener("keydown", onKeydown);
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay) closeModal(); // only a click on the dark area
  });
  overlay.querySelector(".modal-close").addEventListener("click", closeModal);

  document.body.appendChild(overlay);
  document.body.style.overflow = "hidden"; // stop the page scrolling behind the modal
  lucide.createIcons();

  // Focus the first form field so the person can start typing straight away.
  overlay.querySelector("input, select, button.btn")?.focus();

  return { body: overlay.querySelector(".modal-body"), close: closeModal };
}