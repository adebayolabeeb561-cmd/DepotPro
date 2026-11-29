import { getSettings } from "./services/settingsService.js";
import { setDateFormat } from "./utils.js";

// Applies the saved settings to the whole app: the date format, and the
// business name in the top-right corner. Runs when the app starts and after
// every settings change.
export function applySettingsToApp() {
  let settings;
  try {
    settings = getSettings();
  } catch (error) {
    return; // damaged settings must never stop the app from starting
  }
  setDateFormat(settings.dateFormat);

  const name = document.querySelector(".user-name");
  if (name) name.textContent = settings.businessName;
  const avatar = document.querySelector(".avatar");
  if (avatar) avatar.textContent = [...settings.businessName][0]?.toUpperCase() ?? "D";
}