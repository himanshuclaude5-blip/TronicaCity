/**
 * Tronica City – lead backend (Google Apps Script)
 * ------------------------------------------------
 * Receives the three website forms, saves each enquiry to this Google Sheet,
 * sends the buyer a WhatsApp message, and alerts the sales team.
 *
 *   Price List & Brochure  -> "Leads" tab        + WhatsApp with brochure PDF and price list link
 *   Book Site Visit        -> "Site Visits" tab  + WhatsApp "request received"
 *                             (marking Status = Confirmed sends a confirmation WhatsApp)
 *   Reserve with EOI       -> "EOI" tab          + WhatsApp "team will call you"
 *
 * Setup steps are in SETUP.md. Settings live in Script Properties (never in the website).
 */

/* ============================================================
 * 1. SETTINGS
 * Fill in the values you have, run saveSettings() once, then
 * delete the API key/token values from this file again.
 * Anything left empty here is not changed.
 * ============================================================ */
const SETTINGS_TO_SAVE = {
  SHEET_ID: '',                    // only needed if the script is NOT created from the sheet (Extensions → Apps Script)
  WA_PROVIDER: 'none',             // 'none' (save only), 'aisensy' or 'meta'

  // AiSensy (if WA_PROVIDER = 'aisensy'): API key + the names of your 5 API campaigns
  AISENSY_API_KEY: '',
  AISENSY_CAMPAIGN_BROCHURE: '',
  AISENSY_CAMPAIGN_VISIT: '',
  AISENSY_CAMPAIGN_VISIT_CONFIRMED: '',
  AISENSY_CAMPAIGN_EOI: '',
  AISENSY_CAMPAIGN_TEAM: '',       // optional: team alerts on WhatsApp

  // Meta WhatsApp Cloud API (if WA_PROVIDER = 'meta')
  META_TOKEN: '',
  META_PHONE_NUMBER_ID: '',

  // Files and contact details used in the messages
  BROCHURE_PDF_URL: '',            // public link to the brochure PDF
  PRICE_LIST_URL: '',              // public link to the price list PDF
  SALES_PHONE: '',                 // e.g. +91 98XXX XXXXX
  SITE_ADDRESS: '',                // site office address / Google Maps link

  // Team alerts
  TEAM_EMAILS: '',                 // comma separated
  TEAM_WHATSAPP: '',               // optional, comma separated 10-digit numbers

  // Testing
  TEST_PHONE: ''                   // your own 10-digit number for testWhatsApp()
};

/** Defaults used when a setting is not saved. */
const DEFAULTS = {
  WA_PROVIDER: 'none',
  PRICE_PER_SQFT: '5490',
  META_API_VERSION: 'v21.0',
  META_LANG: 'en',
  TPL_BROCHURE: 'tc_price_brochure',
  TPL_VISIT: 'tc_visit_request',
  TPL_VISIT_CONFIRMED: 'tc_visit_confirmed',
  TPL_EOI: 'tc_eoi_request',
  TPL_TEAM: 'tc_team_alert',
  MAX_WHATSAPP_PER_HOUR: '60',     // safety cap so form spam can't run up WhatsApp costs
  TIMEZONE: 'Asia/Kolkata'
};

/* ============================================================
 * 2. PROJECT DATA
 * ============================================================ */
const CONFIGS = {
  '2 BHK – 1,100 sq. ft.': 1100,
  '2 BHK + Study – 1,260 sq. ft.': 1260,
  '3 BHK – 1,435 sq. ft.': 1435,
  '3 BHK + Dress – 1,770 sq. ft.': 1770
};
const VISIT_SLOTS = ['10:00 AM – 12:00 PM', '12:00 PM – 2:00 PM', '2:00 PM – 4:00 PM', '4:00 PM – 6:00 PM'];
const EOI_AMOUNTS = ['₹2 Lakh', '₹5 Lakh'];

/** Sheet layouts: [key, column header]. Keys match the record built in doPost. */
const SHEETS = {
  brochure: {
    name: 'Leads',
    columns: [
      ['received', 'Received'], ['name', 'Name'], ['phone', 'Phone'], ['config', 'Interested In'],
      ['price', 'Est. Basic Price'], ['status', 'Status'], ['assigned', 'Assigned To'], ['notes', 'Notes'],
      ['wa', 'WhatsApp to Buyer'], ['source', 'Form'], ['utm_source', 'UTM Source'],
      ['utm_campaign', 'UTM Campaign'], ['page', 'Page']
    ],
    statuses: ['New', 'Contacted', 'Interested', 'Visit Booked', 'Not Interested']
  },
  visit: {
    name: 'Site Visits',
    columns: [
      ['received', 'Received'], ['name', 'Name'], ['phone', 'Phone'], ['config', 'Interested In'],
      ['visitDate', 'Visit Date'], ['visitSlot', 'Time Slot'], ['status', 'Status'], ['assigned', 'Assigned To'],
      ['notes', 'Notes'], ['wa', 'Request WhatsApp'], ['waConfirm', 'Confirmation WhatsApp'],
      ['source', 'Form'], ['utm_source', 'UTM Source'], ['utm_campaign', 'UTM Campaign']
    ],
    statuses: ['New', 'Confirmed', 'Rescheduled', 'Visited', 'No-show', 'Cancelled']
  },
  eoi: {
    name: 'EOI',
    columns: [
      ['received', 'Received'], ['name', 'Name'], ['phone', 'Phone'], ['config', 'Interested In'],
      ['eoiAmount', 'EOI Amount'], ['status', 'Status'], ['assigned', 'Assigned To'], ['notes', 'Notes'],
      ['wa', 'WhatsApp to Buyer'], ['source', 'Form'], ['utm_source', 'UTM Source'], ['utm_campaign', 'UTM Campaign']
    ],
    statuses: ['New', 'Contacted', 'Docs Pending', 'EOI Received', 'Cancelled']
  }
};
const TYPE_LABEL = { brochure: 'Price List & Brochure', visit: 'Site Visit', eoi: 'EOI Reservation' };

/* ============================================================
 * 3. WEB ENDPOINT
 * ============================================================ */

/** Health check: open the web app URL in a browser to see this. */
function doGet() {
  return json_({ ok: true, service: 'Tronica City lead endpoint' });
}

/** Website forms post here. */
function doPost(e) {
  let input;
  try {
    input = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ ok: false, error: 'Invalid request' });
  }

  // Spam trap: bots fill the hidden "website" field. Pretend success, save nothing.
  if (input.website) return json_({ ok: true, whatsapp: 'skipped' });

  const v = validate_(input);
  if (v.error) return json_({ ok: false, error: v.error });
  const lead = v.lead;

  const cfg = settings_();
  const record = {
    received: new Date(),
    name: lead.name,
    phone: displayPhone_(lead.phone),
    config: lead.config,
    price: lead.price,
    visitDate: lead.visitDate ? parseIsoDate_(lead.visitDate) : '',
    visitSlot: lead.visitSlot,
    eoiAmount: lead.eoiAmount,
    status: 'New',
    source: lead.source,
    page: lead.page,
    utm_source: lead.utm_source,
    utm_campaign: lead.utm_campaign,
    wa: ''
  };

  // Is this a repeat of the same request in the last 10 minutes? Save it, but don't message again.
  const cache = CacheService.getScriptCache();
  const dupKey = 'dup:' + lead.type + ':' + lead.phone;
  const isDuplicate = !!cache.get(dupKey);

  // Write the row (locked, so two submissions at the same moment don't collide)
  const lock = LockService.getScriptLock();
  let sheet, row;
  try {
    lock.waitLock(20000);
    sheet = getSheet_(lead.type);
    row = appendRecord_(sheet, lead.type, record);
    cache.put(dupKey, '1', 600);
  } finally {
    lock.releaseLock();
  }

  // WhatsApp to the buyer
  let waStatus;
  if (isDuplicate) {
    waStatus = 'skipped';
    setCell_(sheet, lead.type, row, 'wa', 'Not sent – repeat request within 10 min');
  } else {
    const result = sendBuyerMessage_(lead, cfg);
    waStatus = result.status;
    setCell_(sheet, lead.type, row, 'wa', result.note);
  }

  // Alert the team (never blocks the buyer's response)
  try {
    alertTeam_(lead, record, cfg, isDuplicate);
  } catch (err) {
    console.error('Team alert failed: ' + err);
  }

  return json_({ ok: true, whatsapp: waStatus });
}

/* ============================================================
 * 4. VALIDATION
 * ============================================================ */
function validate_(input) {
  const type = String(input.type || '');
  if (!SHEETS[type]) return { error: 'Unknown form type' };

  const name = String(input.name || '').replace(/\s+/g, ' ').trim();
  if (!/^[\p{L}\p{M} .'-]{2,80}$/u.test(name)) return { error: 'Please enter a valid name' };

  const phone = String(input.phone || '').replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');
  if (!/^[6-9]\d{9}$/.test(phone)) return { error: 'Please enter a valid 10-digit mobile number' };

  const config = String(input.config || '');
  if (!CONFIGS[config]) return { error: 'Please choose a configuration' };

  if (input.consent !== true) return { error: 'Consent is required' };

  const lead = {
    type: type, name: name, phone: phone, config: config,
    price: formatPrice_(CONFIGS[config] * Number(setting_('PRICE_PER_SQFT'))),
    visitDate: '', visitSlot: '', eoiAmount: '',
    source: clean_(input.source, 80),
    page: clean_(input.page, 200),
    utm_source: clean_(input.utm_source, 80),
    utm_campaign: clean_(input.utm_campaign, 120)
  };

  if (type === 'visit') {
    const d = String(input.visitDate || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return { error: 'Please choose a visit date' };
    const tz = setting_('TIMEZONE');
    const today = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
    const max = Utilities.formatDate(new Date(Date.now() + 61 * 864e5), tz, 'yyyy-MM-dd');
    if (d <= today || d > max) return { error: 'Please choose a date between tomorrow and the next 60 days' };
    if (VISIT_SLOTS.indexOf(input.visitSlot) < 0) return { error: 'Please choose a time slot' };
    lead.visitDate = d;
    lead.visitSlot = input.visitSlot;
  }

  if (type === 'eoi') {
    if (EOI_AMOUNTS.indexOf(input.eoiAmount) < 0) return { error: 'Please choose an EOI amount' };
    lead.eoiAmount = input.eoiAmount;
  }

  return { lead: lead };
}

/* ============================================================
 * 5. WHATSAPP MESSAGES
 * Each template's variables must be in exactly this order.
 * ============================================================ */
function sendBuyerMessage_(lead, cfg) {
  const tz = cfg.TIMEZONE;
  let key, params, media = null;

  if (lead.type === 'brochure') {
    key = 'BROCHURE';
    // {{1}} name, {{2}} home, {{3}} estimated basic price, {{4}} price list link
    params = [firstName_(lead.name), lead.config, lead.price, cfg.PRICE_LIST_URL || 'on request'];
    if (cfg.BROCHURE_PDF_URL) media = { url: cfg.BROCHURE_PDF_URL, filename: 'Tronica-City-Brochure.pdf' };
  } else if (lead.type === 'visit') {
    key = 'VISIT';
    // {{1}} name, {{2}} home, {{3}} date, {{4}} time slot
    params = [firstName_(lead.name), lead.config, prettyDate_(parseIsoDate_(lead.visitDate), tz), lead.visitSlot];
  } else {
    key = 'EOI';
    // {{1}} name, {{2}} home, {{3}} EOI amount, {{4}} sales phone
    params = [firstName_(lead.name), lead.config, lead.eoiAmount, cfg.SALES_PHONE || 'our sales team'];
  }
  return sendWhatsApp_(key, lead.phone, lead.name, params, media, cfg);
}

/**
 * Sends one template message. Returns {status: 'sent'|'skipped'|'failed', note: text for the sheet}.
 * key: BROCHURE | VISIT | VISIT_CONFIRMED | EOI | TEAM
 */
function sendWhatsApp_(key, phone10, userName, params, media, cfg) {
  const provider = String(cfg.WA_PROVIDER || 'none').toLowerCase();
  if (provider === 'none') return { status: 'skipped', note: 'Not sent – WhatsApp not set up yet' };

  if (!withinHourlyCap_(cfg)) {
    return { status: 'skipped', note: 'Not sent – hourly WhatsApp limit reached (check for spam)' };
  }

  try {
    let res;
    if (provider === 'aisensy') res = sendAiSensy_(key, phone10, userName, params, media, cfg);
    else if (provider === 'meta') res = sendMeta_(key, phone10, params, media, cfg);
    else return { status: 'failed', note: 'Failed – unknown WA_PROVIDER "' + provider + '"' };
    return res;
  } catch (err) {
    console.error('WhatsApp error: ' + err);
    return { status: 'failed', note: 'Failed – ' + String(err).slice(0, 150) };
  }
}

/** AiSensy Campaign API: https://wiki.aisensy.com/en/articles/11501889-api-reference-docs */
function sendAiSensy_(key, phone10, userName, params, media, cfg) {
  const campaign = cfg['AISENSY_CAMPAIGN_' + key];
  if (!cfg.AISENSY_API_KEY || !campaign) {
    return { status: 'skipped', note: 'Not sent – AiSensy key or campaign for ' + key + ' missing' };
  }
  const body = {
    apiKey: cfg.AISENSY_API_KEY,
    campaignName: campaign,
    destination: '+91' + phone10,
    userName: String(userName || 'Customer').slice(0, 256),
    templateParams: params.map(String),
    source: 'tronicainfinity.com'
  };
  if (media) body.media = media;
  const resp = UrlFetchApp.fetch('https://backend.aisensy.com/campaign/t1/api/v2', {
    method: 'post', contentType: 'application/json', payload: JSON.stringify(body), muteHttpExceptions: true
  });
  const code = resp.getResponseCode();
  const text = resp.getContentText();
  let data = {};
  try { data = JSON.parse(text); } catch (e) {}
  if (code === 200 && String(data.success) === 'true') {
    return { status: 'sent', note: 'Sent ' + stamp_(cfg) + (data.submitted_message_id ? ' (id ' + data.submitted_message_id + ')' : '') };
  }
  return { status: 'failed', note: 'Failed (' + code + ') ' + (data.errorMessage || data.message || text).toString().slice(0, 150) };
}

/** Meta WhatsApp Cloud API */
function sendMeta_(key, phone10, params, media, cfg) {
  if (!cfg.META_TOKEN || !cfg.META_PHONE_NUMBER_ID) {
    return { status: 'skipped', note: 'Not sent – META_TOKEN or META_PHONE_NUMBER_ID missing' };
  }
  const components = [];
  if (media) {
    components.push({ type: 'header', parameters: [{ type: 'document', document: { link: media.url, filename: media.filename } }] });
  }
  if (params.length) {
    components.push({ type: 'body', parameters: params.map(function (p) { return { type: 'text', text: String(p) }; }) });
  }
  const body = {
    messaging_product: 'whatsapp',
    to: '91' + phone10,
    type: 'template',
    template: { name: cfg['TPL_' + key], language: { code: cfg.META_LANG }, components: components }
  };
  const url = 'https://graph.facebook.com/' + cfg.META_API_VERSION + '/' + cfg.META_PHONE_NUMBER_ID + '/messages';
  const resp = UrlFetchApp.fetch(url, {
    method: 'post', contentType: 'application/json', payload: JSON.stringify(body),
    headers: { Authorization: 'Bearer ' + cfg.META_TOKEN }, muteHttpExceptions: true
  });
  const code = resp.getResponseCode();
  let data = {};
  try { data = JSON.parse(resp.getContentText()); } catch (e) {}
  if (code === 200 && data.messages && data.messages.length) {
    return { status: 'sent', note: 'Sent ' + stamp_(cfg) + ' (id ' + data.messages[0].id + ')' };
  }
  const msg = data.error ? (data.error.message || '') + (data.error.error_data ? ' – ' + data.error.error_data.details : '') : resp.getContentText();
  return { status: 'failed', note: 'Failed (' + code + ') ' + String(msg).slice(0, 150) };
}

/** Counts WhatsApp sends per hour; returns false once the cap is reached. */
function withinHourlyCap_(cfg) {
  const cache = CacheService.getScriptCache();
  const k = 'wa-count:' + Utilities.formatDate(new Date(), 'UTC', 'yyyyMMddHH');
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
    const n = Number(cache.get(k) || 0);
    if (n >= Number(cfg.MAX_WHATSAPP_PER_HOUR)) return false;
    cache.put(k, String(n + 1), 3700);
    return true;
  } finally {
    lock.releaseLock();
  }
}

/* ============================================================
 * 6. TEAM ALERTS (email, and optionally WhatsApp)
 * ============================================================ */
function alertTeam_(lead, record, cfg, isDuplicate) {
  const tz = cfg.TIMEZONE;
  const label = TYPE_LABEL[lead.type];
  let details = lead.config + ' (' + lead.price + ')';
  if (lead.type === 'visit') details = lead.config + ' – ' + prettyDate_(record.visitDate, tz) + ', ' + lead.visitSlot;
  if (lead.type === 'eoi') details = lead.config + ' – EOI ' + lead.eoiAmount;

  const emails = splitList_(cfg.TEAM_EMAILS);
  if (emails.length) {
    const sheetUrl = getSpreadsheet_().getUrl();
    const urgent = lead.type === 'eoi' ? '🔥 ' : '';
    MailApp.sendEmail({
      to: emails.join(','),
      subject: urgent + 'New ' + label + ': ' + lead.name + ' (' + lead.config + ')' + (isDuplicate ? ' [repeat]' : ''),
      htmlBody:
        '<p><b>New ' + esc_(label) + ' enquiry from the Tronica City website</b></p>' +
        '<table cellpadding="6" style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:14px">' +
        row_('Name', lead.name) + row_('Phone', displayPhone_(lead.phone)) + row_('Interested in', details) +
        row_('Form', lead.source) + (lead.utm_source ? row_('Ad source', lead.utm_source + ' / ' + lead.utm_campaign) : '') +
        '</table>' +
        '<p><a href="tel:+91' + lead.phone + '">Call now</a> · <a href="https://wa.me/91' + lead.phone + '">WhatsApp</a> · ' +
        '<a href="' + sheetUrl + '">Open the sheet</a></p>'
    });
  }

  // Optional WhatsApp alert to team numbers. Template: {{1}} type, {{2}} name, {{3}} phone, {{4}} details
  splitList_(cfg.TEAM_WHATSAPP).forEach(function (n) {
    const num = n.replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
    if (/^\d{10}$/.test(num)) {
      sendWhatsApp_('TEAM', num, 'Sales Team', [label, lead.name, displayPhone_(lead.phone), details], null, cfg);
    }
  });
}

/* ============================================================
 * 7. SITE VISIT CONFIRMATION (runs when the sheet is edited)
 * When the team sets Status = "Confirmed" on a Site Visits row,
 * the buyer gets a confirmation WhatsApp with the date and time in that row.
 * Install once with installTriggers().
 * ============================================================ */
function onVisitStatusEdit(e) {
  if (!e || !e.range) return;
  const sheet = e.range.getSheet();
  if (sheet.getName() !== SHEETS.visit.name) return;
  const col = colIndex_('visit', 'status');
  if (e.range.getColumn() > col || e.range.getLastColumn() < col) return;

  const cfg = settings_();
  for (let r = e.range.getRow(); r <= e.range.getLastRow(); r++) {
    if (r < 2) continue;
    const get = function (key) { return sheet.getRange(r, colIndex_('visit', key)).getValue(); };
    if (String(get('status')) !== 'Confirmed') continue;
    if (String(get('waConfirm')).indexOf('Sent') === 0) continue; // already confirmed once

    const phone10 = String(get('phone')).replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
    if (!/^[6-9]\d{9}$/.test(phone10)) { setCell_(sheet, 'visit', r, 'waConfirm', 'Not sent – invalid phone'); continue; }

    const name = String(get('name'));
    const dateVal = get('visitDate');
    const dateText = dateVal instanceof Date ? prettyDate_(dateVal, cfg.TIMEZONE) : String(dateVal);
    // {{1}} name, {{2}} date, {{3}} time slot, {{4}} address, {{5}} sales phone
    const params = [firstName_(name), dateText, String(get('visitSlot')), cfg.SITE_ADDRESS || 'Tronica City site office', cfg.SALES_PHONE || 'our sales team'];
    const res = sendWhatsApp_('VISIT_CONFIRMED', phone10, name, params, null, cfg);
    setCell_(sheet, 'visit', r, 'waConfirm', res.note);
  }
}

/* ============================================================
 * 8. ONE-TIME SETUP AND TEST FUNCTIONS (run from the editor)
 * ============================================================ */

/** Creates the three tabs with headers, dropdowns and formatting. Safe to run again. */
function setup() {
  Object.keys(SHEETS).forEach(function (type) {
    const def = SHEETS[type];
    const sheet = getSheet_(type);
    const headers = def.columns.map(function (c) { return c[1]; });
    sheet.getRange(1, 1, 1, headers.length).setValues([headers])
      .setFontWeight('bold').setBackground('#0E3B2C').setFontColor('#FFFFFF').setWrap(true);
    sheet.setFrozenRows(1);
    sheet.getRange(2, colIndex_(type, 'received'), sheet.getMaxRows() - 1, 1).setNumberFormat('dd mmm yyyy, h:mm am/pm');
    sheet.getRange(2, colIndex_(type, 'phone'), sheet.getMaxRows() - 1, 1).setNumberFormat('@');
    if (type === 'visit') sheet.getRange(2, colIndex_(type, 'visitDate'), sheet.getMaxRows() - 1, 1).setNumberFormat('ddd, dd mmm yyyy');
    const statusRule = SpreadsheetApp.newDataValidation().requireValueInList(def.statuses, true).setAllowInvalid(false).build();
    sheet.getRange(2, colIndex_(type, 'status'), sheet.getMaxRows() - 1, 1).setDataValidation(statusRule);
    if (type === 'visit') {
      const slotRule = SpreadsheetApp.newDataValidation().requireValueInList(VISIT_SLOTS, true).build();
      sheet.getRange(2, colIndex_(type, 'visitSlot'), sheet.getMaxRows() - 1, 1).setDataValidation(slotRule);
    }
    sheet.setColumnWidths(1, headers.length, 150);
    sheet.setColumnWidth(colIndex_(type, 'notes'), 260);
    sheet.setColumnWidth(colIndex_(type, 'wa'), 260);
  });
  // Remove the default empty "Sheet1" if it is still there
  const ss = getSpreadsheet_();
  const blank = ss.getSheetByName('Sheet1');
  if (blank && blank.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(blank);
  console.log('Setup complete: Leads, Site Visits and EOI tabs are ready.');
}

/** Saves the non-empty values from SETTINGS_TO_SAVE into Script Properties. */
function saveSettings() {
  const props = PropertiesService.getScriptProperties();
  const saved = [];
  Object.keys(SETTINGS_TO_SAVE).forEach(function (k) {
    const v = String(SETTINGS_TO_SAVE[k] || '').trim();
    if (v) { props.setProperty(k, v); saved.push(k); }
  });
  console.log('Saved: ' + (saved.join(', ') || 'nothing (all values were empty)'));
  console.log('Now delete any API keys/tokens you typed into SETTINGS_TO_SAVE and save the file.');
}

/** Shows the current settings (keys hidden). */
function showSettings() {
  const cfg = settings_();
  Object.keys(cfg).sort().forEach(function (k) {
    const secret = /KEY|TOKEN/.test(k) && cfg[k];
    console.log(k + ' = ' + (secret ? '•••• (set)' : cfg[k]));
  });
}

/** Installs the trigger that sends site visit confirmations. Run once. */
function installTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'onVisitStatusEdit') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('onVisitStatusEdit').forSpreadsheet(getSpreadsheet_()).onEdit().create();
  console.log('Trigger installed: marking a site visit "Confirmed" now sends the buyer a WhatsApp.');
}

/** Saves one test enquiry of each type (as if from the website). Messages go to TEST_PHONE. */
function testAllForms() {
  const phone = String(settings_().TEST_PHONE || '').replace(/\D/g, '');
  if (!/^[6-9]\d{9}$/.test(phone)) throw new Error('Set TEST_PHONE to your own 10-digit number first (saveSettings).');
  const tomorrow = Utilities.formatDate(new Date(Date.now() + 2 * 864e5), DEFAULTS.TIMEZONE, 'yyyy-MM-dd');
  const base = { name: 'Test Buyer', phone: phone, config: '3 BHK – 1,435 sq. ft.', consent: true, source: 'Test from editor', page: 'editor' };
  [
    Object.assign({ type: 'brochure' }, base),
    Object.assign({ type: 'visit', visitDate: tomorrow, visitSlot: VISIT_SLOTS[0] }, base),
    Object.assign({ type: 'eoi', eoiAmount: EOI_AMOUNTS[0] }, base)
  ].forEach(function (payload) {
    CacheService.getScriptCache().remove('dup:' + payload.type + ':' + phone);
    const out = doPost({ postData: { contents: JSON.stringify(payload) } }).getContent();
    console.log(payload.type + ' -> ' + out);
  });
  console.log('Check the three tabs, your email and WhatsApp on ' + phone + '.');
}

/* ============================================================
 * 9. HELPERS
 * ============================================================ */
function settings_() {
  const stored = PropertiesService.getScriptProperties().getProperties();
  const out = {};
  Object.keys(DEFAULTS).forEach(function (k) { out[k] = DEFAULTS[k]; });
  Object.keys(SETTINGS_TO_SAVE).forEach(function (k) { if (!(k in out)) out[k] = ''; });
  Object.keys(stored).forEach(function (k) { if (stored[k] !== '') out[k] = stored[k]; });
  return out;
}
function setting_(k) { return settings_()[k]; }

function getSpreadsheet_() {
  const id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
}
function getSheet_(type) {
  const ss = getSpreadsheet_();
  const name = SHEETS[type].name;
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    const headers = SHEETS[type].columns.map(function (c) { return c[1]; });
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}
function colIndex_(type, key) {
  const i = SHEETS[type].columns.findIndex(function (c) { return c[0] === key; });
  if (i < 0) throw new Error('No column "' + key + '" in ' + SHEETS[type].name);
  return i + 1;
}
function appendRecord_(sheet, type, record) {
  const values = SHEETS[type].columns.map(function (c) {
    const v = record[c[0]];
    return v === undefined || v === null ? '' : safeCell_(v);
  });
  sheet.appendRow(values);
  return sheet.getLastRow();
}
function setCell_(sheet, type, row, key, value) {
  sheet.getRange(row, colIndex_(type, key)).setValue(safeCell_(value));
}
/** Stops text that starts with = + - @ from being run as a formula in the sheet. */
function safeCell_(v) {
  if (v instanceof Date || typeof v === 'number') return v;
  const s = String(v);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}
function clean_(v, max) { return String(v || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max); }
function json_(obj) { return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON); }
function splitList_(s) { return String(s || '').split(',').map(function (x) { return x.trim(); }).filter(String); }
function firstName_(name) { return String(name).split(' ')[0]; }
function displayPhone_(p10) { return '+91 ' + p10.slice(0, 5) + ' ' + p10.slice(5); }
function parseIsoDate_(iso) { const p = iso.split('-').map(Number); return new Date(p[0], p[1] - 1, p[2], 12); }
function prettyDate_(d, tz) { return d instanceof Date ? Utilities.formatDate(d, tz, 'EEE, d MMM yyyy') : String(d); }
function stamp_(cfg) { return Utilities.formatDate(new Date(), cfg.TIMEZONE, 'd MMM, h:mm a'); }
function esc_(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
function row_(k, v) { return '<tr><td style="color:#666">' + esc_(k) + '</td><td><b>' + esc_(v) + '</b></td></tr>'; }

/** ₹ amount in lakh / crore, e.g. 7878150 -> "₹78.78 Lakh", 10602300 -> "₹1.06 Cr" */
function formatPrice_(rupees) {
  return rupees >= 1e7 ? '₹' + (rupees / 1e7).toFixed(2) + ' Cr' : '₹' + (rupees / 1e5).toFixed(2) + ' Lakh';
}
