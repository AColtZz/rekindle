// Rekindle — user.js for script installs (scripts/install.sh, install.ps1); the add-on leaves this one alone.
// Applied on every startup, overrides prefs.js.
// Only switches the theme and add-on technically need. Layout preferences (cards view, sorting,
// rows, …) are NOT here: the add-on sets them once on a fresh profile and never again, so what
// you choose in Betterbird's own settings stays.
// Repo: theme/user.js  (personal prefs go in local/user.local.js)
// Remove a line here AND the matching line in prefs.js to revert it.

// --- Personal userChrome.css files of your own (Rekindle itself does not need it) ---
user_pref("toolkit.legacyUserProfileCustomizations.stylesheets", true);

// --- Search index: the conversation view finds the mails of a thread through it ---
user_pref("mailnews.database.global.indexer.enabled", true);

// --- Add-on (Rekindle): sideloaded from the profile's extensions/ folder ---
user_pref("extensions.autoDisableScopes", 14);         // profile-scope sideloads start enabled
user_pref("browser.dom.window.dump.enabled", true);    // add-on logs to stdout (backup/betterbird.log)
user_pref("extensions.minimalcards.enabled", true);    // scripts/toggle.sh off sets this to false (add-on stays installed, idle)
// Keep the add-on's data (avatars, pins, muted folders) when scripts/toggle.sh off removes it
user_pref("extensions.webextensions.keepStorageOnUninstall", true);
user_pref("extensions.webextensions.keepUuidOnUninstall", true);
