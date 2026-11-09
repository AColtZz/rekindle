// Betterbird — user.js (applied on every startup, overrides prefs.js)
// Repo: theme/user.js  (personal prefs go in local/user.local.js)
// Remove a line here AND the matching line in prefs.js to revert it.

// --- Enable userChrome.css ---
user_pref("toolkit.legacyUserProfileCustomizations.stylesheets", true);

// --- Remove unused features ---
user_pref("mailnews.start_page.enabled", false);       // no start page in the message pane

// --- Layout (vertical 3-pane, card list, like a macOS client) ---
user_pref("mail.pane_config.dynamic", 2);              // folders | list | message
user_pref("mail.threadpane.listview", 0);              // cards instead of table
user_pref("mail.threadpane.cardsview.rowcount", 2);    // sender + subject, one preview line less
user_pref("mail.tabs.drawInTitlebar", true);           // toolbar merges into the title bar
user_pref("mail.tabs.autoHide", true);                 // tab strip only shows with 2+ tabs
user_pref("mail.uidensity", 1);                        // normal density; spacing tuned in CSS
user_pref("mail.showCondensedAddresses", true);        // names, not raw addresses, in the list


// --- Sorting and threading defaults for folders without a saved view ---
user_pref("mailnews.default_view_flags", 5);           // 1 = threaded, +4 = threads always expanded. 64 = grouped by sort (date headers, no threads)
user_pref("mailnews.default_sort_type", 18);           // by date
user_pref("mailnews.default_sort_order", 2);           // newest first

// --- Reading: the message auto-selected after a delete is not marked read for 3s ---
user_pref("mailnews.mark_message_read.delay", true);
user_pref("mailnews.mark_message_read.delay.interval", 3);

// --- Search ---
user_pref("mailnews.database.global.indexer.enabled", true);   // keep the global index on
user_pref("gloda.show_as_list_by_default", true);               // search results as a normal message list, not the facet page

// --- Add-on (Betterbird Minimal Cards): sideloaded from the profile's extensions/ folder ---
user_pref("extensions.autoDisableScopes", 14);         // profile-scope sideloads start enabled
user_pref("browser.dom.window.dump.enabled", true);    // add-on logs to stdout (backup/betterbird.log)
user_pref("extensions.minimalcards.enabled", true);    // scripts/toggle.sh off sets this to false (add-on stays installed, idle)
// Keep the add-on's data (avatars, pins, muted folders) when scripts/toggle.sh off removes it
user_pref("extensions.webextensions.keepStorageOnUninstall", true);
user_pref("extensions.webextensions.keepUuidOnUninstall", true);
