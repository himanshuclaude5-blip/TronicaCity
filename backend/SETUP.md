# Tronica City – Lead System Setup

What this does:

| Website button | Saved to tab | Buyer gets on WhatsApp | Team gets |
|---|---|---|---|
| Price List & Brochure (and every Floor Plan / Brochure button) | **Leads** | Brochure PDF + price list link + estimated price for the flat they chose | Email (and optional WhatsApp) |
| Book Site Visit | **Site Visits** | "Request received" with their date and time | Email (and optional WhatsApp) |
| Reserve with EOI | **EOI** | "Team will call you" (no payment taken online) | 🔥 Urgent email (and optional WhatsApp) |
| Team sets a site visit's Status to **Confirmed** | – | Confirmation with date, time and address | – |

It works in two stages. **Part A** (about 20 minutes) saves every enquiry to a Google Sheet and emails your team. **Part C** turns on the WhatsApp messages once your WhatsApp Business API account and templates are approved. Until then, enquiries are still saved and emailed.

---

## Part A – Google Sheet and backend (about 20 minutes)

1. **Create the sheet.** Go to [sheets.new](https://sheets.new) with the Google account that should own the leads. Name it `Tronica City Leads`.
2. **Open the script editor.** In the sheet: **Extensions → Apps Script**.
3. **Paste the code.** Delete everything in `Code.gs`, paste in the whole of `backend/Code.gs` from this folder, and click **Save** (💾).
4. **Set the time zone.** Click **Project Settings** (⚙️ on the left) → **Time zone** → `(GMT+05:30) India Standard Time`.
5. **Enter your settings.** Back in `Code.gs`, near the top, fill in `SETTINGS_TO_SAVE`. For now you only need:
   ```js
   WA_PROVIDER: 'none',
   SALES_PHONE: '+91 98XXX XXXXX',
   SITE_ADDRESS: 'Site office, Tronica City, Ghaziabad – https://maps.app.goo.gl/...',
   TEAM_EMAILS: 'sales1@yourcompany.com, sales2@yourcompany.com',
   TEST_PHONE: '98XXXXXXXX',          // your own number
   ```
   Click **Save**.
6. **Run `saveSettings`.** Choose `saveSettings` in the function menu at the top and click **Run**.
   - Google asks for permission the first time. Choose your account, then **Advanced → Go to (project name) (unsafe) → Allow**. The warning appears because this is your own unpublished script; it only gets access to this sheet, sending email, and calling the WhatsApp API.
7. **Run `setup`.** This creates the **Leads**, **Site Visits** and **EOI** tabs with headers, status dropdowns and formatting.
8. **Run `installTriggers`.** This turns on the automatic confirmation WhatsApp for site visits marked "Confirmed".
9. **Publish the backend.** Click **Deploy → New deployment** → ⚙️ **Select type → Web app**.
   - Description: `Tronica leads`
   - Execute as: **Me**
   - Who has access: **Anyone**
   - Click **Deploy** and copy the **Web app URL**. It ends in `/exec`.
10. **Connect the website.** In `index.html`, find `const CONFIG` near the bottom and paste the URL:
    ```js
    formEndpoint: 'https://script.google.com/macros/s/AKfy.../exec',
    ```
11. **Test it.**
    - Open the web app URL in your browser. You should see `{"ok":true,"service":"Tronica City lead endpoint"}`.
    - In the script editor, run `testAllForms`. One test row appears in each tab and your team receives 3 emails.
    - Open the website and submit each form once. Then delete the test rows.

> **When you change `Code.gs` later:** click **Deploy → Manage deployments → ✏️ Edit → Version: New version → Deploy**. This keeps the same URL, so the website doesn't need changing. Saving the file alone does **not** update the live backend.

---

## Part B – Brochure and price list files

1. Create a folder `assets/docs/` inside the website folder.
2. Put the files there as `brochure.pdf` and `price-list.pdf`. Keep each under 5 MB; WhatsApp documents can be up to 100 MB, but small files open faster on phones.
3. After the website is deployed, the links will be:
   - `https://tronicainfinity.com/assets/docs/brochure.pdf`
   - `https://tronicainfinity.com/assets/docs/price-list.pdf`
4. Put these links in `BROCHURE_PDF_URL` and `PRICE_LIST_URL` in `SETTINGS_TO_SAVE`, then run `saveSettings` again.

These links are public, so anyone who has them can open the files. That's normal for brochures. If the price list should stay private, upload it to Google Drive with **Anyone with the link can view** and use that link instead.

---

## Part C – WhatsApp messages

You need a **WhatsApp Business API** account. The normal WhatsApp or WhatsApp Business app can't send automatic messages. The code supports two options:

- **AiSensy (recommended):** an Indian provider with a dashboard your team can also use for chats. You pay its monthly plan plus Meta's per-message charges.
- **Meta WhatsApp Cloud API directly:** no provider plan, only Meta's per-message charges, but the setup is more technical. See the end of this section.

### C1. Account setup with AiSensy
1. Sign up at aisensy.com and follow its steps to connect the WhatsApp Business API. You'll need:
   - a phone number that is **not** currently registered on the WhatsApp or WhatsApp Business app;
   - a Facebook Business Manager account, plus business verification for higher sending limits.
2. Submit the **5 message templates** below (AiSensy → **Manage → Template Messages → New**). Approval usually takes from a few minutes to a day.
3. Once each template is approved, create an **API Campaign** for it (AiSensy → **Campaigns → Launch → API Campaign**) and choose the template. Write down each campaign's name; avoid using `/` in names.
4. Copy your API key (AiSensy → **Manage → API Key**).
5. In `SETTINGS_TO_SAVE`, fill in:
   ```js
   WA_PROVIDER: 'aisensy',
   AISENSY_API_KEY: '...',
   AISENSY_CAMPAIGN_BROCHURE: 'your brochure campaign name',
   AISENSY_CAMPAIGN_VISIT: '...',
   AISENSY_CAMPAIGN_VISIT_CONFIRMED: '...',
   AISENSY_CAMPAIGN_EOI: '...',
   AISENSY_CAMPAIGN_TEAM: '...',        // optional
   TEAM_WHATSAPP: '98XXXXXXXX, 97XXXXXXXX',  // optional
   ```
6. Run `saveSettings`, then **delete the API key from `SETTINGS_TO_SAVE`** and click **Save**. The key stays stored safely in Script Properties; you can confirm with `showSettings`.
7. Run `testAllForms`. You should receive 3 WhatsApp messages on `TEST_PHONE`.

### C2. The 5 templates

Submit these exactly. The variables (`{{1}}`, `{{2}}`, …) must stay in this order, because the code fills them in that order. If you change the wording, keep the same number of variables.

**1. `tc_price_brochure`**: category **Marketing**, header **Document**
```
Hi {{1}}, thank you for your interest in Tronica City! 🏡

You selected: *{{2}}*
Estimated basic price at the pre-launch rate of ₹5,490/sq. ft.: *{{3}}*

The brochure is attached. Download the full price list here: {{4}}

Pre-launch pricing is for a limited period. Reply to this message or call us to book a free site visit.
```
Footer: `Prices exclude taxes, PLC, parking and other charges.`
Sample values for approval: `Rahul`, `3 BHK – 1,435 sq. ft.`, `₹78.78 Lakh`, `https://tronicainfinity.com/assets/docs/price-list.pdf`. Upload the brochure PDF as the header sample.

**2. `tc_visit_request`**: category **Utility**
```
Hi {{1}}, we've received your site visit request for Tronica City.

Home: {{2}}
Preferred date: {{3}}
Time: {{4}}

Our team will call you shortly to confirm your visit.
```

**3. `tc_visit_confirmed`**: category **Utility**
```
Hi {{1}}, your Tronica City site visit is confirmed ✅

Date: {{2}}
Time: {{3}}
Meeting point: {{4}}

For directions or to reschedule, call {{5}}. See you soon!
```

**4. `tc_eoi_request`**: category **Utility**
```
Hi {{1}}, we've received your request to reserve a *{{2}}* at Tronica City with an EOI of {{3}}.

Our team will call you shortly to explain the next steps. Please do not make any payment until our team shares the official payment details.

Questions? Call {{4}}.
```

**5. `tc_team_alert`** (optional, for your sales team): category **Utility**
```
New {{1}} enquiry from the Tronica City website.

Name: {{2}}
Phone: {{3}}
Details: {{4}}

Please follow up soon.
```

The ₹5,490 rate is written into template 1. If the price changes, edit and resubmit that template, and update `PRICE_PER_SQFT` in Script Properties so the estimated prices match.

### C3. Using Meta's Cloud API directly (instead of AiSensy)
1. In Meta Business Manager, set up the WhatsApp Business Platform and add your number.
2. Create the same 5 templates with the same names, language **English (en)**.
3. Create a **System User** with a permanent access token that has the `whatsapp_business_messaging` permission.
4. Set `WA_PROVIDER: 'meta'`, `META_TOKEN`, and `META_PHONE_NUMBER_ID` (shown in WhatsApp Manager → API Setup). Run `saveSettings`, delete the token from the file, then run `testAllForms`.

---

## Daily use for the sales team

- **Share the sheet** (Share button, Editor access) only with people who need it. It contains buyers' personal details.
- Every row starts as **New**. Update **Status**, **Assigned To** and **Notes** as you work.
- **Site visits:** call the buyer, agree the time, and fix **Visit Date** / **Time Slot** in the row if it changed. Then set **Status = Confirmed**. The buyer automatically gets the confirmation WhatsApp, and the **Confirmation WhatsApp** column shows when it was sent. It's only sent once per row.
- **EOI:** these are your hottest leads, so call them first. No money is collected on the website.
- Use **Data → Create a filter** to see, for example, only "New" site visits or only this week.
- The **WhatsApp to Buyer** column shows what happened with each message: "Sent…", "Not sent – reason", or "Failed – reason".

---

## Built-in protections

- **Spam:** a hidden field catches most bots, and every field is checked again on the server.
- **Repeat submissions:** if the same number submits the same form within 10 minutes, the row is saved but no second WhatsApp is sent.
- **Cost cap:** at most 60 WhatsApp messages per hour (setting `MAX_WHATSAPP_PER_HOUR`). Enquiries beyond the cap are still saved.
- **Keys stay private:** API keys live in Script Properties, never in the website code.

## Limits and costs

- Google Apps Script is free. Email alerts are limited to 100 recipients a day on a normal Gmail account, or 1,500 on Google Workspace.
- WhatsApp charges per message, and the brochure is a "marketing" message, which costs more than the "utility" ones. Check current rates with your provider. Meta may also limit how many marketing messages one person receives; if one isn't delivered, the sheet records it.

## Troubleshooting

| Problem | Fix |
|---|---|
| Website says "Sorry, that didn't go through" | Check that `formEndpoint` is the `/exec` URL and the deployment's access is **Anyone**. |
| Changes to `Code.gs` aren't working | Deploy a **New version** (see the note at the end of Part A). |
| "Not sent – WhatsApp not set up yet" | `WA_PROVIDER` is still `none`. Finish Part C. |
| "Failed (400) Template params does not match the campaign" | The template has a different number of `{{ }}` variables than listed above. |
| "Not sent – AiSensy key or campaign … missing" | Fill in that campaign name and run `saveSettings`. |
| No confirmation sent after marking a visit Confirmed | Run `installTriggers` once. Check that the Phone cell still has the number. |
| No email alerts | Check `TEAM_EMAILS` with `showSettings`. |
